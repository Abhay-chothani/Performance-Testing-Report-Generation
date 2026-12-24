import { AuditMetrics, ScreenType } from './types';
import {
  buildUnifiedPageSpeedReportUrl,
  normalizeDeviceReportUrl,
  resolveAnalysisBaseUrl,
  saveSessionAnalysisReport,
} from './reportUrl';

export interface DeviceAuditResult {
  success: boolean;
  screenType: ScreenType;
  metrics: AuditMetrics;
  pageName?: string;
  errorMessage?: string;
  rateLimited?: boolean;
  quotaExhausted?: boolean;
}

export interface PageAuditResult {
  success: boolean;
  pageName?: string;
  analysisBaseUrl: string;
  reportUrl: string;
  mobile: AuditMetrics;
  desktop: AuditMetrics;
  errorMessage?: string;
  rateLimited?: boolean;
  quotaExhausted?: boolean;
}

function buildErrorMetrics(
  url: string,
  screenType: ScreenType,
  friendlyMsg: string,
  reportUrl?: string
): AuditMetrics {
  const strategy = screenType.toLowerCase() as 'mobile' | 'desktop';
  return {
    screenType,
    performance: null,
    accessibility: null,
    bestPractices: null,
    seo: null,
    totalBlockingTime: null,
    screenshotUrl: null,
    imgbbUrl: null,
    reportUrl: normalizeDeviceReportUrl(reportUrl, url, strategy),
    comment: friendlyMsg,
    status: 'error',
    errorMessage: friendlyMsg,
  };
}

function mapDevicePayloadToMetrics(
  url: string,
  screenType: ScreenType,
  deviceData: any,
  fallbackReportUrl: string,
  fallbackErrorMsg?: string
): { ok: boolean; metrics: AuditMetrics; pageName?: string } {
  const strategy = screenType.toLowerCase() as 'mobile' | 'desktop';
  const deviceReportUrl = normalizeDeviceReportUrl(
    deviceData?.reportUrl || fallbackReportUrl,
    url,
    strategy
  );

  if (!deviceData || deviceData.error) {
    const errMsg = deviceData?.error || fallbackErrorMsg || `No ${screenType} data returned by API`;
    return {
      ok: false,
      metrics: buildErrorMetrics(url, screenType, errMsg, deviceReportUrl),
    };
  }

  const rawMetrics = deviceData.metrics || {};
  const imgbbUrl = deviceData.imgbbUrl || deviceData.screenshotUrl || null;

  return {
    ok: true,
    pageName: deviceData.pageName,
    metrics: {
      screenType,
      performance: rawMetrics.performance ?? deviceData.performance ?? 0,
      accessibility: rawMetrics.accessibility ?? deviceData.accessibility ?? 0,
      bestPractices: rawMetrics.bestPractices ?? deviceData.bestPractices ?? 0,
      seo: rawMetrics.seo ?? deviceData.seo ?? 0,
      totalBlockingTime: rawMetrics.totalBlockingTime ?? deviceData.totalBlockingTime ?? 0,
      vitals: deviceData.vitals,
      diagnostics: deviceData.diagnostics,
      screenshotUrl: imgbbUrl,
      imgbbUrl,
      directImageUrl: deviceData.directImageUrl,
      screenshotDataUri: deviceData.screenshotDataUri,
      reportUrl: deviceReportUrl,
      comment: '',
      status: 'completed',
      timestamp: new Date().toISOString(),
    },
  };
}

function isAbortLikeError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error &&
      (err.name === 'AbortError' ||
        err.message.toLowerCase().includes('aborted') ||
        err.message.toLowerCase().includes('timeout')))
  );
}

export interface PageAuditOptions {
  onDeviceComplete?: (screenType: ScreenType, result: DeviceAuditResult) => void;
  isCancelled?: () => boolean;
  signal?: AbortSignal;
  concurrency?: number;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal?.aborted);
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function buildUnifiedErrorPageResult(
  url: string,
  friendlyMsg: string,
  rateLimited?: boolean,
  quotaExhausted?: boolean
): PageAuditResult {
  const baseUrl = buildUnifiedPageSpeedReportUrl(url);
  return {
    success: false,
    analysisBaseUrl: baseUrl,
    reportUrl: baseUrl,
    mobile: buildErrorMetrics(url, 'Mobile', friendlyMsg, baseUrl),
    desktop: buildErrorMetrics(url, 'Desktop', friendlyMsg, baseUrl),
    errorMessage: friendlyMsg,
    rateLimited,
    quotaExhausted,
  };
}

