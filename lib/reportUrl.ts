import { CoreWebVitals, PageAuditItem, ReportDiagnosticItem } from './types';

const COMMON_TLDS = new Set([
  'com', 'org', 'net', 'io', 'co', 'uk', 'in', 'us', 'ca', 'au', 'de', 'fr',
  'edu', 'gov', 'biz', 'info', 'me', 'dev', 'app', 'ai', 'tech', 'xyz',
  'agency', 'digital', 'solutions', 'online', 'store', 'shop', 'site', 'cloud',
  'tv', 'pro', 'nl', 'es', 'it', 'jp', 'br', 'sg', 'nz', 'za', 'ae',
]);

const SECOND_LEVEL_DOMAINS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);

export interface SessionCachedReport {
  reportId: string;
  url: string;
  pageName: string;
  analyzedAt: string;
  formFactor: 'mobile' | 'desktop';
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  totalBlockingTime: number | null;
  vitals?: CoreWebVitals;
  imgbbUrl?: string | null;
  directImageUrl?: string | null;
  screenshotDataUri?: string | null;
  diagnostics?: ReportDiagnosticItem[];
}

/**
 * Converts a target URL into a clean, lowercase, single-hyphen-separated slug
 * matching Google PageSpeed Insights:
 * - `https://www.girirajdigital.com/` -> `https-www-girirajdigital-com`
 * - `https://www.girirajdigital.com/services/web-application-development` -> `https-www-girirajdigital-com-services-web-application-development`
 */
export function encodeUrlSlug(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return 'page';

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const withoutTrailingSlashes = withProto.replace(/\/+$/, '');

  return (
    withoutTrailingSlashes
      .toLowerCase()
      .replace(/:\/\//g, '-')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '') || 'page'
  );
}

function splitSlugProtoAndTokens(slugInput: string): {
  proto: 'http' | 'https';
  hostTokens: string[];
  pathTokens: string[];
} | null {
  let slug = (slugInput || '').trim();
  if (!slug) return null;

  try {
    slug = decodeURIComponent(slug);
  } catch {
    // keep raw slug if percent decoding fails
  }

  const protoMatch = slug.match(/^(https?)-(.+)$/i);
  if (!protoMatch) return null;

  const proto = protoMatch[1].toLowerCase() === 'http' ? 'http' : 'https';
  const tokens = protoMatch[2].split('-').filter(Boolean);
  if (tokens.length < 2) return null;

  let tldIndex = -1;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i].toLowerCase();
    if (
      SECOND_LEVEL_DOMAINS.has(tok) &&
      i + 1 < tokens.length &&
      COMMON_TLDS.has(tokens[i + 1].toLowerCase())
    ) {
      tldIndex = i + 1;
      break;
    }
    if (COMMON_TLDS.has(tok)) {
      tldIndex = i;
      break;
    }
  }

  if (tldIndex === -1) {
    // Fallback: treat all tokens as hostname segments if no known TLD matched
    return { proto, hostTokens: tokens, pathTokens: [] };
  }

  return {
    proto,
    hostTokens: tokens.slice(0, tldIndex + 1),
    pathTokens: tokens.slice(tldIndex + 1),
  };
}

/**
 * Reconstructs the target URL from a PageSpeed slug by restoring `https://` / `http://`,
 * domain dots `.`, and path slashes `/`.
 */
export function decodeUrlSlug(slugInput: string): string | null {
  const trimmed = (slugInput || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const parsed = splitSlugProtoAndTokens(trimmed);
  if (!parsed) return null;

  const host = parsed.hostTokens.join('.');
  if (parsed.pathTokens.length === 0) {
    return `${parsed.proto}://${host}`;
  }
  return `${parsed.proto}://${host}/${parsed.pathTokens.join('/')}`;
}

/**
 * Builds candidate target URLs for multi-segment slugs that may contain hyphenated path slugs
 * (e.g. `/services/web-application-development` vs `/services/web/application/development`).
 */
export function buildSlugCandidateUrls(slugInput: string): string[] {
  const parsed = splitSlugProtoAndTokens(slugInput);
  if (!parsed) return [];

  const host = parsed.hostTokens.join('.');
  const base = `${parsed.proto}://${host}`;
  const pathTokens = parsed.pathTokens;

  if (pathTokens.length === 0) {
    return [`${base}/`];
  }
  if (pathTokens.length === 1) {
    return [`${base}/${pathTokens[0]}/`, `${base}/${pathTokens[0]}`];
  }

  const candidates = new Set<string>();
  // 1. Single hyphenated page slug (e.g. /ecommerce-solution/)
  candidates.add(`${base}/${pathTokens.join('-')}/`);
  // 2. First segment directory + hyphenated page slug (e.g. /services/web-application-development/)
  candidates.add(`${base}/${pathTokens[0]}/${pathTokens.slice(1).join('-')}/`);
  // 3. All slash-separated segments (e.g. /services/web/application/development)
  candidates.add(`${base}/${pathTokens.join('/')}`);
  // 4. First two segments as directories + hyphenated slug
  if (pathTokens.length >= 3) {
    candidates.add(
      `${base}/${pathTokens[0]}/${pathTokens[1]}/${pathTokens.slice(2).join('-')}/`
    );
  }
  return Array.from(candidates);
}

/**
 * Generates a 22-character lowercase alphanumeric report ID (`[a-z0-9]{22}`),
 * matching Google PageSpeed Insights ID format (e.g. `u01mvooh9xffpgfyth9yf6`).
 */
export function generateReportId(): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const tsPrefix = Date.now().toString(36).padStart(8, '0').slice(0, 8);
  let out = tsPrefix;

  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(22 - out.length);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      out += alphabet[bytes[i] % 36];
    }
    return out;
  }

  while (out.length < 22) {
    out += alphabet[Math.floor(Math.random() * 36)];
  }
  return out.slice(0, 22);
}

