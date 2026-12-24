import { NextRequest, NextResponse } from 'next/server';
import { getAllReports, deleteReport, updateReportSnapshot } from '@/lib/scheduleStore';
import { PageAuditItem } from '@/lib/types';

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const reportId = params.id;
    const reports = getAllReports();
    const found = reports.find((r) => r.id === reportId);

    if (!found) {
      return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    }

    return NextResponse.json({ report: found });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const reportId = params.id;
    const body = (await req.json()) as { items?: PageAuditItem[] };
    if (!body || !Array.isArray(body.items)) {
      return NextResponse.json({ error: 'Valid items array is required' }, { status: 400 });
    }

    const updated = updateReportSnapshot(reportId, body.items);
    if (!updated) {
      return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, report: updated });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const reportId = params.id;
    const existing = getAllReports().some((r) => r.id === reportId);
    if (!existing) {
      return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    }
    const updated = deleteReport(reportId);
    return NextResponse.json({ success: true, reports: updated });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
