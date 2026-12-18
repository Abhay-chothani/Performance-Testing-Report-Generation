import { NextRequest, NextResponse } from 'next/server';
import { deriveSlug, uploadBase64ToImgbb } from '@/lib/imgbb';

export const dynamic = 'force-dynamic';
export const maxDuration = 90;

/**
 * Decoupled background endpoint for uploading captured PageSpeed screenshots to ImgBB (`ibb.co`)
 * without blocking active Lighthouse / PageSpeed audit workers.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      dataUri?: string;
      url?: string;
      strategy?: 'mobile' | 'desktop';
    };

    const dataUri = (body?.dataUri || '').trim();
    const targetUrl = (body?.url || '').trim();
    const strategy = body?.strategy === 'desktop' ? 'desktop' : 'mobile';

    if (!dataUri) {
      return NextResponse.json({ error: 'Screenshot dataUri is required' }, { status: 400 });
    }

    const slug = targetUrl ? deriveSlug(targetUrl) : 'page';
    const imageName = `${slug}-${strategy}-${Date.now()}`;

    const imgbbRes = await uploadBase64ToImgbb(dataUri, imageName);
    if (imgbbRes.success && imgbbRes.url && imgbbRes.url !== 'Upload failed' && imgbbRes.url.startsWith('http')) {
      return NextResponse.json({
        success: true,
        imgbbUrl: imgbbRes.urlViewer || imgbbRes.url,
        directImageUrl: imgbbRes.url,
      });
    }

    return NextResponse.json(
      {
        success: false,
        imgbbUrl: 'Upload failed',
        directImageUrl: null,
        error: imgbbRes.error || 'ImgBB upload failed',
      },
      { status: 502 }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Screenshot upload failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
