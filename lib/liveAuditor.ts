import { execFile } from 'child_process';
import path from 'path';
import fs from 'fs';
import { uploadBase64ToImgbb, deriveSlug, cleanBase64 } from './imgbb';
import { buildUnifiedPageSpeedReportUrl, normalizeDeviceReportUrl } from './reportUrl';

interface PlaywrightPacerState {
  active: number;
  lastStartMs: number;
  queue: Array<() => void>;
  rateLimitedUntil: number;
}

const globalForPlaywright = globalThis as unknown as { __pwPacer?: PlaywrightPacerState };
if (!globalForPlaywright.__pwPacer) {
  globalForPlaywright.__pwPacer = { active: 0, lastStartMs: 0, queue: [], rateLimitedUntil: 0 };
}

async function withPlaywrightSlot<T>(fn: () => Promise<T>): Promise<T> {
  const state = globalForPlaywright.__pwPacer!;
  await new Promise<void>((resolve) => {
    const tryStart = () => {
      if (state.active < 2) {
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
    const waitMs = Math.max(0, state.lastStartMs + 1500 - now);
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

export function isPlaywrightRateLimited(): boolean {
  return Date.now() < (globalForPlaywright.__pwPacer?.rateLimitedUntil ?? 0);
}

export interface LiveAuditOutput {
  success: boolean;
  url: string;
  pageName: string;
  reportUrl: string;
  error?: string;
  rateLimited?: boolean;
  mobile: {
    performance: number;
    accessibility: number;
    bestPractices: number;
    seo: number;
    totalBlockingTime: number;
    reportUrl: string;
    screenshotUrl: string;
    imgbbUrl: string;
    directImageUrl?: string;
    screenshotData?: string;
  };
  desktop: {
    performance: number;
    accessibility: number;
    bestPractices: number;
    seo: number;
    totalBlockingTime: number;
    reportUrl: string;
    screenshotUrl: string;
    imgbbUrl: string;
    directImageUrl?: string;
    screenshotData?: string;
  };
}

/**
 * Opens actual live pagespeed.web.dev in headless Chromium,
 * waits for scores and preview thumbnail to finish loading,
 * captures the real screenshot, and uploads it to ImgBB.
 */
export async function runPlaywrightLiveAudit(
  targetUrl: string,
  strategy: 'mobile' | 'desktop' | 'both' = 'both',
  options?: { deferScreenshotUpload?: boolean }
): Promise<LiveAuditOutput> {
  if (isPlaywrightRateLimited()) {
    throw new Error('pagespeed.web.dev temporarily rate-limited (429 cooldown)');
  }

  return withPlaywrightSlot(
    () =>
      new Promise((resolve, reject) => {
        const scriptPath = path.join(process.cwd(), 'run_pagespeed.py');
        const uniqueId = `audit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const tempOutputPath = path.join(process.cwd(), `.temp_${uniqueId}.json`);

        execFile(
          'python',
          ['-u', scriptPath, targetUrl, tempOutputPath, strategy],
          {
            timeout: 180000,
            maxBuffer: 20 * 1024 * 1024,
          },
          async (error, _stdout, stderr) => {
            try {
              if (fs.existsSync(tempOutputPath)) {
                const raw = fs.readFileSync(tempOutputPath, 'utf-8');
                const data = JSON.parse(raw);

                // Clean up temp file
                try {
                  fs.unlinkSync(tempOutputPath);
                } catch {
                  // ignore
                }

                if (data.rateLimited && globalForPlaywright.__pwPacer) {
                  globalForPlaywright.__pwPacer.rateLimitedUntil = Date.now() + 60_000;
                }

                if (data.success) {
                  const slug = deriveSlug(targetUrl);
                  const wantMobile = strategy === 'mobile' || strategy === 'both';
                  const wantDesktop = strategy === 'desktop' || strategy === 'both';

                  const deferUpload = Boolean(options?.deferScreenshotUpload);
                  // Upload real pagespeed.web.dev screenshots to ImgBB unless deferred to background queue
                  const [mUpload, dUpload] = deferUpload
                    ? [null, null]
                    : await Promise.all([
                        wantMobile && data.mobile?.screenshotData
                          ? uploadBase64ToImgbb(
                              data.mobile.screenshotData,
                              `${slug}-mobile-${Date.now()}`
                            ).catch((err) => {
                              console.error('[LiveAuditor] Mobile ImgBB upload error:', err);
                              return null;
                            })
                          : Promise.resolve(null),
                        wantDesktop && data.desktop?.screenshotData
                          ? uploadBase64ToImgbb(
                              data.desktop.screenshotData,
                              `${slug}-desktop-${Date.now()}`
                            ).catch((err) => {
                              console.error('[LiveAuditor] Desktop ImgBB upload error:', err);
                              return null;
                            })
                          : Promise.resolve(null),
                      ]);

                  const mImgbbUrl = deferUpload ? '' : mUpload?.urlViewer || mUpload?.url || 'Upload failed';
                  const dImgbbUrl = deferUpload ? '' : dUpload?.urlViewer || dUpload?.url || 'Upload failed';
                  const mDirectUrl = !deferUpload && mUpload?.success ? mUpload.url : undefined;
                  const dDirectUrl = !deferUpload && dUpload?.success ? dUpload.url : undefined;

                  const mDataUri = data.mobile?.screenshotData
                    ? `data:image/png;base64,${cleanBase64(data.mobile.screenshotData)}`
                    : undefined;
                  const dDataUri = data.desktop?.screenshotData
                    ? `data:image/png;base64,${cleanBase64(data.desktop.screenshotData)}`
                    : undefined;

                  const baseReportUrl = data.reportUrl || buildUnifiedPageSpeedReportUrl(targetUrl);
                  const mReportUrl = normalizeDeviceReportUrl(
                    data.mobile?.reportUrl || baseReportUrl,
                    targetUrl,
                    'mobile'
                  );
                  const dReportUrl = normalizeDeviceReportUrl(
                    data.desktop?.reportUrl || baseReportUrl,
                    targetUrl,
                    'desktop'
                  );

                  return resolve({
                    success: true,
                    url: targetUrl,
                    pageName: data.pageName || 'Home page',
                    reportUrl: baseReportUrl,
                    mobile: {
                      performance: data.mobile?.performance ?? 0,
                      accessibility: data.mobile?.accessibility ?? 0,
                      bestPractices: data.mobile?.bestPractices ?? 0,
                      seo: data.mobile?.seo ?? 0,
                      totalBlockingTime: data.mobile?.totalBlockingTime ?? 0,
                      reportUrl: mReportUrl,
                      screenshotUrl: mImgbbUrl,
                      imgbbUrl: mImgbbUrl,
                      directImageUrl: mDirectUrl,
                      screenshotData: mDataUri,
                    },
                    desktop: {
                      performance: data.desktop?.performance ?? 0,
                      accessibility: data.desktop?.accessibility ?? 0,
                      bestPractices: data.desktop?.bestPractices ?? 0,
                      seo: data.desktop?.seo ?? 0,
                      totalBlockingTime: data.desktop?.totalBlockingTime ?? 0,
                      reportUrl: dReportUrl,
                      screenshotUrl: dImgbbUrl,
                      imgbbUrl: dImgbbUrl,
                      directImageUrl: dDirectUrl,
                      screenshotData: dDataUri,
                    },
                  });
                }

                return reject(new Error(data.error || 'Playwright PageSpeed audit returned no data'));
              }

              if (error) {
                try { if (fs.existsSync(tempOutputPath)) fs.unlinkSync(tempOutputPath); } catch {}
                return reject(new Error(stderr || error.message || 'Audit failed'));
              }

              try { if (fs.existsSync(tempOutputPath)) fs.unlinkSync(tempOutputPath); } catch {}
              reject(new Error('No audit output received'));
            } catch (parseErr) {
              try { if (fs.existsSync(tempOutputPath)) fs.unlinkSync(tempOutputPath); } catch {}
              reject(parseErr);
            }
          }
        );
      })
  );
}
