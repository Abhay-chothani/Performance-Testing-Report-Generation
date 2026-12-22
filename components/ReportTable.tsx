'use client';

import React, { useState } from 'react';
import { PageAuditItem, ScreenType } from '@/lib/types';
import { getItemDeviceReportUrl } from '@/lib/reportUrl';
import { resolveDisplayPageName } from '@/lib/pageName';
import { ExternalLink, Image as ImageIcon, RotateCw, Edit3, Check, Copy, Smartphone, Monitor, MessageSquare } from 'lucide-react';
import { ScreenshotModal } from './ScreenshotModal';
import { useToast } from './ToastProvider';

interface ReportTableProps {
  items: PageAuditItem[];
  onCommentChange: (itemId: string, screenType: ScreenType, comment: string) => void;
  onPageNameChange: (itemId: string, pageName: string) => void;
  onReauditUrl?: (url: string, itemId: string) => void;
  isAuditing?: boolean;
  concurrency?: number;
}

const FINISHED_AUDIT_STATUSES = new Set(['completed', 'error', 'failed', 'stopped']);
const RUNNING_AUDIT_STATUSES = new Set(['running', 'generating', 'loading']);

/**
 * Determines whether the row's Re-audit action is ready, currently generating,
 * or still queued/pending so queued rows cannot trigger duplicate audits.
 */
function isRowScreenshotPending(item: PageAuditItem): boolean {
  const m = item.mobile;
  const d = item.desktop;
  const capturing = Boolean(m?.capturingScreenshot || d?.capturingScreenshot);
  const mUploading =
    m?.status === 'completed' && !m.imgbbUrl && !m.screenshotUrl && Boolean(m.screenshotDataUri);
  const dUploading =
    d?.status === 'completed' && !d.imgbbUrl && !d.screenshotUrl && Boolean(d.screenshotDataUri);
  return capturing || mUploading || dUploading;
}

function getReauditButtonState(
  item: PageAuditItem,
  isRowLoading: boolean,
  options?: {
    isAuditing?: boolean;
    concurrency?: number;
    activeRunningCount?: number;
  }
): {
  disabled: boolean;
  isGenerating: boolean;
  title: string;
} {
  const itemStatus = String(item.status || 'pending').toLowerCase();
  const mobileStatus = String(item.mobile?.status || 'pending').toLowerCase();
  const desktopStatus = String(item.desktop?.status || 'pending').toLowerCase();

  const isGenerating =
    isRowLoading ||
    RUNNING_AUDIT_STATUSES.has(itemStatus) ||
    RUNNING_AUDIT_STATUSES.has(mobileStatus) ||
    RUNNING_AUDIT_STATUSES.has(desktopStatus);

  if (isGenerating) {
    return {
      disabled: true,
      isGenerating: true,
      title: 'Audit in progress...',
    };
  }

  if (isRowScreenshotPending(item)) {
    return {
      disabled: true,
      isGenerating: true,
      title: 'Screenshot capture/upload in progress...',
    };
  }

  if (options?.isAuditing) {
    return {
      disabled: true,
      isGenerating: false,
      title: 'Wait for active batch audit & uploads to finish',
    };
  }

  const maxConcurrency = Math.max(1, options?.concurrency ?? 1);
  const activeCount = options?.activeRunningCount ?? 0;
  if (activeCount >= maxConcurrency) {
    return {
      disabled: true,
      isGenerating: false,
      title: `Concurrency limit reached (${activeCount}/${maxConcurrency} active)`,
    };
  }

  const areBothFinished =
    FINISHED_AUDIT_STATUSES.has(itemStatus) &&
    FINISHED_AUDIT_STATUSES.has(mobileStatus) &&
    FINISHED_AUDIT_STATUSES.has(desktopStatus);

  if (areBothFinished) {
    return {
      disabled: false,
      isGenerating: false,
      title: 'Re-audit URL',
    };
  }

  return {
    disabled: true,
    isGenerating: false,
    title: 'Audit not started yet',
  };
}

const METRIC_HEADER_CLASS =
  'border border-black px-2 py-2.5 text-center w-[130px] min-w-[130px] max-w-[130px] whitespace-normal leading-tight align-middle';
const METRIC_CELL_CLASS =
  'border border-black px-2 py-1.5 text-center w-[130px] min-w-[130px] max-w-[130px] align-middle';