/**
 * Runs Mobile and Desktop together in a single unified `/api/pagespeed` (`strategy: 'both'`)
 * audit session per URL, associating one shared `analysisBaseUrl` for both form factors.
 */
export async function auditPageWithRetry(
  url: string,
  apiKey?: string,
  maxRetries: number = 2,
  delayMs: number = 3000,
  options?: PageAuditOptions
): Promise<PageAuditResult> {
  const TIMEOUT_MS = 360000;
  let forceSkipPlaywright = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted || options?.isCancelled?.()) {
      return buildUnifiedErrorPageResult(url, 'Audit cancelled');
    }

    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;
    const onExternalAbort = () => controller.abort('Audit cancelled');
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      timeoutId = setTimeout(() => {
        controller.abort('PageSpeed audit timed out after 360s');
      }, TIMEOUT_MS);

      const timestamp = Date.now();
      const cacheBuster = `${timestamp}_${Math.random().toString(36).slice(2, 6)}`;
      const timezone =
        (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) ||
        'Asia/Kolkata';
      const res = await fetch(`/api/pagespeed?_t=${cacheBuster}&strategy=both`, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({
          url,
          strategy: 'both',
          apiKey,
          timezone,
          concurrency: options?.concurrency,
          timestamp,
          useCachedReference: false,
          deferScreenshotUpload: true,
          skipPlaywright: forceSkipPlaywright,
        }),
        signal: controller.signal,
      });

      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }

      // Handle Vercel/Cloudflare gateway timeouts (HTTP 504/502/503/524/522) before parsing non-JSON HTML error bodies
      if (
        res.status === 504 ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 524 ||
        res.status === 522
      ) {
        if (attempt < maxRetries) {
          forceSkipPlaywright = true;
          const backoff = 1500 * (attempt + 1) + Math.floor(Math.random() * 500);
          console.warn(
            `[AuditEngine] HTTP ${res.status} on ${url}. Retrying via fast REST API fallback (attempt ${attempt + 1}/${maxRetries}) in ${backoff}ms...`
          );
          const okToContinue = await sleepAbortable(backoff, options?.signal);
          if (!okToContinue || options?.isCancelled?.()) {
            return buildUnifiedErrorPageResult(url, 'Audit cancelled');
          }
          continue;
        }
        const gatewayMsg = `Server timed out (HTTP ${res.status}) — click Re-audit to retry`;
        const errRes = buildUnifiedErrorPageResult(url, gatewayMsg);
        options?.onDeviceComplete?.('Mobile', {
          success: false,
          screenType: 'Mobile',
          metrics: errRes.mobile,
          errorMessage: gatewayMsg,
        });
        options?.onDeviceComplete?.('Desktop', {
          success: false,
          screenType: 'Desktop',
          metrics: errRes.desktop,
          errorMessage: gatewayMsg,
        });
        return errRes;
      }

      let data: any = {};
      try {
        data = await res.json();
      } catch {
        throw new Error(`Invalid JSON response from PageSpeed API (HTTP ${res.status})`);
      }

      const errorText = typeof data?.error === 'string' ? data.error : '';
      const lowerErr = errorText.toLowerCase();
      const isQuotaExhausted =
        Boolean(data?.quotaExhausted) ||
        lowerErr.includes('daily quota') ||
        lowerErr.includes('queries per day');
      const isRateLimit =
        Boolean(data?.rateLimited) ||
        res.status === 429 ||
        lowerErr.includes('429') ||
        lowerErr.includes('quota') ||
        lowerErr.includes('rate limit');

      if (isQuotaExhausted) {
        const msg = errorText || 'Google PageSpeed unauthenticated daily quota reached.';
        const errRes = buildUnifiedErrorPageResult(url, msg, true, true);
        options?.onDeviceComplete?.('Mobile', {
          success: false,
          screenType: 'Mobile',
          metrics: errRes.mobile,
          errorMessage: msg,
          rateLimited: true,
          quotaExhausted: true,
        });
        options?.onDeviceComplete?.('Desktop', {
          success: false,
          screenType: 'Desktop',
          metrics: errRes.desktop,
          errorMessage: msg,
          rateLimited: true,
          quotaExhausted: true,
        });
        return errRes;
      }

      if (isRateLimit && attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 1000);
        const backoff = delayMs * Math.pow(2, attempt) + jitter;
        console.warn(
          `[AuditEngine] 429 Rate Limit on ${url}. Waiting ${backoff}ms before retry ${attempt + 1}/${maxRetries}...`
        );
        const okToContinue = await sleepAbortable(backoff, options?.signal);
        if (!okToContinue || options?.isCancelled?.()) {
          return buildUnifiedErrorPageResult(url, 'Audit cancelled');
        }
        continue;
      }

      if (!res.ok || errorText) {
        const msg = errorText || `HTTP ${res.status} failed`;
        const errRes = buildUnifiedErrorPageResult(url, msg, isRateLimit, isQuotaExhausted);
        options?.onDeviceComplete?.('Mobile', {
          success: false,
          screenType: 'Mobile',
          metrics: errRes.mobile,
          errorMessage: msg,
          rateLimited: isRateLimit,
          quotaExhausted: isQuotaExhausted,
        });
        options?.onDeviceComplete?.('Desktop', {
          success: false,
          screenType: 'Desktop',
          metrics: errRes.desktop,
          errorMessage: msg,
          rateLimited: isRateLimit,
          quotaExhausted: isQuotaExhausted,
        });
        return errRes;
      }

      const analysisBaseUrl = resolveAnalysisBaseUrl(
        [
          data.analysisBaseUrl,
          data.reportUrl,
          data.desktop?.reportUrl,
          data.mobile?.reportUrl,
        ],
        url
      );

      const mobileMapped = mapDevicePayloadToMetrics(
        url,
        'Mobile',
        data.mobile,
        analysisBaseUrl,
        data.mobileError
      );
      const desktopMapped = mapDevicePayloadToMetrics(
        url,
        'Desktop',
        data.desktop,
        analysisBaseUrl,
        data.desktopError
      );

      const resolvedPageName =
        data.pageName || mobileMapped.pageName || desktopMapped.pageName;

      if (typeof data.reportId === 'string' && data.reportId) {
        if (mobileMapped.ok) {
          saveSessionAnalysisReport({
            reportId: data.reportId,
            url: data.url || url,
            pageName: resolvedPageName || 'Web Page',
            analyzedAt: data.analyzedAt || new Date().toISOString(),
            formFactor: 'mobile',
            performance: mobileMapped.metrics.performance,
            accessibility: mobileMapped.metrics.accessibility,
            bestPractices: mobileMapped.metrics.bestPractices,
            seo: mobileMapped.metrics.seo,
            totalBlockingTime: mobileMapped.metrics.totalBlockingTime,
            vitals: mobileMapped.metrics.vitals,
            imgbbUrl: mobileMapped.metrics.imgbbUrl,
            directImageUrl: mobileMapped.metrics.directImageUrl || null,
            screenshotDataUri: mobileMapped.metrics.screenshotDataUri || null,
            diagnostics: mobileMapped.metrics.diagnostics,
          });
        }
        if (desktopMapped.ok) {
          saveSessionAnalysisReport({
            reportId: data.reportId,
            url: data.url || url,
            pageName: resolvedPageName || 'Web Page',
            analyzedAt: data.analyzedAt || new Date().toISOString(),
            formFactor: 'desktop',
            performance: desktopMapped.metrics.performance,
            accessibility: desktopMapped.metrics.accessibility,
            bestPractices: desktopMapped.metrics.bestPractices,
            seo: desktopMapped.metrics.seo,
            totalBlockingTime: desktopMapped.metrics.totalBlockingTime,
            vitals: desktopMapped.metrics.vitals,
            imgbbUrl: desktopMapped.metrics.imgbbUrl,
            directImageUrl: desktopMapped.metrics.directImageUrl || null,
            screenshotDataUri: desktopMapped.metrics.screenshotDataUri || null,
            diagnostics: desktopMapped.metrics.diagnostics,
          });
        }
      }

      const mobileRes: DeviceAuditResult = {
        success: mobileMapped.ok,
        screenType: 'Mobile',
        metrics: mobileMapped.metrics,
        pageName: resolvedPageName,
        errorMessage: mobileMapped.ok ? undefined : mobileMapped.metrics.errorMessage,
      };
      const desktopRes: DeviceAuditResult = {
        success: desktopMapped.ok,
        screenType: 'Desktop',
        metrics: desktopMapped.metrics,
        pageName: resolvedPageName,
        errorMessage: desktopMapped.ok ? undefined : desktopMapped.metrics.errorMessage,
      };

      options?.onDeviceComplete?.('Mobile', mobileRes);
      options?.onDeviceComplete?.('Desktop', desktopRes);

      const anySuccess = mobileMapped.ok || desktopMapped.ok;
      const partialOrFullError = !anySuccess
        ? mobileRes.errorMessage || desktopRes.errorMessage || 'PageSpeed audit returned no data'
        : !mobileMapped.ok
        ? mobileRes.errorMessage
        : !desktopMapped.ok
        ? desktopRes.errorMessage
        : undefined;

      return {
        success: anySuccess,
        pageName: resolvedPageName,
        analysisBaseUrl,
        reportUrl: analysisBaseUrl,
        mobile: mobileMapped.metrics,
        desktop: desktopMapped.metrics,
        errorMessage: partialOrFullError,
      };
    } catch (err: unknown) {
      if (options?.signal?.aborted || options?.isCancelled?.()) {
        return buildUnifiedErrorPageResult(url, 'Audit cancelled');
      }

      const isAbort = isAbortLikeError(err);
      if (isAbort && attempt < maxRetries) {
        const backoff = delayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 1000);
        console.warn(
          `[AuditEngine] Timeout on ${url}. Waiting ${backoff}ms before retry ${attempt + 1}/${maxRetries}...`
        );
        const okToContinue = await sleepAbortable(backoff, options?.signal);
        if (!okToContinue || options?.isCancelled?.()) {
          return buildUnifiedErrorPageResult(url, 'Audit cancelled');
        }
        continue;
      }

      const friendlyMsg = isAbort
        ? 'Timed out — click Re-run to retry'
        : err instanceof Error
        ? err.message
        : 'Audit failed';

      console.warn(`[AuditEngine] Final audit failure for ${url}: ${friendlyMsg}`);
      const errRes = buildUnifiedErrorPageResult(url, friendlyMsg);
      options?.onDeviceComplete?.('Mobile', {
        success: false,
        screenType: 'Mobile',
        metrics: errRes.mobile,
        errorMessage: friendlyMsg,
      });
      options?.onDeviceComplete?.('Desktop', {
        success: false,
        screenType: 'Desktop',
        metrics: errRes.desktop,
        errorMessage: friendlyMsg,
      });
      return errRes;
    } finally {
      options?.signal?.removeEventListener('abort', onExternalAbort);
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return buildUnifiedErrorPageResult(url, 'Timed out — click Re-run to retry');
}

