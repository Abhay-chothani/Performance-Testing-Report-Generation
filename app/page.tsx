'use client';

import React, { useState, useRef, useMemo, useEffect } from 'react';
import { AuditHeader } from '@/components/AuditHeader';
import { UrlInputSection } from '@/components/UrlInputSection';
import { AuditProgress } from '@/components/AuditProgress';
import { ReportStats } from '@/components/ReportStats';
import { ExportToolbar } from '@/components/ExportToolbar';
import { ReportTable } from '@/components/ReportTable';
import { MonthlyScheduleModal } from '@/components/MonthlyScheduleModal';
import { MonthlyReportHistoryModal } from '@/components/MonthlyReportHistoryModal';
import { DEFAULT_METADATA, DEMO_ITEMS } from '@/lib/demoData';
import {
  PageAuditItem,
  ReportMetadata,
  BatchProgress,
  ScreenType,
  SavedReportSnapshot,
  MonthlySchedule,
} from '@/lib/types';
import { runWorkerPool } from '@/lib/concurrencyQueue';
import {
  auditPageWithRetry,
  cancelAllBackgroundUploads,
  DeviceAuditResult,
  enqueueBackgroundScreenshotUpload,
  enqueueMissingScreenshotCapture,
} from '@/lib/auditEngine';
import { normalizeDeviceReportUrl } from '@/lib/reportUrl';
import { derivePageName, resolveDisplayPageName } from '@/lib/pageName';
import { History, ArrowLeft, Key, AlertTriangle, RotateCw, ExternalLink } from 'lucide-react';

/**
 * Clears auto-populated failure comments (such as "Audit failed") while preserving
 * any custom QA note entered by the user.
 */
function clearAutoFailureComment(
  comment?: string | null,
  previousError?: string | null
): string {
  const raw = comment ?? '';
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return '';
  if (normalized === 'audit failed') return '';
  if (previousError && normalized === previousError.trim().toLowerCase()) return '';
  return raw;
}

