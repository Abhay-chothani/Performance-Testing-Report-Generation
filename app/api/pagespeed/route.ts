import { NextRequest, NextResponse } from 'next/server';
import { runPlaywrightLiveAudit } from '@/lib/liveAuditor';
import { runPageSpeedAudit, derivePageName, findKnownAudit } from '@/lib/pagespeed';
import { createAndUploadPageSpeedCard } from '@/lib/pagespeedCardGenerator';
import {
  buildUnifiedPageSpeedReportUrl,
  buildDevicePageSpeedReportUrl,
  normalizeDeviceReportUrl,
} from '@/lib/reportUrl';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const maxDuration = 180; // Allow sufficient time for full PageSpeed audit + ImgBB screenshot upload

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { url, strategy = 'both', apiKey, useCachedReference = false } = body;

    if (!url || typeof url !== 'string') {
      return NextResponse.json({ error: 'Valid URL is required' }, { status: 400 });
    }

    let parsedUrl = url.trim();
    if (!parsedUrl.startsWith('http://') && !parsedUrl.startsWith('https://')) {
      parsedUrl = 'https://' + parsedUrl;
    }

    const wantMobile = strategy === 'mobile' || strategy === 'both';
    const wantDesktop = strategy === 'desktop' || strategy === 'both';
    const effectiveApiKey =
      (typeof apiKey === 'string' && apiKey.trim()) || process.env.PAGESPEED_API_KEY || '';

    // 1. If caller explicitly requested cached reference from Book.xlsx
    if (useCachedReference) {
      const known = findKnownAudit(parsedUrl);
      if (known) {
        const baseReportUrl = buildUnifiedPageSpeedReportUrl(known.pageUrl);
        const mReportUrl = normalizeDeviceReportUrl(known.mobile.reportUrl, known.pageUrl, 'mobile');
        const dReportUrl = normalizeDeviceReportUrl(known.desktop.reportUrl, known.pageUrl, 'desktop');
        const result: Record<string, unknown> = {
          url: known.pageUrl,
          pageName: known.pageName,
          reportUrl: baseReportUrl,
        };

        const [mCardRes, dCardRes] = await Promise.all([
          wantMobile
            ? createAndUploadPageSpeedCard({
                url: known.pageUrl,
                strategy: 'mobile',
                pageName: known.pageName,
                scores: known.mobile,
                thumbnailDataUri: known.mobile.screenshotDataUri,
              })
            : Promise.resolve(null),
          wantDesktop
            ? createAndUploadPageSpeedCard({
                url: known.pageUrl,
                strategy: 'desktop',
                pageName: known.pageName,
                scores: known.desktop,
                thumbnailDataUri: known.desktop.screenshotDataUri,
              })
            : Promise.resolve(null),
        ]);

        if (wantMobile && mCardRes) {
          result.mobile = {
            url: known.pageUrl,
            strategy: 'mobile',
            pageName: known.pageName,
            metrics: {
              performance: known.mobile.performance,
              accessibility: known.mobile.accessibility,
              bestPractices: known.mobile.bestPractices,
              seo: known.mobile.seo,
              totalBlockingTime: known.mobile.totalBlockingTime,
            },
            screenshotUrl: mCardRes.imgbbUrl,
            imgbbUrl: mCardRes.imgbbUrl,
            screenshotDataUri: mCardRes.dataUri,
            reportUrl: mReportUrl,
          };
        }

        if (wantDesktop && dCardRes) {
          result.desktop = {
            url: known.pageUrl,
            strategy: 'desktop',
            pageName: known.pageName,
            metrics: {
              performance: known.desktop.performance,
              accessibility: known.desktop.accessibility,
              bestPractices: known.desktop.bestPractices,
              seo: known.desktop.seo,
              totalBlockingTime: known.desktop.totalBlockingTime,
            },
            screenshotUrl: dCardRes.imgbbUrl,
            imgbbUrl: dCardRes.imgbbUrl,
            screenshotDataUri: dCardRes.dataUri,
            reportUrl: dReportUrl,
          };
        }

        return NextResponse.json(result);
      }
    }

    // 2. PRIMARY: Real pagespeed.web.dev Live Audit via Headless Chromium
    // Captures the authentic pagespeed.web.dev report screenshots for Mobile & Desktop
    // regardless of whether an API key is configured; falls back to REST API if unavailable or rate-limited.
    try {
      const liveResult = await runPlaywrightLiveAudit(parsedUrl, strategy);
      if (liveResult.success) {
        const pageName = liveResult.pageName || derivePageName(parsedUrl);
        const baseReportUrl = liveResult.reportUrl || buildUnifiedPageSpeedReportUrl(parsedUrl);
        const mReportUrl = normalizeDeviceReportUrl(
          liveResult.mobile.reportUrl || baseReportUrl,
          parsedUrl,
          'mobile'
        );
        const dReportUrl = normalizeDeviceReportUrl(
          liveResult.desktop.reportUrl || baseReportUrl,
          parsedUrl,
          'desktop'
        );
        const result: Record<string, unknown> = {
          url: parsedUrl,
          pageName,
          reportUrl: baseReportUrl,
        };

        if (wantMobile) {
          result.mobile = {
            url: parsedUrl,
            strategy: 'mobile',
            pageName,
            metrics: {
              performance: liveResult.mobile.performance,
              accessibility: liveResult.mobile.accessibility,
              bestPractices: liveResult.mobile.bestPractices,
              seo: liveResult.mobile.seo,
              totalBlockingTime: liveResult.mobile.totalBlockingTime,
            },
            screenshotUrl: liveResult.mobile.screenshotUrl,
            imgbbUrl: liveResult.mobile.imgbbUrl,
            screenshotDataUri: liveResult.mobile.screenshotData,
            reportUrl: mReportUrl,
          };
        }

        if (wantDesktop) {
          result.desktop = {
            url: parsedUrl,
            strategy: 'desktop',
            pageName,
            metrics: {
              performance: liveResult.desktop.performance,
              accessibility: liveResult.desktop.accessibility,
              bestPractices: liveResult.desktop.bestPractices,
              seo: liveResult.desktop.seo,
              totalBlockingTime: liveResult.desktop.totalBlockingTime,
            },
            screenshotUrl: liveResult.desktop.screenshotUrl,
            imgbbUrl: liveResult.desktop.imgbbUrl,
            screenshotDataUri: liveResult.desktop.screenshotData,
            reportUrl: dReportUrl,
          };
        }

        return NextResponse.json(result, {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
        });
      }
    } catch (liveErr) {
      console.warn('[PageSpeed Route] Playwright live audit attempt failed, trying REST API fallback:', liveErr);
    }

    // 3. Official Google PageSpeed Insights REST API (primary with API Key, or fallback without key)
    // Fetch Mobile and Desktop Lighthouse data together in parallel inside a single page-audit job.
    let apiErrorMsg = '';
    let isRateLimited = false;
    let isQuotaExhausted = false;

    try {
      const baseReportUrl = buildUnifiedPageSpeedReportUrl(parsedUrl);
      const result: Record<string, unknown> = {
        url: parsedUrl,
        reportUrl: baseReportUrl,
      };
      let hasData = false;

      const auditDevice = async (deviceStrategy: 'mobile' | 'desktop') => {
        const res = await runPageSpeedAudit(parsedUrl, deviceStrategy, effectiveApiKey);
        res.reportUrl = buildDevicePageSpeedReportUrl(parsedUrl, deviceStrategy);
        if (!res.error) {
          const cardRes = await createAndUploadPageSpeedCard({
            url: parsedUrl,
            strategy: deviceStrategy,
            pageName: res.pageName,
            scores: res.metrics,
            vitals: res.vitals,
            thumbnailDataUri: res.screenshotDataUri,
          });

          res.screenshotUrl = cardRes.imgbbUrl;
          res.imgbbUrl = cardRes.imgbbUrl;
          res.screenshotDataUri = cardRes.dataUri;
        }
        return res;
      };

      const [mRes, dRes] = await Promise.all([
        wantMobile ? auditDevice('mobile') : Promise.resolve(null),
        wantDesktop ? auditDevice('desktop') : Promise.resolve(null),
      ]);

      if (mRes) {
        if (!mRes.error) {
          result.mobile = mRes;
          result.pageName = mRes.pageName;
          hasData = true;
        } else {
          apiErrorMsg = mRes.error;
          result.mobileError = mRes.error;
          if (mRes.rateLimited) isRateLimited = true;
          if (mRes.quotaExhausted) isQuotaExhausted = true;
        }
      }

      if (dRes) {
        if (!dRes.error) {
          result.desktop = dRes;
          if (!result.pageName) result.pageName = dRes.pageName;
          hasData = true;
        } else {
          if (!apiErrorMsg) apiErrorMsg = dRes.error;
          result.desktopError = dRes.error;
          if (dRes.rateLimited) isRateLimited = true;
          if (dRes.quotaExhausted) isQuotaExhausted = true;
        }
      }

      const missingRequested =
        (wantMobile && !result.mobile) || (wantDesktop && !result.desktop);

      if (hasData && !missingRequested) {
        if (!result.pageName) result.pageName = derivePageName(parsedUrl);
        return NextResponse.json(result, {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
        });
      }

      if (hasData && strategy === 'both') {
        if (!result.pageName) result.pageName = derivePageName(parsedUrl);
        result.warning = apiErrorMsg;
        return NextResponse.json(result, {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
        });
      }
    } catch (apiErr) {
      console.warn('[PageSpeed Route] Official Google PageSpeed API failed:', apiErr);
      if (!apiErrorMsg && apiErr instanceof Error) {
        apiErrorMsg = apiErr.message;
      }
    }

    const finalError =
      apiErrorMsg ||
      'Failed to generate live PageSpeed audit. Please check network connectivity or provide a Google PageSpeed API Key.';

    return NextResponse.json(
      {
        error: finalError,
        rateLimited: isRateLimited,
        quotaExhausted: isQuotaExhausted,
      },
      {
        status: isRateLimited ? 429 : 500,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
        },
      }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
