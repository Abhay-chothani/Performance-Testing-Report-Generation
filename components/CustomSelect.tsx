'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

export interface CustomSelectOption<T extends string | number = string> {
  value: T;
  label: string;
}

interface CustomSelectProps<T extends string | number = string> {
  value: T;
  onChange: (value: T) => void;
  options: CustomSelectOption<T>[];
  disabled?: boolean;
  placeholder?: string;
  leadingIcon?: React.ReactNode;
  labelPrefix?: string;
  title?: string;
  className?: string;
  triggerClassName?: string;
  ariaLabel?: string;
}

export function CustomSelect<T extends string | number = string>({
  value,
  onChange,
  options,
  disabled = false,
  placeholder = 'Select an option',
  leadingIcon,
  labelPrefix,
  title,
  className = '',
  triggerClassName = '',
  ariaLabel,
}: CustomSelectProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handleScroll = (e: Event) => {
      // Allow scrolling inside the dropdown list itself (mouse wheel or touch scroll)
      if (listRef.current && e.target instanceof Node && listRef.current.contains(e.target)) {
        return;
      }
      setIsOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className={`relative w-full sm:w-auto ${className}`}>
      <button
        type="button"
        disabled={disabled}
        title={
          selectedOption
            ? title
              ? `${title}: ${selectedOption.label}`
              : selectedOption.label
            : title
        }
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className={`w-full sm:w-auto min-w-[170px] h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:border-indigo-300 shadow-xs shadow-sm flex items-center justify-between gap-2.5 text-sm font-medium text-slate-800 transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 disabled:opacity-50 disabled:cursor-not-allowed ${
          isOpen ? 'border-indigo-400 ring-2 ring-indigo-500/15' : ''
        } ${triggerClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          {leadingIcon && <span className="shrink-0 flex items-center">{leadingIcon}</span>}
          {labelPrefix && (
            <span className="text-slate-500 font-medium hidden sm:inline shrink-0">
              {labelPrefix}
            </span>
          )}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-indigo-600' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="absolute left-0 mt-1.5 min-w-full w-max max-w-[90vw] rounded-xl overflow-hidden border border-slate-200 bg-white shadow-xl py-1.5 z-30"
        >
          <div
            ref={listRef}
            className="max-h-60 overflow-y-auto overscroll-contain px-1.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  title={opt.label}
                  onClick={() => {
                    onChange(opt.value);
                    setIsOpen(false);
                  }}
                  className={`group relative w-full px-2.5 py-2 rounded-lg text-sm flex items-start justify-between gap-2.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-indigo-50 text-indigo-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-medium'
                  }`}
                >
                  <span className="whitespace-normal break-words leading-snug text-left flex-1">
                    {opt.label}
                  </span>
                  {isSelected && <Check className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />}
                  <span
                    role="tooltip"
                    className={`pointer-events-none absolute left-2 ${
                      idx === 0 ? 'top-full mt-1' : 'bottom-full mb-1'
                    } z-40 w-max max-w-[80vw] rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 whitespace-normal break-words`}
                  >
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
