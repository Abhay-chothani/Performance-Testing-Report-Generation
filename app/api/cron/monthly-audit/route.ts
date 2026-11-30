import { NextRequest, NextResponse } from 'next/server';
import { getAllSchedules } from '@/lib/scheduleStore';
import { executeScheduleAudit } from '@/lib/scheduledAuditRunner';

export const maxDuration = 300; // Allow sufficient time for cron worker pool

export async function GET(req: NextRequest) {
  return handleCronTrigger(req);
}

export async function POST(req: NextRequest) {
  return handleCronTrigger(req);
}

async function handleCronTrigger(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const force = searchParams.get('force') === 'true';
    const targetScheduleId = searchParams.get('scheduleId');
    const apiKey = searchParams.get('apiKey') || process.env.PAGESPEED_API_KEY;

    // Determine current time in IST (UTC+5:30)
    const nowUtc = new Date();
    const istTime = new Date(nowUtc.getTime() + 5.5 * 60 * 60 * 1000);
    const istDay = istTime.getUTCDate();
    const istHour = istTime.getUTCHours(); // 0 to 23

    // Check if today is the last day of the current month
    const nextDay = new Date(istTime);
    nextDay.setUTCDate(istDay + 1);
    const isLastDayOfMonth = nextDay.getUTCMonth() !== istTime.getUTCMonth();

    const allSchedules = getAllSchedules();
    const activeSchedules = allSchedules.filter((s) => s.status === 'active');

    const matchingSchedules = activeSchedules.filter((schedule) => {
      // Force trigger or target schedule bypasses time match
      if (force) return true;
      if (targetScheduleId && schedule.id === targetScheduleId) return true;

      // Check day of month
      const dayMatches =
        schedule.dayOfMonth === istDay ||
        (schedule.dayOfMonth === 'last' && isLastDayOfMonth);

      if (!dayMatches) return false;

      // Check time of day (e.g. "09:00")
      let scheduleHour = 9;
      if (schedule.timeOfDay) {
        const parts = schedule.timeOfDay.split(':');
        scheduleHour = parseInt(parts[0], 10) || 9;
      }

      return istHour === scheduleHour;
    });

    if (matchingSchedules.length === 0) {
      return NextResponse.json({
        message: 'No active schedules matched current day and hour.',
        checkedAtIst: istTime.toISOString(),
        istDay,
        istHour,
        activeSchedulesCount: activeSchedules.length,
        triggeredCount: 0,
      });
    }

    const executedReports = [];
    for (const schedule of matchingSchedules) {
      console.log(`[Cron] Triggering monthly audit for schedule "${schedule.name}" (${schedule.urls.length} URLs)...`);
      const snapshot = await executeScheduleAudit(schedule, apiKey);
      executedReports.push({
        scheduleId: schedule.id,
        scheduleName: schedule.name,
        reportId: snapshot.id,
        reportName: snapshot.reportName,
        totalUrls: snapshot.totalUrls,
        avgMobilePerformance: snapshot.avgMobilePerformance,
        avgDesktopPerformance: snapshot.avgDesktopPerformance,
      });
    }

    return NextResponse.json({
      success: true,
      triggeredAt: nowUtc.toISOString(),
      checkedAtIst: istTime.toISOString(),
      triggeredCount: executedReports.length,
      reports: executedReports,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Cron execution failed';
    console.error('[Cron Monthly Audit Error]:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
