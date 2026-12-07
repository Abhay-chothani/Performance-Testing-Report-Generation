import React from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { decodeUrlSlug } from '@/lib/reportUrl';
import { AnalysisReportClient } from './AnalysisReportClient';

export const dynamic = 'force-dynamic';

interface AnalysisPageProps {
  params: { slug: string; reportId: string };
  searchParams: { form_factor?: string };
}

export default function AnalysisReportPage({
  params,
  searchParams,
}: AnalysisPageProps) {
  const rawSlug = decodeURIComponent(params.slug || '');
  const rawReportId = decodeURIComponent(params.reportId || '');
  const targetUrl = decodeUrlSlug(rawSlug);

  if (!targetUrl || !rawReportId) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-md w-full p-6 text-center">
          <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-3">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Invalid Analysis URL</h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Could not reconstruct a valid target URL from this analysis link. Run a new PageSpeed audit from the dashboard.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      </div>
    );
  }

  const formFactor: 'mobile' | 'desktop' =
    (searchParams?.form_factor || 'mobile').toLowerCase() === 'desktop'
      ? 'desktop'
      : 'mobile';

  return (
    <AnalysisReportClient
      slug={rawSlug}
      reportId={rawReportId}
      targetUrl={targetUrl}
      formFactor={formFactor}
    />
  );
}
