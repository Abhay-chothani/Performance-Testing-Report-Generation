import { PageAuditItem, ReportMetadata } from './types';
import { getItemAbsoluteReportUrl } from './reportUrl';
import { resolveDisplayPageName } from './pageName';

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeTsvCell(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .trim();
}

function renderSafeHtmlLink(rawUrl: string | null | undefined, label?: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    const safeHref = escapeHtml(trimmed);
    const safeLabel = escapeHtml(label ?? trimmed);
    return `<a href="${safeHref}">${safeLabel}</a>`;
  }
  return escapeHtml(label ?? trimmed);
}

function getScoreInlineStyle(score: number | null): string {
  if (score === null || score === undefined) return '';
  if (score >= 90) return 'background-color: #38761D; color: #FFFFFF; font-weight: bold; text-align: center;';
  if (score >= 50) return 'background-color: #FFFF00; color: #000000; font-weight: bold; text-align: center;';
  return 'background-color: #FF0000; color: #FFFFFF; font-weight: bold; text-align: center;';
}

function sanitizeScreenshotLink(rawUrl: string | null | undefined, isDone: boolean): string {
  if (!isDone || !rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === 'Upload failed') return trimmed;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(trimmed)) return '';
  if (!trimmed.startsWith('http')) return '';
  return trimmed;
}