const METRIC_BOX_BASE =
  'w-full max-w-[84px] h-8 mx-auto rounded-md flex items-center justify-center text-sm transition-all';

export const ReportTable: React.FC<ReportTableProps> = ({
  items,
  onCommentChange,
  onPageNameChange,
  onReauditUrl,
  isAuditing,
  concurrency = 1,
}) => {
  const activeRunningCount = items.filter((item) => {
    const itemStatus = String(item.status || 'pending').toLowerCase();
    const mobileStatus = String(item.mobile?.status || 'pending').toLowerCase();
    const desktopStatus = String(item.desktop?.status || 'pending').toLowerCase();
    return (
      RUNNING_AUDIT_STATUSES.has(itemStatus) ||
      RUNNING_AUDIT_STATUSES.has(mobileStatus) ||
      RUNNING_AUDIT_STATUSES.has(desktopStatus) ||
      isRowScreenshotPending(item)
    );
  }).length;
  // Screenshot modal state
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    pageName: string;
    pageUrl: string;
    screenType: ScreenType;
    screenshotUrl: string | null;
    screenshotDataUri?: string | null;
  }>({
    isOpen: false,
    pageName: '',
    pageUrl: '',
    screenType: 'Mobile',
    screenshotUrl: null,
  });

  // Inline editing for page name
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [tempName, setTempName] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const { showToast } = useToast();

  const handleCopyReportLink = async (key: string, reportUrl: string) => {
    try {
      await navigator.clipboard.writeText(reportUrl);
      setCopiedKey(key);
      showToast({
        type: 'success',
        title: 'Link Copied',
        message: 'Google PageSpeed Insights URL copied to clipboard.',
      });
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      showToast({
        type: 'error',
        title: 'Copy Failed',
        message: 'Failed to copy report URL.',
      });
    }
  };

  const openScreenshot = (
    item: PageAuditItem,
    screenType: ScreenType
  ) => {
    const metrics = screenType === 'Mobile' ? item.mobile : item.desktop;
    setModalState({
      isOpen: true,
      pageName: item.pageName,
      pageUrl: item.pageUrl,
      screenType,
      screenshotUrl: metrics.screenshotUrl,
      screenshotDataUri: metrics.screenshotDataUri,
    });
  };

  const getScoreCellStyle = (score: number | null, isLoading: boolean = false) => {
    if (isLoading || score === null || score === undefined) {
      return 'bg-slate-50 text-slate-400 font-normal';
    }
    if (score >= 90) {
      return 'bg-[#38761D] text-white font-bold';
    }
    if (score >= 50) {
      return 'bg-[#FFFF00] text-black font-bold';
    }
    return 'bg-[#FF0000] text-white font-bold';
  };

  const renderMetricCell = (
    value: number | null,
    isLoading: boolean,
    isTbt: boolean = false
  ) => {
    const isEmptyOrLoading = isLoading || value === null || value === undefined;
    const boxStyle = isEmptyOrLoading
      ? 'bg-slate-50 text-slate-400 font-normal'
      : isTbt
      ? 'bg-slate-100/80 text-slate-800 font-semibold font-mono'
      : getScoreCellStyle(value, false);

    return (
      <td className={METRIC_CELL_CLASS}>
        <div className={`${METRIC_BOX_BASE} ${boxStyle}`}>
          {isLoading ? '...' : value !== null && value !== undefined ? `${value}` : '-'}
        </div>
      </td>
    );
  };

  if (items.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-12 text-center text-slate-500 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400">
          📊
        </div>
        <h3 className="text-base font-bold text-slate-700">No Audits Run Yet</h3>
        <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-md mx-auto">
          Paste URLs above and click &quot;Run PageSpeed Audit&quot; or click &quot;Load Book.xlsx Report&quot; to preview the exact spreadsheet report.
        </p>
      </div>
    );
  }

  const renderCardMetric = (label: string, value: number | null, isLoading: boolean) => {
    const isEmpty = value === null || value === undefined;
    const isYellow = !isLoading && !isEmpty && value >= 50 && value < 90;
    const boxStyle = isLoading
      ? 'bg-slate-200/80 border border-slate-200/60 animate-pulse'
      : isEmpty
      ? 'bg-slate-50 text-slate-400 font-normal border border-slate-200'
      : `${getScoreCellStyle(value, false)} shadow-sm${isYellow ? ' border border-amber-300/80' : ''}`;

    return (
      <div className="flex flex-col items-center gap-1 min-w-0">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 truncate w-full text-center">
          {label}
        </span>
        <div
          className={`w-full h-10 rounded-xl flex items-center justify-center text-sm font-extrabold tabular-nums transition-all ${boxStyle}`}
        >
          {isLoading ? (
            <span className="sr-only">Loading {label}</span>
          ) : !isEmpty ? (
            `${value}`
          ) : (
            '-'
          )}
        </div>
      </div>
    );
  };

  const getTbtBadgeClass = (tbt: number | null | undefined, isLoading: boolean) => {
    if (isLoading) {
      return 'bg-slate-200/80 border-slate-200/60 text-transparent animate-pulse min-w-[68px]';
    }
    if (tbt === null || tbt === undefined) {
      return 'bg-white border-slate-200 text-slate-500';
    }
    if (tbt <= 200) {
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    }
    if (tbt <= 600) {
      return 'bg-amber-50 border-amber-200 text-amber-800';
    }
    return 'bg-rose-50 border-rose-200 text-rose-800';
  };

  const renderCardDevicePanel = (
    item: PageAuditItem,
    screenType: ScreenType,
    isCompleted: boolean,
    isRunning: boolean,
    screenshotUrl: string | null | undefined,
    reportUrl: string | null | undefined
  ) => {
    const isMobile = screenType === 'Mobile';
    const metrics = isMobile ? item.mobile : item.desktop;
    const copyId = `${item.id}-${isMobile ? 'm' : 'd'}`;
    const isStatusBusy =
      isRunning ||
      Boolean(metrics.capturingScreenshot) ||
      (isCompleted && Boolean(metrics.screenshotDataUri));

    return (
      <div
        className={`rounded-xl border p-3.5 space-y-3 shadow-sm ${
          isMobile
            ? 'bg-gradient-to-b from-blue-50/70 to-white border-blue-200/80'
            : 'bg-gradient-to-b from-purple-50/70 to-white border-purple-200/80'
        }`}
      >
        {/* Device Header + Color-Coded TBT Pill */}
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-extrabold tracking-tight ${
              isMobile ? 'text-blue-700' : 'text-purple-700'
            }`}
          >
            {isMobile ? <Smartphone className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
            <span>{screenType}</span>
            {isRunning && (
              <span
                className={`inline-block w-2 h-2 rounded-full animate-pulse ${
                  isMobile ? 'bg-blue-500' : 'bg-purple-500'
                }`}
                aria-hidden="true"
              />
            )}
          </span>
          <span
            className={`inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-mono tabular-nums ${getTbtBadgeClass(
              metrics.totalBlockingTime,
              isRunning
            )}`}
          >
            <span className={isRunning ? 'opacity-0' : 'opacity-70'}>TBT:</span>
            <strong className={isRunning ? 'opacity-0' : 'font-bold'}>
              {metrics.totalBlockingTime !== null && metrics.totalBlockingTime !== undefined
                ? `${metrics.totalBlockingTime}ms`
                : '-'}
            </strong>
          </span>
        </div>

        {/* 4 Score Tiles */}
        <div className="grid grid-cols-4 gap-1.5">
          {renderCardMetric('Perf', metrics.performance, isRunning)}
          {renderCardMetric('Acc', metrics.accessibility, isRunning)}
          {renderCardMetric('BP', metrics.bestPractices, isRunning)}
          {renderCardMetric('SEO', metrics.seo, isRunning)}
        </div>

        {/* Screenshot & Report Link Actions */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {screenshotUrl && isCompleted ? (
            screenshotUrl === 'Upload failed' ? (
              <div className="inline-flex items-center gap-1.5">
                <span className="min-h-[36px] inline-flex items-center text-[11px] font-medium text-red-600 px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200">
                  Upload failed
                </span>
                {metrics.screenshotDataUri && (
                  <button
                    type="button"
                    onClick={() => openScreenshot(item, screenType)}
                    className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Preview</span>
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openScreenshot(item, screenType)}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:border-blue-300 hover:text-blue-700 transition min-w-0"
              >
                <ImageIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="truncate">Screenshot</span>
              </button>
            )
          ) : isStatusBusy ? (
            <span className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
              <RotateCw className="w-3.5 h-3.5 animate-spin shrink-0 text-amber-600" />
              {metrics.capturingScreenshot
                ? 'Capturing screenshot...'
                : isCompleted
                ? 'Uploading screenshot...'
                : 'Generating report...'}
            </span>
          ) : null}

          {isCompleted && reportUrl && (
            <>
              <a
                href={reportUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-blue-700 hover:bg-blue-50 transition min-w-0"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Report</span>
              </a>
              <button
                type="button"
                onClick={() => handleCopyReportLink(copyId, reportUrl)}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:text-emerald-700 hover:border-emerald-300 transition min-w-0"
                title="Copy PageSpeed report link"
              >
                {copiedKey === copyId ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="text-emerald-700 truncate">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Copy</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>

        {/* Editable QA Comment */}
        <div className="relative">
          <MessageSquare className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={metrics.comment || ''}
            onChange={(e) => onCommentChange(item.id, screenType, e.target.value)}
            placeholder={`Add ${screenType} QA note...`}
            className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-base sm:text-xs bg-white border border-slate-200 focus:border-emerald-500 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none transition"
          />
        </div>
      </div>
    );
  };

  return (
    <div className="mb-12">
      {/* Mobile & Tablet Card View (< lg) */}
      <div
        className={`lg:hidden grid grid-cols-1 gap-4 ${
          items.length === 1 ? '' : 'md:grid-cols-2'
        }`}
      >
        {items.map((item, idx) => {
          const isWideCard =
            items.length === 1 || (items.length % 2 === 1 && idx === items.length - 1);
          const isNameEditing = editingNameId === item.id;
          const hasError = item.status === 'error';

          const isMobileCompleted =
            (item.mobile.status === 'completed' || (item.status === 'completed' && item.mobile.status !== 'error')) &&
            item.mobile.performance !== null;
          const isMobileRunning =
            item.mobile.status === 'running' || (!isMobileCompleted && item.status === 'running' && item.mobile.status !== 'error');
          const mScreenshotUrl = item.mobile.imgbbUrl || item.mobile.screenshotUrl;

          const isDesktopCompleted =
            (item.desktop.status === 'completed' || (item.status === 'completed' && item.desktop.status !== 'error')) &&
            item.desktop.performance !== null;
          const isDesktopRunning =
            item.desktop.status === 'running' || (!isDesktopCompleted && item.status === 'running' && item.desktop.status !== 'error');
          const dScreenshotUrl = item.desktop.imgbbUrl || item.desktop.screenshotUrl;

          const isRowLoading = isMobileRunning || isDesktopRunning;
          const reauditState = getReauditButtonState(item, isRowLoading, {
            isAuditing,
            concurrency,
            activeRunningCount,
          });
          const mobileReportUrl = getItemDeviceReportUrl(item, 'mobile');
          const desktopReportUrl = getItemDeviceReportUrl(item, 'desktop');

          return (
            <article
              key={`card-${item.id || idx}`}
              className={`bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition-shadow overflow-hidden flex flex-col ${
                isWideCard && items.length > 1 ? 'md:col-span-2' : ''
              }`}
            >
              {/* Card Header Strip */}
              <div className="bg-slate-50/90 border-b border-slate-200/80 px-4 py-3 flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-[#B7E1CD] text-black border border-black/20 shrink-0">
                      #{item.srNoMobile}/{item.srNoDesktop}
                    </span>
                    {isNameEditing ? (
                      <div className="flex items-center gap-1 flex-1 min-w-0">
                        <input
                          type="text"
                          value={tempName}
                          onChange={(e) => setTempName(e.target.value)}
                          className="w-full px-2 py-1 text-base sm:text-xs border border-emerald-500 rounded-lg bg-white text-slate-900 focus:outline-none"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              onPageNameChange(item.id, tempName);
                              setEditingNameId(null);
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onPageNameChange(item.id, tempName);
                            setEditingNameId(null);
                          }}
                          className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg shrink-0"
                          aria-label="Save page name"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 min-w-0 flex-1">
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {resolveDisplayPageName(item.pageName, item.pageUrl)}
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNameId(item.id);
                            setTempName(item.pageName);
                          }}
                          className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition shrink-0"
                          title="Edit page name"
                          aria-label="Edit page name"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <a
                    href={item.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={item.pageUrl}
                    className="text-blue-600 hover:text-blue-800 underline flex items-center gap-1 font-mono text-[11px] min-w-0"
                  >
                    <span className="truncate">{item.pageUrl}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>

                {onReauditUrl && (
                  <button
                    type="button"
                    disabled={reauditState.disabled}
                    onClick={() => {
                      if (!reauditState.disabled) {
                        onReauditUrl(item.pageUrl, item.id);
                      }
                    }}
                    className={`min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl border transition shrink-0 ${
                      reauditState.disabled
                        ? 'text-slate-400 bg-slate-50 border-slate-200 opacity-50 cursor-not-allowed'
                        : 'text-slate-600 bg-white border-slate-200 hover:text-emerald-600 hover:bg-emerald-50 hover:border-emerald-200 cursor-pointer'
                    }`}
                    title={reauditState.title}
                    aria-label={reauditState.title}
                  >
                    <RotateCw
                      className={`w-4 h-4 ${
                        reauditState.isGenerating ? 'animate-spin text-emerald-600' : ''
                      }`}
                    />
                  </button>
                )}
              </div>

              {/* Card Body: Paired Mobile & Desktop Score Panels */}
              <div className="p-3.5 sm:p-4 space-y-3 flex-1 flex flex-col">
                <div
                  className={`grid grid-cols-1 min-[560px]:grid-cols-2 gap-3 flex-1 ${
                    isWideCard ? '' : 'md:grid-cols-1'
                  }`}
                >
                  {renderCardDevicePanel(
                    item,
                    'Mobile',
                    isMobileCompleted,
                    isMobileRunning,
                    mScreenshotUrl,
                    mobileReportUrl
                  )}
                  {renderCardDevicePanel(
                    item,
                    'Desktop',
                    isDesktopCompleted,
                    isDesktopRunning,
                    dScreenshotUrl,
                    desktopReportUrl
                  )}
                </div>

                {hasError && item.errorMessage && (
                  <div className="bg-red-50 text-red-700 text-xs px-3 py-2 rounded-lg border border-red-200 break-words">
                    ⚠️ Audit error: {item.errorMessage}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Desktop Exact 12-Column Spreadsheet Table (lg+) */}
      <div className="hidden lg:block bg-white rounded-2xl shadow-sm overflow-hidden">
      {/* Table Container with smooth horizontal touch scroll */}
      <div className="w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 scroll-touch">
        <table className="w-full min-w-[1150px] border-collapse text-xs select-text font-sans">
          {/* Exact Spreadsheet Header Row matching Book.xlsx Row 7 */}
          <thead>
            <tr className="bg-[#B7E1CD] text-black font-bold uppercase tracking-wider text-[11px] border-b border-black">
              <th className="border border-black px-3 py-2.5 text-center w-14 whitespace-nowrap">Sr. No.</th>
              <th className="border border-black px-4 py-2.5 text-left min-w-[200px] whitespace-nowrap">Page Name</th>
              <th className="border border-black px-4 py-2.5 text-left min-w-[280px] whitespace-nowrap">Page URL</th>
              <th className="border border-black px-3 py-2.5 text-center w-24 whitespace-nowrap">Screen Type</th>
              <th className={METRIC_HEADER_CLASS}>Performance</th>
              <th className={METRIC_HEADER_CLASS}>Accessibility</th>
              <th className={METRIC_HEADER_CLASS}>Best Practices</th>
              <th className={METRIC_HEADER_CLASS}>SEO</th>
              <th className={METRIC_HEADER_CLASS}>Total Blocking Time (ms)</th>
              <th className="border border-black px-3 py-2.5 text-left min-w-[170px] whitespace-nowrap">Links</th>
              <th className="border border-black px-3 py-2.5 text-left min-w-[220px] whitespace-nowrap">Link for Detail Description</th>
              <th className="border border-black px-3 py-2.5 text-left min-w-[200px] whitespace-nowrap">Comment</th>
              {onReauditUrl && (
                <th className="border border-black px-2 py-2.5 text-center w-12 whitespace-nowrap">Action</th>
              )}
            </tr>
          </thead>

          <tbody>
            {items.map((item, idx) => {
              const isNameEditing = editingNameId === item.id;
              const hasError = item.status === 'error';
              const isItemRunning = item.status === 'running';

              // Mobile states: independently updates as soon as Mobile check completes
              const isMobileCompleted =
                (item.mobile.status === 'completed' || (item.status === 'completed' && item.mobile.status !== 'error')) &&
                item.mobile.performance !== null;
              const isMobileRunning =
                item.mobile.status === 'running' || (!isMobileCompleted && item.status === 'running' && item.mobile.status !== 'error');
              const mScreenshotUrl = item.mobile.imgbbUrl || item.mobile.screenshotUrl;

              // Desktop states: independently updates as soon as Desktop check completes
              const isDesktopCompleted =
                (item.desktop.status === 'completed' || (item.status === 'completed' && item.desktop.status !== 'error')) &&
                item.desktop.performance !== null;
              const isDesktopRunning =
                item.desktop.status === 'running' || (!isDesktopCompleted && item.status === 'running' && item.desktop.status !== 'error');
              const dScreenshotUrl = item.desktop.imgbbUrl || item.desktop.screenshotUrl;

              // Row loading state (either Mobile or Desktop is auditing)
              const isRowLoading = isMobileRunning || isDesktopRunning;
              const reauditState = getReauditButtonState(item, isRowLoading, {
                isAuditing,
                concurrency,
                activeRunningCount,
              });
              const mobileReportUrl = getItemDeviceReportUrl(item, 'mobile');
              const desktopReportUrl = getItemDeviceReportUrl(item, 'desktop');

              return (
                <React.Fragment key={item.id || idx}>
                  {/* --- ROW 1: MOBILE --- */}
                  <tr className={`hover:bg-slate-50/60 transition-colors ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/30'}`}>
                    {/* 1. Sr. No. Mobile */}
                    <td className="border border-black px-2 py-2 text-center font-mono font-medium text-slate-800 align-middle">
                      {item.srNoMobile}
                    </td>

                    {/* 2. Page Name (Rowspan = 2) */}
                    <td
                      rowSpan={2}
                      className="border border-black px-3 py-2 align-middle font-medium text-slate-900 group relative"
                    >
                      {isNameEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={tempName}
                            onChange={(e) => setTempName(e.target.value)}
                            className="w-full px-2 py-1 text-xs border border-emerald-500 rounded bg-white text-slate-900 focus:outline-none"
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                onPageNameChange(item.id, tempName);
                                setEditingNameId(null);
                              }
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onPageNameChange(item.id, tempName);
                              setEditingNameId(null);
                            }}
                            className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1">
                          <span>{resolveDisplayPageName(item.pageName, item.pageUrl)}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNameId(item.id);
                              setTempName(item.pageName);
                            }}
                            className="opacity-100 xl:opacity-0 xl:group-hover:opacity-100 p-1 text-slate-400 hover:text-slate-700 transition"
                            title="Edit page name"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>

                    {/* 3. Page URL (Rowspan = 2, Clickable Blue Link) */}
                    <td
                      rowSpan={2}
                      className="border border-black px-3 py-2 align-middle max-w-[280px]"
                    >
                      <a
                        href={item.pageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:text-blue-800 underline break-all flex items-center gap-1 font-mono text-[11px]"
                      >
                        <span className="truncate">{item.pageUrl}</span>
                        <ExternalLink className="w-3 h-3 shrink-0 inline" />
                      </a>
                    </td>

                    {/* 4. Screen Type (Mobile) */}
                    <td className="border border-black px-2 py-2 text-center font-semibold text-slate-800 align-middle">
                      <span className="inline-flex items-center gap-1 text-blue-700">
                        Mobile
                      </span>
                    </td>

                    {/* 5-9. Performance, Accessibility, Best Practices, SEO, Total Blocking Time (ms) */}
                    {renderMetricCell(item.mobile.performance, isMobileRunning)}
                    {renderMetricCell(item.mobile.accessibility, isMobileRunning)}
                    {renderMetricCell(item.mobile.bestPractices, isMobileRunning)}
                    {renderMetricCell(item.mobile.seo, isMobileRunning)}
                    {renderMetricCell(item.mobile.totalBlockingTime, isMobileRunning, true)}

                    {/* 10. Links (ImgBB screenshot link) */}
                    <td className="border border-black px-3 py-2 align-middle max-w-[200px]">
                      {mScreenshotUrl && isMobileCompleted ? (
                        mScreenshotUrl === 'Upload failed' ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-red-600 font-medium text-[11px]">Upload failed</span>
                            {item.mobile.screenshotDataUri && (
                              <button
                                type="button"
                                onClick={() => openScreenshot(item, 'Mobile')}
                                className="text-slate-400 hover:text-blue-600 p-0.5 shrink-0 transition"
                                title="Preview screenshot modal"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <a
                              href={mScreenshotUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:text-blue-800 underline truncate block text-[11px] font-mono"
                              title={mScreenshotUrl}
                            >
                              {mScreenshotUrl}
                            </a>
                            <button
                              type="button"
                              onClick={() => openScreenshot(item, 'Mobile')}
                              className="text-slate-400 hover:text-blue-600 p-0.5 shrink-0 transition"
                              title="Preview screenshot modal"
                            >
                              <ImageIcon className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )
                      ) : isMobileRunning || item.mobile.capturingScreenshot || (isMobileCompleted && item.mobile.screenshotDataUri) ? (
                        <span className="text-amber-600 font-medium italic text-[11px] flex items-center gap-1">
                          <RotateCw className="w-3 h-3 animate-spin" />{' '}
                          {item.mobile.capturingScreenshot
                            ? 'Capturing...'
                            : isMobileCompleted
                            ? 'Uploading...'
                            : 'Generating...'}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">-</span>
                      )}
                    </td>

                    {/* 11. Link for Detail Description */}
                    <td className="border border-black px-3 py-2 align-middle max-w-[240px]">
                      {isMobileCompleted && mobileReportUrl ? (
                        <div className="flex items-center gap-1.5">
                          <a
                            href={mobileReportUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:text-blue-800 underline truncate block text-[11px] font-mono"
                            title={mobileReportUrl}
                          >
                            {mobileReportUrl}
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopyReportLink(`${item.id}-m`, mobileReportUrl)}
                            className="text-slate-400 hover:text-emerald-600 p-0.5 shrink-0 transition"
                            title="Copy PageSpeed report link"
                          >
                            {copiedKey === `${item.id}-m` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ) : isMobileRunning || item.mobile.capturingScreenshot || (isMobileCompleted && item.mobile.screenshotDataUri) ? (
                        <span className="text-amber-600 font-medium italic text-[11px] flex items-center gap-1">
                          <RotateCw className="w-3 h-3 animate-spin" />{' '}
                          {item.mobile.capturingScreenshot
                            ? 'Capturing...'
                            : isMobileCompleted
                            ? 'Uploading...'
                            : 'Generating...'}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">-</span>
                      )}
                    </td>

                    {/* 12. Comment (Editable Input) */}
                    <td className="border border-black px-2 py-1 align-middle">
                      <input
                        type="text"
                        value={item.mobile.comment || ''}
                        onChange={(e) => onCommentChange(item.id, 'Mobile', e.target.value)}
                        placeholder="Add QA note..."
                        className="w-full px-2 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-emerald-500 rounded bg-transparent focus:bg-white text-slate-800 focus:outline-none transition"
                      />
                    </td>

                    {/* Action (Reaudit) (Rowspan=2) */}
                    {onReauditUrl && (
                      <td
                        rowSpan={2}
                        className="border border-black px-2 py-2 text-center align-middle"
                      >
                        <button
                          type="button"
                          disabled={reauditState.disabled}
                          onClick={() => {
                            if (!reauditState.disabled) {
                              onReauditUrl(item.pageUrl, item.id);
                            }
                          }}
                          className={`p-1.5 rounded-lg transition ${
                            reauditState.disabled
                              ? 'text-slate-400 opacity-40 cursor-not-allowed'
                              : 'text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 cursor-pointer'
                          }`}
                          title={reauditState.title}
                          aria-label={reauditState.title}
                        >
                          <RotateCw
                            className={`w-3.5 h-3.5 ${
                              reauditState.isGenerating ? 'animate-spin text-emerald-600' : ''
                            }`}
                          />
                        </button>
                      </td>
                    )}
                  </tr>

                  {/* --- ROW 2: DESKTOP --- */}
                  <tr className={`hover:bg-slate-50/60 transition-colors ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/30'}`}>
                    {/* 1. Sr. No. Desktop */}
                    <td className="border border-black px-2 py-2 text-center font-mono font-medium text-slate-800 align-middle">
                      {item.srNoDesktop}
                    </td>

                    {/* Columns 2 & 3 are vertically merged into Row 1 (rowSpan=2) */}

                    {/* 4. Screen Type (Desktop) */}
                    <td className="border border-black px-2 py-2 text-center font-semibold text-slate-800 align-middle">
                      <span className="inline-flex items-center gap-1 text-purple-700">
                        Desktop
                      </span>
                    </td>

                    {/* 5-9. Performance, Accessibility, Best Practices, SEO, Total Blocking Time (ms) */}
                    {renderMetricCell(item.desktop.performance, isDesktopRunning)}
                    {renderMetricCell(item.desktop.accessibility, isDesktopRunning)}
                    {renderMetricCell(item.desktop.bestPractices, isDesktopRunning)}
                    {renderMetricCell(item.desktop.seo, isDesktopRunning)}
                    {renderMetricCell(item.desktop.totalBlockingTime, isDesktopRunning, true)}

                    {/* 10. Links (ImgBB screenshot link) */}
                    <td className="border border-black px-3 py-2 align-middle max-w-[200px]">
                      {dScreenshotUrl && isDesktopCompleted ? (
                        dScreenshotUrl === 'Upload failed' ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-red-600 font-medium text-[11px]">Upload failed</span>
                            {item.desktop.screenshotDataUri && (
                              <button
                                type="button"
                                onClick={() => openScreenshot(item, 'Desktop')}
                                className="text-slate-400 hover:text-blue-600 p-0.5 shrink-0 transition"
                                title="Preview screenshot modal"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <a
                              href={dScreenshotUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:text-blue-800 underline truncate block text-[11px] font-mono"
                              title={dScreenshotUrl}
                            >
                              {dScreenshotUrl}
                            </a>
                            <button
                              type="button"
                              onClick={() => openScreenshot(item, 'Desktop')}
                              className="text-slate-400 hover:text-blue-600 p-0.5 shrink-0 transition"
                              title="Preview screenshot modal"
                            >
                              <ImageIcon className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )
                      ) : isDesktopRunning || item.desktop.capturingScreenshot || (isDesktopCompleted && item.desktop.screenshotDataUri) ? (
                        <span className="text-amber-600 font-medium italic text-[11px] flex items-center gap-1">
                          <RotateCw className="w-3 h-3 animate-spin" />{' '}
                          {item.desktop.capturingScreenshot
                            ? 'Capturing...'
                            : isDesktopCompleted
                            ? 'Uploading...'
                            : 'Generating...'}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">-</span>
                      )}
                    </td>

                    {/* 11. Link for Detail Description */}
                    <td className="border border-black px-3 py-2 align-middle max-w-[240px]">
                      {isDesktopCompleted && desktopReportUrl ? (
                        <div className="flex items-center gap-1.5">
                          <a
                            href={desktopReportUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:text-blue-800 underline truncate block text-[11px] font-mono"
                            title={desktopReportUrl}
                          >
                            {desktopReportUrl}
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopyReportLink(`${item.id}-d`, desktopReportUrl)}
                            className="text-slate-400 hover:text-emerald-600 p-0.5 shrink-0 transition"
                            title="Copy PageSpeed report link"
                          >
                            {copiedKey === `${item.id}-d` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ) : isDesktopRunning || item.desktop.capturingScreenshot || (isDesktopCompleted && item.desktop.screenshotDataUri) ? (
                        <span className="text-amber-600 font-medium italic text-[11px] flex items-center gap-1">
                          <RotateCw className="w-3 h-3 animate-spin" />{' '}
                          {item.desktop.capturingScreenshot
                            ? 'Capturing...'
                            : isDesktopCompleted
                            ? 'Uploading...'
                            : 'Generating...'}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">-</span>
                      )}
                    </td>

                    {/* 12. Comment (Editable Input) */}
                    <td className="border border-black px-2 py-1 align-middle">
                      <input
                        type="text"
                        value={item.desktop.comment || ''}
                        onChange={(e) => onCommentChange(item.id, 'Desktop', e.target.value)}
                        placeholder="Add QA note..."
                        className="w-full px-2 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-emerald-500 rounded bg-transparent focus:bg-white text-slate-800 focus:outline-none transition"
                      />
                    </td>
                  </tr>

                  {hasError && item.errorMessage && (
                    <tr>
                      <td colSpan={13} className="bg-red-50 text-red-700 text-xs px-4 py-2 border border-red-200">
                        ⚠️ Audit error for {item.pageUrl}: {item.errorMessage}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>

      {/* Screenshot Lightbox Modal */}
      <ScreenshotModal
        isOpen={modalState.isOpen}
        onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
        pageName={modalState.pageName}
        pageUrl={modalState.pageUrl}
        screenType={modalState.screenType}
        screenshotUrl={modalState.screenshotUrl}
        screenshotDataUri={modalState.screenshotDataUri}
      />
    </div>
  );
};
