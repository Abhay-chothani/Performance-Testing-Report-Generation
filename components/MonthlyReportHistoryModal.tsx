'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  History,
  Download,
  Eye,
  Smartphone,
  Monitor,
  TrendingUp,
  TrendingDown,
  Minus,
  Calendar,
  X,
  Trash2,
  RefreshCw,
  Loader2,
  Search,
  RotateCw,
  Clock,
  Globe,
} from 'lucide-react';
import { SavedReportSnapshot } from '@/lib/types';
import { exportToExcelFile } from '@/lib/excelExport';
import { useToast } from './ToastProvider';

interface MonthlyReportHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onViewReport: (report: SavedReportSnapshot) => void;
  onRerunReport?: (report: SavedReportSnapshot) => void;
  onReportsChanged?: (count: number) => void;
}

interface MonthGroup {
  monthYear: string;
  sortTimestamp: number;
  reports: SavedReportSnapshot[];
  totalRuns: number;
  totalPages: number;
  avgMobilePerformance: number;
  avgDesktopPerformance: number;
  lastUpdatedAt: string;
}

function deriveMonthYear(report: SavedReportSnapshot): string {
  if (report.monthYear && report.monthYear.trim()) return report.monthYear.trim();
  const d = new Date(report.runDate || report.createdAt || Date.now());
  if (isNaN(d.getTime())) return 'Unknown Month';
  return `${d.toLocaleString('en-US', { month: 'long' })} ${d.getFullYear()}`;
}