/**
 * Builds the Google PageSpeed Insights external report URL for a page.
 */
export function buildUnifiedPageSpeedReportUrl(pageUrl: string): string {
  return `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(pageUrl)}`;
}

/**
 * Builds the Google PageSpeed Insights external report URL with `form_factor`.
 */
export function buildDevicePageSpeedReportUrl(
  pageUrl: string,
  strategy: 'mobile' | 'desktop'
): string {
  return `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(pageUrl)}&form_factor=${strategy}`;
}

/**
 * Builds the stateless analysis URL matching Google PageSpeed Insights:
 * `<origin>/analysis/<slug>/<22-char-id>?form_factor=<mobile|desktop>`
 */
export function buildAnalysisReportUrl(
  pageUrl: string,
  reportId: string,
  strategy: 'mobile' | 'desktop',
  origin?: string | null
): string {
  const slug = encodeUrlSlug(pageUrl);
  const browserOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const cleanOrigin = (origin ?? browserOrigin).replace(/\/+$/, '');
  const basePath = `/analysis/${slug}/${encodeURIComponent(reportId)}?form_factor=${strategy}`;
  return cleanOrigin ? `${cleanOrigin}${basePath}` : basePath;
}

/**
 * Checks whether a report URL points to the app's internal `/analysis/...` route
 * (relative `/analysis/...` or any non-pagespeed.web.dev host serving `/analysis/...`).
 */
export function isInternalReportUrl(reportUrl: string | null | undefined): boolean {
  const raw = (reportUrl || '').trim();
  if (!raw) return false;
  if (raw.startsWith('/analysis/')) return true;
  try {
    const parsed = new URL(raw);
    return (
      parsed.hostname !== 'pagespeed.web.dev' &&
      parsed.pathname.startsWith('/analysis/')
    );
  } catch {
    return false;
  }
}

/**
 * Resolves a relative `/analysis/...` URL to an absolute URL using `explicitOrigin` or `window.location.origin`.
 */
export function toAbsoluteReportUrl(
  reportUrl: string,
  explicitOrigin?: string | null
): string {
  const raw = (reportUrl || '').trim();
  if (!raw) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;

  const cleanOrigin =
    (explicitOrigin || '').replace(/\/+$/, '') ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '');

  if (!cleanOrigin) return raw;
  return raw.startsWith('/') ? `${cleanOrigin}${raw}` : `${cleanOrigin}/${raw}`;
}

/**
 * Strips `form_factor` from a PageSpeed Insights URL so it can serve as a
 * unified `analysisBaseUrl` (e.g. `https://pagespeed.web.dev/analysis/<slug>/<id>`).
 * Returns null if the input is not a valid `pagespeed.web.dev` URL.
 */