const MAX_CONCURRENT_BACKGROUND_UPLOADS = 4;
const backgroundUploadQueue: Array<{
  run: () => Promise<void>;
  cancel: () => void;
}> = [];
const backgroundCaptureQueue: Array<{
  run: () => Promise<void>;
  cancel: () => void;
}> = [];
const activeUploadControllers = new Set<AbortController>();
let activeUploadCount = 0;
let isCaptureRunning = false;
let captureCooldownTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Immediately cancels all pending and in-flight background screenshot captures & uploads.
 */
export function cancelAllBackgroundUploads(): void {
  if (captureCooldownTimer) {
    clearTimeout(captureCooldownTimer);
    captureCooldownTimer = null;
    isCaptureRunning = false;
  }
  while (backgroundUploadQueue.length > 0) {
    const queued = backgroundUploadQueue.shift();
    queued?.cancel();
  }
  while (backgroundCaptureQueue.length > 0) {
    const queued = backgroundCaptureQueue.shift();
    queued?.cancel();
  }
  activeUploadControllers.forEach((ctrl) => {
    try {
      ctrl.abort('Upload cancelled');
    } catch {
      // ignore
    }
  });
  activeUploadControllers.clear();
}

function drainBackgroundCaptureQueue(): void {
  if (isCaptureRunning || backgroundCaptureQueue.length === 0) return;
  const job = backgroundCaptureQueue.shift();
  if (!job) return;
  isCaptureRunning = true;
  void job.run().finally(() => {
    if (captureCooldownTimer) {
      clearTimeout(captureCooldownTimer);
    }
    captureCooldownTimer = setTimeout(() => {
      captureCooldownTimer = null;
      isCaptureRunning = false;
      drainBackgroundCaptureQueue();
    }, 2000);
  });
}

