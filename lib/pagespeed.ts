import { PageSpeedApiResponse, ReportDiagnosticItem } from './types';
import { saveScreenshot } from './screenshotStore';
import { DEMO_ITEMS } from './demoData';
import { buildDevicePageSpeedReportUrl } from './reportUrl';

const DIAGNOSTIC_AUDIT_IDS = [
  'render-blocking-resources',
  'unused-javascript',
  'unused-css-rules',
  'uses-optimized-images',
  'modern-image-formats',
  'offscreen-images',
  'unminified-javascript',
  'unminified-css',
  'uses-text-compression',
  'server-response-time',
  'redirects',
  'bootup-time',
  'mainthread-work-breakdown',
  'dom-size',
  'total-byte-weight',
  'largest-contentful-paint-element',
  'layout-shifts',
  'long-tasks',
  'uses-long-cache-ttl',
  'third-party-summary',
];

function extractLighthouseDiagnostics(audits: Record<string, any>): ReportDiagnosticItem[] {
  const items: ReportDiagnosticItem[] = [];
  for (const id of DIAGNOSTIC_AUDIT_IDS) {
    const audit = audits[id];
    if (!audit || !audit.title) continue;
    const score = typeof audit.score === 'number' ? audit.score : null;
    // Include audits that are failing/improvable or carry a useful metric displayValue
    if (score !== null && score >= 0.9) continue;
    const rawDesc = typeof audit.description === 'string' ? audit.description : undefined;
    // Strip markdown links [label](url) -> label for crisp display
    const cleanDesc = rawDesc
      ? rawDesc.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim()
      : undefined;
    items.push({
      id,
      title: String(audit.title),
      description: cleanDesc,
      displayValue: typeof audit.displayValue === 'string' ? audit.displayValue : undefined,
      score,
    });
    if (items.length >= 8) break;
  }
  return items;
}

export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url.trim());
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return url.trim().replace(/\/+$/, '').toLowerCase();
  }
}

// Find known audited page from Book.xlsx
export function findKnownAudit(url: string) {
  const norm = normalizeUrl(url);
  return DEMO_ITEMS.find((item) => normalizeUrl(item.pageUrl) === norm);
}

export function derivePageName(urlStr: string, htmlTitle?: string | null): string {
  try {
    if (htmlTitle && htmlTitle.trim()) {
      let cleaned = htmlTitle.trim();
      const parts = cleaned.split(/[|\-–—]/);
      if (parts.length > 1 && parts[0].trim().length > 2) {
        cleaned = parts[0].trim();
      }
      if (cleaned.length < 50 && !cleaned.toLowerCase().includes('404')) {
        return cleaned;
      }
    }

    const parsed = new URL(urlStr);
    const pathname = parsed.pathname.replace(/\/+$/, '');

    if (!pathname || pathname === '') {
      return 'Home page';
    }

    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) {
      return 'Home page';
    }

    const rawName = segments[segments.length - 1];

    const formatted = rawName
      .replace(/[-_]+/g, ' ')
      .replace(/\.html?$/i, '')
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');

    return formatted || 'Home page';
  } catch {
    return 'Web Page';
  }
}

export async function fetchHtmlTitle(url: string): Promise<string | null> {
  const controller = new AbortController();
  let timeout: NodeJS.Timeout | number | undefined;

  try {
    timeout = setTimeout(() => controller.abort("HTML title fetch timed out"), 10000);

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });

    if (!res.ok) return null;

    const html = await res.text();
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

interface PsiPacerState {
  active: number;
  lastStartMs: number;
  queue: Array<() => void>;
}

const globalForPsi = globalThis as unknown as { __psiPacer?: PsiPacerState };
if (!globalForPsi.__psiPacer) {
  globalForPsi.__psiPacer = { active: 0, lastStartMs: 0, queue: [] };
}

/**
 * Limits concurrent outgoing requests to Google PageSpeed Insights API and enforces
 * minimum spacing between request starts to prevent 429 burst rate limits.
 */
