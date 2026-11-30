import { AuditMetrics, ScreenType } from './types';
import {
  buildUnifiedPageSpeedReportUrl,
  buildDevicePageSpeedReportUrl,
  normalizeDeviceReportUrl,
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

function buildPageErrorResult(
  url: string,
  friendlyMsg: string,
  rateLimited?: boolean,
  quotaExhausted?: boolean
): PageAuditResult {
  const reportUrl = buildUnifiedPageSpeedReportUrl(url);
  return {
    success: false,
    reportUrl,
    mobile: buildErrorMetrics(url, 'Mobile', friendlyMsg, buildDevicePageSpeedReportUrl(url, 'mobile')),
    desktop: buildErrorMetrics(url, 'Desktop', friendlyMsg, buildDevicePageSpeedReportUrl(url, 'desktop')),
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
      screenshotUrl: imgbbUrl,
      imgbbUrl,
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

/**
 * Runs ONE unified PageSpeed audit for a single Page URL covering both Mobile and Desktop together.
 * Handles retries on transient 429s and timeouts while failing fast on daily quota exhaustion.
 */
export async function auditPageWithRetry(
  url: string,
  apiKey?: string,
  maxRetries: number = 2,
  delayMs: number = 3000
): Promise<PageAuditResult> {
  const TIMEOUT_MS = 180000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;

    try {
      timeoutId = setTimeout(() => {
        controller.abort('PageSpeed audit timed out after 180s');
      }, TIMEOUT_MS);

      const timestamp = Date.now();
      const res = await fetch(`/api/pagespeed?_t=${timestamp}&strategy=both`, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({ url, strategy: 'both', apiKey, timestamp, useCachedReference: false }),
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
        return buildPageErrorResult(
          url,
          errorText || 'Google PageSpeed unauthenticated daily quota reached.',
          true,
          true
        );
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
        return buildPageErrorResult(
          url,
          errorText || `HTTP ${res.status} failed`,
          isRateLimit,
          isQuotaExhausted
        );
      }

      const baseReportUrl =
        data.reportUrl || buildUnifiedPageSpeedReportUrl(url);

      const mobileMapped = mapDevicePayloadToMetrics(
        url,
        'Mobile',
        data.mobile,
        baseReportUrl,
        data.mobileError || data.warning
      );
      const desktopMapped = mapDevicePayloadToMetrics(
        url,
        'Desktop',
        data.desktop,
        baseReportUrl,
        data.desktopError || data.warning
      );

      const anySuccess = mobileMapped.ok || desktopMapped.ok;
      const partialOrFullError = !anySuccess
        ? data.mobileError || data.desktopError || data.warning || 'PageSpeed audit returned no data'
        : !mobileMapped.ok
        ? data.mobileError || data.warning
        : !desktopMapped.ok
        ? data.desktopError || data.warning
        : undefined;

      return {
        success: anySuccess,
        pageName: data.pageName || mobileMapped.pageName || desktopMapped.pageName,
        reportUrl: baseReportUrl,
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

      console.warn(`[AuditEngine] Final unified audit failure for ${url}: ${friendlyMsg}`);
      return buildPageErrorResult(url, friendlyMsg);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return buildPageErrorResult(url, 'Timed out — click Re-run to retry');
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
      const res = await fetch(`/api/pagespeed?_t=${timestamp}&strategy=${strategy}`, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
        body: JSON.stringify({ url, strategy, apiKey, timestamp, useCachedReference: false }),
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

      return {
        success: true,
        screenType,
        metrics: mapped.metrics,
        pageName: data.pageName || mapped.pageName,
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
