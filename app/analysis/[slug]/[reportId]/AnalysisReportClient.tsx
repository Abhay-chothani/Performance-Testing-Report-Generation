'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Gauge,
  Globe,
  Image as ImageIcon,
  Key,
  Monitor,
  RefreshCw,
  RotateCw,
  Smartphone,
  AlertTriangle,
} from 'lucide-react';
import {
  buildDevicePageSpeedReportUrl,
  generateReportId,
  getSessionAnalysisReport,
  saveSessionAnalysisReport,
  SessionCachedReport,
} from '@/lib/reportUrl';
import { useToast } from '@/components/ToastProvider';

interface AnalysisReportClientProps {
  slug: string;
  reportId: string;
  targetUrl: string;
  formFactor: 'mobile' | 'desktop';
}

function getScorePalette(score: number | null) {
  if (score === null || score === undefined) {
    return {
      stroke: '#cbd5e1',
      text: 'text-slate-500',
    };
  }
  if (score >= 90) {
    return { stroke: '#0cce6b', text: 'text-emerald-600' };
  }
  if (score >= 50) {
    return { stroke: '#ffa400', text: 'text-amber-600' };
  }
  return { stroke: '#ff4e42', text: 'text-rose-600' };
}

function getVitalStatusColor(metric: string, valStr?: string): string {
  if (!valStr) return 'bg-slate-400';
  const num = parseFloat(valStr.replace(/[^0-9.]/g, ''));
  if (Number.isNaN(num)) return 'bg-emerald-500';
  switch (metric) {
    case 'fcp':
      return num <= 1.8 ? 'bg-[#0cce6b]' : num <= 3.0 ? 'bg-[#ffa400]' : 'bg-[#ff4e42]';
    case 'lcp':
      return num <= 2.5 ? 'bg-[#0cce6b]' : num <= 4.0 ? 'bg-[#ffa400]' : 'bg-[#ff4e42]';
    case 'tbt':
      return num <= 200 ? 'bg-[#0cce6b]' : num <= 600 ? 'bg-[#ffa400]' : 'bg-[#ff4e42]';
    case 'cls':
      return num <= 0.1 ? 'bg-[#0cce6b]' : num <= 0.25 ? 'bg-[#ffa400]' : 'bg-[#ff4e42]';
    case 'si':
      return num <= 3.4 ? 'bg-[#0cce6b]' : num <= 5.8 ? 'bg-[#ffa400]' : 'bg-[#ff4e42]';
    default:
      return 'bg-[#0cce6b]';
  }
}

function ScoreGauge({ label, score }: { label: string; score: number | null }) {
  const safeScore =
    score !== null && score !== undefined
      ? Math.min(100, Math.max(0, Math.round(score)))
      : null;
  const palette = getScorePalette(safeScore);
  const radius = 34;
  const circ = 2 * Math.PI * radius;
  const offset = safeScore !== null ? circ * (1 - safeScore / 100) : circ;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col items-center justify-center shadow-sm">
      <div className="relative w-20 h-20 flex items-center justify-center">
        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
          <circle cx="40" cy="40" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="6" />
          <circle
            cx="40"
            cy="40"
            r={radius}
            fill="none"
            stroke={palette.stroke}
            strokeWidth="6"
            strokeDasharray={circ.toFixed(2)}
            strokeDashoffset={offset.toFixed(2)}
            strokeLinecap="round"
          />
        </svg>
        <span className={`absolute text-xl font-extrabold ${palette.text}`}>
          {safeScore !== null ? safeScore : '-'}
        </span>
      </div>
      <span className="mt-2.5 text-xs sm:text-sm font-bold text-slate-800 text-center">
        {label}
      </span>
    </div>
  );
}

