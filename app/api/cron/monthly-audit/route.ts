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
    const cronSecret = process.env.CRON_SECRET?.trim();
    const authHeader = req.headers.get('authorization');
    if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const force = searchParams.get('force') === 'true';
    const targetScheduleId = searchParams.get('scheduleId');
    const apiKey =
      req.headers.get('x-pagespeed-api-key')?.trim() || process.env.PAGESPEED_API_KEY;

    // Determine current time in IST (UTC+5:30)
    const nowUtc = new Date();
    const istTime = new Date(nowUtc.getTime() + 5.5 * 60 * 60 * 1000);
    const istDay = istTime.getUTCDate();
    const istHour = istTime.getUTCHours(); // 0 to 23
    const istDateStr = istTime.toISOString().split('T')[0];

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

      // Skip if already executed today (IST)
      if (schedule.lastRunAt) {
        const lastIst = new Date(new Date(schedule.lastRunAt).getTime() + 5.5 * 60 * 60 * 1000);
        if (!isNaN(lastIst.getTime()) && lastIst.toISOString().split('T')[0] === istDateStr) {
          return false;
        }
      }

      // Check day of month
      const dayMatches =
        schedule.dayOfMonth === istDay ||
        (schedule.dayOfMonth === 'last' && isLastDayOfMonth);

      if (!dayMatches) return false;

      // Match scheduled IST hour + minute (lastRunAt guard above prevents duplicate runs on the same day)
      const istMinutes = istHour * 60 + istTime.getUTCMinutes();
      const parts = (schedule.timeOfDay || '09:00').split(':');
      const parsedHour = parseInt(parts[0], 10);
      const parsedMinute = parseInt(parts[1] || '0', 10);
      const scheduleHour = Number.isNaN(parsedHour) ? 9 : Math.min(23, Math.max(0, parsedHour));
      const scheduleMinute = Number.isNaN(parsedMinute) ? 0 : Math.min(59, Math.max(0, parsedMinute));
      const scheduleMinutes = scheduleHour * 60 + scheduleMinute;

      return istMinutes >= scheduleMinutes;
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
