/**
 * Parallel Concurrency Worker Pool
 * Manages concurrent execution with a maximum worker pool size.
 */

export interface WorkerPoolOptions<T, R> {
  items: T[];
  concurrency: number;
  task: (item: T, index: number) => Promise<R>;
  onItemStart?: (item: T, index: number, activeCount: number, activeItems: T[]) => void;
  onItemComplete?: (
    item: T,
    index: number,
    result: R,
    completedCount: number,
    total: number,
    activeCount: number
  ) => void;
  onItemError?: (
    item: T,
    index: number,
    error: unknown,
    completedCount: number,
    total: number
  ) => void;
  isCancelled?: () => boolean;
}

export async function runWorkerPool<T, R>(options: WorkerPoolOptions<T, R>): Promise<(R | null)[]> {
  const {
    items,
    concurrency,
    task,
    onItemStart,
    onItemComplete,
    onItemError,
    isCancelled,
  } = options;

  const total = items.length;
  if (total === 0) return [];

  const results: (R | null)[] = new Array(total).fill(null);
  const activeIndices = new Set<number>();
  let nextIndex = 0;
  let completedCount = 0;

  const effectiveConcurrency = Math.max(1, Math.min(concurrency, total));

  return new Promise<(R | null)[]>((resolve) => {
    let hasResolved = false;

    const checkDone = () => {
      if (hasResolved) return;
      if (completedCount >= total || (isCancelled && isCancelled() && activeIndices.size === 0)) {
        hasResolved = true;
        resolve(results);
      }
    };

    const runWorker = async () => {
      while (nextIndex < total) {
        if (isCancelled && isCancelled()) {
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
              onItemComplete(
                currentItem,
                currentIndex,
                res,
                completedCount,
                total,
                activeIndices.size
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
              onItemError(currentItem, currentIndex, err, completedCount, total);
            } catch (e) {
              console.error('Error in onItemError callback:', e);
            }
          }
        }

        checkDone();
      }
    };

    // Spawn workers
    const workers = [];
    for (let i = 0; i < effectiveConcurrency; i++) {
      workers.push(runWorker());
    }
  });
}
