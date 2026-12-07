import { AuditMetrics, ScreenType } from './types';
import {
  buildUnifiedPageSpeedReportUrl,
  normalizeDeviceReportUrl,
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

function buildErrorResult(
  url: string,
  screenType: ScreenType,
  friendlyMsg: string,
  rateLimited?: boolean,
  quotaExhausted?: boolean
): DeviceAuditResult {
  return {
    success: false,
    screenType,
    metrics: buildErrorMetrics(url, screenType, friendlyMsg),
    errorMessage: friendlyMsg,
    rateLimited,
    quotaExhausted,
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

/**
 * Runs Mobile first and Desktop sequentially for a single Page URL.
 * This halves simultaneous server load per URL while emitting progressive per-device updates.
 */
export async function auditPageWithRetry(
  url: string,
  apiKey?: string,
  maxRetries: number = 2,
  delayMs: number = 3000,
  options?: PageAuditOptions
): Promise<PageAuditResult> {
  // 1. Run Mobile audit first
  const mobileRes = await auditDeviceWithRetry(url, 'Mobile', apiKey, maxRetries, delayMs);
  options?.onDeviceComplete?.('Mobile', mobileRes);

  // Fail fast if Google PageSpeed daily quota is exhausted or user cancelled
  if (mobileRes.quotaExhausted || options?.isCancelled?.()) {
    const cancelOrQuotaMsg = mobileRes.quotaExhausted
      ? mobileRes.errorMessage || 'Google PageSpeed unauthenticated daily quota reached.'
      : 'Audit cancelled';
    const desktopFallback = buildErrorResult(
      url,
      'Desktop',
      cancelOrQuotaMsg,
      mobileRes.rateLimited,
      mobileRes.quotaExhausted
    );
    return {
      success: mobileRes.success,
      pageName: mobileRes.pageName,
      reportUrl: buildUnifiedPageSpeedReportUrl(url),
      mobile: mobileRes.metrics,
      desktop: desktopFallback.metrics,
      errorMessage: mobileRes.errorMessage || desktopFallback.errorMessage,
      rateLimited: mobileRes.rateLimited,
      quotaExhausted: mobileRes.quotaExhausted,
    };
  }

  // Brief 1.5-second pause after Mobile completes before starting Desktop for the same URL
  await new Promise((r) => setTimeout(r, 1500));
  if (options?.isCancelled?.()) {
    const desktopCancelled = buildErrorResult(url, 'Desktop', 'Audit cancelled');
    return {
      success: mobileRes.success,
      pageName: mobileRes.pageName,
      reportUrl: buildUnifiedPageSpeedReportUrl(url),
      mobile: mobileRes.metrics,
      desktop: desktopCancelled.metrics,
      errorMessage: mobileRes.errorMessage || 'Audit cancelled',
      rateLimited: mobileRes.rateLimited,
      quotaExhausted: mobileRes.quotaExhausted,
    };
  }

  // 2. Run Desktop audit sequentially after Mobile finishes + 1.5s recovery pause
  const desktopRes = await auditDeviceWithRetry(url, 'Desktop', apiKey, maxRetries, delayMs);
  options?.onDeviceComplete?.('Desktop', desktopRes);

  const anySuccess = mobileRes.success || desktopRes.success;
  const resolvedPageName = mobileRes.pageName || desktopRes.pageName;
  const partialOrFullError = !anySuccess
    ? mobileRes.errorMessage || desktopRes.errorMessage || 'PageSpeed audit returned no data'
    : !mobileRes.success
    ? mobileRes.errorMessage
    : !desktopRes.success
    ? desktopRes.errorMessage
    : undefined;

  return {
    success: anySuccess,
    pageName: resolvedPageName,
    reportUrl: buildUnifiedPageSpeedReportUrl(url),
    mobile: mobileRes.metrics,
    desktop: desktopRes.metrics,
    errorMessage: partialOrFullError,
    rateLimited: Boolean(mobileRes.rateLimited || desktopRes.rateLimited),
    quotaExhausted: Boolean(mobileRes.quotaExhausted || desktopRes.quotaExhausted),
  };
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
      try {
        const strategy = screenType.toLowerCase() as 'mobile' | 'desktop';
        const res = await fetch('/api/screenshots/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUri, url, strategy }),
        });
        if (!res.ok) {
          resolve({ imgbbUrl: 'Upload failed', directImageUrl: null });
          return;
        }
        const data = await res.json();
        resolve({
          imgbbUrl: data.imgbbUrl || 'Upload failed',
          directImageUrl: data.directImageUrl || null,
        });
      } catch {
        resolve({ imgbbUrl: 'Upload failed', directImageUrl: null });
      }
    });
    drainBackgroundUploadQueue();
  });
}

