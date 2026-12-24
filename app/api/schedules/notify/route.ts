import { NextRequest, NextResponse } from 'next/server';
import { calculateSnapshotMetrics } from '@/lib/scheduleStore';
import { sendScheduleNotifications } from '@/lib/scheduledAuditRunner';
import { MonthlySchedule, PageAuditItem, ReportMetadata, SavedReportSnapshot } from '@/lib/types';

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      schedule?: MonthlySchedule;
      items?: PageAuditItem[];
      metadata?: ReportMetadata;
      runDate?: string;
    };

    const schedule = body?.schedule;
    const items = body?.items;
    const metadata = body?.metadata;

    if (!schedule || !Array.isArray(items) || items.length === 0 || !metadata) {
      return NextResponse.json(
        { error: 'schedule, non-empty items array, and metadata are required' },
        { status: 400 }
      );
    }

    const metrics = calculateSnapshotMetrics(items);
    const completedCount = items.filter((i) => i.status === 'completed').length;
    const snapshotStatus: SavedReportSnapshot['status'] =
      completedCount === items.length
        ? 'completed'
        : completedCount > 0
        ? 'partial'
        : 'error';

    const now = body.runDate ? new Date(body.runDate) : new Date();
    const safeDate = isNaN(now.getTime()) ? new Date() : now;
    const monthName = safeDate.toLocaleString('en-US', { month: 'long' });
    const monthYear = `${monthName} ${safeDate.getFullYear()}`;
    const reportDateStr = safeDate.toISOString().split('T')[0];

    await sendScheduleNotifications({
      schedule,
      items,
      metadata,
      avgMobilePerformance: metrics.avgMobilePerformance,
      avgDesktopPerformance: metrics.avgDesktopPerformance,
      snapshotStatus,
      monthYear,
      runDateIso: safeDate.toISOString(),
      reportDateStr,
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Notification failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