export const AnalysisReportClient: React.FC<AnalysisReportClientProps> = ({
  slug,
  reportId,
  targetUrl,
  formFactor,
}) => {
  const router = useRouter();
  const { showToast } = useToast();

  const [report, setReport] = useState<SessionCachedReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const lastScrollYRef = useRef(0);

  useEffect(() => {
    let rafId: number | null = null;
    lastScrollYRef.current = Math.max(0, window.scrollY);

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        const currentY = Math.max(0, window.scrollY);
        const delta = currentY - lastScrollYRef.current;

        if (currentY < 80) {
          setIsHeaderVisible(true);
          lastScrollYRef.current = currentY;
        } else if (Math.abs(delta) >= 8) {
          setIsHeaderVisible(delta < 0);
          lastScrollYRef.current = currentY;
        }
        rafId = null;
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    try {
      const savedKey = window.localStorage.getItem('gd_pagespeed_api_key');
      if (savedKey) setApiKey(savedKey);
    } catch {
      // ignore
    }
  }, []);

  const fetchReport = useCallback(
    async (overrideApiKey?: string, signal?: AbortSignal) => {
      setIsLoading(true);
      setErrorMsg(null);
      setIsRateLimited(false);

      try {
        const params = new URLSearchParams({
          slug,
          form_factor: formFactor,
          reportId,
        });
        const headers: Record<string, string> = {};
        const keyToUse =
          (overrideApiKey !== undefined ? overrideApiKey : apiKey).trim() ||
          (typeof window !== 'undefined'
            ? window.localStorage.getItem('gd_pagespeed_api_key') || ''
            : '');
        if (keyToUse) {
          headers['x-pagespeed-api-key'] = keyToUse;
        }

        const res = await fetch(`/api/pagespeed?${params.toString()}`, {
          method: 'GET',
          headers,
          signal,
        });
        const json = await res.json();

        if (!res.ok || json.error || !json.data) {
          setIsRateLimited(Boolean(json.rateLimited || res.status === 429));
          setErrorMsg(json.error || `Failed to analyze page (HTTP ${res.status})`);
          return;
        }

        const loaded: SessionCachedReport = {
          reportId: json.reportId || reportId,
          url: json.url || targetUrl,
          pageName: json.pageName || 'Web Page',
          analyzedAt: json.analyzedAt || new Date().toISOString(),
          formFactor,
          performance: json.data.performance ?? null,
          accessibility: json.data.accessibility ?? null,
          bestPractices: json.data.bestPractices ?? null,
          seo: json.data.seo ?? null,
          totalBlockingTime: json.data.totalBlockingTime ?? null,
          vitals: json.data.vitals,
          imgbbUrl: json.data.imgbbUrl,
          directImageUrl: json.data.directImageUrl || null,
          screenshotDataUri: json.data.screenshotDataUri || null,
          diagnostics: json.data.diagnostics,
        };

        setReport(loaded);
        saveSessionAnalysisReport(loaded);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load analysis');
      } finally {
        setIsLoading(false);
      }
    },
    [slug, targetUrl, formFactor, reportId, apiKey]
  );

  useEffect(() => {
    // 1. Fast sessionStorage lookup for `${reportId}_${formFactor}`
    const cached = getSessionAnalysisReport(reportId, formFactor);
    if (cached) {
      setReport(cached);
      setIsLoading(false);
      setErrorMsg(null);
      return;
    }

    // 2. Direct / refresh lookup via Edge-cached GET /api/pagespeed
    const controller = new AbortController();
    fetchReport(undefined, controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId, formFactor, slug]);

  const handleCopyLink = async () => {
    const relativePath = `/analysis/${slug}/${encodeURIComponent(reportId)}?form_factor=${formFactor}`;
    const fullUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${relativePath}`
        : relativePath;

    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      showToast({
        type: 'success',
        title: 'Report Link Copied',
        message: 'Shareable PageSpeed analysis URL copied to clipboard.',
      });
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      showToast({
        type: 'error',
        title: 'Copy Failed',
        message: 'Could not copy link to clipboard.',
      });
    }
  };

  const handleNewTestRun = () => {
    const nextId = generateReportId();
    router.push(`/analysis/${slug}/${nextId}?form_factor=${formFactor}`);
  };

  const handleApiKeyUpdate = (val: string) => {
    setApiKey(val);
    try {
      if (val.trim()) {
        window.localStorage.setItem('gd_pagespeed_api_key', val.trim());
      } else {
        window.localStorage.removeItem('gd_pagespeed_api_key');
      }
    } catch {
      // ignore
    }
  };

  const isMobile = formFactor === 'mobile';
  const displayUrl = report?.url || targetUrl;
  const livePsiUrl = buildDevicePageSpeedReportUrl(displayUrl, formFactor);

  const mobileHref = `/analysis/${slug}/${encodeURIComponent(reportId)}?form_factor=mobile`;
  const desktopHref = `/analysis/${slug}/${encodeURIComponent(reportId)}?form_factor=desktop`;

  const resolvedImgUrl = report?.directImageUrl || report?.screenshotDataUri || null;

  const formattedDate = (() => {
    if (!report?.analyzedAt) return '—';
    try {
      return new Date(report.analyzedAt).toLocaleString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short',
      });
    } catch {
      return report.analyzedAt;
    }
  })();

  const vitals = report?.vitals;
  const tbtDisplay =
    vitals?.tbt ||
    (report?.totalBlockingTime !== null && report?.totalBlockingTime !== undefined
      ? `${report.totalBlockingTime} ms`
      : '—');

  const vitalsList = [
    { key: 'fcp', label: 'First Contentful Paint', value: vitals?.fcp || '—' },
    { key: 'lcp', label: 'Largest Contentful Paint', value: vitals?.lcp || '—' },
    { key: 'tbt', label: 'Total Blocking Time', value: tbtDisplay },
    { key: 'cls', label: 'Cumulative Layout Shift', value: vitals?.cls || '—' },
    { key: 'si', label: 'Speed Index', value: vitals?.speedIndex || '—' },
  ];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Top Bar */}
      <header
        className={`sticky top-0 z-40 bg-slate-900/95 backdrop-blur-md border-b border-slate-800 text-white shadow-lg transition-transform duration-300 ease-out will-change-transform ${
          isHeaderVisible ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-3">
          <div className="flex items-center justify-between md:justify-start gap-2.5 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] md:min-h-0 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </Link>
            <div className="min-w-0 text-right md:text-left">
              <p className="text-xs sm:text-sm font-bold text-white truncate">
                PageSpeed Insights Analysis
              </p>
              <p className="text-[11px] text-emerald-400 font-medium truncate">
                {isLoading
                  ? 'Running live Lighthouse analysis...'
                  : 'Stateless Shareable Report • Edge Cached'}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between md:justify-end gap-2 overflow-x-auto no-scrollbar scroll-touch pb-0.5 md:pb-0">
            {/* Device Switcher */}
            <div className="flex items-center rounded-xl bg-slate-800 p-1 border border-slate-700 shrink-0">
              <Link
                href={mobileHref}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                  isMobile
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Mobile</span>
              </Link>
              <Link
                href={desktopHref}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                  !isMobile
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Desktop</span>
              </Link>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Copy Shareable Link */}
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] md:min-h-0 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition shadow-sm whitespace-nowrap"
                title="Copy full shareable report URL"
                aria-label="Copy shareable report link"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span className="sm:hidden">Copy</span>
                    <span className="hidden sm:inline">Copy Link</span>
                  </>
                )}
              </button>

              {/* Re-test under new ID */}
              <button
                type="button"
                onClick={handleNewTestRun}
                disabled={isLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] md:min-h-0 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition disabled:opacity-50 whitespace-nowrap"
                title="Run a fresh analysis under a new report ID"
                aria-label="Re-test"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Re-test</span>
              </button>

              <a
                href={livePsiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] md:min-h-0 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition whitespace-nowrap"
                title="Open on Google PageSpeed Insights"
                aria-label="Open on PageSpeed.web.dev"
              >
                <span className="hidden md:inline">PageSpeed.web.dev</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Summary Banner */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                    isMobile
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-purple-50 text-purple-700 border-purple-200'
                  }`}
                >
                  {isMobile ? (
                    <Smartphone className="w-3.5 h-3.5" />
                  ) : (
                    <Monitor className="w-3.5 h-3.5" />
                  )}
                  {isMobile ? 'Mobile Report' : 'Desktop Report'}
                </span>
                <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 break-words">
                  {report?.pageName || 'Analyzing Page...'}
                </h1>
              </div>

              <a
                href={displayUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-mono text-blue-600 hover:underline break-all"
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>{displayUrl}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            </div>

            <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>Audited: {formattedDate}</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Run ID: {reportId}
              </span>
            </div>
          </div>
        </section>

        {/* Loading Skeleton State */}
        {isLoading && !report && (
          <section className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                <RotateCw className="w-6 h-6 animate-spin" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Running {isMobile ? 'Mobile' : 'Desktop'} PageSpeed Analysis...
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-lg">
                  Analyzing <span className="font-mono text-slate-700">{displayUrl}</span> via Google Lighthouse. Once complete, this report is cached for fast reloads.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {['Performance', 'Accessibility', 'Best Practices', 'SEO'].map((label) => (
                <div
                  key={label}
                  className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col items-center justify-center shadow-sm animate-pulse"
                >
                  <div className="w-20 h-20 rounded-full border-4 border-slate-200 bg-slate-50" />
                  <span className="mt-2.5 text-xs sm:text-sm font-bold text-slate-400">
                    {label}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Error / Rate Limit Recovery State */}
        {!isLoading && errorMsg && !report && (
          <section className="bg-white rounded-2xl border border-rose-200 shadow-sm p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {isRateLimited
                    ? 'Google PageSpeed API Rate Limit Reached'
                    : 'Analysis Could Not Be Completed'}
                </h2>
                <p className="text-sm text-slate-600 mt-1">{errorMsg}</p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2">
              <div className="relative flex-1">
                <Key className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => handleApiKeyUpdate(e.target.value)}
                  placeholder="Optional: Paste Google PageSpeed API Key..."
                  className="w-full pl-9 pr-3 py-2 text-base sm:text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-emerald-500"
                />
              </div>
              <button
                type="button"
                onClick={() => fetchReport(apiKey)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Retry Analysis</span>
              </button>
              <a
                href={livePsiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition"
              >
                <span>Open on PageSpeed.web.dev</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </section>
        )}

        {/* 4 Category Score Rings */}
        {report && (
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <ScoreGauge label="Performance" score={report.performance} />
            <ScoreGauge label="Accessibility" score={report.accessibility} />
            <ScoreGauge label="Best Practices" score={report.bestPractices} />
            <ScoreGauge label="SEO" score={report.seo} />
          </section>
        )}

        {/* Core Web Vitals Metrics */}
        {report && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-emerald-600" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">
                  Core Web Vitals &amp; Metrics
                </h2>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 font-medium">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#0cce6b]" /> 90–100
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#ffa400]" /> 50–89
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#ff4e42]" /> 0–49
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {vitalsList.map((m) => (
                <div
                  key={m.key}
                  className="bg-slate-50 border border-slate-200/90 rounded-xl p-4 flex flex-col gap-1"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${getVitalStatusColor(
                        m.key,
                        m.value
                      )}`}
                    />
                    <span>{m.label}</span>
                  </div>
                  <div className="text-xl font-extrabold text-slate-900 pl-4">{m.value}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Captured Report Screenshot */}
        {report && (report.imgbbUrl || resolvedImgUrl) && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-indigo-600" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">
                  Captured Audit Screenshot ({isMobile ? 'Mobile' : 'Desktop'})
                </h2>
              </div>
              {report.imgbbUrl && report.imgbbUrl !== 'Upload failed' && (
                <a
                  href={report.imgbbUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-600 hover:underline break-all"
                >
                  <span>{report.imgbbUrl}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
            </div>

            {resolvedImgUrl ? (
              <div className="bg-slate-950/90 rounded-xl p-3 sm:p-4 flex items-center justify-center border border-slate-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resolvedImgUrl}
                  alt={`${report.pageName || displayUrl} ${
                    isMobile ? 'Mobile' : 'Desktop'
                  } Audit Screenshot`}
                  className="w-full h-auto max-h-[75vh] object-contain rounded-lg bg-white"
                />
              </div>
            ) : (
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-6 text-center">
                <p className="text-sm text-slate-600">
                  Screenshot uploaded to ImgBB. Open the link above to view the full image.
                </p>
              </div>
            )}
          </section>
        )}

        {/* Diagnostics & Opportunities */}
        {report?.diagnostics && report.diagnostics.length > 0 && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800 mb-4">
              Diagnostics &amp; Optimization Opportunities
            </h2>
            <div className="divide-y divide-slate-100">
              {report.diagnostics.map((diag) => {
                const isCritical = diag.score !== null && diag.score < 0.5;
                return (
                  <div
                    key={diag.id}
                    className="py-3 first:pt-0 last:pb-0 flex items-start gap-3"
                  >
                    <span
                      className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${
                        isCritical ? 'bg-[#ff4e42]' : 'bg-[#ffa400]'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {diag.title}
                        </h3>
                        {diag.displayValue && (
                          <span className="text-xs font-mono font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                            {diag.displayValue}
                          </span>
                        )}
                      </div>
                      {diag.description && (
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          {diag.description}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {(!report?.diagnostics || report.diagnostics.length === 0) && report && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <p className="text-xs sm:text-sm text-slate-600">
              Core Lighthouse metrics and screenshot loaded for this stateless analysis URL.
            </p>
          </section>
        )}
      </main>
    </div>
  );
};