export interface RecoveredScreenshots {
  cancelled?: boolean;
  error?: string;
  analysisBaseUrl?: string;
  mobileDataUri?: string;
  desktopDataUri?: string;
  mobileImgbbUrl?: string;
  mobileDirectUrl?: string | null;
  desktopImgbbUrl?: string;
  desktopDirectUrl?: string | null;
}

/**
 * Serialized 1-at-a-time recovery queue for rows whose initial audit fell back to the
 * PageSpeed REST API (no screenshot), ensuring every row gets real full-page screenshots.
 */
export function enqueueMissingScreenshotCapture(
  url: string,
  signal?: AbortSignal
): Promise<RecoveredScreenshots> {
  if (signal?.aborted) {
    return Promise.resolve({ cancelled: true });
  }

  return new Promise((resolve) => {
    backgroundCaptureQueue.push({
      cancel: () => resolve({ cancelled: true }),
      run: async () => {
        if (signal?.aborted) {
          resolve({ cancelled: true });
          return;
        }

        const timezone =
          (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) ||
          'Asia/Kolkata';

        for (let attempt = 0; attempt <= 2; attempt++) {
          if (signal?.aborted) {
            resolve({ cancelled: true });
            return;
          }

          const ctrl = new AbortController();
          activeUploadControllers.add(ctrl);
          const onAbort = () => ctrl.abort('Capture cancelled');
          signal?.addEventListener('abort', onAbort, { once: true });

          try {
            const res = await fetch('/api/pagespeed', {
              method: 'POST',
              cache: 'no-store',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url,
                strategy: 'both',
                timezone,
                concurrency: 1,
                screenshotOnly: true,
                deferScreenshotUpload: true,
              }),
              signal: ctrl.signal,
            });

            if (!res.ok) {
              if (attempt < 2 && (res.status === 429 || res.status >= 500)) {
                const ok = await sleepAbortable(6000 * (attempt + 1), signal);
                if (!ok) {
                  resolve({ cancelled: true });
                  return;
                }
                continue;
              }
              const errBody = await res.json().catch(() => ({}));
              const reason =
                typeof errBody?.error === 'string' && errBody.error.trim()
                  ? errBody.error.trim()
                  : `HTTP ${res.status}`;
              console.warn(`[ScreenshotRecovery] Failed for ${url}: ${reason}`);
              resolve({ error: reason });
              return;
            }

            const data = await res.json();
            const analysisBaseUrl = resolveAnalysisBaseUrl(
              [data.analysisBaseUrl, data.reportUrl, data.desktop?.reportUrl, data.mobile?.reportUrl],
              url
            );
            const mobileDataUri: string | undefined = data.mobile?.screenshotDataUri;
            const desktopDataUri: string | undefined = data.desktop?.screenshotDataUri;

            // Start uploads in the 4-worker pool without holding the serialized Browserless capture slot
            const uploadBoth = Promise.all([
              mobileDataUri
                ? enqueueBackgroundScreenshotUpload(url, 'Mobile', mobileDataUri, signal)
                : Promise.resolve(null),
              desktopDataUri
                ? enqueueBackgroundScreenshotUpload(url, 'Desktop', desktopDataUri, signal)
                : Promise.resolve(null),
            ]).then(([mUp, dUp]) => {
              if (signal?.aborted || mUp?.cancelled || dUp?.cancelled) {
                resolve({ cancelled: true });
                return;
              }
              resolve({
                analysisBaseUrl,
                mobileDataUri,
                desktopDataUri,
                mobileImgbbUrl: mUp?.imgbbUrl,
                mobileDirectUrl: mUp?.directImageUrl,
                desktopImgbbUrl: dUp?.imgbbUrl,
                desktopDirectUrl: dUp?.directImageUrl,
              });
            }).catch(() => {
              resolve({});
            });
            void uploadBoth;
            return;
          } catch (err: unknown) {
            if (signal?.aborted || ctrl.signal.aborted) {
              resolve({ cancelled: true });
              return;
            }
            if (attempt < 2) {
              const ok = await sleepAbortable(6000 * (attempt + 1), signal);
              if (!ok) {
                resolve({ cancelled: true });
                return;
              }
              continue;
            }
            const reason = err instanceof Error ? err.message : 'Screenshot capture failed';
            console.warn(`[ScreenshotRecovery] Exception for ${url}: ${reason}`);
            resolve({ error: reason });
            return;
          } finally {
            signal?.removeEventListener('abort', onAbort);
            activeUploadControllers.delete(ctrl);
          }
        }
      },
    });
    drainBackgroundCaptureQueue();
  });
}

