import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Exposes non-sensitive boolean flags indicating whether server-side
 * environment variables are configured (never exposes actual key values).
 */
export async function GET() {
  return NextResponse.json({
    hasPageSpeedApiKey: Boolean(process.env.PAGESPEED_API_KEY?.trim()),
  });
}
