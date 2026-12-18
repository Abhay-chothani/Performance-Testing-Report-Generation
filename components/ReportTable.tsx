'use client';

import React, { useState } from 'react';
import { PageAuditItem, ScreenType } from '@/lib/types';
import { getItemDeviceReportUrl } from '@/lib/reportUrl';
import { resolveDisplayPageName } from '@/lib/pageName';
import { ExternalLink, Image as ImageIcon, RotateCw, Edit3, Check, Copy } from 'lucide-react';
import { ScreenshotModal } from './ScreenshotModal';
import { useToast } from './ToastProvider';

interface ReportTableProps {
  items: PageAuditItem[];
  onCommentChange: (itemId: string, screenType: ScreenType, comment: string) => void;
  onPageNameChange: (itemId: string, pageName: string) => void;
  onReauditUrl?: (url: string, itemId: string) => void;
  isAuditing?: boolean;
}

const FINISHED_AUDIT_STATUSES = new Set(['completed', 'error', 'failed', 'stopped']);
const RUNNING_AUDIT_STATUSES = new Set(['running', 'generating', 'loading']);

/**
 * Determines whether the row's Re-audit action is ready, currently generating,
 * or still queued/pending so queued rows cannot trigger duplicate audits.
 */
function getReauditButtonState(
  item: PageAuditItem,
  isRowLoading: boolean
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
}) => {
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
      <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400">
          📊
        </div>
        <h3 className="text-base font-bold text-slate-700">No Audits Run Yet</h3>
        <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
          Paste URLs above and click &quot;Run PageSpeed Audit&quot; or click &quot;Load Book.xlsx Report&quot; to preview the exact spreadsheet report.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl shadow-sm overflow-hidden mb-12">
      {/* Table Container with smooth horizontal touch scroll */}
      <div className="w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 [-webkit-overflow-scrolling:touch]">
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
              const reauditState = getReauditButtonState(item, isRowLoading);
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
                            className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-slate-700 transition"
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
