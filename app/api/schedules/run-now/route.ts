import { NextRequest, NextResponse } from 'next/server';
import { getAllSchedules } from '@/lib/scheduleStore';
import { executeScheduleAudit } from '@/lib/scheduledAuditRunner';
import { MonthlySchedule } from '@/lib/types';

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { scheduleId, scheduleData, apiKey } = body;

    let targetSchedule: MonthlySchedule | undefined;

    if (scheduleData && scheduleData.urls && scheduleData.urls.length > 0) {
      targetSchedule = scheduleData;
    } else if (scheduleId) {
      const allSchedules = getAllSchedules();
      targetSchedule = allSchedules.find((s) => s.id === scheduleId);
    }

    if (!targetSchedule) {
      return NextResponse.json({ error: 'Valid schedule or schedule ID required' }, { status: 400 });
    }

    const snapshot = await executeScheduleAudit(targetSchedule, apiKey);

    return NextResponse.json({
      success: true,
      report: snapshot,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to execute scheduled audit';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
