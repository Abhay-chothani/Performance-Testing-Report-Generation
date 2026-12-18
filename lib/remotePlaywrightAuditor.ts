import { chromium, Page } from 'playwright-core';
import { uploadBase64ToImgbb, deriveSlug } from './imgbb';
import { derivePageName } from './pageName';
import { resolveAnalysisBaseUrl, normalizeDeviceReportUrl } from './reportUrl';
import type { LiveAuditOutput } from './liveAuditor';

export function getRemoteBrowserEndpoint(): string | null {
  const explicitWs = (process.env.BROWSER_WS_ENDPOINT || '').trim();
  if (explicitWs) return explicitWs;

  const token = (process.env.BROWSERLESS_TOKEN || '').trim();
  if (token) {
    const launch = encodeURIComponent(
      JSON.stringify({
        args: ['--window-size=1440,900', '--force-device-scale-factor=1'],
        defaultViewport: { width: 1440, height: 900 },
      })
    );
    return `wss://production-sfo.browserless.io?token=${encodeURIComponent(token)}&launch=${launch}`;
  }

  return null;
}

async function waitForScoresAndThumbnail(
  page: Page,
  tabSelector: string | null,
  rateLimitedRef: { hit: boolean }
): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (rateLimitedRef.hit) {
      throw Object.assign(new Error('pagespeed.web.dev returned 429 rate limit'), {
        rateLimited: true,
      });
    }

    await new Promise((r) => setTimeout(r, 2000));

    const evalRes = await page.evaluate((tabSel) => {
      if (tabSel) {
        const tab = document.querySelector(tabSel);
        if (tab && tab.getAttribute('aria-selected') !== 'true') {
          const txt = document.body ? document.body.innerText : '';
          if (
            /Unable to resolve|Something went wrong|Too many requests|Quota exceeded|Lighthouse returned error|FAILED_DOCUMENT_REQUEST/i.test(
              txt
            )
          ) {
            return { ready: false, error: txt.slice(0, 400) };
          }
          return { ready: false, error: null };
        }
      }

      const gauges = Array.from(document.querySelectorAll('.lh-gauge__percentage'));
      const visible = gauges.filter((g) => {
        const r = g.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          window.getComputedStyle(g).display !== 'none' &&
          (g as HTMLElement).innerText.trim().length > 0
        );
      });

      if (visible.length < 4) {
        const txt = document.body ? document.body.innerText : '';
        if (
          /Unable to resolve|Something went wrong|Too many requests|Quota exceeded|Lighthouse returned error|FAILED_DOCUMENT_REQUEST/i.test(
            txt
          )
        ) {
          return { ready: false, error: txt.slice(0, 400) };
        }
        return { ready: false, error: null };
      }

      const thumbs = Array.from(
        document.querySelectorAll(
          '.lh-final-screenshot img, .lh-screenshot img, .lh-filmstrip img, img[alt*="screenshot" i], img[src*="data:image"], div[class*="screenshot"] img'
        )
      ) as HTMLImageElement[];

      const hasThumb =
        thumbs.length === 0 ||
        thumbs.some(
          (img) =>
            img.complete && (img.naturalWidth > 0 || (img.src && img.src.startsWith('data:image')))
        );

      return { ready: visible.length >= 4 && hasThumb, error: null };
    }, tabSelector);

    if (evalRes?.error) {
      const snippet = evalRes.error.replace(/\n/g, ' ').trim();
      const isRl =
        rateLimitedRef.hit ||
        snippet.toLowerCase().includes('too many requests') ||
        snippet.toLowerCase().includes('quota');
      throw Object.assign(new Error(`PageSpeed web error: ${snippet}`), { rateLimited: isRl });
    }

    if (evalRes?.ready) return true;
  }

  return false;
}