export default function HomePage() {
  const [metadata, setMetadata] = useState<ReportMetadata>(DEFAULT_METADATA);
  const [apiKey, setApiKey] = useState<string>('');
  const [hasServerApiKey, setHasServerApiKey] = useState<boolean>(false);
  const [urlsText, setUrlsText] = useState<string>('https://www.girirajdigital.com/');
  const [concurrency, setConcurrency] = useState<number>(2); // Default: 2 Parallel (Recommended)
  const [items, setItems] = useState<PageAuditItem[]>([]);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterScore, setFilterScore] = useState<'all' | 'needs-work' | 'critical'>('all');
  const [rateLimitBanner, setRateLimitBanner] = useState<string | null>(null);

  // Persist Google PageSpeed API key in localStorage & check server-side key status
  useEffect(() => {
    try {
      const savedKey = window.localStorage.getItem('gd_pagespeed_api_key');
      if (savedKey) setApiKey(savedKey);
    } catch {
      // ignore storage errors
    }

    fetch('/api/config/status')
      .then((res) => res.json())
      .then((data) => {
        if (typeof data?.hasPageSpeedApiKey === 'boolean') {
          setHasServerApiKey(data.hasPageSpeedApiKey);
        }
      })
      .catch(() => undefined);
  }, []);

  const handleApiKeyChange = (newKey: string) => {
    setApiKey(newKey);
    try {
      if (newKey.trim()) {
        window.localStorage.setItem('gd_pagespeed_api_key', newKey.trim());
      } else {
        window.localStorage.removeItem('gd_pagespeed_api_key');
      }
    } catch {
      // ignore storage errors
    }
  };

  const [progress, setProgress] = useState<BatchProgress>({
    total: 0,
    completed: 0,
    activeCount: 0,
    activeUrls: [],
    current: 0,
    currentUrl: '',
    currentStrategy: '',
    percentage: 0,
    status: 'idle',
  });

  const [isAuditing, setIsAuditing] = useState(false);
  const cancelRequestedRef = useRef(false);
  const auditAbortControllerRef = useRef<AbortController | null>(null);
  const auditRunIdRef = useRef<number>(0);
  const activeReauditIdsRef = useRef<Set<string>>(new Set());

  // Modal States
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [historyCount, setHistoryCount] = useState<number>(0);

  // Active Historical Snapshot View & Auto-Saved Run Sync
  const [viewingHistoricalReport, setViewingHistoricalReport] = useState<{
    id: string;
    name: string;
    monthYear: string;
    runDate: string;
  } | null>(null);
  const activeSavedReportIdRef = useRef<string | null>(null);
  const pendingHistorySyncRef = useRef(false);
  const itemsRef = useRef<PageAuditItem[]>([]);
  itemsRef.current = items;

  // Persist re-audit or background screenshot upload updates back to saved Report History
  useEffect(() => {
    const targetReportId = viewingHistoricalReport?.id || activeSavedReportIdRef.current;
    if (!pendingHistorySyncRef.current || !targetReportId) return;
    pendingHistorySyncRef.current = false;

    fetch(`/api/reports/${encodeURIComponent(targetReportId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }).catch((err) => console.warn('Failed to sync historical report snapshot:', err));
  }, [items, viewingHistoricalReport]);

  // Fetch initial history count
  useEffect(() => {
    fetch('/api/reports')
      .then((res) => res.json())
      .then((data) => {
        if (data.reports) {
          setHistoryCount(data.reports.length);
        }
      })
      .catch((err) => console.warn('Could not load reports count:', err));
  }, []);

  // Parse URLs currently in textarea
  const extractedUrls = useMemo(() => {
    return urlsText
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter((u) => u.length > 0 && !u.startsWith('#'));
  }, [urlsText]);

  // Load the pre-audited demo report from Book.xlsx
  const handleLoadDemoReport = () => {
    setViewingHistoricalReport(null);
    setRateLimitBanner(null);
    setItems(DEMO_ITEMS);
    setMetadata(DEFAULT_METADATA);
    setProgress({
      total: DEMO_ITEMS.length,
      completed: DEMO_ITEMS.length,
      activeCount: 0,
      activeUrls: [],
      current: DEMO_ITEMS.length,
      currentUrl: '',
      currentStrategy: '',
      percentage: 100,
      status: 'completed',
    });
  };

  const applyDeviceAuditUpdate = (
    itemId: string,
    targetUrl: string,
    screenType: ScreenType,
    devRes: DeviceAuditResult,
    runId?: number,
    signal?: AbortSignal,
    onBackgroundTask?: (p: Promise<void>) => void
  ) => {
    if (signal?.aborted || (typeof runId === 'number' && runId !== auditRunIdRef.current)) {
      return;
    }
    if (devRes.rateLimited || devRes.quotaExhausted) {
      setRateLimitBanner(
        devRes.errorMessage ||
          'Google PageSpeed API 429 rate limit / daily quota reached. Please add a free Google PageSpeed API key below and retry.'
      );
    }

    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const deviceKey = screenType === 'Mobile' ? 'mobile' : 'desktop';
        const prevDevice = item[deviceKey];
        const preservedComment = clearAutoFailureComment(
          prevDevice.comment,
          prevDevice.errorMessage || item.errorMessage
        );
        return {
          ...item,
          pageName: devRes.pageName || item.pageName,
          [deviceKey]: {
            ...devRes.metrics,
            comment: preservedComment || devRes.metrics.comment,
          },
        };
      })
    );

    const screenshotDataUri = devRes.metrics.screenshotDataUri;
    const hasUploadedLink =
      devRes.metrics.imgbbUrl && devRes.metrics.imgbbUrl.startsWith('http');
    if (devRes.success && screenshotDataUri && !hasUploadedLink && !signal?.aborted) {
      const uploadTask = enqueueBackgroundScreenshotUpload(targetUrl, screenType, screenshotDataUri, signal).then(
        ({ imgbbUrl, directImageUrl, cancelled }) => {
          if (cancelled || signal?.aborted || (typeof runId === 'number' && runId !== auditRunIdRef.current)) {
            return;
          }
          setItems((prev) =>
            prev.map((item) => {
              if (item.id !== itemId) return item;
              const deviceKey = screenType === 'Mobile' ? 'mobile' : 'desktop';
              return {
                ...item,
                [deviceKey]: {
                  ...item[deviceKey],
                  screenshotUrl: imgbbUrl,
                  imgbbUrl,
                  directImageUrl: directImageUrl || item[deviceKey].directImageUrl,
                },
              };
            })
          );
          if (viewingHistoricalReport?.id || activeSavedReportIdRef.current) {
            pendingHistorySyncRef.current = true;
          }
        }
      );
      onBackgroundTask?.(uploadTask);
    }
  };

  // Run Batch PageSpeed Audit with Concurrent Worker Pool & Live Independent Updates
  const handleRunAudit = async (
    urls: string[],
    options?: {
      concurrencyOverride?: number;
      scheduleForNotify?: MonthlySchedule;
      siteNameOverride?: string;
    }
  ) => {
    if (urls.length === 0 || isAuditing) return;

    auditAbortControllerRef.current?.abort('Superseded by new audit');
    const controller = new AbortController();
    auditAbortControllerRef.current = controller;
    const runId = ++auditRunIdRef.current;
    cancelRequestedRef.current = false;
    activeSavedReportIdRef.current = null;
    setIsAuditing(true);
    setViewingHistoricalReport(null);
    setRateLimitBanner(null);

    // Initialize all items with pending status
    const initialItems: PageAuditItem[] = urls.map((u, idx) => {
      const srMobile = idx * 2 + 1;
      const srDesktop = idx * 2 + 2;
      return {
        id: `audit-${Date.now()}-${idx}`,
        srNoMobile: srMobile,
        srNoDesktop: srDesktop,
        pageName: derivePageName(u),
        pageUrl: u,
        status: 'pending',
        mobile: {
          screenType: 'Mobile',
          performance: null,
          accessibility: null,
          bestPractices: null,
          seo: null,
          totalBlockingTime: null,
          screenshotUrl: null,
          imgbbUrl: null,
          reportUrl: '',
          comment: '',
          status: 'pending',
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
          reportUrl: '',
          comment: '',
          status: 'pending',
        },
      };
    });

    setItems(initialItems);

    const total = urls.length;
    const backgroundTasks: Promise<void>[] = [];
    let totalBgTasks = 0;
    let remainingBgTasks = 0;
    let inBackgroundPhase = false;

    const trackBackgroundTask = (p: Promise<void>) => {
      totalBgTasks += 1;
      remainingBgTasks += 1;
      const wrapped = p.finally(() => {
        remainingBgTasks = Math.max(0, remainingBgTasks - 1);
        if (inBackgroundPhase && !controller.signal.aborted && runId === auditRunIdRef.current && remainingBgTasks > 0) {
          const doneBg = totalBgTasks - remainingBgTasks;
          const pct = Math.min(99, 95 + Math.round((doneBg / totalBgTasks) * 4));
          setProgress((prev) => ({
            ...prev,
            activeCount: 1,
            activeUrls: [],
            currentUrl: `Finishing screenshot captures & uploads (${remainingBgTasks} remaining)...`,
            percentage: pct,
            status: 'running',
          }));
        }
      });
      backgroundTasks.push(wrapped);
    };

    setProgress({
      total,
      completed: 0,
      activeCount: Math.min(1, total),
      activeUrls: urls.slice(0, 1),
      current: 1,
      currentUrl: urls[0],
      currentStrategy: 'mobile',
      percentage: 0,
      status: 'running',
    });

    // Run Concurrent Worker Pool: 1 URL per worker (Mobile -> 1.5s -> Desktop),
    // 2.5s staggered worker starts (workerIndex * 2500ms), 1-1.5s cooldown between URLs, capped at 5
    const cappedConcurrency = Math.min(5, Math.max(1, options?.concurrencyOverride ?? concurrency));
    await runWorkerPool<string, PageAuditItem>({
      items: urls,
      concurrency: cappedConcurrency,
      staggerDelayMs: 1200,
      cooldownDelayRangeMs: [800, 1200],
      signal: controller.signal,
      isCancelled: () => cancelRequestedRef.current || controller.signal.aborted || runId !== auditRunIdRef.current,
      onItemStart: (currentUrl, idx, activeCount, activeUrls) => {
        if (controller.signal.aborted || runId !== auditRunIdRef.current) return;
        const itemId = initialItems[idx].id;
        // Start unified Mobile + Desktop audit session for this URL
        setItems((prev) =>
          prev.map((item) =>
            item.id === itemId
              ? {
                  ...item,
                  status: 'running',
                  mobile: { ...item.mobile, status: 'running' },
                  desktop: { ...item.desktop, status: 'running' },
                }
              : item
          )
        );

        setProgress((prev) => ({
          ...prev,
          activeCount,
          activeUrls,
          current: idx + 1,
          currentUrl,
          status: 'running',
        }));
      },
      task: async (currentUrl, idx) => {
        if (controller.signal.aborted || runId !== auditRunIdRef.current) {
          return initialItems[idx];
        }
        const itemId = initialItems[idx].id;

        const auditRes = await auditPageWithRetry(currentUrl, apiKey, 2, 3000, {
          signal: controller.signal,
          concurrency: cappedConcurrency,
          isCancelled: () => cancelRequestedRef.current || controller.signal.aborted || runId !== auditRunIdRef.current,
          onDeviceComplete: (screenType, devRes) => {
            applyDeviceAuditUpdate(
              itemId,
              currentUrl,
              screenType,
              devRes,
              runId,
              controller.signal,
              trackBackgroundTask
            );
          },
        });

        if (controller.signal.aborted || runId !== auditRunIdRef.current) {
          return initialItems[idx];
        }

        if (auditRes.rateLimited || auditRes.quotaExhausted) {
          setRateLimitBanner(
            auditRes.errorMessage ||
              'Google PageSpeed API 429 rate limit / daily quota reached. Please add a free Google PageSpeed API key below and retry.'
          );
        }

        setItems((prev) =>
          prev.map((item) => {
            if (item.id !== itemId) return item;
            return {
              ...item,
              pageName: auditRes.pageName || item.pageName,
              analysisBaseUrl: auditRes.analysisBaseUrl,
              reportUrl: auditRes.reportUrl,
              mobile: {
                ...auditRes.mobile,
                screenshotUrl: item.mobile.screenshotUrl || auditRes.mobile.screenshotUrl,
                imgbbUrl: item.mobile.imgbbUrl || auditRes.mobile.imgbbUrl,
                directImageUrl: item.mobile.directImageUrl || auditRes.mobile.directImageUrl,
              },
              desktop: {
                ...auditRes.desktop,
                screenshotUrl: item.desktop.screenshotUrl || auditRes.desktop.screenshotUrl,
                imgbbUrl: item.desktop.imgbbUrl || auditRes.desktop.imgbbUrl,
                directImageUrl: item.desktop.directImageUrl || auditRes.desktop.directImageUrl,
              },
              status: auditRes.success ? 'completed' : 'error',
              errorMessage: auditRes.errorMessage,
            };
          })
        );

        const missingM =
          auditRes.mobile.status === 'completed' &&
          !auditRes.mobile.imgbbUrl &&
          !auditRes.mobile.screenshotDataUri;
        const missingD =
          auditRes.desktop.status === 'completed' &&
          !auditRes.desktop.imgbbUrl &&
          !auditRes.desktop.screenshotDataUri;

        if ((missingM || missingD) && !controller.signal.aborted) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    mobile: missingM ? { ...item.mobile, capturingScreenshot: true } : item.mobile,
                    desktop: missingD ? { ...item.desktop, capturingScreenshot: true } : item.desktop,
                  }
                : item
            )
          );

          const captureTask = enqueueMissingScreenshotCapture(currentUrl, controller.signal).then((rec) => {
            if (rec.cancelled || controller.signal.aborted || runId !== auditRunIdRef.current) return;
            setItems((prev) =>
              prev.map((item) => {
                if (item.id !== itemId) return item;
                const nextBase = rec.analysisBaseUrl || item.analysisBaseUrl || item.reportUrl;
                return {
                  ...item,
                  analysisBaseUrl: nextBase,
                  reportUrl: nextBase,
                  mobile: {
                    ...item.mobile,
                    capturingScreenshot: false,
                    reportUrl: nextBase
                      ? normalizeDeviceReportUrl(nextBase, item.pageUrl, 'mobile')
                      : item.mobile.reportUrl,
                    screenshotUrl: item.mobile.screenshotUrl || rec.mobileImgbbUrl || null,
                    imgbbUrl: item.mobile.imgbbUrl || rec.mobileImgbbUrl || null,
                    directImageUrl: item.mobile.directImageUrl || rec.mobileDirectUrl || undefined,
                    screenshotDataUri: item.mobile.screenshotDataUri || rec.mobileDataUri,
                  },
                  desktop: {
                    ...item.desktop,
                    capturingScreenshot: false,
                    reportUrl: nextBase
                      ? normalizeDeviceReportUrl(nextBase, item.pageUrl, 'desktop')
                      : item.desktop.reportUrl,
                    screenshotUrl: item.desktop.screenshotUrl || rec.desktopImgbbUrl || null,
                    imgbbUrl: item.desktop.imgbbUrl || rec.desktopImgbbUrl || null,
                    directImageUrl: item.desktop.directImageUrl || rec.desktopDirectUrl || undefined,
                    screenshotDataUri: item.desktop.screenshotDataUri || rec.desktopDataUri,
                  },
                };
              })
            );
            if (viewingHistoricalReport?.id || activeSavedReportIdRef.current) {
              pendingHistorySyncRef.current = true;
            }
          });
          trackBackgroundTask(captureTask);
        }

        return initialItems[idx];
      },
      onItemComplete: (_url, _idx, _result, completedCount, totalCount, activeCount, activeUrls) => {
        if (controller.signal.aborted || runId !== auditRunIdRef.current) return;
        const pct = Math.min(95, Math.round((completedCount / totalCount) * 95));
        setProgress((prev) => ({
          ...prev,
          completed: completedCount,
          activeCount,
          activeUrls,
          percentage: pct,
          status: 'running',
        }));
      },
      onItemError: (_url, _idx, _err, completedCount, totalCount, activeCount, activeUrls) => {
        if (controller.signal.aborted || runId !== auditRunIdRef.current) return;
        const pct = Math.min(95, Math.round((completedCount / totalCount) * 95));
        setProgress((prev) => ({
          ...prev,
          completed: completedCount,
          activeCount,
          activeUrls,
          percentage: pct,
          status: 'running',
        }));
      },
    });

    if (controller.signal.aborted || runId !== auditRunIdRef.current) {
      return;
    }

    // Wait for all pending screenshot captures & ImgBB/Freeimage uploads before marking 100% completed
    if (remainingBgTasks > 0) {
      inBackgroundPhase = true;
      setProgress((prev) => ({
        ...prev,
        completed: total,
        activeCount: 1,
        activeUrls: [],
        currentUrl: `Finishing screenshot captures & uploads (${remainingBgTasks} remaining)...`,
        percentage: 95,
        status: 'running',
      }));
      await Promise.allSettled(backgroundTasks);
    }

    if (controller.signal.aborted || runId !== auditRunIdRef.current) {
      return;
    }

    auditAbortControllerRef.current = null;
    setIsAuditing(false);
    setProgress((prev) => ({
      ...prev,
      completed: total,
      activeCount: 0,
      activeUrls: [],
      percentage: 100,
      status: cancelRequestedRef.current ? 'cancelled' : 'completed',
    }));

    // Automatically save completed audit run into Monthly Report History
    const finalItems = itemsRef.current;
    const hasCompletedAny = finalItems.some((i) => i.status === 'completed');
    if (finalItems.length > 0 && (hasCompletedAny || !cancelRequestedRef.current)) {
      const now = new Date();
      const monthYear = `${now.toLocaleString('en-US', { month: 'long' })} ${now.getFullYear()}`;
      const derivedSiteUrl = metadata.siteUrl || urls[0] || '';
      const siteLabel = options?.siteNameOverride || metadata.siteName || 'PageSpeed Audit';
      const reportMetadata: ReportMetadata = {
        ...metadata,
        siteName: siteLabel,
        siteUrl: derivedSiteUrl,
        createdDate: now.toISOString().split('T')[0],
      };
      try {
        const saveRes = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reportName: `${siteLabel} - ${monthYear}`,
            monthYear,
            runDate: now.toISOString(),
            metadata: reportMetadata,
            items: finalItems,
          }),
        });
        if (saveRes.ok) {
          const savedData = await saveRes.json();
          if (savedData?.report?.id) {
            activeSavedReportIdRef.current = savedData.report.id;
            setHistoryCount((c) => c + 1);
          }
        }
      } catch (err) {
        console.warn('Failed to auto-save audit run to Monthly Report History:', err);
      }

      // If triggered from Monthly Schedule, fire optional Resend email (.xlsx attached) / Webhook
      const notifySchedule = options?.scheduleForNotify;
      if (
        !cancelRequestedRef.current &&
        notifySchedule &&
        (notifySchedule.notificationEmail?.trim() || notifySchedule.webhookUrl?.trim())
      ) {
        fetch('/api/schedules/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            schedule: notifySchedule,
            items: finalItems,
            metadata: reportMetadata,
            runDate: now.toISOString(),
          }),
        }).catch((err) => console.warn('Failed to send scheduled audit notification:', err));
      }
    }
  };

  // Re-audit an individual item respecting batch state & selected concurrency limit
  const handleReauditUrl = async (url: string, itemId: string) => {
    const maxConcurrency = Math.min(5, Math.max(1, concurrency));
    if (
      isAuditing ||
      activeReauditIdsRef.current.has(itemId) ||
      activeReauditIdsRef.current.size >= maxConcurrency
    ) {
      return;
    }
    activeReauditIdsRef.current.add(itemId);

    // 1. Immediately reset ONLY this specific row to loading and clear auto-failure comments
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const mComment = clearAutoFailureComment(
          item.mobile.comment,
          item.mobile.errorMessage || item.errorMessage
        );
        const dComment = clearAutoFailureComment(
          item.desktop.comment,
          item.desktop.errorMessage || item.errorMessage
        );
        return {
          ...item,
          status: 'running',
          errorMessage: undefined,
          mobile: {
            ...item.mobile,
            performance: null,
            accessibility: null,
            bestPractices: null,
            seo: null,
            totalBlockingTime: null,
            screenshotUrl: null,
            imgbbUrl: null,
            reportUrl: '',
            comment: mComment,
            errorMessage: undefined,
            status: 'running',
          },
          desktop: {
            ...item.desktop,
            performance: null,
            accessibility: null,
            bestPractices: null,
            seo: null,
            totalBlockingTime: null,
            screenshotUrl: null,
            imgbbUrl: null,
            reportUrl: '',
            comment: dComment,
            errorMessage: undefined,
            status: 'running',
          },
        };
      })
    );

    try {
      const auditRes = await auditPageWithRetry(url, apiKey, 2, 3000, {
        concurrency: maxConcurrency,
        onDeviceComplete: (screenType, devRes) => {
          applyDeviceAuditUpdate(itemId, url, screenType, devRes);
        },
      });

      if (auditRes.rateLimited || auditRes.quotaExhausted) {
        setRateLimitBanner(
          auditRes.errorMessage ||
            'Google PageSpeed API 429 rate limit / daily quota reached. Please add a free Google PageSpeed API key below and retry.'
        );
      }

      if (viewingHistoricalReport?.id || activeSavedReportIdRef.current) {
        pendingHistorySyncRef.current = true;
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const preservedMobileComment = clearAutoFailureComment(
            item.mobile.comment,
            item.mobile.errorMessage || item.errorMessage
          );
          const preservedDesktopComment = clearAutoFailureComment(
            item.desktop.comment,
            item.desktop.errorMessage || item.errorMessage
          );
          return {
            ...item,
            pageName: auditRes.pageName || item.pageName,
            analysisBaseUrl: auditRes.analysisBaseUrl,
            reportUrl: auditRes.reportUrl,
            mobile: {
              ...auditRes.mobile,
              screenshotUrl: item.mobile.screenshotUrl || auditRes.mobile.screenshotUrl,
              imgbbUrl: item.mobile.imgbbUrl || auditRes.mobile.imgbbUrl,
              directImageUrl: item.mobile.directImageUrl || auditRes.mobile.directImageUrl,
              screenshotDataUri: auditRes.mobile.screenshotDataUri || item.mobile.screenshotDataUri,
              comment: preservedMobileComment || auditRes.mobile.comment,
            },
            desktop: {
              ...auditRes.desktop,
              screenshotUrl: item.desktop.screenshotUrl || auditRes.desktop.screenshotUrl,
              imgbbUrl: item.desktop.imgbbUrl || auditRes.desktop.imgbbUrl,
              directImageUrl: item.desktop.directImageUrl || auditRes.desktop.directImageUrl,
              screenshotDataUri: auditRes.desktop.screenshotDataUri || item.desktop.screenshotDataUri,
              comment: preservedDesktopComment || auditRes.desktop.comment,
            },
            status: auditRes.success ? 'completed' : 'error',
            errorMessage: auditRes.errorMessage,
          };
        })
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Re-audit failed';
      if (viewingHistoricalReport?.id || activeSavedReportIdRef.current) {
        pendingHistorySyncRef.current = true;
      }
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const preservedMobileComment = clearAutoFailureComment(
            item.mobile.comment,
            item.mobile.errorMessage || item.errorMessage
          );
          const preservedDesktopComment = clearAutoFailureComment(
            item.desktop.comment,
            item.desktop.errorMessage || item.errorMessage
          );
          return {
            ...item,
            status: 'error',
            errorMessage: msg,
            mobile: {
              ...item.mobile,
              comment: preservedMobileComment || msg,
              status: 'error',
              errorMessage: msg,
            },
            desktop: {
              ...item.desktop,
              comment: preservedDesktopComment || msg,
              status: 'error',
              errorMessage: msg,
            },
          };
        })
      );
    } finally {
      activeReauditIdsRef.current.delete(itemId);
    }
  };

  const abortActiveAudit = (reason: string) => {
    auditRunIdRef.current += 1;
    cancelRequestedRef.current = true;
    if (auditAbortControllerRef.current) {
      auditAbortControllerRef.current.abort(reason);
      auditAbortControllerRef.current = null;
    }
    cancelAllBackgroundUploads();
    setIsAuditing(false);
  };

  const handleCancelAudit = () => {
    abortActiveAudit('Stopped by user');
    setProgress((prev) => ({
      ...prev,
      activeCount: 0,
      activeUrls: [],
      status: 'cancelled',
    }));

    // Keep completed rows intact; immediately reset any running/queued rows to idle
    setItems((prev) =>
      prev.map((item) => {
        const mRunning = item.mobile.status === 'running' || item.mobile.capturingScreenshot;
        const dRunning = item.desktop.status === 'running' || item.desktop.capturingScreenshot;
        const itemRunning = item.status === 'running';
        if (!itemRunning && !mRunning && !dRunning) {
          return item;
        }
        const mDone = item.mobile.status === 'completed';
        const dDone = item.desktop.status === 'completed';
        return {
          ...item,
          status: mDone && dDone ? 'completed' : 'pending',
          mobile: mRunning
            ? { ...item.mobile, status: mDone ? 'completed' : 'pending', capturingScreenshot: false }
            : item.mobile,
          desktop: dRunning
            ? { ...item.desktop, status: dDone ? 'completed' : 'pending', capturingScreenshot: false }
            : item.desktop,
        };
      })
    );
  };

  const handleCommentChange = (itemId: string, screenType: ScreenType, comment: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        if (screenType === 'Mobile') {
          return { ...item, mobile: { ...item.mobile, comment } };
        } else {
          return { ...item, desktop: { ...item.desktop, comment } };
        }
      })
    );
  };

  const handlePageNameChange = (itemId: string, pageName: string) => {
    setItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, pageName } : item))
    );
  };

  const handleClearAll = () => {
    abortActiveAudit('Cleared by user');
    activeSavedReportIdRef.current = null;
    pendingHistorySyncRef.current = false;
    setItems([]);
    setViewingHistoricalReport(null);
    setRateLimitBanner(null);
    setProgress({
      total: 0,
      completed: 0,
      activeCount: 0,
      activeUrls: [],
      current: 0,
      currentUrl: '',
      currentStrategy: '',
      percentage: 0,
      status: 'idle',
    });
  };

  const failedItemsCount = useMemo(
    () =>
      items.filter(
        (i) => i.status === 'error' || i.mobile.status === 'error' || i.desktop.status === 'error'
      ).length,
    [items]
  );

  const handleRetryFailedUrls = async () => {
    const failed = items.filter(
      (i) => i.status === 'error' || i.mobile.status === 'error' || i.desktop.status === 'error'
    );
    if (failed.length === 0 || isAuditing) return;
    cancelRequestedRef.current = false;
    setRateLimitBanner(null);
    for (const item of failed) {
      if (cancelRequestedRef.current) break;
      await handleReauditUrl(item.pageUrl, item.id);
    }
  };

  // View a Saved Historical Report
  const handleViewHistoricalReport = (snapshot: SavedReportSnapshot) => {
    setItems(
      snapshot.items.map((item) => ({
        ...item,
        pageName: resolveDisplayPageName(item.pageName, item.pageUrl),
      }))
    );
    setMetadata(snapshot.metadata || DEFAULT_METADATA);
    setViewingHistoricalReport({
      id: snapshot.id,
      name: snapshot.reportName,
      monthYear: snapshot.monthYear,
      runDate: snapshot.runDate,
    });
    setIsHistoryModalOpen(false);
    setProgress({
      total: snapshot.items.length,
      completed: snapshot.items.length,
      activeCount: 0,
      activeUrls: [],
      current: snapshot.items.length,
      currentUrl: '',
      currentStrategy: '',
      percentage: 100,
      status: 'completed',
    });
  };

  // When a report is generated via "Run Scheduled Audit Now"
  const handleReportGenerated = (snapshot: SavedReportSnapshot) => {
    setHistoryCount((prev) => prev + 1);
    setIsScheduleModalOpen(false);
    handleViewHistoricalReport(snapshot);
  };

  // Filter items by search and score
  const filteredItems = useMemo(() => {
    let result = items;

    // Search term
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      result = result.filter(
        (i) => i.pageName.toLowerCase().includes(q) || i.pageUrl.toLowerCase().includes(q)
      );
    }

    // Filter by Score
    if (filterScore === 'needs-work') {
      result = result.filter(
        (i) =>
          (i.mobile.performance !== null && i.mobile.performance < 90) ||
          (i.desktop.performance !== null && i.desktop.performance < 90)
      );
    } else if (filterScore === 'critical') {
      result = result.filter(
        (i) =>
          (i.mobile.performance !== null && i.mobile.performance < 50) ||
          (i.desktop.performance !== null && i.desktop.performance < 50)
      );
    }

    return result;
  }, [items, searchTerm, filterScore]);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col font-sans">
      {/* Top Header with branding, schedule & history buttons */}
      <AuditHeader
        metadata={metadata}
        onMetadataChange={setMetadata}
        onOpenSchedule={() => setIsScheduleModalOpen(true)}
        onOpenHistory={() => setIsHistoryModalOpen(true)}
        historyCount={historyCount}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8">
        {/* Historical Report Viewing Banner */}
        {viewingHistoricalReport && (
          <div className="bg-gradient-to-r from-teal-900 to-slate-900 border border-teal-700/60 text-white rounded-2xl p-4 mb-6 shadow-lg flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-500/40 flex items-center justify-center text-teal-300 shrink-0">
                <History className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] uppercase font-bold tracking-wider text-teal-400">
                    Viewing Saved Monthly Snapshot
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-teal-500/30 text-teal-200 border border-teal-400/40 whitespace-nowrap">
                    {viewingHistoricalReport.monthYear}
                  </span>
                </div>
                <h3 className="font-bold text-sm text-slate-100 truncate">{viewingHistoricalReport.name}</h3>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              <button
                type="button"
                onClick={() => setIsHistoryModalOpen(true)}
                className="flex-1 sm:flex-none min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition text-center whitespace-nowrap"
              >
                Other Months
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewingHistoricalReport(null);
                  handleLoadDemoReport();
                }}
                className="flex-1 sm:flex-none min-h-[38px] flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl bg-white text-slate-900 hover:bg-slate-100 transition shadow-sm whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>Return to Live Audit</span>
              </button>
            </div>
          </div>
        )}

        {/* Input Section with Parallel Concurrency Selector */}
        <UrlInputSection
          urlsText={urlsText}
          onUrlsTextChange={setUrlsText}
          onRunAudit={handleRunAudit}
          onLoadDemoReport={handleLoadDemoReport}
          isRunning={isAuditing}
          concurrency={concurrency}
          onConcurrencyChange={setConcurrency}
        />

        {/* Live Parallel Progress Bar */}
        <AuditProgress progress={progress} onCancel={handleCancelAudit} />

        {/* 429 Rate Limit / Quota Alert Banner with inline API Key entry & Retry */}
        {rateLimitBanner && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 mb-6 shadow-sm">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700 shrink-0 mt-0.5">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-amber-950">
                    Google PageSpeed Insights Rate Limit / Quota Reached (HTTP 429)
                  </h3>
                  <p className="text-xs text-amber-900 mt-1">{rateLimitBanner}</p>
                  <p className="text-[11px] text-amber-800 mt-1.5">
                    Google limits unauthenticated requests per IP. Enter a free{' '}
                    <a
                      href="https://developers.google.com/speed/docs/insights/v5/get-started"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold inline-flex items-center gap-0.5 hover:text-amber-950"
                    >
                      Google PageSpeed Insights API Key (25,000 free queries/day)
                      <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    or switch Concurrency to <strong>1 Sequential</strong>.
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                <div className="relative">
                  <Key className="w-3.5 h-3.5 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => handleApiKeyChange(e.target.value)}
                    placeholder="Paste Google PageSpeed API Key..."
                    className="w-full sm:w-64 pl-8 pr-3 py-2 text-base sm:text-xs font-mono bg-white border border-amber-300 rounded-xl text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                {failedItemsCount > 0 && (
                  <button
                    type="button"
                    disabled={isAuditing}
                    onClick={handleRetryFailedUrls}
                    className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-sm transition disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Retry Failed ({failedItemsCount})</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Aggregate Stats Summary (updates dynamically in real time) */}
        <ReportStats items={items} />

        {/* Export Toolbar (Search, Filter, Export Excel, Copy Google Sheets) */}
        {items.length > 0 && (
          <ExportToolbar
            items={items}
            metadata={metadata}
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            onClearAll={handleClearAll}
            filterScore={filterScore}
            onFilterScoreChange={setFilterScore}
            isAuditing={isAuditing}
          />
        )}

        {/* Exact Spreadsheet Table (2 rows per URL, 12 columns, live loading states) */}
        <ReportTable
          items={filteredItems}
          onCommentChange={handleCommentChange}
          onPageNameChange={handlePageNameChange}
          onReauditUrl={handleReauditUrl}
          isAuditing={isAuditing}
          concurrency={concurrency}
        />
      </main>

      {/* Monthly Schedule Configuration Panel Modal */}
      <MonthlyScheduleModal
        isOpen={isScheduleModalOpen}
        onClose={() => setIsScheduleModalOpen(false)}
        currentUrls={extractedUrls}
        apiKey={apiKey}
        onReportGenerated={handleReportGenerated}
        onRunLive={(schedule) => {
          const nextConcurrency = Math.min(5, Math.max(1, Number(schedule.concurrency) || 2));
          setUrlsText(schedule.urls.join('\n'));
          setConcurrency(nextConcurrency);
          setMetadata((prev) => ({
            ...prev,
            siteName: schedule.name || prev.siteName,
            siteUrl: schedule.urls[0] || prev.siteUrl,
          }));
          setIsScheduleModalOpen(false);
          void handleRunAudit(schedule.urls, {
            concurrencyOverride: nextConcurrency,
            scheduleForNotify: schedule,
            siteNameOverride: schedule.name,
          });
        }}
      />

      {/* Monthly Report History Drawer/Modal */}
      <MonthlyReportHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        onViewReport={handleViewHistoricalReport}
        onRerunReport={(report) => {
          const reportUrls = report.items.map((i) => i.pageUrl).filter(Boolean);
          if (reportUrls.length === 0) return;
          setUrlsText(reportUrls.join('\n'));
          if (report.metadata) {
            setMetadata(report.metadata);
          }
          setIsHistoryModalOpen(false);
          void handleRunAudit(reportUrls);
        }}
        onReportsChanged={(count) => setHistoryCount(count)}
      />

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 pt-5 pb-safe text-center sm:text-left text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            <strong>PageSpeed QA Report Generator</strong> — Parallel Execution &amp; Automated Monthly Scheduler
          </span>
          <span className="font-mono text-[11px] sm:text-xs text-slate-400">
            Compliant with Book.xlsx exact schema &amp; Lighthouse rules
          </span>
        </div>
      </footer>
    </div>
  );
}