export function stripFormFactor(reportUrl: string | null | undefined): string | null {
  const raw = (reportUrl || '').trim();
  if (!raw || isInternalReportUrl(raw)) return null;

  try {
    const parsed = new URL(raw);
    if (parsed.hostname !== 'pagespeed.web.dev') return null;
    parsed.searchParams.delete('form_factor');
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical unified `analysisBaseUrl` for a tested page,
 * preferring an `/analysis/<slug>/<id>` URL if present, and never returning
 * localhost or internal `/analysis/...` URLs.
 */
export function resolveAnalysisBaseUrl(
  candidates: Array<string | null | undefined>,
  fallbackPageUrl: string
): string {
  let firstValid: string | null = null;
  for (const candidate of candidates) {
    const clean = stripFormFactor(candidate);
    if (!clean) continue;
    if (/\/analysis\/[^/]+\/[a-z0-9]+/i.test(clean)) {
      return clean;
    }
    if (!firstValid) firstValid = clean;
  }
  return firstValid || buildUnifiedPageSpeedReportUrl(fallbackPageUrl);
}

/**
 * Ensures a report URL points to the official Google PageSpeed Insights URL
 * (`https://pagespeed.web.dev/...`) targeting the requested `form_factor` (`mobile` or `desktop`).
 * Any legacy internal `/analysis/...` or `localhost` URL is replaced with the official PageSpeed URL.
 */
export function normalizeDeviceReportUrl(
  reportUrl: string | null | undefined,
  fallbackPageUrl: string,
  strategy: 'mobile' | 'desktop'
): string {
  const base = stripFormFactor(reportUrl) || buildUnifiedPageSpeedReportUrl(fallbackPageUrl);
  try {
    const parsed = new URL(base);
    parsed.searchParams.set('form_factor', strategy);
    return parsed.toString();
  } catch {
    return buildDevicePageSpeedReportUrl(fallbackPageUrl, strategy);
  }
}

/**
 * Resolves the device-specific report URL for a Mobile or Desktop row
 * from the item's single unified `analysisBaseUrl` (or `reportUrl`).
 */
export function getItemDeviceReportUrl(
  item: Pick<PageAuditItem, 'pageUrl' | 'mobile' | 'desktop'> & {
    analysisBaseUrl?: string;
    reportUrl?: string;
  },
  strategy: 'mobile' | 'desktop'
): string {
  const baseUrl = resolveAnalysisBaseUrl(
    [
      item.analysisBaseUrl,
      item.reportUrl,
      item.mobile?.reportUrl,
      item.desktop?.reportUrl,
    ],
    item.pageUrl
  );
  return normalizeDeviceReportUrl(baseUrl, item.pageUrl, strategy);
}

/**
 * Resolves an absolute Google PageSpeed Insights report URL for Excel, Google Sheets, and Copy Link actions.
 * Never returns localhost or internal URLs.
 */
export function getItemAbsoluteReportUrl(
  item: Pick<PageAuditItem, 'pageUrl' | 'mobile' | 'desktop'> & {
    analysisBaseUrl?: string;
    reportUrl?: string;
  },
  strategy: 'mobile' | 'desktop',
  _explicitOrigin?: string | null
): string {
  return getItemDeviceReportUrl(item, strategy);
}

const SESSION_INDEX_KEY = 'gd_session_report_keys_v1';
const MAX_LOCAL_REPORT_KEYS = 20;

/**
 * Saves a report in `sessionStorage` under `${reportId}_${formFactor}` (and mirrors to
 * `localStorage` without oversized base64 payloads) for 0ms opens from the dashboard.
 */
export function saveSessionAnalysisReport(report: SessionCachedReport): void {
  if (typeof window === 'undefined' || !report.reportId) return;
  const key = `${report.reportId}_${report.formFactor}`;

  try {
    window.sessionStorage.setItem(key, JSON.stringify(report));
  } catch {
    // ignore quota errors
  }

  try {
    const hasRemoteImg =
      (report.directImageUrl && report.directImageUrl.startsWith('http')) ||
      (report.imgbbUrl && report.imgbbUrl.startsWith('http'));
    const compact: SessionCachedReport = hasRemoteImg
      ? { ...report, screenshotDataUri: null }
      : report;

    const rawIdx = window.localStorage.getItem(SESSION_INDEX_KEY);
    const keys: string[] = rawIdx ? JSON.parse(rawIdx) : [];
    const nextKeys = keys.filter((k) => k !== key);
    nextKeys.push(key);
    while (nextKeys.length > MAX_LOCAL_REPORT_KEYS) {
      const oldest = nextKeys.shift();
      if (oldest) window.localStorage.removeItem(oldest);
    }
    window.localStorage.setItem(SESSION_INDEX_KEY, JSON.stringify(nextKeys));
    window.localStorage.setItem(key, JSON.stringify(compact));
  } catch {
    // ignore quota errors
  }
}

/**
 * Reads a cached report from `sessionStorage` (or `localStorage` for new-tab opens)
 * keyed by `${reportId}_${formFactor}`.
 */
export function getSessionAnalysisReport(
  reportId: string,
  formFactor: 'mobile' | 'desktop'
): SessionCachedReport | null {
  if (typeof window === 'undefined' || !reportId) return null;
  const key = `${reportId}_${formFactor}`;

  for (const storage of [window.sessionStorage, window.localStorage]) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as SessionCachedReport;
      if (parsed && parsed.reportId === reportId) {
        return parsed;
      }
    } catch {
      // ignore storage/parse errors
    }
  }
  return null;
}