async function prepareCleanReportView(page: Page): Promise<void> {
  try {
    await page.waitForLoadState('networkidle', { timeout: 10000 });
  } catch {
    // non-fatal
  }

  try {
    await page.evaluate(async () => {
      if (document.fonts) {
        await document.fonts.ready;
      }
    });
  } catch {
    // non-fatal
  }

  try {
    const cookieBtn = await page.$(
      "a:has-text('Ok, Got it.'), button:has-text('Ok, Got it.'), [aria-label*='cookie' i] button"
    );
    if (cookieBtn && (await cookieBtn.isVisible())) {
      await cookieBtn.click();
      await new Promise((r) => setTimeout(r, 300));
    }
  } catch {
    // non-fatal
  }

  await page.evaluate(async () => {
    const step = 700;
    const maxScroll = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
    for (let y = 0; y <= maxScroll; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });

    document.querySelectorAll('header, [role="banner"]').forEach((el) => {
      const style = window.getComputedStyle(el);
      if (style.position === 'fixed') {
        (el as HTMLElement).style.position = 'relative';
      }
    });
  });

  // Ensure viewport width covers full horizontal scrollWidth (prevents 800px CDP clipping)
  const targetWidth = await page.evaluate(() => {
    const sw = Math.max(
      document.documentElement.scrollWidth || 0,
      document.body ? document.body.scrollWidth : 0
    );
    return Math.min(1920, Math.max(1440, sw));
  });
  await page.setViewportSize({ width: targetWidth, height: 900 });

  await new Promise((r) => setTimeout(r, 800));
}

/**
 * Captures the full scrollable width & height of the page via CDP `Page.captureScreenshot`
 * as JPEG (quality 85) so payloads stay compact (~400-800 KB) well under Vercel's 4.5 MB limit.
 */
async function captureFullPageScreenshot(page: Page): Promise<Buffer> {
  const dims = await page.evaluate(() => ({
    width: Math.min(
      1920,
      Math.max(1440, document.documentElement.scrollWidth || 0, document.body?.scrollWidth || 0)
    ),
    height: Math.min(
      16384,
      Math.max(900, document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0)
    ),
  }));

  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: dims.width,
      height: dims.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await new Promise((r) => setTimeout(r, 300));
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 85,
      captureBeyondViewport: true,
      fromSurface: true,
      clip: {
        x: 0,
        y: 0,
        width: dims.width,
        height: dims.height,
        scale: 1,
      },
    });
    await cdp.detach().catch(() => undefined);
    return Buffer.from(data, 'base64');
  } catch {
    await page.setViewportSize({ width: dims.width, height: 900 });
    return await page.screenshot({ type: 'jpeg', quality: 85, fullPage: true });
  }
}

async function extractScoresAndTbt(page: Page) {
  const scores = await page.evaluate(() => {
    const gauges = Array.from(document.querySelectorAll('.lh-gauge__percentage'));
    const visible = gauges.filter((g) => {
      const r = g.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        window.getComputedStyle(g).display !== 'none' &&
        (g as HTMLElement).innerText.trim().length > 0
      );
    });
    return visible.slice(0, 4).map((g) => parseInt((g as HTMLElement).innerText.trim(), 10) || 0);
  });

  while (scores.length < 4) scores.push(0);

  let tbt = 0;
  try {
    const tbtText = await page.evaluate(() => {
      const elements = Array.from(document.querySelectorAll('*'));
      for (const el of elements) {
        if (el.textContent && el.textContent.trim() === 'Total Blocking Time') {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            const parent = el.closest('div') || el.parentElement;
            return parent ? (parent as HTMLElement).innerText : '';
          }
        }
      }
      return '';
    });

    const matchMs = tbtText.match(/(\d+[\d,]*)\s*ms/);
    const matchS = tbtText.match(/([\d.]+)\s*s/);
    if (matchMs) {
      tbt = parseInt(matchMs[1].replace(/,/g, ''), 10);
    } else if (matchS) {
      tbt = Math.round(parseFloat(matchS[1]) * 1000);
    }
  } catch {
    // keep 0
  }

  return {
    performance: scores[0],
    accessibility: scores[1],
    bestPractices: scores[2],
    seo: scores[3],
    totalBlockingTime: tbt,
  };
}

