import { MonthlySchedule, PageAuditItem, SavedReportSnapshot, ReportMetadata } from './types';
import { runWorkerPool } from './concurrencyQueue';
import { runPlaywrightLiveAudit } from './liveAuditor';
import { runPageSpeedAudit, derivePageName } from './pagespeed';
import { saveReportSnapshot, saveSchedule } from './scheduleStore';
import { generateExcelWorkbook } from './excelExport';
import {
  buildUnifiedPageSpeedReportUrl,
  buildDevicePageSpeedReportUrl,
  normalizeDeviceReportUrl,
  resolveAnalysisBaseUrl,
} from './reportUrl';

/**
 * Audit a single URL for both Mobile & Desktop with retry and ImgBB upload
 */
async function auditUrlForSchedule(
  url: string,
  index: number,
  apiKey?: string
): Promise<PageAuditItem> {
  const srMobile = index * 2 + 1;
  const srDesktop = index * 2 + 2;

  let pageName = derivePageName(url);

  // Run live PageSpeed audits for Mobile & Desktop (Playwright/CDP first for real full-page screenshots)
  try {
    try {
      const liveRes = await runPlaywrightLiveAudit(url, 'both', {
        deferScreenshotUpload: false,
        timezone: 'Asia/Kolkata',
      });
      if (liveRes.success) {
        const resolvedName = liveRes.pageName || pageName;
        const baseReportUrl = resolveAnalysisBaseUrl(
          [liveRes.analysisBaseUrl, liveRes.reportUrl, liveRes.desktop.reportUrl, liveRes.mobile.reportUrl],
          url
        );
        const mReportUrl = normalizeDeviceReportUrl(baseReportUrl, url, 'mobile');
        const dReportUrl = normalizeDeviceReportUrl(baseReportUrl, url, 'desktop');

        return {
          id: `audit-${Date.now()}-${index}`,
          srNoMobile: srMobile,
          srNoDesktop: srDesktop,
          pageName: resolvedName,
          pageUrl: url,
          analysisBaseUrl: baseReportUrl,
          reportUrl: baseReportUrl,
          status: 'completed',
          mobile: {
            screenType: 'Mobile',
            performance: liveRes.mobile.performance,
            accessibility: liveRes.mobile.accessibility,
            bestPractices: liveRes.mobile.bestPractices,
            seo: liveRes.mobile.seo,
            totalBlockingTime: liveRes.mobile.totalBlockingTime,
            screenshotUrl: liveRes.mobile.screenshotUrl,
            imgbbUrl: liveRes.mobile.imgbbUrl,
            screenshotDataUri: liveRes.mobile.screenshotData,
            reportUrl: mReportUrl,
            comment: 'Automated monthly audit',
            status: 'completed',
          },
          desktop: {
            screenType: 'Desktop',
            performance: liveRes.desktop.performance,
            accessibility: liveRes.desktop.accessibility,
            bestPractices: liveRes.desktop.bestPractices,
            seo: liveRes.desktop.seo,
            totalBlockingTime: liveRes.desktop.totalBlockingTime,
            screenshotUrl: liveRes.desktop.screenshotUrl,
            imgbbUrl: liveRes.desktop.imgbbUrl,
            screenshotDataUri: liveRes.desktop.screenshotData,
            reportUrl: dReportUrl,
            comment: 'Automated monthly audit',
            status: 'completed',
          },
        };
      }
    } catch (liveErr) {
      console.warn(`[ScheduledAudit] Playwright live audit failed for ${url}, falling back to REST API:`, liveErr);
    }

    const mRes = await runPageSpeedAudit(url, 'mobile', apiKey);
    await new Promise((r) => setTimeout(r, 1500));
    const dRes = await runPageSpeedAudit(url, 'desktop', apiKey);

    const mOk = !mRes.error;
    const dOk = !dRes.error;

    if (!mOk && !dOk) {
      throw new Error(mRes.error || dRes.error || 'PageSpeed audit failed');
    }

    pageName = (mOk ? mRes.pageName : undefined) || (dOk ? dRes.pageName : undefined) || pageName;

    const baseReportUrl = buildUnifiedPageSpeedReportUrl(url);
    const mReportUrl = buildDevicePageSpeedReportUrl(url, 'mobile');
    const dReportUrl = buildDevicePageSpeedReportUrl(url, 'desktop');

    return {
      id: `audit-${Date.now()}-${index}`,
      srNoMobile: srMobile,
      srNoDesktop: srDesktop,
      pageName,
      pageUrl: url,
      analysisBaseUrl: baseReportUrl,
      reportUrl: baseReportUrl,
      status: mOk || dOk ? 'completed' : 'error',
      errorMessage: !mOk || !dOk ? mRes.error || dRes.error : undefined,
      mobile: mOk
        ? {
            screenType: 'Mobile',
            performance: mRes.metrics?.performance ?? null,
            accessibility: mRes.metrics?.accessibility ?? null,
            bestPractices: mRes.metrics?.bestPractices ?? null,
            seo: mRes.metrics?.seo ?? null,
            totalBlockingTime: mRes.metrics?.totalBlockingTime ?? null,
            screenshotUrl: null,
            imgbbUrl: null,
            reportUrl: mReportUrl,
            comment: 'Automated monthly audit',
            status: 'completed',
          }
        : {
            screenType: 'Mobile',
            performance: null,
            accessibility: null,
            bestPractices: null,
            seo: null,
            totalBlockingTime: null,
            screenshotUrl: null,
            imgbbUrl: null,
            reportUrl: mReportUrl,
            comment: mRes.error || 'Audit failed',
            status: 'error',
            errorMessage: mRes.error,
          },
      desktop: dOk
        ? {
            screenType: 'Desktop',
            performance: dRes.metrics?.performance ?? null,
            accessibility: dRes.metrics?.accessibility ?? null,
            bestPractices: dRes.metrics?.bestPractices ?? null,
            seo: dRes.metrics?.seo ?? null,
            totalBlockingTime: dRes.metrics?.totalBlockingTime ?? null,
            screenshotUrl: null,
            imgbbUrl: null,
            reportUrl: dReportUrl,
            comment: 'Automated monthly audit',
            status: 'completed',
          }
        : {
            screenType: 'Desktop',
            performance: null,
            accessibility: null,
            bestPractices: null,
            seo: null,
            totalBlockingTime: null,
            screenshotUrl: null,
            imgbbUrl: null,
            reportUrl: dReportUrl,
            comment: dRes.error || 'Audit failed',
            status: 'error',
            errorMessage: dRes.error,
          },
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Audit failed';
    const baseReportUrl = buildUnifiedPageSpeedReportUrl(url);
    const mReportUrl = buildDevicePageSpeedReportUrl(url, 'mobile');
    const dReportUrl = buildDevicePageSpeedReportUrl(url, 'desktop');
    return {
      id: `audit-${Date.now()}-${index}`,
      srNoMobile: srMobile,
      srNoDesktop: srDesktop,
      pageName,
      pageUrl: url,
      analysisBaseUrl: baseReportUrl,
      reportUrl: baseReportUrl,
      status: 'error',
      errorMessage: errorMsg,
      mobile: {
        screenType: 'Mobile',
        performance: null,
        accessibility: null,
        bestPractices: null,
        seo: null,
        totalBlockingTime: null,
        screenshotUrl: null,
        imgbbUrl: null,
        reportUrl: mReportUrl,
        comment: '',
        status: 'error',
        errorMessage: errorMsg,
      },
      desktop: {
        screenType: 'Desktop',
        performance: null,
        accessibility: null,
        bestPractices: null,
        seo: null,
        totalBlockingTime: null,
        screenshotUrl: null,
        imgbbUrl: null,
        reportUrl: dReportUrl,
        comment: '',
        status: 'error',
        errorMessage: errorMsg,
      },
    };
  }
}

/**
 * Send optional Resend email (with styled .xlsx attachment) and SSRF-guarded webhook notification
 * after a scheduled audit completes (used by both server cron and live home-page runs).
 */
export async function sendScheduleNotifications(params: {
  schedule: MonthlySchedule;
  items: PageAuditItem[];
  metadata: ReportMetadata;
  avgMobilePerformance: number;
  avgDesktopPerformance: number;
  snapshotStatus: SavedReportSnapshot['status'];
  monthYear: string;
  runDateIso: string;
  reportDateStr: string;
}): Promise<void> {
  const {
    schedule,
    items,
    metadata,
    avgMobilePerformance,
    avgDesktopPerformance,
    snapshotStatus,
    monthYear,
    runDateIso,
    reportDateStr,
  } = params;

  // Send optional Resend email notification
  if (schedule.notificationEmail?.trim()) {
    const resendApiKey = process.env.RESEND_API_KEY?.trim();
    const fromAddress =
      process.env.NOTIFICATION_FROM_EMAIL?.trim() || 'PageSpeed QA <onboarding@resend.dev>';

    if (!resendApiKey) {
      console.warn('[ScheduledAudit] RESEND_API_KEY is not configured; skipping email notification.');
    } else {
      const emailController = new AbortController();
      const emailTimeout = setTimeout(() => emailController.abort('Email request timed out'), 8000);
      try {
        const escapeHtml = (val: string | number | null | undefined) =>
          String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');

        const scoreBadgeColor = (score: number) =>
          score >= 90 ? '#38761D' : score >= 50 ? '#B58900' : '#D32F2F';

        const subject = `PageSpeed Audit Complete: ${schedule.name} (${monthYear})`;
        const html = `
          <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto;">
            <h2 style="margin-bottom: 4px;">${escapeHtml(schedule.name)}</h2>
            <p style="color: #475569; margin-top: 0;">Automated PageSpeed audit completed for <strong>${escapeHtml(monthYear)}</strong>.</p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
              <tr>
                <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><strong>Total URLs</strong></td>
                <td style="padding: 10px; border: 1px solid #e2e8f0;">${escapeHtml(items.length)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><strong>Avg. Mobile Performance</strong></td>
                <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; color: ${scoreBadgeColor(avgMobilePerformance)};">${escapeHtml(avgMobilePerformance)}/100</td>
              </tr>
              <tr>
                <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><strong>Avg. Desktop Performance</strong></td>
                <td style="padding: 10px; border: 1px solid #e2e8f0; font-weight: bold; color: ${scoreBadgeColor(avgDesktopPerformance)};">${escapeHtml(avgDesktopPerformance)}/100</td>
              </tr>
              <tr>
                <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><strong>Status</strong></td>
                <td style="padding: 10px; border: 1px solid #e2e8f0;">${escapeHtml(snapshotStatus)}</td>
              </tr>
              <tr>
                <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><strong>Run Date</strong></td>
                <td style="padding: 10px; border: 1px solid #e2e8f0;">${escapeHtml(reportDateStr)}</td>
              </tr>
            </table>
            <p style="font-size: 13px; color: #334155; margin-top: 12px;">The full styled 12-column Excel report (<code>.xlsx</code>) is attached to this email.</p>
            <p style="font-size: 12px; color: #64748b;">Sent by PageSpeed QA Report Generator.</p>
          </div>
        `;

        const attachments: Array<{ filename: string; content: string }> = [];
        try {
          const workbook = await generateExcelWorkbook(items, metadata);
          const xlsxBuffer = await workbook.xlsx.writeBuffer();
          const base64Content = Buffer.from(xlsxBuffer).toString('base64');
          const safeSiteName = (schedule.name || 'Audit').replace(/[^a-zA-Z0-9_-]/g, '_');
          attachments.push({
            filename: `PageSpeed_QA_Report_${safeSiteName}_${reportDateStr}.xlsx`,
            content: base64Content,
          });
        } catch (xlsxErr) {
          console.warn('[ScheduledAudit] Failed to generate Excel attachment:', xlsxErr);
        }

        const emailPayload: {
          from: string;
          to: string[];
          subject: string;
          html: string;
          attachments?: Array<{ filename: string; content: string }>;
        } = {
          from: fromAddress,
          to: [schedule.notificationEmail.trim()],
          subject,
          html,
        };
        if (attachments.length > 0) {
          emailPayload.attachments = attachments;
        }

        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(emailPayload),
          signal: emailController.signal,
        });

        if (!emailRes.ok) {
          const errText = await emailRes.text().catch(() => '');
          console.warn(`[ScheduledAudit] Resend email failed (${emailRes.status}):`, errText);
        }
      } catch (emailErr) {
        console.warn('[ScheduledAudit] Email notification failed:', emailErr);
      } finally {
        clearTimeout(emailTimeout);
      }
    }
  }

  // Send optional webhook notification (public HTTP/HTTPS only, 8s timeout)
  if (schedule.webhookUrl?.trim()) {
    const rawWebhook = schedule.webhookUrl.trim();
    let isSafeWebhook = false;
    try {
      const parsed = new URL(rawWebhook);
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      const isPrivate =
        host === 'localhost' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe80:');
      isSafeWebhook =
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !isPrivate;
    } catch {
      isSafeWebhook = false;
    }

    if (!isSafeWebhook) {
      console.warn('[ScheduledAudit] Skipping unsafe or invalid webhook URL.');
    } else {
      const whController = new AbortController();
      const whTimeout = setTimeout(() => whController.abort('Webhook timed out'), 8000);
      try {
        await fetch(rawWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'monthly_audit_completed',
            scheduleName: schedule.name,
            monthYear,
            runDate: runDateIso,
            totalUrls: items.length,
            avgMobilePerformance,
            avgDesktopPerformance,
          }),
          signal: whController.signal,
        });
      } catch (whErr) {
        console.warn('Webhook notification failed:', whErr);
      } finally {
        clearTimeout(whTimeout);
      }
    }
  }
}