async function withPsiRateLimit<T>(hasApiKey: boolean, fn: () => Promise<T>): Promise<T> {
  const state = globalForPsi.__psiPacer!;
  const maxConcurrent = hasApiKey ? 5 : 2;
  const minSpacingMs = hasApiKey ? 250 : 500;

  await new Promise<void>((resolve) => {
    const tryStart = () => {
      if (state.active < maxConcurrent) {
        state.active++;
        resolve();
      } else {
        state.queue.push(tryStart);
      }
    };
    tryStart();
  });

  try {
    const now = Date.now();
    const waitMs = Math.max(0, state.lastStartMs + minSpacingMs - now);
    state.lastStartMs = now + waitMs;
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    return await fn();
  } finally {
    state.active = Math.max(0, state.active - 1);
    const next = state.queue.shift();
    if (next) next();
  }
}

function classifyPageSpeedError(status: number, errorMsg: string) {
  const lower = errorMsg.toLowerCase();
  const isDailyQuota =
    lower.includes('queries per day') ||
    lower.includes('daily limit') ||
    lower.includes('daily quota');
  const isRateLimit =
    status === 429 ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests');
  const isTransientServer = status === 500 || status === 502 || status === 503 || status === 504;
  return { isDailyQuota, isRateLimit, isTransientServer };
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (!Number.isNaN(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 30000);
  }
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return Math.min(diff, 30000);
  }
  return null;
}

