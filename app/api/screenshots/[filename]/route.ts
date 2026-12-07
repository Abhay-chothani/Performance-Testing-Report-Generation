import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import {
  getScreenshotStorageDirs,
  isValidScreenshotFilename,
} from '@/lib/screenshotStore';

export const dynamic = 'force-dynamic';

function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

export async function GET(
  _req: NextRequest,
  context: { params: { filename: string } }
) {
  const rawName = decodeURIComponent(context.params?.filename || '');
  const safeName = path.basename(rawName);

  if (!safeName || safeName !== rawName || !isValidScreenshotFilename(safeName)) {
    return NextResponse.json({ error: 'Invalid screenshot filename' }, { status: 400 });
  }

  for (const dir of getScreenshotStorageDirs()) {
    const filePath = path.join(dir, safeName);
    if (fs.existsSync(filePath)) {
      try {
        const buffer = fs.readFileSync(filePath);
        return new NextResponse(new Uint8Array(buffer), {
          status: 200,
          headers: {
            'Content-Type': getMimeType(safeName),
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        });
      } catch {
        return NextResponse.json({ error: 'Failed to read screenshot' }, { status: 500 });
      }
    }
  }

  return NextResponse.json({ error: 'Screenshot not found' }, { status: 404 });
}
