import { NextRequest, NextResponse } from 'next/server';
import { generateExcelWorkbook } from '@/lib/excelExport';
import { PageAuditItem, ReportMetadata } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const { items, metadata } = (await req.json()) as {
      items: PageAuditItem[];
      metadata: ReportMetadata;
    };

    if (!items || !Array.isArray(items)) {
      return NextResponse.json({ error: 'Valid items array is required' }, { status: 400 });
    }

    const forwardedHost = req.headers.get('x-forwarded-host');
    const host = forwardedHost || req.headers.get('host');
    const origin = host
      ? `${req.headers.get('x-forwarded-proto') || (host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https')}://${host}`
      : req.nextUrl.origin || '';

    const workbook = await generateExcelWorkbook(items, metadata || {}, origin);
    const buffer = await workbook.xlsx.writeBuffer();

    const siteName = (metadata?.siteName || 'Audit').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `PageSpeed_QA_Report_${siteName}_${new Date().toISOString().split('T')[0]}.xlsx`;

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Export failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
