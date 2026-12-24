'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Clock, ChevronDown } from 'lucide-react';

interface CustomTimePickerProps {
  /** 24-hour time string in "HH:mm" format (e.g. "18:30") */
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
}

const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const QUICK_MINUTES = ['00', '15', '30', '45'];

function parse24Hour(raw: string): { hour12: string; minute: string; period: 'AM' | 'PM' } {
  const parts = (raw || '09:00').split(':');
  const h24 = Math.min(23, Math.max(0, parseInt(parts[0] || '9', 10) || 0));
  const m = Math.min(59, Math.max(0, parseInt(parts[1] || '0', 10) || 0));
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    hour12: String(h12).padStart(2, '0'),
    minute: String(m).padStart(2, '0'),
    period,
  };
}

function to24Hour(hour12: string, minute: string, period: 'AM' | 'PM'): string {
  const h = parseInt(hour12, 10) || 12;
  let h24 = h % 12;
  if (period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

export const CustomTimePicker: React.FC<CustomTimePickerProps> = ({
  value,
  onChange,
  ariaLabel = 'Time of Day (IST)',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);

  const { hour12, minute, period } = parse24Hour(value);
  const displayLabel = `${hour12}:${minute} ${period} IST`;

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);

    // Gently scroll selected hour & minute into view when opening
    const selectedHourBtn = hourListRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    selectedHourBtn?.scrollIntoView({ block: 'center' });
    const selectedMinBtn = minuteListRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    selectedMinBtn?.scrollIntoView({ block: 'center' });

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`w-full h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:border-indigo-300 shadow-sm flex items-center justify-between gap-2 text-sm font-medium text-slate-800 transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 ${
          isOpen ? 'border-indigo-400 ring-2 ring-indigo-500/15' : ''
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="tabular-nums truncate">{displayLabel}</span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-indigo-600' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Select time"
          className="absolute left-0 right-0 mt-1.5 z-40 rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        >
          {/* Quick Minute Pills */}
          <div className="flex items-center justify-between gap-1 px-2.5 py-2 bg-slate-50 border-b border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500">Min:</span>
            <div className="flex items-center gap-1">
              {QUICK_MINUTES.map((qm) => {
                const active = minute === qm;
                return (
                  <button
                    key={qm}
                    type="button"
                    onClick={() => onChange(to24Hour(hour12, qm, period))}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums transition ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:border-indigo-300 hover:text-indigo-700'
                    }`}
                  >
                    :{qm}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3-Column Scroll Picker */}
          <div className="grid grid-cols-3 divide-x divide-slate-100 p-2 gap-1">
            {/* Hours */}
            <div
              ref={hourListRef}
              className="max-h-44 overflow-y-auto overscroll-contain pr-1 space-y-0.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-center pb-1">
                Hr
              </div>
              {HOURS_12.map((h) => {
                const selected = h === hour12;
                return (
                  <button
                    key={h}
                    type="button"
                    data-selected={selected ? 'true' : undefined}
                    onClick={() => onChange(to24Hour(h, minute, period))}
                    className={`w-full py-1.5 rounded-lg text-xs font-semibold tabular-nums transition ${
                      selected
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700'
                    }`}
                  >
                    {h}
                  </button>
                );
              })}
            </div>

            {/* Minutes */}
            <div
              ref={minuteListRef}
              className="max-h-44 overflow-y-auto overscroll-contain px-1 space-y-0.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-center pb-1">
                Min
              </div>
              {MINUTES.map((m) => {
                const selected = m === minute;
                return (
                  <button
                    key={m}
                    type="button"
                    data-selected={selected ? 'true' : undefined}
                    onClick={() => onChange(to24Hour(hour12, m, period))}
                    className={`w-full py-1.5 rounded-lg text-xs font-semibold tabular-nums transition ${
                      selected
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700'
                    }`}
                  >
                    {m}
                  </button>
                );
              })}
            </div>

            {/* AM / PM */}
            <div className="pl-1 flex flex-col justify-start space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-center pb-1">
                AM/PM
              </div>
              {(['AM', 'PM'] as const).map((p) => {
                const selected = p === period;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onChange(to24Hour(hour12, minute, p))}
                    className={`w-full py-2 rounded-lg text-xs font-bold transition ${
                      selected
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-600 bg-slate-50 hover:bg-indigo-50 hover:text-indigo-700'
                    }`}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between px-3 py-2 bg-slate-50 border-t border-slate-100">
            <span className="text-xs font-semibold text-slate-600 tabular-nums">
              {displayLabel}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-3 py-1 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
