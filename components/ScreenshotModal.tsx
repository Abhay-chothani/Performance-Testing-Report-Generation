'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X, ExternalLink, Download, Smartphone, Monitor, ZoomIn, ZoomOut } from 'lucide-react';
import { ScreenType } from '@/lib/types';

interface ScreenshotModalProps {
  isOpen: boolean;
  onClose: () => void;
  pageName: string;
  pageUrl: string;
  screenType: ScreenType;
  screenshotUrl: string | null;
  screenshotDataUri?: string | null;
}

export const ScreenshotModal: React.FC<ScreenshotModalProps> = ({
  isOpen,
  onClose,
  pageName,
  pageUrl,
  screenType,
  screenshotUrl,
  screenshotDataUri,
}) => {
  const [isZoomed, setIsZoomed] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const imgSrc = screenshotDataUri || screenshotUrl || '';
  const isMobile = screenType === 'Mobile';

  useEffect(() => {
    if (!isOpen) return;
    setIsZoomed(false);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
      scrollContainerRef.current.scrollLeft = 0;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, imgSrc, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${pageName} ${screenType} screenshot preview`}
    >
      <div
        className="relative bg-slate-900 border border-slate-700 text-white w-[95vw] sm:w-full max-w-4xl max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl p-4 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 sm:pb-4 border-b border-slate-800 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              {isMobile ? (
                <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/20 text-blue-400 border border-blue-500/30 whitespace-nowrap">
                  <Smartphone className="w-3.5 h-3.5" /> Mobile Audit View
                </span>
              ) : (
                <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-500/20 text-purple-400 border border-purple-500/30 whitespace-nowrap">
                  <Monitor className="w-3.5 h-3.5" /> Desktop Audit View
                </span>
              )}
              <h3 className="text-base sm:text-lg font-bold text-slate-100 truncate">{pageName}</h3>
            </div>
            <a
              href={pageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-blue-400 hover:text-blue-300 hover:underline flex items-center gap-1 break-all"
            >
              <span className="truncate">{pageUrl}</span> <ExternalLink className="w-3 h-3 shrink-0" />
            </a>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {imgSrc && (
              <>
                <button
                  type="button"
                  onClick={() => setIsZoomed((z) => !z)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 sm:py-1.5 hover:bg-slate-800 rounded-lg text-xs font-medium text-slate-300 hover:text-white border border-slate-700/80 transition"
                  title={isZoomed ? 'Fit Width (100%)' : 'Zoom (150%)'}
                  aria-label={isZoomed ? 'Fit Width' : 'Zoom 150%'}
                >
                  {isZoomed ? (
                    <>
                      <ZoomOut className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      <span className="hidden sm:inline">Fit Width</span>
                    </>
                  ) : (
                    <>
                      <ZoomIn className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      <span className="hidden sm:inline">Zoom 150%</span>
                    </>
                  )}
                </button>
                <a
                  href={imgSrc}
                  download={`${pageName.replace(/[^a-zA-Z0-9]/g, '_')}_${screenType}.png`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-slate-200 transition"
                  title="Download or open image"
                >
                  <Download className="w-5 h-5" />
                </a>
              </>
            )}
            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Screenshot Content */}
        <div
          ref={scrollContainerRef}
          className={`flex-1 min-h-0 max-h-[75dvh] overscroll-contain scroll-touch bg-slate-950/80 rounded-xl my-3 border border-slate-800/80 ${
            isZoomed ? 'overflow-auto' : 'overflow-y-auto overflow-x-hidden'
          }`}
        >
          {imgSrc ? (
            <div className={isZoomed ? 'w-[150%] min-w-[150%]' : 'w-full'}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imgSrc}
                alt={`${pageName} ${screenType} Screenshot`}
                onClick={() => setIsZoomed((z) => !z)}
                title={isZoomed ? 'Click to fit width (100%)' : 'Click to zoom (150%)'}
                className={`w-full h-auto block select-none ${
                  isZoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
                }`}
                onError={(e) => {
                  // Fallback if image fails to load
                  (e.currentTarget as HTMLImageElement).src = `https://image.thum.io/get/width/1200/crop/800/${pageUrl}`;
                }}
              />
            </div>
          ) : (
            <div className="text-center py-12 text-slate-400">
              <p className="text-base font-medium">No screenshot available for this audit.</p>
              <p className="text-xs text-slate-500 mt-1">
                Run an audit to generate a live snapshot.
              </p>
            </div>
          )}
        </div>

        {/* Footer info */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-slate-400 pt-2 border-t border-slate-800 shrink-0">
          <span>Captured via Google Lighthouse Engine</span>
          {screenshotUrl && (
            screenshotUrl.startsWith('http') ? (
              <a
                href={screenshotUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[11px] truncate max-w-full sm:max-w-sm text-blue-400 hover:text-blue-300 hover:underline inline-flex items-center gap-1"
              >
                <span className="truncate">{screenshotUrl}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            ) : (
              <span className="font-mono text-[11px] truncate max-w-full sm:max-w-sm text-slate-500">
                Link: {screenshotUrl}
              </span>
            )
          )}
        </div>
      </div>
    </div>
  );
};
