import { NextRequest, NextResponse } from 'next/server';
import { getAllSchedules, saveSchedule, deleteSchedule } from '@/lib/scheduleStore';
import { MonthlySchedule } from '@/lib/types';

export async function GET() {
  try {
    const schedules = getAllSchedules();
    return NextResponse.json({ schedules });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch schedules';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as MonthlySchedule;
    if (!body || !body.name || !body.urls || body.urls.length === 0) {
      return NextResponse.json(
        { error: 'Schedule name and at least one URL are required' },
        { status: 400 }
      );
    }

    const schedules = saveSchedule(body);
    return NextResponse.json({ success: true, schedules });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save schedule';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    let id = searchParams.get('id');

    if (!id) {
      try {
        const body = await req.json();
        id = body?.id;
      } catch {
        // no body
      }
    }

    if (!id) {
      return NextResponse.json({ error: 'Schedule ID is required' }, { status: 400 });
    }

    const schedules = deleteSchedule(id);
    return NextResponse.json({ success: true, schedules });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete schedule';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
