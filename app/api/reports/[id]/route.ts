import { NextRequest, NextResponse } from 'next/server';
import { getAllReports, deleteReport } from '@/lib/scheduleStore';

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

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const reportId = params.id;
    const updated = deleteReport(reportId);
    return NextResponse.json({ success: true, reports: updated });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
