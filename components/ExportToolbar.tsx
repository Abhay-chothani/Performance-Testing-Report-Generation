'use client';

import React, { useState } from 'react';
import { Copy, Check, Search, FileSpreadsheet, Trash2, Filter } from 'lucide-react';
import { PageAuditItem, ReportMetadata } from '@/lib/types';
import { exportToExcelFile } from '@/lib/excelExport';
import { copyForGoogleSheets } from '@/lib/clipboardCopy';
import { CustomSelect, CustomSelectOption } from './CustomSelect';
import { ConfirmModal } from './ConfirmModal';
import { useToast } from './ToastProvider';

interface ExportToolbarProps {
  items: PageAuditItem[];
  metadata: ReportMetadata;
  searchTerm: string;
  onSearchChange: (val: string) => void;
  onClearAll: () => void;
  filterScore: 'all' | 'needs-work' | 'critical';
  onFilterScoreChange: (val: 'all' | 'needs-work' | 'critical') => void;
  isAuditing?: boolean;
}

type ScoreFilter = 'all' | 'needs-work' | 'critical';

const SCORE_FILTER_OPTIONS: CustomSelectOption<ScoreFilter>[] = [
  { value: 'all', label: 'All Scores' },
  { value: 'needs-work', label: 'Needs Work (Perf < 90)' },
  { value: 'critical', label: 'Critical (Perf < 50)' },
];

export const ExportToolbar: React.FC<ExportToolbarProps> = ({
  items,
  metadata,
  searchTerm,
  onSearchChange,
  onClearAll,
  filterScore,
  onFilterScoreChange,
  isAuditing = false,
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const { showToast } = useToast();

  const handleExportExcel = async () => {
    if (items.length === 0) return;
    setIsExporting(true);
    try {
      await exportToExcelFile(items, metadata);
      showToast({
        type: 'success',
        title: 'Excel Exported',
        message: 'Styled 12-column Excel report (.xlsx) downloaded successfully.',
      });
    } catch (err) {
      console.error('Export error:', err);
      showToast({
        type: 'error',
        title: 'Export Failed',
        message: 'Failed to generate Excel file.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyGoogleSheets = async () => {
    if (items.length === 0) return;
    const ok = await copyForGoogleSheets(items, metadata);
    if (ok) {
      setCopied(true);
      showToast({
        type: 'success',
        title: 'Copied for Google Sheets',
        message: 'Formatted table copied to clipboard. Paste directly into Google Sheets.',
      });
      setTimeout(() => setCopied(false), 2500);
    } else {
      showToast({
        type: 'error',
        title: 'Copy Failed',
        message: 'Failed to copy to clipboard.',
      });
    }
  };

  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200/80 mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      {/* Left: Search & Filter */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto lg:flex-1">
        {/* Search */}
        <div className="relative w-full sm:flex-1 sm:min-w-[220px] lg:max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter by Page Name or URL..."
            className="w-full h-10 pl-9 pr-3 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-500 text-slate-800 transition"
          />
        </div>

        {/* Filter Score Custom Dropdown */}
        <CustomSelect<ScoreFilter>
          value={filterScore}
          onChange={onFilterScoreChange}
          options={SCORE_FILTER_OPTIONS}
          leadingIcon={<Filter className="w-3.5 h-3.5 text-indigo-500" />}
          ariaLabel="Filter by score"
        />
      </div>

      {/* Right: Export & Copy Actions */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto lg:justify-end">
        {/* Copy for Google Sheets */}
        <button
          type="button"
          onClick={handleCopyGoogleSheets}
          disabled={items.length === 0}
          className="w-full sm:flex-1 lg:flex-none lg:w-auto min-h-[42px] sm:min-h-0 sm:h-10 flex items-center justify-center gap-1.5 px-4 text-xs sm:text-sm font-bold rounded-xl bg-slate-800 hover:bg-slate-700 text-white shadow-sm transition disabled:opacity-50 whitespace-nowrap"
          title="Copy formatted table to paste directly into Google Sheets (Ctrl+V)"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-emerald-400" />
              <span className="text-emerald-300">Copied for Sheets!</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 text-slate-300" />
              <span>Copy for Google Sheets</span>
            </>
          )}
        </button>

        {/* Export Excel (.xlsx) */}
        <button
          type="button"
          onClick={handleExportExcel}
          disabled={isExporting || items.length === 0}
          className="w-full sm:flex-1 lg:flex-none lg:w-auto min-h-[42px] sm:min-h-0 sm:h-10 flex items-center justify-center gap-2 px-5 text-xs sm:text-sm font-bold rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-md shadow-emerald-600/20 active:scale-[0.98] transition disabled:opacity-50 whitespace-nowrap"
          title="Download styled .xlsx file matching Book.xlsx"
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>{isExporting ? 'Generating Excel...' : 'Export Styled Excel (.xlsx)'}</span>
        </button>

        {/* Clear All */}
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setIsClearConfirmOpen(true)}
            className="w-full sm:w-auto sm:shrink-0 min-h-[42px] sm:min-h-0 sm:h-10 px-3 flex items-center justify-center gap-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 lg:border-transparent rounded-xl transition text-xs font-semibold"
            title="Clear all results"
          >
            <Trash2 className="w-4 h-4" />
            <span className="sm:hidden">Clear All Results</span>
          </button>
        )}
      </div>

      <ConfirmModal
        isOpen={isClearConfirmOpen}
        onClose={() => setIsClearConfirmOpen(false)}
        onConfirm={() => {
          setIsClearConfirmOpen(false);
          onClearAll();
        }}
        title={isAuditing ? 'Stop Audit & Clear All Results?' : 'Clear All Audit Results?'}
        description={
          isAuditing
            ? 'An audit is currently in progress. Clearing will stop the active audit and remove all current PageSpeed data, scores, and QA comments from the table. This action cannot be undone.'
            : 'This will remove all current PageSpeed audit data, scores, and QA comments from the table. This action cannot be undone.'
        }
        cancelLabel="Cancel"
        confirmLabel={isAuditing ? 'Yes, Stop & Clear' : 'Yes, Clear Results'}
      />
    </div>
  );
};