/**
 * Audit a single device (Mobile or Desktop) with automatic retry on transient 429s & timeouts.
 */
export async function auditDeviceWithRetry(
  url: string,
  screenType: ScreenType,
  apiKey?: string,
  maxRetries: number = 2,
  delayMs: number = 3000
): Promise<DeviceAuditResult> {
  const strategy = screenType.toLowerCase() as 'mobile' | 'desktop';
  const TIMEOUT_MS = 180000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;

    try {
      timeoutId = setTimeout(() => {
        controller.abort('PageSpeed audit timed out after 180s');
      }, TIMEOUT_MS);

      const timestamp = Date.now();
      const cacheBuster = `${timestamp}_${Math.random().toString(36).slice(2, 6)}`;
      const res = await fetch(`/api/pagespeed?_t=${cacheBuster}&strategy=${strategy}`, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({
          url,
          strategy,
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
        return buildErrorResult(
          url,
          screenType,
          errorText || 'Google PageSpeed unauthenticated daily quota reached.',
          true,
          true
        );
      }

      if (isRateLimit && attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 1000);
        const backoff = delayMs * Math.pow(2, attempt) + jitter;
        console.warn(
          `[AuditEngine] 429 Rate Limit on ${url} (${screenType}). Waiting ${backoff}ms before retry ${attempt + 1}/${maxRetries}...`
        );
        await new Promise((r) => setTimeout(r, backoff));
        continue;
      }

      if (!res.ok || errorText) {
        return buildErrorResult(
          url,
          screenType,
          errorText || `HTTP ${res.status} failed`,
          isRateLimit,
          isQuotaExhausted
        );
      }

      const deviceData = strategy === 'mobile' ? data.mobile : data.desktop;
      const fallbackReportUrl = normalizeDeviceReportUrl(
        deviceData?.reportUrl || data.reportUrl,
        url,
        strategy
      );
      const mapped = mapDevicePayloadToMetrics(url, screenType, deviceData, fallbackReportUrl);

      if (!mapped.ok) {
        return buildErrorResult(url, screenType, mapped.metrics.errorMessage || `No ${screenType} data returned by API`);
      }

      const resolvedPageName = data.pageName || mapped.pageName;
      if (typeof data.reportId === 'string' && data.reportId) {
        saveSessionAnalysisReport({
          reportId: data.reportId,
          url: data.url || url,
          pageName: resolvedPageName || 'Web Page',
          analyzedAt: data.analyzedAt || new Date().toISOString(),
          formFactor: strategy,
          performance: mapped.metrics.performance,
          accessibility: mapped.metrics.accessibility,
          bestPractices: mapped.metrics.bestPractices,
          seo: mapped.metrics.seo,
          totalBlockingTime: mapped.metrics.totalBlockingTime,
          vitals: mapped.metrics.vitals,
          imgbbUrl: mapped.metrics.imgbbUrl,
          directImageUrl: mapped.metrics.directImageUrl || null,
          screenshotDataUri: mapped.metrics.screenshotDataUri || null,
          diagnostics: mapped.metrics.diagnostics,
        });
      }

      return {
        success: true,
        screenType,
        metrics: mapped.metrics,
        pageName: resolvedPageName,
      };
    } catch (err: unknown) {
      const isAbort = isAbortLikeError(err);
      if (isAbort && attempt < maxRetries) {
        const backoff = delayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 1000);
        console.warn(
          `[AuditEngine] Timeout on ${url} (${screenType}). Waiting ${backoff}ms before retry ${attempt + 1}/${maxRetries}...`
        );
        await new Promise((r) => setTimeout(r, backoff));
        continue;
      }

      const friendlyMsg = isAbort
        ? 'Timed out — click Re-run to retry'
        : err instanceof Error
        ? err.message
        : 'Audit failed';

      console.warn(`[AuditEngine] Final audit failure for ${url} (${screenType}): ${friendlyMsg}`);
      return buildErrorResult(url, screenType, friendlyMsg);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return buildErrorResult(url, screenType, 'Timed out — click Re-run to retry');
}
