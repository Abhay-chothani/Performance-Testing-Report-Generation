import { execFile } from 'child_process';
import path from 'path';
import fs from 'fs';
import { saveScreenshot } from './screenshotStore';

export interface LiveAuditOutput {
  success: boolean;
  url: string;
  pageName: string;
  error?: string;
  mobile: {
    performance: number;
    accessibility: number;
    bestPractices: number;
    seo: number;
    totalBlockingTime: number;
    reportUrl: string;
    screenshotUrl?: string;
  };
  desktop: {
    performance: number;
    accessibility: number;
    bestPractices: number;
    seo: number;
    totalBlockingTime: number;
    reportUrl: string;
    screenshotUrl?: string;
  };
}

export async function runPlaywrightLiveAudit(targetUrl: string): Promise<LiveAuditOutput> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(process.cwd(), 'run_pagespeed.py');
    const uniqueId = `audit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const tempOutputPath = path.join(process.cwd(), `.temp_${uniqueId}.json`);

    execFile(
      'python',
      ['-u', scriptPath, targetUrl, tempOutputPath],
      {
        timeout: 90000,
        maxBuffer: 10 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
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
              const auditId = `audit-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
              let mScreenUrl = `https://image.thum.io/get/width/1200/crop/800/${targetUrl}`;
              let dScreenUrl = `https://image.thum.io/get/width/1200/crop/800/${targetUrl}`;

              if (data.mobile?.screenshotData) {
                mScreenUrl = saveScreenshot(`${auditId}-mobile`, data.mobile.screenshotData);
              }
              if (data.desktop?.screenshotData) {
                dScreenUrl = saveScreenshot(`${auditId}-desktop`, data.desktop.screenshotData);
              }

              return resolve({
                success: true,
                url: targetUrl,
                pageName: data.pageName || 'Home page',
                mobile: {
                  performance: data.mobile.performance,
                  accessibility: data.mobile.accessibility,
                  bestPractices: data.mobile.bestPractices,
                  seo: data.mobile.seo,
                  totalBlockingTime: data.mobile.totalBlockingTime,
                  reportUrl: data.mobile.reportUrl,
                  screenshotUrl: mScreenUrl,
                },
                desktop: {
                  performance: data.desktop.performance,
                  accessibility: data.desktop.accessibility,
                  bestPractices: data.desktop.bestPractices,
                  seo: data.desktop.seo,
                  totalBlockingTime: data.desktop.totalBlockingTime,
                  reportUrl: data.desktop.reportUrl,
                  screenshotUrl: dScreenUrl,
                },
              });
            }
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
  });
}