/**
 * Ensures screenshot payloads stay well below Vercel's 4.5 MB serverless body limit
 * by re-encoding oversized data URIs as JPEG (0.82) in the browser if needed.
 */
async function compressDataUriIfNeeded(dataUri: string): Promise<string> {
  if (typeof window === 'undefined' || dataUri.length <= 2_500_000) {
    return dataUri;
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = img.width > 1440 ? 1440 / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUri);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        resolve(compressed.length < dataUri.length ? compressed : dataUri);
      } catch {
        resolve(dataUri);
      }
    };
    img.onerror = () => resolve(dataUri);
    img.src = dataUri;
  });
}

function drainBackgroundUploadQueue(): void {
  while (
    activeUploadCount < MAX_CONCURRENT_BACKGROUND_UPLOADS &&
    backgroundUploadQueue.length > 0
  ) {
    const job = backgroundUploadQueue.shift();
    if (!job) break;
    activeUploadCount++;
    void job.run().finally(() => {
      setTimeout(() => {
        activeUploadCount = Math.max(0, activeUploadCount - 1);
        drainBackgroundUploadQueue();
      }, 150);
    });
  }
}

/**
 * Queues a screenshot upload to ImgBB (`ibb.co`) asynchronously in a serialized background queue
 * so active Lighthouse tests are never blocked and ImgBB rate limits / Vercel 4.5 MB limits are respected.
 */