export const MonthlyReportHistoryModal: React.FC<MonthlyReportHistoryModalProps> = ({
  isOpen,
  onClose,
  onViewReport,
  onRerunReport,
  onReportsChanged,
}) => {
  const [reports, setReports] = useState<SavedReportSnapshot[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const { showToast } = useToast();

  const fetchReports = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/reports', { cache: 'no-store' });
      const data = await res.json();
      if (Array.isArray(data.reports)) {
        setReports(data.reports);
        onReportsChanged?.(data.reports.length);
      }
    } catch (err) {
      console.error('Failed to fetch reports:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void fetchReports();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Dynamically extract available Month/Year tabs in reverse chronological order
  const availableMonths = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of reports) {
      const label = deriveMonthYear(r);
      const ts = new Date(r.updatedAt || r.runDate || r.createdAt || 0).getTime();
      const prev = map.get(label) ?? 0;
      if (ts > prev) map.set(label, ts);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([monthYear]) => monthYear);
  }, [reports]);

  // Reset selectedMonth if it no longer exists (e.g. after deleting last report in that month)
  useEffect(() => {
    if (selectedMonth !== 'all' && !availableMonths.includes(selectedMonth)) {
      setSelectedMonth('all');
    }
  }, [availableMonths, selectedMonth]);

  // Filter reports by selected month and search query (domain/project/report name/page URL)
  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      const monthLabel = deriveMonthYear(r);
      if (selectedMonth !== 'all' && monthLabel !== selectedMonth) {
        return false;
      }
      if (!q) return true;

      const matchesMeta =
        (r.reportName || '').toLowerCase().includes(q) ||
        (r.scheduleName || '').toLowerCase().includes(q) ||
        (r.metadata?.siteName || '').toLowerCase().includes(q) ||
        (r.metadata?.siteUrl || '').toLowerCase().includes(q) ||
        monthLabel.toLowerCase().includes(q);

      if (matchesMeta) return true;

      return (r.items || []).some(
        (item) =>
          (item.pageUrl || '').toLowerCase().includes(q) ||
          (item.pageName || '').toLowerCase().includes(q)
      );
    });
  }, [reports, selectedMonth, searchQuery]);

  // Group filtered reports by Month & Year in reverse chronological order with summary metrics
  const monthGroups = useMemo<MonthGroup[]>(() => {
    const groupsMap = new Map<string, SavedReportSnapshot[]>();
    for (const r of filteredReports) {
      const key = deriveMonthYear(r);
      const list = groupsMap.get(key) || [];
      list.push(r);
      groupsMap.set(key, list);
    }

    const groups: MonthGroup[] = [];
    for (const [monthYear, groupReports] of Array.from(groupsMap.entries())) {
      const sortedReports = [...groupReports].sort(
        (a, b) =>
          new Date(b.updatedAt || b.runDate || b.createdAt || 0).getTime() -
          new Date(a.updatedAt || a.runDate || a.createdAt || 0).getTime()
      );
      const totalRuns = sortedReports.length;
      const totalPages = sortedReports.reduce((sum, r) => sum + (r.totalUrls || r.items?.length || 0), 0);
      const avgMobilePerformance = totalRuns
        ? Math.round(
            sortedReports.reduce((sum, r) => sum + (r.avgMobilePerformance || 0), 0) / totalRuns
          )
        : 0;
      const avgDesktopPerformance = totalRuns
        ? Math.round(
            sortedReports.reduce((sum, r) => sum + (r.avgDesktopPerformance || 0), 0) / totalRuns
          )
        : 0;

      const latestReport = sortedReports[0];
      const lastUpdatedAt =
        latestReport?.updatedAt || latestReport?.runDate || latestReport?.createdAt || '';
      const sortTimestamp = new Date(lastUpdatedAt || 0).getTime();

      groups.push({
        monthYear,
        sortTimestamp,
        reports: sortedReports,
        totalRuns,
        totalPages,
        avgMobilePerformance,
        avgDesktopPerformance,
        lastUpdatedAt,
      });
    }

    return groups.sort((a, b) => b.sortTimestamp - a.sortTimestamp);
  }, [filteredReports]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleDownloadExcel = async (report: SavedReportSnapshot) => {
    setDownloadingId(report.id);
    try {
      const filename = `PageSpeed_QA_Report_${deriveMonthYear(report).replace(/\s+/g, '_')}_${report.metadata?.siteName?.replace(/[^a-zA-Z0-9_-]/g, '_') || 'Audit'}.xlsx`;
      await exportToExcelFile(report.items, report.metadata, filename);
      showToast({
        type: 'success',
        title: 'Excel Downloaded',
        message: `Downloaded ${filename}`,
      });
    } catch (err) {
      console.error('Excel download failed:', err);
      showToast({
        type: 'error',
        title: 'Export Failed',
        message: 'Failed to generate Excel file.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (reportId: string, name: string) => {
    setDeletingId(reportId);
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}`, { method: 'DELETE' });
      if (res.ok) {
        setReports((prev) => {
          const next = prev.filter((r) => r.id !== reportId);
          onReportsChanged?.(next.length);
          return next;
        });
        showToast({
          type: 'success',
          title: 'Report Deleted',
          message: `Removed "${name}" from history.`,
        });
      }
    } catch (err) {
      console.error('Delete error:', err);
      showToast({
        type: 'error',
        title: 'Delete Failed',
        message: 'Could not delete report snapshot.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const getScoreBadge = (score: number) => {
    if (score >= 90) return 'bg-[#38761D] text-white';
    if (score >= 50) return 'bg-[#FFFF00] text-black font-bold';
    return 'bg-[#FF0000] text-white';
  };

  const formatTimestamp = (iso?: string) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const renderTrend = (diff?: number) => {
    if (diff === undefined || diff === null) return null;
    if (diff > 0) {
      return (
        <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
          <TrendingUp className="w-3 h-3" /> +{diff}
        </span>
      );
    }
    if (diff < 0) {
      return (
        <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
          <TrendingDown className="w-3 h-3" /> {diff}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
        <Minus className="w-3 h-3" /> 0
      </span>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white w-[95vw] sm:w-full max-w-5xl max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white p-4 sm:p-6 border-b border-slate-700 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-500/40 flex items-center justify-center text-teal-400 shrink-0">
              <History className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold">Monthly Report History</h2>
                <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-teal-500/20 text-teal-300 border border-teal-500/30 whitespace-nowrap">
                  {reports.length} {reports.length === 1 ? 'Saved Run' : 'Saved Runs'}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate sm:whitespace-normal">
                Automatically grouped by Month &amp; Year from live and scheduled PageSpeed audits
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchReports}
              disabled={isLoading}
              className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
              title="Refresh History"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Dynamic Filter Bar (Month/Year Tabs + Domain/URL Search) */}
        {reports.length > 0 && (
          <div className="px-4 sm:px-6 py-3 bg-white border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            {/* Month/Year Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-touch pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedMonth('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${
                  selectedMonth === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All Months ({reports.length})
              </button>
              {availableMonths.map((month) => (
                <button
                  key={month}
                  type="button"
                  onClick={() => setSelectedMonth(month)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${
                    selectedMonth === month
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {month}
                </button>
              ))}
            </div>

            {/* Search by Domain, Project, or Page URL */}
            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by domain or URL..."
                className="w-full pl-8 pr-3 py-2 sm:py-1.5 text-base sm:text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-none focus:border-teal-500 focus:bg-white"
              />
            </div>
          </div>
        )}

        {/* Content List Grouped by Month & Year */}
        <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain space-y-6 flex-1 min-h-0 bg-slate-50/50">
          {isLoading && reports.length === 0 ? (
            <div className="py-16 text-center text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2 text-teal-500" />
              <p className="text-sm">Loading monthly report history...</p>
            </div>
          ) : reports.length === 0 ? (
            <div className="py-16 text-center bg-white rounded-2xl border border-slate-200 px-6">
              <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="font-bold text-slate-700 text-sm">No Audit Runs Saved Yet</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Run a PageSpeed audit from the dashboard or configure a monthly schedule. Completed runs are automatically saved and grouped by Month &amp; Year here.
              </p>
            </div>
          ) : monthGroups.length === 0 ? (
            <div className="py-14 text-center bg-white rounded-2xl border border-slate-200 px-6">
              <Search className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <h3 className="font-bold text-slate-700 text-sm">No Matching Audits</h3>
              <p className="text-xs text-slate-500 mt-1">
                No saved audits match the selected month or search filter.
              </p>
            </div>
          ) : (
            monthGroups.map((group) => (
              <section key={group.monthYear} className="space-y-3">
                {/* Month Group Header + Dynamic Summary Metrics */}
                <div className="bg-white rounded-xl px-4 py-3 border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <Calendar className="w-4 h-4 text-teal-600 shrink-0" />
                    <h3 className="text-sm font-extrabold text-slate-900">{group.monthYear}</h3>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                      {group.totalRuns} {group.totalRuns === 1 ? 'Run' : 'Runs'} • {group.totalPages}{' '}
                      {group.totalPages === 1 ? 'Page' : 'Pages'}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs flex-wrap">
                    <span className="inline-flex items-center gap-1 text-slate-600">
                      <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                      Avg Mobile:
                      <strong
                        className={`px-1.5 py-0.5 rounded text-[11px] ${getScoreBadge(
                          group.avgMobilePerformance
                        )}`}
                      >
                        {group.avgMobilePerformance}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-600">
                      <Monitor className="w-3.5 h-3.5 text-purple-600" />
                      Avg Desktop:
                      <strong
                        className={`px-1.5 py-0.5 rounded text-[11px] ${getScoreBadge(
                          group.avgDesktopPerformance
                        )}`}
                      >
                        {group.avgDesktopPerformance}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 font-mono">
                      <Clock className="w-3 h-3" />
                      Updated {formatTimestamp(group.lastUpdatedAt)}
                    </span>
                  </div>
                </div>

                {/* Reports within this Month */}
                <div className="space-y-3">
                  {group.reports.map((report) => {
                    const displayUpdated = formatTimestamp(report.updatedAt || report.runDate);

                    return (
                      <div
                        key={report.id}
                        className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm hover:shadow-md transition flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        {/* Left: Domain/Project & Timestamp */}
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                              {report.reportName}
                            </h4>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                              {report.metadata?.siteName || report.scheduleName || 'Audit Run'}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                            {report.metadata?.siteUrl && (
                              <span className="flex items-center gap-1 font-mono text-[11px] truncate max-w-xs">
                                <Globe className="w-3 h-3 text-slate-400 shrink-0" />
                                {report.metadata.siteUrl}
                              </span>
                            )}
                            <span className="flex items-center gap-1 font-mono text-[11px]">
                              <Clock className="w-3 h-3 text-slate-400" />
                              {displayUpdated}
                            </span>
                            <span className="font-semibold text-slate-700">
                              {report.totalUrls} {report.totalUrls === 1 ? 'URL' : 'URLs'} ({report.totalAudits} Audits)
                            </span>
                          </div>

                          <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-500 flex-wrap">
                            <span>
                              Acc: <strong className="text-slate-700">{report.avgMobileAccessibility}</strong>
                            </span>
                            <span>
                              BP: <strong className="text-slate-700">{report.avgMobileBestPractices}</strong>
                            </span>
                            <span>
                              SEO: <strong className="text-slate-700">{report.avgMobileSeo}</strong>
                            </span>
                            <span>
                              TBT: <strong className="text-slate-700">{report.avgMobileTbt} ms</strong>
                            </span>
                          </div>
                        </div>

                        {/* Middle: Scores with Trend Indicators */}
                        <div className="grid grid-cols-2 sm:flex items-center gap-3 sm:gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200 shrink-0 w-full md:w-auto">
                          <div className="text-center min-w-[92px]">
                            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 mb-1">
                              <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                              <span>Mobile</span>
                            </div>
                            <div className="flex items-center justify-center gap-1.5">
                              <span
                                className={`text-sm font-extrabold px-2.5 py-0.5 rounded-md ${getScoreBadge(
                                  report.avgMobilePerformance
                                )}`}
                              >
                                {report.avgMobilePerformance}
                              </span>
                              {renderTrend(report.trends?.mobilePerformanceDiff)}
                            </div>
                          </div>

                          <div className="hidden sm:block w-px h-10 bg-slate-200" />

                          <div className="text-center min-w-[92px]">
                            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 mb-1">
                              <Monitor className="w-3.5 h-3.5 text-purple-600" />
                              <span>Desktop</span>
                            </div>
                            <div className="flex items-center justify-center gap-1.5">
                              <span
                                className={`text-sm font-extrabold px-2.5 py-0.5 rounded-md ${getScoreBadge(
                                  report.avgDesktopPerformance
                                )}`}
                              >
                                {report.avgDesktopPerformance}
                              </span>
                              {renderTrend(report.trends?.desktopPerformanceDiff)}
                            </div>
                          </div>
                        </div>

                        {/* Right: Actions */}
                        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end shrink-0">
                          <button
                            type="button"
                            onClick={() => onViewReport(report)}
                            className="flex-1 md:flex-none min-h-[38px] md:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-teal-50 text-teal-700 hover:bg-teal-100 border border-teal-200 transition"
                            title="Load into main report table"
                          >
                            <Eye className="w-3.5 h-3.5 text-teal-600" />
                            <span>View</span>
                          </button>

                          {onRerunReport && (
                            <button
                              type="button"
                              onClick={() => onRerunReport(report)}
                              className="flex-1 md:flex-none min-h-[38px] md:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 transition"
                              title="Re-run all URLs in this report"
                            >
                              <RotateCw className="w-3.5 h-3.5 text-blue-600" />
                              <span>Re-run</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={downloadingId === report.id}
                            onClick={() => handleDownloadExcel(report)}
                            className="flex-1 md:flex-none min-h-[38px] md:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 transition disabled:opacity-50"
                            title="Download formatted Excel (.xlsx) spreadsheet"
                          >
                            {downloadingId === report.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>Excel</span>
                          </button>

                          <button
                            type="button"
                            disabled={deletingId === report.id}
                            onClick={() => handleDelete(report.id, report.reportName)}
                            className="min-w-[38px] min-h-[38px] md:min-w-0 md:min-h-0 flex items-center justify-center p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 md:border-transparent rounded-xl transition disabled:opacity-50"
                            title="Delete history record"
                            aria-label="Delete history record"
                          >
                            {deletingId === report.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-100 p-4 border-t border-slate-200 text-center text-xs text-slate-500 shrink-0">
          Trend indicators (+ / -) compare each run&apos;s average performance against the previous saved run.
        </div>
      </div>
    </div>
  );
};
