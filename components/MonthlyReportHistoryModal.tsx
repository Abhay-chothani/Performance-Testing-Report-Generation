'use client';

import React, { useState, useEffect } from 'react';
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
  FileSpreadsheet,
  Trash2,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import { SavedReportSnapshot } from '@/lib/types';
import { exportToExcelFile } from '@/lib/excelExport';
import { useToast } from './ToastProvider';

interface MonthlyReportHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onViewReport: (report: SavedReportSnapshot) => void;
}

export const MonthlyReportHistoryModal: React.FC<MonthlyReportHistoryModalProps> = ({
  isOpen,
  onClose,
  onViewReport,
}) => {
  const [reports, setReports] = useState<SavedReportSnapshot[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { showToast } = useToast();

  const fetchReports = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/reports');
      const data = await res.json();
      if (data.reports) {
        setReports(data.reports);
      }
    } catch (err) {
      console.error('Failed to fetch reports:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchReports();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDownloadExcel = async (report: SavedReportSnapshot) => {
    setDownloadingId(report.id);
    try {
      const filename = `PageSpeed_QA_Report_${report.monthYear.replace(/\s+/g, '_')}_${report.metadata?.siteName?.replace(/[^a-zA-Z0-9_-]/g, '_') || 'Giriraj_Digital'}.xlsx`;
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
    if (!confirm(`Are you sure you want to delete the report snapshot for "${name}"?`)) return;
    try {
      const res = await fetch(`/api/reports/${reportId}`, { method: 'DELETE' });
      if (res.ok) {
        setReports((prev) => prev.filter((r) => r.id !== reportId));
      }
    } catch (err) {
      console.error('Delete error:', err);
    }
  };

  const getScoreBadge = (score: number) => {
    if (score >= 90) return 'bg-[#38761D] text-white';
    if (score >= 50) return 'bg-[#FFFF00] text-black font-bold';
    return 'bg-[#FF0000] text-white';
  };

  const renderTrend = (diff?: number) => {
    if (diff === undefined || diff === null) return null;
    if (diff > 0) {
      return (
        <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
          <TrendingUp className="w-3 h-3" /> ▲ +{diff}
        </span>
      );
    }
    if (diff < 0) {
      return (
        <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
          <TrendingDown className="w-3 h-3" /> ▼ {diff}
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
        className="bg-white w-[95vw] sm:w-full max-w-4xl max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl shadow-2xl border border-slate-200"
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
                  {reports.length} Monthly Snapshots
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate sm:whitespace-normal">
                View past monthly runs, compare performance trends, and download original Excel (.xlsx) files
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
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content List */}
        <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain space-y-4 flex-1 min-h-0 bg-slate-50/50">
          {isLoading && reports.length === 0 ? (
            <div className="py-16 text-center text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2 text-teal-500" />
              <p className="text-sm">Loading monthly report snapshots...</p>
            </div>
          ) : reports.length === 0 ? (
            <div className="py-16 text-center bg-white rounded-2xl border border-slate-200">
              <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="font-bold text-slate-700 text-sm">No Saved Reports Found</h3>
              <p className="text-xs text-slate-500 mt-1">
                Run an audit or configure a recurring monthly schedule to generate snapshots.
              </p>
            </div>
          ) : (
            reports.map((report) => {
              const runDateFormatted = new Date(report.runDate).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={report.id}
                  className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition flex flex-col md:flex-row md:items-center justify-between gap-5"
                >
                  {/* Left: Month Year & Meta */}
                  <div className="space-y-1.5 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-extrabold text-slate-900">{report.monthYear}</h3>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                        {report.scheduleName || report.metadata?.siteName || 'Giriraj Digital QA'}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                      <span className="flex items-center gap-1 font-mono">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Run: {runDateFormatted}
                      </span>
                      <span>•</span>
                      <span className="font-semibold text-slate-700">
                        {report.totalUrls} URLs ({report.totalAudits} Device Audits)
                      </span>
                    </div>

                    <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-500">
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
                  <div className="flex flex-wrap items-center justify-around sm:justify-start gap-3 sm:gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    {/* Mobile Score */}
                    <div className="text-center min-w-[96px] sm:min-w-[110px]">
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

                    {/* Desktop Score */}
                    <div className="text-center min-w-[96px] sm:min-w-[110px]">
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

                  {/* Right: Actions (View Report & Download Excel) */}
                  <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
                    {/* View Report */}
                    <button
                      type="button"
                      onClick={() => onViewReport(report)}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-teal-50 text-teal-700 hover:bg-teal-100 border border-teal-200 transition"
                      title="Load this month's full 12-column table"
                    >
                      <Eye className="w-3.5 h-3.5 text-teal-600" />
                      <span>View Report</span>
                    </button>

                    {/* Download Excel */}
                    <button
                      type="button"
                      disabled={downloadingId === report.id}
                      onClick={() => handleDownloadExcel(report)}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 transition disabled:opacity-50"
                      title="Download formatted Book.xlsx spreadsheet"
                    >
                      {downloadingId === report.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>Download Excel</span>
                    </button>

                    {/* Delete Snapshot */}
                    <button
                      type="button"
                      onClick={() => handleDelete(report.id, report.monthYear)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition"
                      title="Delete snapshot"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-100 p-4 border-t border-slate-200 text-center text-xs text-slate-500">
          Trend indicators (▲ / ▼) reflect score changes compared against the previous month&apos;s audit run.
        </div>
      </div>
    </div>
  );
};
