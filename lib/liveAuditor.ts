import { execFile, spawnSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import { uploadBase64ToImgbb, deriveSlug, cleanBase64 } from './imgbb';
import { resolveAnalysisBaseUrl, normalizeDeviceReportUrl } from './reportUrl';
import { getRemoteBrowserEndpoint, runRemotePlaywrightAudit } from './remotePlaywrightAuditor';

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

async function withPlaywrightSlot<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
  requestedConcurrency?: number
): Promise<T> {
  if (signal?.aborted) {
    throw new Error('Audit cancelled');
  }

  // Respect user-selected concurrency (1 = sequential, 2 = 2 parallel, 3+ = capped at 3 to avoid 429 bursts)
  const maxActive = Math.min(3, Math.max(1, Math.round(requestedConcurrency ?? 2)));
  const minSpacingMs = maxActive === 1 ? 3000 : 1500;

  const state = globalForPlaywright.__pwPacer!;
  const drainQueue = () => {
    while (state.active < maxActive && state.queue.length > 0) {
      const next = state.queue.shift();
      if (next) next();
    }
  };

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      const idx = state.queue.indexOf(tryStart);
      if (idx >= 0) state.queue.splice(idx, 1);
      reject(new Error('Audit cancelled'));
    };
    const tryStart = () => {
      if (signal?.aborted) {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Audit cancelled'));
        return;
      }
      if (state.active < maxActive) {
        signal?.removeEventListener('abort', onAbort);
        state.active++;
        resolve();
      } else {
        state.queue.push(tryStart);
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    tryStart();
  });

  try {
    if (signal?.aborted) {
      throw new Error('Audit cancelled');
    }
    const now = Date.now();
    const waitMs = Math.max(0, state.lastStartMs + minSpacingMs - now);
    state.lastStartMs = now + waitMs;
    if (waitMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(t);
          reject(new Error('Audit cancelled'));
        };
        const t = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, waitMs);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    return await fn();
  } finally {
    state.active = Math.max(0, state.active - 1);
    drainQueue();
  }
}

let cachedPythonExecutable: string | null = null;

/**
 * Resolves a working Python executable that can run Playwright.
 * On Windows, avoids the Microsoft Store `WindowsApps\python.exe` stub by preferring `py`.
 */
function resolvePythonExecutable(): string {
  if (process.env.PYTHON_PATH && process.env.PYTHON_PATH.trim()) {
    return process.env.PYTHON_PATH.trim();
  }
  if (cachedPythonExecutable) return cachedPythonExecutable;

  const candidates =
    process.platform === 'win32'
      ? ['py', 'python', 'python3']
      : ['python3', 'python'];

  for (const cmd of candidates) {
    try {
      const probe = spawnSync(cmd, ['-c', 'import playwright; print("ok")'], {
        timeout: 5000,
        encoding: 'utf-8',
      });
      if (probe.status === 0 && (probe.stdout || '').includes('ok')) {
        cachedPythonExecutable = cmd;
        return cmd;
      }
    } catch {
      // try next candidate
    }
  }

  cachedPythonExecutable = process.platform === 'win32' ? 'py' : 'python3';
  return cachedPythonExecutable;
}

export function isPlaywrightRateLimited(): boolean {
  return Date.now() < (globalForPlaywright.__pwPacer?.rateLimitedUntil ?? 0);
}

