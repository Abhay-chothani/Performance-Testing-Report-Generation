import { NextRequest, NextResponse } from 'next/server';
import { runPlaywrightLiveAudit } from '@/lib/liveAuditor';
import { runPageSpeedAudit, derivePageName, findKnownAudit } from '@/lib/pagespeed';
import {
  buildUnifiedPageSpeedReportUrl,
  buildDevicePageSpeedReportUrl,
  normalizeDeviceReportUrl,
  resolveAnalysisBaseUrl,
  buildSlugCandidateUrls,
  decodeUrlSlug,
  encodeUrlSlug,
  generateReportId,
} from '@/lib/reportUrl';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const EDGE_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
  'CDN-Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
  'Vercel-CDN-Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
};

const NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
};

type SingleRunResult =
  | {
      ok: true;
      url: string;
      pageName: string;
      analyzedAt: string;
      data: {
        performance: number | null;
        accessibility: number | null;
        bestPractices: number | null;
        seo: number | null;
        totalBlockingTime: number | null;
        vitals?: {
          fcp?: string;
          lcp?: string;
          tbt?: string;
          cls?: string;
          speedIndex?: string;
        };
        imgbbUrl?: string | null;
        directImageUrl?: string | null;
        screenshotDataUri?: string | null;
        diagnostics?: Array<{
          id: string;
          title: string;
          description?: string;
          displayValue?: string;
          score: number | null;
        }>;
      };
    }
  | {
      ok: false;
      error: string;
      rateLimited?: boolean;
      quotaExhausted?: boolean;
    };

const globalForInFlight = globalThis as unknown as {
  __inFlightPsiGet?: Map<string, Promise<SingleRunResult>>;
};
if (!globalForInFlight.__inFlightPsiGet) {
  globalForInFlight.__inFlightPsiGet = new Map();
}

function isValidHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const hasValidHost = host === 'localhost' || host.includes('.') || host.includes(':');
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && hasValidHost;
  } catch {
    return false;
  }
}

