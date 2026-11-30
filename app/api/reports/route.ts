import { NextRequest, NextResponse } from 'next/server';
import { getReportsWithTrends, saveReportSnapshot } from '@/lib/scheduleStore';

export async function GET() {
  try {
    const reports = getReportsWithTrends();
    return NextResponse.json({ reports });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch reports';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body || !body.items || !Array.isArray(body.items)) {
      return NextResponse.json({ error: 'Valid items array is required' }, { status: 400 });
    }

    const saved = saveReportSnapshot(body);
    return NextResponse.json({ success: true, report: saved });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save report';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