export async function copyForGoogleSheets(
  items: PageAuditItem[],
  metadata: ReportMetadata
): Promise<boolean> {
  const headerBg = 'background-color: #B7E1CD; font-weight: bold; border: 1px solid #000000; padding: 6px 10px;';
  const metaBg = 'background-color: #B7E1CD; border: 1px solid #000000; padding: 4px 8px;';
  const cellBorder = 'border: 1px solid #000000; padding: 4px 8px;';
  const createdDate = metadata.createdDate || new Date().toISOString().split('T')[0];

  // Build HTML table for rich clipboard copy
  let html = `<table style="border-collapse: collapse; font-family: Calibri, Arial, sans-serif; font-size: 11pt;">`;

  // Metadata block
  html += `
    <tr><td style="${headerBg}">Site Name</td><td style="${metaBg}">${escapeHtml(metadata.siteName)}</td></tr>
    <tr><td style="${headerBg}">Site URL</td><td style="${metaBg}">${renderSafeHtmlLink(metadata.siteUrl)}</td></tr>
    <tr><td style="${headerBg}">Environment</td><td style="${metaBg}">${escapeHtml(metadata.environment || 'Live')}</td></tr>
    <tr><td style="${headerBg}">Created By</td><td style="${metaBg}">${escapeHtml(metadata.createdBy)}</td></tr>
    <tr><td style="${headerBg}">Created Date</td><td style="${metaBg}">${escapeHtml(createdDate)}</td></tr>
    <tr><td colspan="12" style="height: 18px;"></td></tr>
  `;

  // Headers
  html += `
    <tr>
      <th style="${headerBg}">Sr. No.</th>
      <th style="${headerBg}">Page Name</th>
      <th style="${headerBg}">Page URL</th>
      <th style="${headerBg}">Screen Type</th>
      <th style="${headerBg}">Performance</th>
      <th style="${headerBg}">Accessibility</th>
      <th style="${headerBg}">Best Practices</th>
      <th style="${headerBg}">SEO</th>
      <th style="${headerBg}">Total Blocking Time (ms)</th>
      <th style="${headerBg}">Links</th>
      <th style="${headerBg}">Link for Detail Description</th>
      <th style="${headerBg}">Comment</th>
    </tr>
  `;

  // Data rows
  items.forEach((item) => {
    const isMobileDone = (item.status === 'completed' || item.mobile.status === 'completed') && item.mobile.performance !== null;
    const isDesktopDone = (item.status === 'completed' || item.desktop.status === 'completed') && item.desktop.performance !== null;
    const mImgbb = sanitizeScreenshotLink(item.mobile.imgbbUrl || item.mobile.screenshotUrl, isMobileDone);
    const dImgbb = sanitizeScreenshotLink(item.desktop.imgbbUrl || item.desktop.screenshotUrl, isDesktopDone);
    const mReport = isMobileDone ? getItemAbsoluteReportUrl(item, 'mobile') : '';
    const dReport = isDesktopDone ? getItemAbsoluteReportUrl(item, 'desktop') : '';
    const displayPageName = resolveDisplayPageName(item.pageName, item.pageUrl);

    // Mobile row
    html += `
      <tr>
        <td style="${cellBorder} text-align: center;">${escapeHtml(item.srNoMobile)}</td>
        <td rowspan="2" style="${cellBorder} vertical-align: middle;">${escapeHtml(displayPageName)}</td>
        <td rowspan="2" style="${cellBorder} vertical-align: middle;">${renderSafeHtmlLink(item.pageUrl)}</td>
        <td style="${cellBorder} text-align: center;">Mobile</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.mobile.performance)}">${escapeHtml(item.mobile.performance)}</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.mobile.accessibility)}">${escapeHtml(item.mobile.accessibility)}</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.mobile.bestPractices)}">${escapeHtml(item.mobile.bestPractices)}</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.mobile.seo)}">${escapeHtml(item.mobile.seo)}</td>
        <td style="${cellBorder} text-align: right;">${escapeHtml(item.mobile.totalBlockingTime)}</td>
        <td style="${cellBorder}">${renderSafeHtmlLink(mImgbb)}</td>
        <td style="${cellBorder}">${renderSafeHtmlLink(mReport)}</td>
        <td style="${cellBorder}">${escapeHtml(item.mobile.comment)}</td>
      </tr>
      <tr>
        <td style="${cellBorder} text-align: center;">${escapeHtml(item.srNoDesktop)}</td>
        <td style="${cellBorder} text-align: center;">Desktop</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.desktop.performance)}">${escapeHtml(item.desktop.performance)}</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.desktop.accessibility)}">${escapeHtml(item.desktop.accessibility)}</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.desktop.bestPractices)}">${escapeHtml(item.desktop.bestPractices)}</td>
        <td style="${cellBorder} ${getScoreInlineStyle(item.desktop.seo)}">${escapeHtml(item.desktop.seo)}</td>
        <td style="${cellBorder} text-align: right;">${escapeHtml(item.desktop.totalBlockingTime)}</td>
        <td style="${cellBorder}">${renderSafeHtmlLink(dImgbb)}</td>
        <td style="${cellBorder}">${renderSafeHtmlLink(dReport)}</td>
        <td style="${cellBorder}">${escapeHtml(item.desktop.comment)}</td>
      </tr>
    `;
  });

  html += `</table>`;

  // Build TSV plain text
  const tsvLines: string[] = [
    `Site Name\t${escapeTsvCell(metadata.siteName)}`,
    `Site URL\t${escapeTsvCell(metadata.siteUrl)}`,
    `Environment\t${escapeTsvCell(metadata.environment || 'Live')}`,
    `Created By\t${escapeTsvCell(metadata.createdBy)}`,
    `Created Date\t${escapeTsvCell(createdDate)}`,
    '',
    [
      'Sr. No.',
      'Page Name',
      'Page URL',
      'Screen Type',
      'Performance',
      'Accessibility',
      'Best Practices',
      'SEO',
      'Total Blocking Time (ms)',
      'Links',
      'Link for Detail Description',
      'Comment',
    ].join('\t'),
  ];

  items.forEach((item) => {
    const isMobileDone = (item.status === 'completed' || item.mobile.status === 'completed') && item.mobile.performance !== null;
    const isDesktopDone = (item.status === 'completed' || item.desktop.status === 'completed') && item.desktop.performance !== null;
    const mImgbb = sanitizeScreenshotLink(item.mobile.imgbbUrl || item.mobile.screenshotUrl, isMobileDone);
    const dImgbb = sanitizeScreenshotLink(item.desktop.imgbbUrl || item.desktop.screenshotUrl, isDesktopDone);
    const mReport = isMobileDone ? getItemAbsoluteReportUrl(item, 'mobile') : '';
    const dReport = isDesktopDone ? getItemAbsoluteReportUrl(item, 'desktop') : '';

    tsvLines.push(
      [
        item.srNoMobile,
        resolveDisplayPageName(item.pageName, item.pageUrl),
        item.pageUrl,
        'Mobile',
        item.mobile.performance ?? '',
        item.mobile.accessibility ?? '',
        item.mobile.bestPractices ?? '',
        item.mobile.seo ?? '',
        item.mobile.totalBlockingTime ?? '',
        mImgbb,
        mReport,
        item.mobile.comment ?? '',
      ]
        .map(escapeTsvCell)
        .join('\t')
    );
    tsvLines.push(
      [
        item.srNoDesktop,
        '',
        '',
        'Desktop',
        item.desktop.performance ?? '',
        item.desktop.accessibility ?? '',
        item.desktop.bestPractices ?? '',
        item.desktop.seo ?? '',
        item.desktop.totalBlockingTime ?? '',
        dImgbb,
        dReport,
        item.desktop.comment ?? '',
      ]
        .map(escapeTsvCell)
        .join('\t')
    );
  });

  const tsv = tsvLines.join('\n');

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.ClipboardItem) {
      const htmlBlob = new Blob([html], { type: 'text/html' });
      const textBlob = new Blob([tsv], { type: 'text/plain' });
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': htmlBlob,
          'text/plain': textBlob,
        }),
      ]);
      return true;
    } else {
      // Fallback
      await navigator.clipboard.writeText(tsv);
      return true;
    }
  } catch (err) {
    console.warn('ClipboardItem write failed, trying fallback writeText:', err);
    try {
      await navigator.clipboard.writeText(tsv);
      return true;
    } catch {
      return false;
    }
  }
}
