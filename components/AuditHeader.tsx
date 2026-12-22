'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Settings, ShieldCheck, Globe, Calendar, User, Layers, ChevronDown, ChevronUp, Key, History, Menu, X } from 'lucide-react';
import { ReportMetadata } from '@/lib/types';

interface AuditHeaderProps {
  metadata: ReportMetadata;
  onMetadataChange: (newMeta: ReportMetadata) => void;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  hasServerApiKey?: boolean;
  onOpenSchedule?: () => void;
  onOpenHistory?: () => void;
  historyCount?: number;
}

export const AuditHeader: React.FC<AuditHeaderProps> = ({
  metadata,
  onMetadataChange,
  apiKey,
  onApiKeyChange,
  hasServerApiKey = false,
  onOpenSchedule,
  onOpenHistory,
  historyCount = 0,
}) => {
  const [isMetaExpanded, setIsMetaExpanded] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const lastScrollYRef = useRef(0);

  const hasKeyConfigured = Boolean(apiKey.trim()) || hasServerApiKey;

  useEffect(() => {
    if (isMobileMenuOpen || isMetaExpanded) {
      setIsHeaderVisible(true);
      return;
    }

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
  }, [isMobileMenuOpen, isMetaExpanded]);

  useEffect(() => {
    if (typeof window === 'undefined' || !isMobileMenuOpen) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const prevOverflow = document.body.style.overflow;

    const applyLock = () => {
      document.body.style.overflow = mq.matches ? 'hidden' : prevOverflow;
    };

    applyLock();
    mq.addEventListener?.('change', applyLock);

    return () => {
      mq.removeEventListener?.('change', applyLock);
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileMenuOpen]);

  const updateField = (field: keyof ReportMetadata, val: string) => {
    onMetadataChange({ ...metadata, [field]: val });
  };

  return (
    <>
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/60 backdrop-blur-[2px] md:hidden"
          onClick={() => {
            setIsMobileMenuOpen(false);
            setIsMetaExpanded(false);
          }}
          aria-hidden="true"
        />
      )}
      <header
        className={`sticky top-0 z-40 md:max-h-[100dvh] md:flex md:flex-col bg-slate-900/95 backdrop-blur-md border-b border-slate-800 text-white shadow-xl transition-transform duration-300 ease-out will-change-transform ${
          isHeaderVisible ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
      <div className="relative max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-4 md:flex md:flex-col md:min-h-0 md:max-h-[100dvh]">
        {/* Top bar with branding */}
        <div
          className={`flex items-center justify-between gap-2.5 md:gap-4 shrink-0 ${
            isMetaExpanded ? 'md:pb-3 md:border-b md:border-slate-800/80' : ''
          }`}
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 md:shrink-0">
            <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/20 text-white font-black text-base sm:text-xl shrink-0">
              ⚡
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl lg:text-2xl font-extrabold tracking-tight leading-tight sm:whitespace-nowrap bg-gradient-to-r from-white via-slate-100 to-slate-300 bg-clip-text text-transparent">
                PageSpeed QA Report Generator
              </h1>
              <p className="hidden sm:block text-xs sm:text-sm leading-snug text-slate-400">
                Run, track &amp; export automated PageSpeed reports
              </p>
              <p className="sm:hidden text-xs leading-snug text-slate-400">
                Mobile &amp; Desktop Performance Audits
              </p>
            </div>
          </div>

          {/* Mobile compact menu toggle (< md) */}
          <div className="flex items-center gap-2 md:hidden shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsMobileMenuOpen((prev) => {
                  const next = !prev;
                  if (!next) setIsMetaExpanded(false);
                  return next;
                });
              }}
              aria-expanded={isMobileMenuOpen}
              aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu'}
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition shadow-sm"
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              <span
                className={`absolute top-2 right-2 w-2 h-2 rounded-full ${
                  hasKeyConfigured ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Desktop/Tablet Quick Score Legend & Action Buttons (md+) */}
          <div className="hidden md:flex items-center gap-2 flex-wrap justify-end min-w-0">
            {/* Legend */}
            <div className="hidden xl:flex items-center gap-2 bg-slate-950/70 border border-slate-800 px-3 py-1.5 rounded-lg text-xs">
              <span className="hidden 2xl:inline text-slate-400 font-medium mr-1">Lighthouse Scale:</span>
              <span className="inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded bg-[#38761D] text-white">
                90–100
              </span>
              <span className="inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded bg-[#FFFF00] text-black">
                50–89
              </span>
              <span className="inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded bg-[#FF0000] text-white">
                0–49
              </span>
            </div>

            {/* Monthly Schedule Button */}
            {onOpenSchedule && (
              <button
                type="button"
                onClick={onOpenSchedule}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-950/80 hover:bg-emerald-900/90 text-emerald-300 border border-emerald-600/50 transition shadow-sm whitespace-nowrap"
                title="Configure recurring monthly automated PageSpeed audits"
              >
                <Calendar className="w-3.5 h-3.5 text-emerald-400" />
                <span>Monthly Schedule</span>
              </button>
            )}

            {/* Monthly Report History Button */}
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-950/80 hover:bg-teal-900/90 text-teal-300 border border-teal-600/50 transition shadow-sm whitespace-nowrap"
                title="Browse past monthly Excel report snapshots"
              >
                <History className="w-3.5 h-3.5 text-teal-400" />
                <span>Report History</span>
                {historyCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-teal-500/30 text-teal-200 border border-teal-400/40">
                    {historyCount}
                  </span>
                )}
              </button>
            )}

            {/* Toggle Metadata button */}
            <button
              type="button"
              onClick={() => setIsMetaExpanded(!isMetaExpanded)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition shadow-sm whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5 text-teal-400" />
              <span>Report Header &amp; API Key</span>
              {apiKey.trim() ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  Key Set
                </span>
              ) : hasServerApiKey ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  Server Key Active
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  No Key
                </span>
              )}
              {isMetaExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Floating overlay drawer on mobile (< md), inline scrollable area on desktop (md+) */}
        {(isMobileMenuOpen || isMetaExpanded) && (
          <div className="absolute left-0 right-0 top-full z-40 bg-slate-900 border-t border-slate-800/80 border-b border-slate-800 shadow-2xl max-h-[calc(100dvh-100%)] overflow-y-auto overscroll-contain scroll-touch scrollbar-dark px-3 sm:px-6 pt-3 pb-4 md:static md:flex-1 md:min-h-0 md:bg-transparent md:border-t-0 md:border-b-0 md:shadow-none md:px-0 md:pr-1 md:pb-2">
        {/* Collapsible Mobile Menu Drawer (< md) */}
        {isMobileMenuOpen && (
          <div className="md:hidden space-y-2.5 animate-in slide-in-from-top-2 duration-200">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {onOpenSchedule && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenSchedule();
                  }}
                  className="w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-950/80 hover:bg-emerald-900/90 text-emerald-300 border border-emerald-600/50 transition"
                >
                  <Calendar className="w-4 h-4 text-emerald-400" />
                  <span>Monthly Schedule</span>
                </button>
              )}

              {onOpenHistory && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenHistory();
                  }}
                  className="w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-teal-950/80 hover:bg-teal-900/90 text-teal-300 border border-teal-600/50 transition"
                >
                  <History className="w-4 h-4 text-teal-400" />
                  <span>Report History</span>
                  {historyCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/30 text-teal-200 border border-teal-400/40">
                      {historyCount}
                    </span>
                  )}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsMetaExpanded((prev) => !prev)}
              className="w-full min-h-[42px] flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Settings className="w-4 h-4 text-teal-400 shrink-0" />
                <span className="truncate">Report Header &amp; API Key</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {apiKey.trim() ? (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    Key Set
                  </span>
                ) : hasServerApiKey ? (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    Server Key Active
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    No Key
                  </span>
                )}
                {isMetaExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </span>
            </button>

            <div className="flex items-center justify-between gap-2 bg-slate-950/70 border border-slate-800 px-3 py-2 rounded-xl text-[11px]">
              <span className="text-slate-400 font-medium">Lighthouse Scale:</span>
              <div className="flex items-center gap-1.5">
                <span className="font-bold px-2 py-0.5 rounded bg-[#38761D] text-white">90–100</span>
                <span className="font-bold px-2 py-0.5 rounded bg-[#FFFF00] text-black">50–89</span>
                <span className="font-bold px-2 py-0.5 rounded bg-[#FF0000] text-white">0–49</span>
              </div>
            </div>
          </div>
        )}

        {/* Collapsible / Expandable Metadata Inputs (Rows 1-5 of Excel + API Key) */}
        {isMetaExpanded && (
          <div className="mt-4 pt-4 border-t border-slate-800/80 animate-in slide-in-from-top-2 duration-200">
            <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800">
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Excel Spreadsheet Header Metadata (Rows 1–5 in Book.xlsx)
                  </h2>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 mb-3">
                {/* Site Name */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                    <Layers className="w-3.5 h-3.5 text-slate-500" /> Site Name
                  </label>
                  <input
                    type="text"
                    value={metadata.siteName}
                    onChange={(e) => updateField('siteName', e.target.value)}
                    placeholder="e.g. Giriraj Digital"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Site URL */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                    <Globe className="w-3.5 h-3.5 text-slate-500" /> Site URL
                  </label>
                  <input
                    type="text"
                    value={metadata.siteUrl}
                    onChange={(e) => updateField('siteUrl', e.target.value)}
                    placeholder="e.g. https://www.girirajdigital.com/"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Environment */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-500" /> Environment
                  </label>
                  <input
                    type="text"
                    value={metadata.environment}
                    onChange={(e) => updateField('environment', e.target.value)}
                    placeholder="e.g. Live / Staging / UAT"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Created By */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                    <User className="w-3.5 h-3.5 text-slate-500" /> Created By
                  </label>
                  <input
                    type="text"
                    value={metadata.createdBy}
                    onChange={(e) => updateField('createdBy', e.target.value)}
                    placeholder="e.g. Abhay Chothani"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Optional PageSpeed API Key */}
              <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="w-full sm:max-w-md">
                  <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                    <Key className="w-3.5 h-3.5 text-amber-400" /> Optional Google PageSpeed API Key
                  </label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => onApiKeyChange(e.target.value)}
                    placeholder={
                      hasServerApiKey
                        ? 'Server environment key active (enter a key here only to override it)'
                        : 'Optional: Enter Google API key for higher rate limits (works without key)'
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
                  />
                </div>
                <div className="text-[11px] text-slate-400 self-start sm:self-end">
                  {hasServerApiKey && !apiKey.trim() ? (
                    <span>✅ Server-configured Google PageSpeed API Key is active for all audits.</span>
                  ) : (
                    <>
                      🛡️ Without a key, Google enforces a strict shared IP quota (429).{' '}
                      <a
                        href="https://developers.google.com/speed/docs/insights/v5/get-started"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-400 hover:underline font-medium"
                      >
                        Get free API key (25,000/day) ↗
                      </a>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
          </div>
        )}
      </div>
      </header>
    </>
  );
};
