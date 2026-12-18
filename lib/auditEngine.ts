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

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.isCancelled?.()) {
      return buildUnifiedErrorPageResult(url, 'Audit cancelled');
    }

    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;

    try {
      timeoutId = setTimeout(() => {
        controller.abort('PageSpeed audit timed out after 240s');
      }, TIMEOUT_MS);

      const timestamp = Date.now();
      const cacheBuster = `${timestamp}_${Math.random().toString(36).slice(2, 6)}`;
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
          timestamp,
          useCachedReference: false,
          deferScreenshotUpload: true,
        }),
        signal: controller.signal,
      });

      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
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
        await new Promise((r) => setTimeout(r, backoff));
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
      const isAbort = isAbortLikeError(err);
      if (isAbort && attempt < maxRetries) {
        const backoff = delayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 1000);
        console.warn(
          `[AuditEngine] Timeout on ${url}. Waiting ${backoff}ms before retry ${attempt + 1}/${maxRetries}...`
        );
        await new Promise((r) => setTimeout(r, backoff));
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
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return buildUnifiedErrorPageResult(url, 'Timed out — click Re-run to retry');
}

const MAX_CONCURRENT_BACKGROUND_UPLOADS = 2;
const backgroundUploadQueue: Array<() => Promise<void>> = [];
let activeUploadCount = 0;

function drainBackgroundUploadQueue(): void {
  while (
    activeUploadCount < MAX_CONCURRENT_BACKGROUND_UPLOADS &&
    backgroundUploadQueue.length > 0
  ) {
    const job = backgroundUploadQueue.shift();
    if (!job) break;
    activeUploadCount++;
    void job().finally(() => {
      activeUploadCount = Math.max(0, activeUploadCount - 1);
      drainBackgroundUploadQueue();
    });
  }
}

/**
 * Queues a screenshot upload to ImgBB (`ibb.co`) asynchronously in a separate background queue
 * (max 2 concurrent uploads) so active Lighthouse tests and the audit worker pool are never blocked.
 */
export function enqueueBackgroundScreenshotUpload(
  url: string,
  screenType: ScreenType,
  dataUri: string
): Promise<{ imgbbUrl: string; directImageUrl?: string | null }> {
  return new Promise((resolve) => {
    backgroundUploadQueue.push(async () => {
      const strategy = screenType.toLowerCase() as 'mobile' | 'desktop';
      const MAX_UPLOAD_RETRIES = 2;

      for (let attempt = 0; attempt <= MAX_UPLOAD_RETRIES; attempt++) {
        try {
          const res = await fetch('/api/screenshots/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUri, url, strategy }),
          });
          if (!res.ok) {
            if (attempt < MAX_UPLOAD_RETRIES && res.status >= 500) {
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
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
          if (attempt < MAX_UPLOAD_RETRIES) {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            continue;
          }
          resolve({ imgbbUrl: 'Upload failed', directImageUrl: null });
          return;
        }
      }
    });
    drainBackgroundUploadQueue();
  });
}