async function resolveTargetUrlFromSlug(slug: string): Promise<string | null> {
  const candidates = buildSlugCandidateUrls(slug);
  if (candidates.length === 0) return decodeUrlSlug(slug);
  if (candidates.length === 1) return candidates[0];

  // Probe candidate URLs in parallel (e.g. /services/web-application-development/ vs /services/web/application/development)
  const checks = await Promise.all(
    candidates.map(async (candidate) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        const res = await fetch(candidate, {
          method: 'HEAD',
          redirect: 'follow',
          signal: controller.signal,
        });
        return { candidate, ok: res.ok, status: res.status };
      } catch {
        return { candidate, ok: false, status: 0 };
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const hit200 = checks.find((c) => c.ok);
  if (hit200) return hit200.candidate;
  const non404 = checks.find((c) => c.status > 0 && c.status !== 404);
  if (non404) return non404.candidate;

  return decodeUrlSlug(slug);
}

async function executeSingleDeviceAnalysis(
  targetUrl: string,
  formFactor: 'mobile' | 'desktop',
  apiKey: string
): Promise<SingleRunResult> {
  const psiRes = await runPageSpeedAudit(targetUrl, formFactor, apiKey);

  // Local primary: Headless Playwright on pagespeed.web.dev for real full-page report screenshots
  try {
    const liveRes = await runPlaywrightLiveAudit(targetUrl, formFactor);
    if (liveRes.success) {
      const side = formFactor === 'desktop' ? liveRes.desktop : liveRes.mobile;
      return {
        ok: true,
        url: targetUrl,
        pageName: liveRes.pageName || derivePageName(targetUrl),
        analyzedAt: new Date().toISOString(),
        data: {
          performance: side.performance,
          accessibility: side.accessibility,
          bestPractices: side.bestPractices,
          seo: side.seo,
          totalBlockingTime: side.totalBlockingTime,
          vitals: psiRes.vitals || { tbt: `${side.totalBlockingTime} ms` },
          imgbbUrl: side.imgbbUrl,
          directImageUrl: side.directImageUrl || null,
          screenshotDataUri: side.directImageUrl ? null : side.screenshotData || null,
          diagnostics: psiRes.diagnostics,
        },
      };
    }
  } catch {
    // Playwright unavailable or failed after retries
  }

  if (!psiRes.error) {
    return {
      ok: true,
      url: targetUrl,
      pageName: psiRes.pageName || derivePageName(targetUrl),
      analyzedAt: new Date().toISOString(),
      data: {
        performance: psiRes.metrics.performance,
        accessibility: psiRes.metrics.accessibility,
        bestPractices: psiRes.metrics.bestPractices,
        seo: psiRes.metrics.seo,
        totalBlockingTime: psiRes.metrics.totalBlockingTime,
        vitals: psiRes.vitals,
        imgbbUrl: null,
        directImageUrl: null,
        screenshotDataUri: null,
        diagnostics: psiRes.diagnostics,
      },
    };
  }

  return {
    ok: false,
    error: psiRes.error || 'Failed to analyze target URL.',
    rateLimited: psiRes.rateLimited,
    quotaExhausted: psiRes.quotaExhausted,
  };
}

/**
 * Stateless Edge-cached GET handler for `/analysis/[slug]/[reportId]?form_factor=mobile|desktop`.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const rawUrl = searchParams.get('url')?.trim() || '';
    const rawSlug = searchParams.get('slug')?.trim() || '';
    const ffParam = (searchParams.get('form_factor') || 'mobile').toLowerCase();
    const formFactor: 'mobile' | 'desktop' = ffParam === 'desktop' ? 'desktop' : 'mobile';
    const reportId = (searchParams.get('reportId') || '').trim() || generateReportId();

    let targetUrl = rawUrl;
    if (!targetUrl && rawSlug) {
      targetUrl = (await resolveTargetUrlFromSlug(rawSlug)) || '';
    }
    if (targetUrl && !/^https?:\/\//i.test(targetUrl)) {
      targetUrl = `https://${targetUrl}`;
    }

    if (!targetUrl || !isValidHttpUrl(targetUrl)) {
      return NextResponse.json(
        { error: 'Valid target URL or slug is required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const parsedTargetUrl = new URL(targetUrl).toString();
    const apiKey =
      (req.headers.get('x-pagespeed-api-key') || '').trim() ||
      process.env.PAGESPEED_API_KEY ||
      '';

    const inFlightKey = `${parsedTargetUrl}::${formFactor}::${reportId}`;
    const inFlightMap = globalForInFlight.__inFlightPsiGet!;

    let promise = inFlightMap.get(inFlightKey);
    if (!promise) {
      promise = executeSingleDeviceAnalysis(parsedTargetUrl, formFactor, apiKey).finally(() => {
        inFlightMap.delete(inFlightKey);
      });
      inFlightMap.set(inFlightKey, promise);
    }

    const outcome = await promise;

    if (!outcome.ok) {
      return NextResponse.json(
        {
          error: outcome.error,
          rateLimited: Boolean(outcome.rateLimited),
          quotaExhausted: Boolean(outcome.quotaExhausted),
        },
        {
          status: outcome.rateLimited ? 429 : 500,
          headers: NO_CACHE_HEADERS,
        }
      );
    }

    return NextResponse.json(
      {
        reportId,
        slug: rawSlug || encodeUrlSlug(outcome.url),
        url: outcome.url,
        pageName: outcome.pageName,
        analyzedAt: outcome.analyzedAt,
        formFactor,
        data: outcome.data,
      },
      { status: 200, headers: EDGE_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      url,
      strategy = 'both',
      apiKey,
      timezone,
      concurrency,
      screenshotOnly = false,
      skipPlaywright = false,
      useCachedReference = false,
      deferScreenshotUpload = false,
    } = body;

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
        const reportId = generateReportId();
        const slug = encodeUrlSlug(known.pageUrl);
        const analyzedAt = new Date().toISOString();
        const baseReportUrl = resolveAnalysisBaseUrl(
          [known.reportUrl, known.mobile.reportUrl, known.desktop.reportUrl],
          known.pageUrl
        );
        const mReportUrl = normalizeDeviceReportUrl(baseReportUrl, known.pageUrl, 'mobile');
        const dReportUrl = normalizeDeviceReportUrl(baseReportUrl, known.pageUrl, 'desktop');

        const result: Record<string, unknown> = {
          url: known.pageUrl,
          pageName: known.pageName,
          reportId,
          slug,
          analyzedAt,
          analysisBaseUrl: baseReportUrl,
          reportUrl: baseReportUrl,
        };

        if (wantMobile) {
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
            screenshotUrl: known.mobile.screenshotUrl,
            imgbbUrl: known.mobile.imgbbUrl || known.mobile.screenshotUrl,
            directImageUrl: known.mobile.directImageUrl || null,
            screenshotDataUri: known.mobile.screenshotDataUri || null,
            reportUrl: mReportUrl,
          };
        }

        if (wantDesktop) {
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
            screenshotUrl: known.desktop.screenshotUrl,
            imgbbUrl: known.desktop.imgbbUrl || known.desktop.screenshotUrl,
            directImageUrl: known.desktop.directImageUrl || null,
            screenshotDataUri: known.desktop.screenshotDataUri || null,
            reportUrl: dReportUrl,
          };
        }

        return NextResponse.json(result);
      }
    }

    // 2. PRIMARY: Real pagespeed.web.dev Live Audit via Headless Chromium (local & remote)
    // Skipped when caller retries after a Vercel gateway timeout (HTTP 504/502/503) so fast REST scores succeed.
    let playwrightFallbackReason: string | undefined;
    if (!skipPlaywright || screenshotOnly) {
    try {
      const liveResult = await runPlaywrightLiveAudit(parsedUrl, strategy, {
        deferScreenshotUpload: Boolean(deferScreenshotUpload),
        timezone: typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'Asia/Kolkata',
        concurrency: typeof concurrency === 'number' ? concurrency : undefined,
        signal: req.signal,
      });
      if (liveResult.success) {
        const pageName = liveResult.pageName || derivePageName(parsedUrl);
        const reportId = generateReportId();
        const slug = encodeUrlSlug(parsedUrl);
        const analyzedAt = new Date().toISOString();
        const baseReportUrl = resolveAnalysisBaseUrl(
          [liveResult.analysisBaseUrl, liveResult.reportUrl, liveResult.desktop.reportUrl, liveResult.mobile.reportUrl],
          parsedUrl
        );
        const mReportUrl = normalizeDeviceReportUrl(baseReportUrl, parsedUrl, 'mobile');
        const dReportUrl = normalizeDeviceReportUrl(baseReportUrl, parsedUrl, 'desktop');

        const result: Record<string, unknown> = {
          url: parsedUrl,
          pageName,
          reportId,
          slug,
          analyzedAt,
          analysisBaseUrl: baseReportUrl,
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
            directImageUrl: liveResult.mobile.directImageUrl,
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
            directImageUrl: liveResult.desktop.directImageUrl,
            screenshotDataUri: liveResult.desktop.screenshotData,
            reportUrl: dReportUrl,
          };
        }

        return NextResponse.json(result, { headers: NO_CACHE_HEADERS });
      }
    } catch (liveErr) {
      if (req.signal?.aborted) {
        return NextResponse.json({ error: 'Audit cancelled' }, { status: 499, headers: NO_CACHE_HEADERS });
      }
      if (screenshotOnly) {
        const msg = liveErr instanceof Error ? liveErr.message : 'Screenshot capture failed';
        const isRl = msg.toLowerCase().includes('429') || msg.toLowerCase().includes('concurrent');
        return NextResponse.json(
          { error: msg, rateLimited: isRl },
          { status: isRl ? 429 : 500, headers: NO_CACHE_HEADERS }
        );
      }
      playwrightFallbackReason = liveErr instanceof Error ? liveErr.message : 'Playwright live audit failed';
      console.warn('[PageSpeed Route] Playwright live audit attempt failed, trying REST API fallback:', playwrightFallbackReason);
    }
    } else {
      playwrightFallbackReason = 'Skipped Playwright after gateway timeout (fast REST fallback)';
    }

    // 3. Official Google PageSpeed Insights REST API (Vercel & fallback)
    let apiErrorMsg = '';
    let isRateLimited = false;
    let isQuotaExhausted = false;

    try {
      const baseReportUrl = buildUnifiedPageSpeedReportUrl(parsedUrl);
      const result: Record<string, unknown> = {
        url: parsedUrl,
        analysisBaseUrl: baseReportUrl,
        reportUrl: baseReportUrl,
        ...(playwrightFallbackReason ? { playwrightFallbackReason } : {}),
      };
      let hasData = false;

      const auditDevice = async (deviceStrategy: 'mobile' | 'desktop') => {
        const res = await runPageSpeedAudit(parsedUrl, deviceStrategy, effectiveApiKey);
        if (!res.error) {
          // Never generate synthetic summary cards; only real pagespeed.web.dev screenshots are allowed in LINKS
          res.screenshotUrl = '';
          res.imgbbUrl = '';
          res.directImageUrl = undefined;
          res.screenshotDataUri = undefined;
        }
        return res;
      };

      const mRes = wantMobile ? await auditDevice('mobile') : null;
      if (wantMobile && wantDesktop) {
        await new Promise((r) => setTimeout(r, 1500));
      }
      const dRes = wantDesktop ? await auditDevice('desktop') : null;

      const mOk = mRes && !mRes.error;
      const dOk = dRes && !dRes.error;

      if (mOk || dOk) {
        const reportId = generateReportId();
        const slug = encodeUrlSlug(parsedUrl);
        const analyzedAt = new Date().toISOString();

        if (mOk) {
          mRes.reportUrl = buildDevicePageSpeedReportUrl(parsedUrl, 'mobile');
        }
        if (dOk) {
          dRes.reportUrl = buildDevicePageSpeedReportUrl(parsedUrl, 'desktop');
        }
        result.reportId = reportId;
        result.slug = slug;
        result.analyzedAt = analyzedAt;
        result.analysisBaseUrl = baseReportUrl;
        result.reportUrl = baseReportUrl;
      }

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
        return NextResponse.json(result, { headers: NO_CACHE_HEADERS });
      }

      if (hasData && strategy === 'both') {
        if (!result.pageName) result.pageName = derivePageName(parsedUrl);
        result.warning = apiErrorMsg;
        return NextResponse.json(result, { headers: NO_CACHE_HEADERS });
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
        headers: NO_CACHE_HEADERS,
      }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
