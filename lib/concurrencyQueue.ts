/**
 * Parallel Concurrency Worker Pool
 * Manages concurrent execution with a maximum worker pool size.
 */

export interface WorkerPoolOptions<T, R> {
  items: T[];
  concurrency: number;
  /**
   * Fixed or [minMs, maxMs] stagger delay applied between starting parallel workers
   * so simultaneous requests do not hit the target server at the exact same moment.
   * Defaults to 2500ms (Worker 0 at 0s, Worker 1 at 2.5s, Worker 2 at 5s, etc.).
   */
  staggerDelayMs?: number;
  staggerDelayRangeMs?: [number, number];
  /**
   * [minMs, maxMs] cooldown pause inside a worker after finishing a URL
   * before picking up the next URL from the queue.
   * Defaults to [1000, 1500].
   */
  cooldownDelayRangeMs?: [number, number];
  task: (item: T, index: number) => Promise<R>;
  onItemStart?: (item: T, index: number, activeCount: number, activeItems: T[]) => void;
  onItemComplete?: (
    item: T,
    index: number,
    result: R,
    completedCount: number,
    total: number,
    activeCount: number,
    activeItems: T[]
  ) => void;
  onItemError?: (
    item: T,
    index: number,
    error: unknown,
    completedCount: number,
    total: number,
    activeCount: number,
    activeItems: T[]
  ) => void;
  isCancelled?: () => boolean;
  signal?: AbortSignal;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runWorkerPool<T, R>(options: WorkerPoolOptions<T, R>): Promise<(R | null)[]> {
  const {
    items,
    concurrency,
    staggerDelayMs,
    staggerDelayRangeMs = [2500, 2500],
    cooldownDelayRangeMs = [1000, 1500],
    task,
    onItemStart,
    onItemComplete,
    onItemError,
    isCancelled,
    signal,
  } = options;

  const total = items.length;
  if (total === 0 || signal?.aborted) return [];

  const results: (R | null)[] = new Array(total).fill(null);
  const activeIndices = new Set<number>();
  let nextIndex = 0;
  let completedCount = 0;

  const effectiveConcurrency = Math.max(1, Math.min(concurrency, total));

  return new Promise<(R | null)[]>((resolve) => {
    let hasResolved = false;

    const finishNow = () => {
      if (hasResolved) return;
      hasResolved = true;
      signal?.removeEventListener('abort', finishNow);
      resolve(results);
    };

    const checkDone = () => {
      if (hasResolved) return;
      if (
        signal?.aborted ||
        completedCount >= total ||
        (isCancelled && isCancelled() && activeIndices.size === 0)
      ) {
        finishNow();
      }
    };

    signal?.addEventListener('abort', finishNow, { once: true });

    const runWorker = async (initialDelayMs: number) => {
      if (initialDelayMs > 0) {
        await sleepWithSignal(initialDelayMs, signal);
      }

      if (signal?.aborted || (isCancelled && isCancelled())) {
        checkDone();
        return;
      }

      while (nextIndex < total && !hasResolved) {
        if (signal?.aborted || (isCancelled && isCancelled())) {
          checkDone();
          return;
        }

        const currentIndex = nextIndex++;
        const currentItem = items[currentIndex];

        activeIndices.add(currentIndex);
        const activeItems = Array.from(activeIndices).map((i) => items[i]);

        if (onItemStart) {
          try {
            onItemStart(currentItem, currentIndex, activeIndices.size, activeItems);
          } catch (e) {
            console.error('Error in onItemStart callback:', e);
          }
        }

        try {
          const res = await task(currentItem, currentIndex);
          results[currentIndex] = res;
          completedCount++;
          activeIndices.delete(currentIndex);

          if (onItemComplete) {
            try {
              const remainingActive = Array.from(activeIndices).map((i) => items[i]);
              onItemComplete(
                currentItem,
                currentIndex,
                res,
                completedCount,
                total,
                activeIndices.size,
                remainingActive
              );
            } catch (e) {
              console.error('Error in onItemComplete callback:', e);
            }
          }
        } catch (err) {
          results[currentIndex] = null;
          completedCount++;
          activeIndices.delete(currentIndex);

          if (onItemError) {
            try {
              const remainingActive = Array.from(activeIndices).map((i) => items[i]);
              onItemError(
                currentItem,
                currentIndex,
                err,
                completedCount,
                total,
                activeIndices.size,
                remainingActive
              );
            } catch (e) {
              console.error('Error in onItemError callback:', e);
            }
          }
        }

        checkDone();

        // Brief cooldown (1s - 1.5s) between consecutive URLs before picking up the next item
        if (nextIndex < total && !signal?.aborted && !(isCancelled && isCancelled())) {
          const [minCooldownMs, maxCooldownMs] = cooldownDelayRangeMs;
          const cooldownSpanMs = Math.max(0, maxCooldownMs - minCooldownMs);
          const cooldownMs =
            minCooldownMs + Math.floor(Math.random() * (cooldownSpanMs + 1));
          if (cooldownMs > 0) {
            await sleepWithSignal(cooldownMs, signal);
          }
        }
      }
    };

    // Spawn workers with staggered start delay (default 2s: 0s, 2s, 4s, ...)
    const effectiveRange: [number, number] =
      typeof staggerDelayMs === 'number'
        ? [staggerDelayMs, staggerDelayMs]
        : staggerDelayRangeMs;
    const [minDelayMs, maxDelayMs] = effectiveRange;
    const spanMs = Math.max(0, maxDelayMs - minDelayMs);
    let cumulativeDelayMs = 0;
    const workers = [];
    for (let i = 0; i < effectiveConcurrency; i++) {
      workers.push(runWorker(cumulativeDelayMs));
      if (i < effectiveConcurrency - 1) {
        cumulativeDelayMs += minDelayMs + Math.floor(Math.random() * (spanMs + 1));
      }
    }
  });
}
