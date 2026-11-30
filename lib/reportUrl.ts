import { PageAuditItem } from './types';

/**
 * Builds the single unified Google PageSpeed Insights report URL for a page
 * (without `&form_factor=...`), useful as a page-level fallback.
 */
export function buildUnifiedPageSpeedReportUrl(pageUrl: string): string {
  return `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(pageUrl)}`;
}

/**
 * Builds the Google PageSpeed Insights report URL pointing directly to the
 * requested device tab (`&form_factor=mobile` or `&form_factor=desktop`).
 */
export function buildDevicePageSpeedReportUrl(
  pageUrl: string,
  strategy: 'mobile' | 'desktop'
): string {
  return `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(pageUrl)}&form_factor=${strategy}`;
}

/**
 * Ensures a PageSpeed report URL includes the matching `form_factor` query parameter
 * (`mobile` or `desktop`) so clicking it opens directly into that device tab.
 */
export function normalizeDeviceReportUrl(
  reportUrl: string | null | undefined,
  fallbackPageUrl: string,
  strategy: 'mobile' | 'desktop'
): string {
  const raw = (reportUrl || '').trim();
  if (!raw) {
    return buildDevicePageSpeedReportUrl(fallbackPageUrl, strategy);
  }

  try {
    const parsed = new URL(raw);
    parsed.searchParams.set('form_factor', strategy);
    return parsed.toString();
  } catch {
    const withoutFf = raw
      .replace(/([?&])form_factor=(mobile|desktop)(&|$)/gi, (_, sep: string, _ff: string, tail: string) =>
        tail === '&' ? sep : ''
      )
      .replace(/[?&]+$/, '');
    if (!withoutFf) {
      return buildDevicePageSpeedReportUrl(fallbackPageUrl, strategy);
    }
    return `${withoutFf}${withoutFf.includes('?') ? '&' : '?'}form_factor=${strategy}`;
  }
}

/**
 * Resolves the device-specific PageSpeed report URL for a Mobile or Desktop row.
 */
export function getItemDeviceReportUrl(
  item: Pick<PageAuditItem, 'pageUrl' | 'mobile' | 'desktop'> & { reportUrl?: string },
  strategy: 'mobile' | 'desktop'
): string {
  const deviceUrl = strategy === 'mobile' ? item.mobile?.reportUrl : item.desktop?.reportUrl;
  const candidate = deviceUrl || item.reportUrl;
  return normalizeDeviceReportUrl(candidate, item.pageUrl, strategy);
}