export interface LiveAuditOutput {
  success: boolean;
  url: string;
  pageName: string;
  analysisBaseUrl: string;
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
 * Executes a single Playwright live audit attempt inside the sequential pacer slot.
 */
function executePlaywrightOnce(
  targetUrl: string,
  strategy: 'mobile' | 'desktop' | 'both',
  options?: { deferScreenshotUpload?: boolean; timezone?: string; concurrency?: number; signal?: AbortSignal }
): Promise<LiveAuditOutput> {
  return withPlaywrightSlot(
    () =>
      new Promise((resolve, reject) => {
        if (options?.signal?.aborted) {
          return reject(new Error('Audit cancelled'));
        }

        const scriptPath = path.join(process.cwd(), 'run_pagespeed.py');
        const uniqueId = `audit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const tempOutputPath = path.join(process.cwd(), `.temp_${uniqueId}.json`);

        const pythonBin = resolvePythonExecutable();
        const tz = options?.timezone || 'Asia/Kolkata';
        const child = execFile(
          pythonBin,
          ['-u', scriptPath, targetUrl, tempOutputPath, strategy, tz],
          {
            timeout: 240000,
            maxBuffer: 30 * 1024 * 1024,
          },
          async (error, _stdout, stderr) => {
            options?.signal?.removeEventListener('abort', onAbort);
            if (options?.signal?.aborted) {
              try { if (fs.existsSync(tempOutputPath)) fs.unlinkSync(tempOutputPath); } catch {}
              return reject(new Error('Audit cancelled'));
            }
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

                if (data.success) {
                  const slug = deriveSlug(targetUrl);
                  const wantMobile = strategy === 'mobile' || strategy === 'both';
                  const wantDesktop = strategy === 'desktop' || strategy === 'both';

                  if (wantMobile && !data.mobile?.screenshotData) {
                    return reject(new Error('Missing real Mobile full-page screenshot from pagespeed.web.dev'));
                  }
                  if (wantDesktop && !data.desktop?.screenshotData) {
                    return reject(new Error('Missing real Desktop full-page screenshot from pagespeed.web.dev'));
                  }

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
                    ? `data:image/jpeg;base64,${cleanBase64(data.mobile.screenshotData)}`
                    : undefined;
                  const dDataUri = data.desktop?.screenshotData
                    ? `data:image/jpeg;base64,${cleanBase64(data.desktop.screenshotData)}`
                    : undefined;

                  const baseReportUrl = resolveAnalysisBaseUrl(
                    [data.analysisBaseUrl, data.reportUrl, data.desktop?.reportUrl, data.mobile?.reportUrl],
                    targetUrl
                  );
                  const mReportUrl = normalizeDeviceReportUrl(baseReportUrl, targetUrl, 'mobile');
                  const dReportUrl = normalizeDeviceReportUrl(baseReportUrl, targetUrl, 'desktop');

                  return resolve({
                    success: true,
                    url: targetUrl,
                    pageName: data.pageName || 'Home page',
                    analysisBaseUrl: baseReportUrl,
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

                const errMsg = data.error || 'Playwright PageSpeed audit returned no data';
                const err = new Error(errMsg) as Error & { rateLimited?: boolean };
                err.rateLimited = Boolean(data.rateLimited);
                return reject(err);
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

        const onAbort = () => {
          try {
            child.kill();
          } catch {
            // ignore
          }
          try { if (fs.existsSync(tempOutputPath)) fs.unlinkSync(tempOutputPath); } catch {}
          reject(new Error('Audit cancelled'));
        };
        options?.signal?.addEventListener('abort', onAbort, { once: true });
      }),
    options?.signal,
    options?.concurrency
  );
}

/**
 * Opens actual live pagespeed.web.dev in headless Chromium,
 * waits for scores and preview thumbnail to finish loading,
 * captures the real full-page screenshot, and uploads it to ImgBB.
 * Retries automatically on 429 rate limits or transient timeouts.
 */
export async function runPlaywrightLiveAudit(
  targetUrl: string,
  strategy: 'mobile' | 'desktop' | 'both' = 'both',
  options?: { deferScreenshotUpload?: boolean; timezone?: string; concurrency?: number; signal?: AbortSignal }
): Promise<LiveAuditOutput> {
  const remoteWs = getRemoteBrowserEndpoint();
  const MAX_RETRIES = remoteWs ? 1 : 2;
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (options?.signal?.aborted) {
      throw new Error('Audit cancelled');
    }
    try {
      if (remoteWs) {
        return await withPlaywrightSlot(
          () => runRemotePlaywrightAudit(targetUrl, strategy, options),
          options?.signal,
          options?.concurrency
        );
      }
      if (process.env.VERCEL) {
        throw new Error(
          'Local Python Playwright is unavailable on Vercel without BROWSER_WS_ENDPOINT or BROWSERLESS_TOKEN'
        );
      }
      return await executePlaywrightOnce(targetUrl, strategy, options);
    } catch (err: unknown) {
      if (options?.signal?.aborted) {
        throw new Error('Audit cancelled');
      }
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isRateLimited =
        Boolean((err as { rateLimited?: boolean })?.rateLimited) ||
        msg.includes('429') ||
        msg.includes('too many requests') ||
        msg.includes('concurrent') ||
        msg.includes('quota');

      if (attempt < MAX_RETRIES) {
        const jitter = Math.floor(Math.random() * 1500);
        const delayMs = remoteWs
          ? 3000 + jitter
          : isRateLimited
          ? 15000 * (attempt + 1)
          : 5000 * (attempt + 1);
        console.warn(
          `[LiveAuditor] Attempt ${attempt + 1} failed for ${targetUrl} (${isRateLimited ? '429 rate limit' : 'transient'}). Retrying in ${delayMs}ms...`
        );
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            clearTimeout(t);
            reject(new Error('Audit cancelled'));
          };
          const t = setTimeout(() => {
            options?.signal?.removeEventListener('abort', onAbort);
            resolve();
          }, delayMs);
          options?.signal?.addEventListener('abort', onAbort, { once: true });
        });
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Playwright PageSpeed audit failed');
}
