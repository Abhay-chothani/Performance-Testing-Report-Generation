import { MonthlySchedule, PageAuditItem, SavedReportSnapshot, ReportMetadata } from './types';
import { runWorkerPool } from './concurrencyQueue';
import { runPlaywrightLiveAudit } from './liveAuditor';
import { runPageSpeedAudit, derivePageName, findKnownAudit } from './pagespeed';
import { createAndUploadPageSpeedCard } from './pagespeedCardGenerator';
import { saveReportSnapshot, saveSchedule } from './scheduleStore';
import {
  buildUnifiedPageSpeedReportUrl,
  buildDevicePageSpeedReportUrl,
  normalizeDeviceReportUrl,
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
  const fallbackScreenshot = `https://image.thum.io/get/width/1200/crop/800/${url}`;

  // Check known audit first
  const known = findKnownAudit(url);
  if (known) {
    let mImgbb = known.mobile.screenshotUrl;
    let mDataUri: string | undefined = known.mobile.screenshotDataUri || undefined;

    if (!mImgbb || !mImgbb.startsWith('https://ibb.co')) {
      const mCard = await createAndUploadPageSpeedCard({
        url,
        strategy: 'mobile',
        pageName: known.pageName,
        scores: known.mobile,
      });
      mImgbb = mCard.imgbbUrl;
      mDataUri = mCard.dataUri;
    }

    let dImgbb = known.desktop.screenshotUrl;
    let dDataUri: string | undefined = known.desktop.screenshotDataUri || undefined;

    if (!dImgbb || !dImgbb.startsWith('https://ibb.co')) {
      const dCard = await createAndUploadPageSpeedCard({
        url,
        strategy: 'desktop',
        pageName: known.pageName,
        scores: known.desktop,
      });
      dImgbb = dCard.imgbbUrl;
      dDataUri = dCard.dataUri;
    }

    const baseReportUrl = buildUnifiedPageSpeedReportUrl(url);
    const mReportUrl = normalizeDeviceReportUrl(known.mobile.reportUrl, url, 'mobile');
    const dReportUrl = normalizeDeviceReportUrl(known.desktop.reportUrl, url, 'desktop');

    return {
      id: `audit-${Date.now()}-${index}`,
      srNoMobile: srMobile,
      srNoDesktop: srDesktop,
      pageName: known.pageName,
      pageUrl: url,
      reportUrl: baseReportUrl,
      status: 'completed',
      mobile: {
        screenType: 'Mobile',
        performance: known.mobile.performance,
        accessibility: known.mobile.accessibility,
        bestPractices: known.mobile.bestPractices,
        seo: known.mobile.seo,
        totalBlockingTime: known.mobile.totalBlockingTime,
        screenshotUrl: mImgbb,
        imgbbUrl: mImgbb,
        screenshotDataUri: mDataUri,
        reportUrl: mReportUrl,
        comment: 'Automated monthly audit',
        status: 'completed',
      },
      desktop: {
        screenType: 'Desktop',
        performance: known.desktop.performance,
        accessibility: known.desktop.accessibility,
        bestPractices: known.desktop.bestPractices,
        seo: known.desktop.seo,
        totalBlockingTime: known.desktop.totalBlockingTime,
        screenshotUrl: dImgbb,
        imgbbUrl: dImgbb,
        screenshotDataUri: dDataUri,
        reportUrl: dReportUrl,
        comment: 'Automated monthly audit',
        status: 'completed',
      },
    };
  }

  // Run live PageSpeed audits for Mobile & Desktop (Playwright pagespeed.web.dev first for exact report screenshots)
  try {
    try {
      const liveRes = await runPlaywrightLiveAudit(url, 'both');
      if (liveRes.success) {
        const resolvedName = liveRes.pageName || pageName;
        const baseReportUrl = liveRes.reportUrl || buildUnifiedPageSpeedReportUrl(url);
        const mReportUrl = normalizeDeviceReportUrl(liveRes.mobile.reportUrl, url, 'mobile');
        const dReportUrl = normalizeDeviceReportUrl(liveRes.desktop.reportUrl, url, 'desktop');

        return {
          id: `audit-${Date.now()}-${index}`,
          srNoMobile: srMobile,
          srNoDesktop: srDesktop,
          pageName: resolvedName,
          pageUrl: url,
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

    // Generate crisp 1000x780 Google PageSpeed Insights Summary Card images & upload to ImgBB for succeeded devices
    const [mCard, dCard] = await Promise.all([
      mOk
        ? createAndUploadPageSpeedCard({
            url,
            strategy: 'mobile',
            pageName,
            scores: mRes.metrics,
            vitals: mRes.vitals,
            thumbnailDataUri: mRes.screenshotDataUri,
          })
        : Promise.resolve(null),
      dOk
        ? createAndUploadPageSpeedCard({
            url,
            strategy: 'desktop',
            pageName,
            scores: dRes.metrics,
            vitals: dRes.vitals,
            thumbnailDataUri: dRes.screenshotDataUri,
          })
        : Promise.resolve(null),
    ]);

    const baseReportUrl = buildUnifiedPageSpeedReportUrl(url);
    const mReportUrl = (mOk && mRes.reportUrl) || buildDevicePageSpeedReportUrl(url, 'mobile');
    const dReportUrl = (dOk && dRes.reportUrl) || buildDevicePageSpeedReportUrl(url, 'desktop');

    return {
      id: `audit-${Date.now()}-${index}`,
      srNoMobile: srMobile,
      srNoDesktop: srDesktop,
      pageName,
      pageUrl: url,
      reportUrl: baseReportUrl,
      status: mOk || dOk ? 'completed' : 'error',
      errorMessage: !mOk || !dOk ? mRes.error || dRes.error : undefined,
      mobile: mOk
        ? {
            screenType: 'Mobile',
            performance: mRes.metrics?.performance ?? 0,
            accessibility: mRes.metrics?.accessibility ?? 0,
            bestPractices: mRes.metrics?.bestPractices ?? 0,
            seo: mRes.metrics?.seo ?? 0,
            totalBlockingTime: mRes.metrics?.totalBlockingTime ?? 0,
            screenshotUrl: mCard?.imgbbUrl || fallbackScreenshot,
            imgbbUrl: mCard?.imgbbUrl || fallbackScreenshot,
            screenshotDataUri: mCard?.dataUri,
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
            screenshotUrl: fallbackScreenshot,
            imgbbUrl: fallbackScreenshot,
            reportUrl: mReportUrl,
            comment: mRes.error || 'Audit failed',
            status: 'error',
            errorMessage: mRes.error,
          },
      desktop: dOk
        ? {
            screenType: 'Desktop',
            performance: dRes.metrics?.performance ?? 0,
            accessibility: dRes.metrics?.accessibility ?? 0,
            bestPractices: dRes.metrics?.bestPractices ?? 0,
            seo: dRes.metrics?.seo ?? 0,
            totalBlockingTime: dRes.metrics?.totalBlockingTime ?? 0,
            screenshotUrl: dCard?.imgbbUrl || fallbackScreenshot,
            imgbbUrl: dCard?.imgbbUrl || fallbackScreenshot,
            screenshotDataUri: dCard?.dataUri,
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
            screenshotUrl: fallbackScreenshot,
            imgbbUrl: fallbackScreenshot,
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
        screenshotUrl: fallbackScreenshot,
        imgbbUrl: fallbackScreenshot,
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
        screenshotUrl: fallbackScreenshot,
        imgbbUrl: fallbackScreenshot,
        reportUrl: dReportUrl,
        comment: '',
        status: 'error',
        errorMessage: errorMsg,
      },
    };
  }
}

/**
 * Execute a complete scheduled audit run for a given schedule:
 * Runs concurrent audits with default worker pool concurrency = 3
 * Saves complete 12-column snapshot into persistent storage
 */
export async function executeScheduleAudit(
  schedule: MonthlySchedule,
  apiKey?: string
): Promise<SavedReportSnapshot> {
  const urls = schedule.urls;
  const concurrency = 2; // Safer concurrency for Google PageSpeed API rate limits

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
  const monthName = now.toLocaleString('default', { month: 'long' });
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
    scheduleId: schedule.id,
    scheduleName: schedule.name,
    reportName: `${schedule.name} - ${monthYear}`,
    monthYear,
    runDate: now.toISOString(),
    metadata,
    items: validItems,
    status: snapshotStatus,
  });

  // Update schedule lastRunAt and nextRunAt
  const nextMonth = new Date(now);
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  schedule.lastRunAt = now.toISOString();
  schedule.nextRunAt = nextMonth.toISOString();
  saveSchedule(schedule);

  // Send optional webhook notification
  if (schedule.webhookUrl) {
    try {
      await fetch(schedule.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'monthly_audit_completed',
          scheduleName: schedule.name,
          monthYear,
          runDate: now.toISOString(),
          totalUrls: validItems.length,
          avgMobilePerformance: snapshot.avgMobilePerformance,
          avgDesktopPerformance: snapshot.avgDesktopPerformance,
        }),
      });
    } catch (whErr) {
      console.warn('Webhook notification failed:', whErr);
    }
  }

  return snapshot;
}