/**
 * Captures real full-page pagespeed.web.dev Mobile + Desktop screenshots
 * via a remote Chromium WebSocket/CDP endpoint (for Vercel Serverless).
 */
export async function runRemotePlaywrightAudit(
  targetUrl: string,
  strategy: 'mobile' | 'desktop' | 'both' = 'both',
  options?: { deferScreenshotUpload?: boolean; timezone?: string; signal?: AbortSignal }
): Promise<LiveAuditOutput> {
  if (options?.signal?.aborted) {
    throw new Error('Audit cancelled');
  }

  const wsEndpoint = getRemoteBrowserEndpoint();
  if (!wsEndpoint) {
    throw new Error('Remote browser endpoint not configured (BROWSER_WS_ENDPOINT / BROWSERLESS_TOKEN)');
  }

  const wantMobile = strategy === 'mobile' || strategy === 'both';
  const wantDesktop = strategy === 'desktop' || strategy === 'both';

  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  const onAbort = () => {
    if (browser) {
      void browser.close().catch(() => undefined);
    }
  };
  options?.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    browser = await chromium.connectOverCDP(wsEndpoint).catch(() => chromium.connect(wsEndpoint));
    if (options?.signal?.aborted) {
      throw new Error('Audit cancelled');
    }
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      timezoneId: options?.timezone || 'Asia/Kolkata',
      locale: 'en-US',
    });
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });

    const rateLimitedRef = { hit: false };
    page.on('response', (resp) => {
      try {
        if (resp.url().includes('pagespeed.web.dev') && resp.url().includes('batchexecute') && resp.status() === 429) {
          rateLimitedRef.hit = true;
        }
      } catch {
        // ignore
      }
    });

    const encoded = encodeURIComponent(targetUrl);
    const initUrl =
      strategy === 'both'
        ? `https://pagespeed.web.dev/analysis?url=${encoded}`
        : `https://pagespeed.web.dev/analysis?url=${encoded}&form_factor=${strategy}`;

    await page.goto(initUrl, { waitUntil: 'commit', timeout: 60000 });

    let mobileUrl = '';
    let mobileScores = { performance: 0, accessibility: 0, bestPractices: 0, seo: 0, totalBlockingTime: 0 };
    let mobileB64 = '';

    if (wantMobile) {
      const mReady = await waitForScoresAndThumbnail(page, '#mobile_tab', rateLimitedRef);
      if (!mReady) {
        throw new Error('Mobile audit failed: PageSpeed gauges never appeared');
      }
      await new Promise((r) => setTimeout(r, 2000));
      await prepareCleanReportView(page);

      mobileUrl = page.url();
      if (!mobileUrl.includes('pagespeed.web.dev/analysis')) {
        throw new Error(`Mobile audit did not land on real PageSpeed report URL: ${mobileUrl}`);
      }

      mobileScores = await extractScoresAndTbt(page);
      const mBuf = await captureFullPageScreenshot(page);
      if (!mBuf || mBuf.length < 10000) {
        throw new Error('Mobile full-page screenshot was empty or unexpectedly small');
      }
      mobileB64 = mBuf.toString('base64');
    }

    let desktopUrl = '';
    let desktopScores = { performance: 0, accessibility: 0, bestPractices: 0, seo: 0, totalBlockingTime: 0 };
    let desktopB64 = '';

    if (wantDesktop) {
      if (wantMobile) {
        const desktopTab = await page.$("#desktop_tab, [role='tab']:has-text('Desktop'), button:has-text('Desktop')");
        if (desktopTab) {
          await desktopTab.click();
        }
        let dReady = await waitForScoresAndThumbnail(page, '#desktop_tab', rateLimitedRef);
        if (!dReady) {
          const curr = page.url();
          const nextUrl = curr.includes('form_factor=')
            ? curr.replace(/form_factor=(mobile|desktop)/i, 'form_factor=desktop')
            : `${curr}${curr.includes('?') ? '&' : '?'}form_factor=desktop`;
          await page.goto(nextUrl, { waitUntil: 'commit', timeout: 60000 });
          dReady = await waitForScoresAndThumbnail(page, '#desktop_tab', rateLimitedRef);
        }
        if (!dReady) {
          throw new Error('Desktop audit failed: PageSpeed desktop gauges never appeared');
        }
      } else {
        const dReady = await waitForScoresAndThumbnail(page, '#desktop_tab', rateLimitedRef);
        if (!dReady) {
          throw new Error('Desktop audit failed: PageSpeed desktop gauges never appeared');
        }
      }

      await new Promise((r) => setTimeout(r, 2000));
      await prepareCleanReportView(page);

      desktopUrl = page.url();
      if (!desktopUrl.includes('pagespeed.web.dev/analysis')) {
        throw new Error(`Desktop audit did not land on real PageSpeed report URL: ${desktopUrl}`);
      }

      desktopScores = await extractScoresAndTbt(page);
      const dBuf = await captureFullPageScreenshot(page);
      if (!dBuf || dBuf.length < 10000) {
        throw new Error('Desktop full-page screenshot was empty or unexpectedly small');
      }
      desktopB64 = dBuf.toString('base64');
    }

    const baseReportUrl = resolveAnalysisBaseUrl([desktopUrl, mobileUrl], targetUrl);
    const mReportUrl = normalizeDeviceReportUrl(baseReportUrl, targetUrl, 'mobile');
    const dReportUrl = normalizeDeviceReportUrl(baseReportUrl, targetUrl, 'desktop');

    const deferUpload = Boolean(options?.deferScreenshotUpload) || Boolean(options?.signal?.aborted);
    if (options?.signal?.aborted) {
      throw new Error('Audit cancelled');
    }
    const slug = deriveSlug(targetUrl);

    const [mUpload, dUpload] = deferUpload
      ? [null, null]
      : await Promise.all([
          wantMobile && mobileB64
            ? uploadBase64ToImgbb(mobileB64, `${slug}-mobile-${Date.now()}`).catch(() => null)
            : Promise.resolve(null),
          wantDesktop && desktopB64
            ? uploadBase64ToImgbb(desktopB64, `${slug}-desktop-${Date.now()}`).catch(() => null)
            : Promise.resolve(null),
        ]);

    const mImgbbUrl = deferUpload ? '' : mUpload?.urlViewer || mUpload?.url || 'Upload failed';
    const dImgbbUrl = deferUpload ? '' : dUpload?.urlViewer || dUpload?.url || 'Upload failed';

    return {
      success: true,
      url: targetUrl,
      pageName: derivePageName(targetUrl),
      analysisBaseUrl: baseReportUrl,
      reportUrl: baseReportUrl,
      mobile: {
        ...mobileScores,
        reportUrl: mReportUrl,
        screenshotUrl: mImgbbUrl,
        imgbbUrl: mImgbbUrl,
        directImageUrl: !deferUpload && mUpload?.success ? mUpload.url : undefined,
        screenshotData: mobileB64 ? `data:image/jpeg;base64,${mobileB64}` : undefined,
      },
      desktop: {
        ...desktopScores,
        reportUrl: dReportUrl,
        screenshotUrl: dImgbbUrl,
        imgbbUrl: dImgbbUrl,
        directImageUrl: !deferUpload && dUpload?.success ? dUpload.url : undefined,
        screenshotData: desktopB64 ? `data:image/jpeg;base64,${desktopB64}` : undefined,
      },
    };
  } finally {
    options?.signal?.removeEventListener('abort', onAbort);
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}