export function enqueueBackgroundScreenshotUpload(
  url: string,
  screenType: ScreenType,
  dataUri: string,
  signal?: AbortSignal
): Promise<{ imgbbUrl: string; directImageUrl?: string | null; cancelled?: boolean }> {
  if (signal?.aborted) {
    return Promise.resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true });
  }

  return new Promise((resolve) => {
    backgroundUploadQueue.push({
      cancel: () => resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true }),
      run: async () => {
        if (signal?.aborted) {
          resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true });
          return;
        }

        const strategy = screenType.toLowerCase() as 'mobile' | 'desktop';
        const payloadUri = await compressDataUriIfNeeded(dataUri);
        const MAX_UPLOAD_RETRIES = 3;

        for (let attempt = 0; attempt <= MAX_UPLOAD_RETRIES; attempt++) {
          if (signal?.aborted) {
            resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true });
            return;
          }

          const ctrl = new AbortController();
          activeUploadControllers.add(ctrl);
          const onAbort = () => ctrl.abort('Upload cancelled');
          signal?.addEventListener('abort', onAbort, { once: true });

          try {
            const res = await fetch('/api/screenshots/upload', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ dataUri: payloadUri, url, strategy }),
              signal: ctrl.signal,
            });
            if (!res.ok) {
              if (attempt < MAX_UPLOAD_RETRIES && (res.status >= 500 || res.status === 429)) {
                const ok = await sleepAbortable(2000 * (attempt + 1), signal);
                if (!ok) {
                  resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true });
                  return;
                }
                continue;
              }
              resolve({ imgbbUrl: 'Upload failed', directImageUrl: null });
              return;
            }
            const data = await res.json();
            const uploadedUrl = typeof data.imgbbUrl === 'string' ? data.imgbbUrl : '';
            if (uploadedUrl.startsWith('http')) {
              resolve({
                imgbbUrl: uploadedUrl,
                directImageUrl: data.directImageUrl || null,
              });
              return;
            }
            resolve({ imgbbUrl: 'Upload failed', directImageUrl: null });
            return;
          } catch {
            if (signal?.aborted || ctrl.signal.aborted) {
              resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true });
              return;
            }
            if (attempt < MAX_UPLOAD_RETRIES) {
              const ok = await sleepAbortable(2000 * (attempt + 1), signal);
              if (!ok) {
                resolve({ imgbbUrl: '', directImageUrl: null, cancelled: true });
                return;
              }
              continue;
            }
            resolve({ imgbbUrl: 'Upload failed', directImageUrl: null });
            return;
          } finally {
            signal?.removeEventListener('abort', onAbort);
            activeUploadControllers.delete(ctrl);
          }
        }
      },
    });
    drainBackgroundUploadQueue();
  });
}