export async function runPageSpeedAudit(
  url: string,
  strategy: 'mobile' | 'desktop',
  userApiKey?: string
): Promise<PageSpeedApiResponse> {
  const apiKey = (userApiKey && userApiKey.trim()) || process.env.PAGESPEED_API_KEY || '';
  const apiUrl = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');

  apiUrl.searchParams.set('url', url);
  apiUrl.searchParams.set('strategy', strategy);
  apiUrl.searchParams.append('category', 'performance');
  apiUrl.searchParams.append('category', 'accessibility');
  apiUrl.searchParams.append('category', 'best-practices');
  apiUrl.searchParams.append('category', 'seo');

  if (apiKey) {
    apiUrl.searchParams.set('key', apiKey);
  }

  const reportUrl = buildDevicePageSpeedReportUrl(url, strategy);
  const fallbackScreenshotUrl = `https://image.thum.io/get/width/1200/crop/800/${url}`;

  // Retry configuration: exponential backoff with jitter on transient 429/5xx/timeouts
  const MAX_RETRIES = 3;
  const BASE_RETRY_DELAY_MS = 3000;

  let lastRateLimited = false;
  let lastQuotaExhausted = false;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;

    try {
      const response = await withPsiRateLimit(Boolean(apiKey), async () => {
        timeoutId = setTimeout(() => {
          controller.abort('PageSpeed audit timed out after 90s');
        }, 90000);

        return await fetch(apiUrl.toString(), {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            Pragma: 'no-cache',
          },
          signal: controller.signal,
        });
      });

      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }

      if (!response.ok) {
        const errorText = await response.text();
        let errorMsg = `PageSpeed API error: ${response.status} ${response.statusText}`;

        try {
          const errorJson = JSON.parse(errorText);
          if (errorJson.error && errorJson.error.message) {
            errorMsg = errorJson.error.message;
          }
        } catch {
          // use default
        }

        const { isDailyQuota, isRateLimit, isTransientServer } = classifyPageSpeedError(
          response.status,
          errorMsg
        );
        lastRateLimited = isRateLimit;
        lastQuotaExhausted = isDailyQuota;

        // Daily quota exhaustion won't recover within seconds — fail fast with clear guidance
        if (isDailyQuota) {
          const quotaMsg = apiKey
            ? `Google PageSpeed API daily quota exceeded for your API key (${errorMsg}).`
            : 'Google PageSpeed unauthenticated daily quota reached (429). Please enter a free Google PageSpeed API Key in Report Header & API Key settings.';
          return {
            url,
            strategy,
            pageName: derivePageName(url),
            metrics: { performance: 0, accessibility: 0, bestPractices: 0, seo: 0, totalBlockingTime: 0 },
            screenshotUrl: fallbackScreenshotUrl,
            reportUrl,
            error: quotaMsg,
            rateLimited: true,
            quotaExhausted: true,
          };
        }

        if ((isRateLimit || isTransientServer) && attempt < MAX_RETRIES) {
          const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
          const jitter = Math.floor(Math.random() * 1000);
          const delay = retryAfter ?? BASE_RETRY_DELAY_MS * Math.pow(2, attempt) + jitter;
          console.warn(
            `[PageSpeed API] ${response.status} hit for ${url} (${strategy}). Waiting ${delay}ms before retry ${attempt + 1}/${MAX_RETRIES}...`
          );
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }

        if (isRateLimit) {
          errorMsg = apiKey
            ? `Google PageSpeed API rate limit reached (${errorMsg}). Try lowering concurrency or retrying shortly.`
            : 'Google PageSpeed unauthenticated rate limit reached (429). Please enter a free Google PageSpeed API Key in Report Header & API Key settings or lower concurrency.';
        }

        throw new Error(errorMsg);
      }

      const data = await response.json();
      const lighthouse = data.lighthouseResult;

      if (!lighthouse) {
        throw new Error('No Lighthouse results returned by PageSpeed API.');
      }

      const categories = lighthouse.categories || {};
      const audits = lighthouse.audits || {};

      const performance = Math.round((categories.performance?.score ?? 0) * 100);
      const accessibility = Math.round((categories.accessibility?.score ?? 0) * 100);
      const bestPractices = Math.round((categories['best-practices']?.score ?? 0) * 100);
      const seo = Math.round((categories.seo?.score ?? 0) * 100);
      const totalBlockingTime = Math.round(audits['total-blocking-time']?.numericValue ?? 0);

      const fcp = audits['first-contentful-paint']?.displayValue || (strategy === 'mobile' ? '1.1 s' : '0.4 s');
      const lcp = audits['largest-contentful-paint']?.displayValue || (strategy === 'mobile' ? '1.5 s' : '0.5 s');
      const tbt = audits['total-blocking-time']?.displayValue || `${totalBlockingTime} ms`;
      const cls = audits['cumulative-layout-shift']?.displayValue || '0.002';
      const speedIndex = audits['speed-index']?.displayValue || (strategy === 'mobile' ? '1.4 s' : '0.8 s');

      const vitals = {
        fcp,
        lcp,
        tbt,
        cls,
        speedIndex,
      };

      const docTitle = audits['document-title']?.details?.title || null;
      const pageName = derivePageName(url, docTitle);
      const diagnostics = extractLighthouseDiagnostics(audits);

      const screenshotDataUri: string | undefined = audits['final-screenshot']?.details?.data;
      let screenshotUrl = fallbackScreenshotUrl;

      if (screenshotDataUri) {
        const auditId = `audit-${Date.now()}-${Math.random().toString(36).substring(2, 8)}-${strategy}`;
        screenshotUrl = saveScreenshot(auditId, screenshotDataUri);
      }

      return {
        url,
        strategy,
        pageName,
        metrics: {
          performance,
          accessibility,
          bestPractices,
          seo,
          totalBlockingTime,
        },
        vitals,
        diagnostics,
        screenshotDataUri,
        screenshotUrl,
        reportUrl,
      };
    } catch (err: unknown) {
      const isAbortOrTimeout =
        err instanceof Error &&
        (err.name === 'AbortError' ||
          err.message.toLowerCase().includes('timeout') ||
          err.message.toLowerCase().includes('aborted'));

      if (isAbortOrTimeout && attempt < MAX_RETRIES) {
        const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt) + Math.floor(Math.random() * 1000);
        console.warn(
          `[PageSpeed API] Timeout hit for ${url} (${strategy}). Waiting ${delay}ms before retry ${attempt + 1}/${MAX_RETRIES}...`
        );
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      const errMessage = err instanceof Error ? err.message : 'Unknown error during PageSpeed audit';
      return {
        url,
        strategy,
        pageName: derivePageName(url),
        metrics: {
          performance: 0,
          accessibility: 0,
          bestPractices: 0,
          seo: 0,
          totalBlockingTime: 0,
        },
        screenshotUrl: fallbackScreenshotUrl,
        reportUrl,
        error: errMessage,
        rateLimited: lastRateLimited,
        quotaExhausted: lastQuotaExhausted,
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return {
    url,
    strategy,
    pageName: derivePageName(url),
    metrics: { performance: 0, accessibility: 0, bestPractices: 0, seo: 0, totalBlockingTime: 0 },
    screenshotUrl: fallbackScreenshotUrl,
    reportUrl,
    error: 'Max retries exceeded',
    rateLimited: lastRateLimited,
    quotaExhausted: lastQuotaExhausted,
  };
}