/**
 * Execute a complete scheduled audit run for a given schedule:
 * Runs concurrent audits using schedule.concurrency (clamped 1..5, default 2)
 * Saves complete 12-column snapshot into persistent storage
 */
export async function executeScheduleAudit(
  schedule: MonthlySchedule,
  apiKey?: string
): Promise<SavedReportSnapshot> {
  const urls = schedule.urls;
  const concurrency = Math.min(5, Math.max(1, Number(schedule.concurrency) || 2));

  const rawResults = await runWorkerPool<string, PageAuditItem>({
    items: urls,
    concurrency,
    task: (url, index) => auditUrlForSchedule(url, index, apiKey),
  });

  const validItems: PageAuditItem[] = rawResults.filter((item): item is PageAuditItem => item !== null);
  const completedItemsCount = validItems.filter((item) => item.status === 'completed').length;
  const snapshotStatus: SavedReportSnapshot['status'] =
    completedItemsCount === validItems.length
      ? 'completed'
      : completedItemsCount > 0
      ? 'partial'
      : 'error';

  const now = new Date();
  const monthName = now.toLocaleString('en-US', { month: 'long' });
  const year = now.getFullYear();
  const monthYear = `${monthName} ${year}`;
  const reportDateStr = now.toISOString().split('T')[0];

  const metadata: ReportMetadata = {
    siteName: schedule.name,
    siteUrl: urls[0] || 'https://www.girirajdigital.com/',
    environment: 'Live',
    createdBy: 'Automated Monthly Scheduler',
    createdDate: reportDateStr,
  };

  const snapshot = saveReportSnapshot({
    scheduleId: schedule.id === 'schedule_temp' ? undefined : schedule.id,
    scheduleName: schedule.name,
    reportName: `${schedule.name} - ${monthYear}`,
    monthYear,
    runDate: now.toISOString(),
    metadata,
    items: validItems,
    status: snapshotStatus,
  });

  // Update schedule lastRunAt and nextRunAt (skip temporary ad-hoc runs)
  if (schedule.id && schedule.id !== 'schedule_temp') {
    const nextMonth = new Date(now);
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    schedule.lastRunAt = now.toISOString();
    schedule.nextRunAt = nextMonth.toISOString();
    saveSchedule(schedule);
  }

  await sendScheduleNotifications({
    schedule,
    items: validItems,
    metadata,
    avgMobilePerformance: snapshot.avgMobilePerformance,
    avgDesktopPerformance: snapshot.avgDesktopPerformance,
    snapshotStatus,
    monthYear,
    runDateIso: now.toISOString(),
    reportDateStr,
  });

  return snapshot;
}
