
export const DEFAULT_IMGBB_API_KEY = '8e2b909236c458c46c0845917c09f5da';

export function getImgbbApiKeys(apiKeyOverride?: string): string[] {
  const raw = apiKeyOverride || process.env.IMGBB_API_KEY || DEFAULT_IMGBB_API_KEY;
  const parsed = raw
    .split(',')
    .map((k) => k.trim().replace(/^["']|["']$/g, ''))
    .filter((k) => k.length > 0);
  const unique = Array.from(new Set(parsed));
  return unique.length > 0 ? unique : [DEFAULT_IMGBB_API_KEY];
}

export function getImgbbApiKey(): string {
  return getImgbbApiKeys()[0];
}

export function deriveSlug(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const pathname = parsed.pathname.replace(/\/+$/, '').trim();
    if (!pathname || pathname === '') {
      return 'home';
    }
    const slug = pathname
      .replace(/^\/+/, '')
      .replace(/\/+/g, '-')
      .replace(/[^a-zA-Z0-9-_]/g, '')
      .toLowerCase();
    return slug || 'page';
  } catch {
    return 'page';
  }
}

export function cleanBase64(base64OrDataUri: string): string {
  return base64OrDataUri.replace(/^data:image\/[a-zA-Z0-9+]+;base64,/, '').trim();
}

export interface ImgbbUploadResult {
  success: boolean;
  url: string;
  urlViewer: string;
  error?: string;
}

const DEFAULT_FREEIMAGE_API_KEY = '6d207e02198a847aa98d0a2a901485a5';
const keyCooldownUntil = new Map<string, number>();
let nextImgbbKeyIndex = 0;

async function uploadBase64ToFreeimage(
  rawBase64: string,
  name: string
): Promise<ImgbbUploadResult> {
  const apiKey = process.env.FREEIMAGE_API_KEY || DEFAULT_FREEIMAGE_API_KEY;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort('Freeimage upload timed out'), 20000);

  try {
    const form = new URLSearchParams();
    form.append('key', apiKey);
    form.append('action', 'upload');
    form.append('source', rawBase64);
    form.append('format', 'json');
    form.append('title', name);

    const res = await fetch('https://freeimage.host/api/1/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/133.0.0.0 Safari/537.36',
      },
      body: form.toString(),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let json: { status_code?: number; image?: { url?: string; display_url?: string; url_viewer?: string }; error?: { message?: string } } | null = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }
    if (json && json.status_code === 200 && json.image) {
      const directUrl = json.image.url || json.image.display_url;
      const viewerUrl = json.image.url_viewer || directUrl;
      if (directUrl && viewerUrl && String(directUrl).startsWith('http')) {
        return {
          success: true,
          url: directUrl,
          urlViewer: viewerUrl,
        };
      }
    }

    return {
      success: false,
      url: 'Upload failed',
      urlViewer: 'Upload failed',
      error: json?.error?.message || `Freeimage upload failed (${res.status})`,
    };
  } catch (err: unknown) {
    return {
      success: false,
      url: 'Upload failed',
      urlViewer: 'Upload failed',
      error: err instanceof Error ? err.message : 'Freeimage upload failed',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Uploads a base64 image to ImgBB and returns the ibb.co viewer/direct URLs.
 * Automatically falls back to Freeimage.host if ImgBB rejects or times out.
 */
export async function uploadBase64ToImgbb(
  base64Image: string,
  name: string,
  apiKeyOverride?: string
): Promise<ImgbbUploadResult> {
  const keys = getImgbbApiKeys(apiKeyOverride);
  const rawBase64 = cleanBase64(base64Image);

  if (!rawBase64) {
    console.error(`[ImgBB Error] Empty image data for ${name}`);
    return {
      success: false,
      url: 'Upload failed',
      urlViewer: 'Upload failed',
      error: 'Empty image data',
    };
  }

  let lastImgbbError = 'ImgBB upload failed';
  const now = Date.now();
  const startIdx = nextImgbbKeyIndex % keys.length;
  nextImgbbKeyIndex = (startIdx + 1) % keys.length;

  // Build round-robin order skipping keys currently in cooldown
  const candidateIndices: number[] = [];
  for (let offset = 0; offset < keys.length; offset++) {
    const idx = (startIdx + offset) % keys.length;
    const until = keyCooldownUntil.get(keys[idx]) ?? 0;
    if (now >= until) {
      candidateIndices.push(idx);
    }
  }

  for (const idx of candidateIndices) {
    const apiKey = keys[idx];
    const keyLabel = `key #${idx + 1}/${keys.length}`;
    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;

    try {
      timeoutId = setTimeout(() => controller.abort('ImgBB upload timed out after 15s'), 15000);

      const form = new URLSearchParams();
      form.append('key', apiKey);
      form.append('image', rawBase64);
      form.append('name', name);

      const response = await fetch('https://api.imgbb.com/1/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/133.0.0.0 Safari/537.36',
        },
        body: form.toString(),
        signal: controller.signal,
      });

      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }

      const rawText = await response.text();
      let imgbbJson: {
        success?: boolean;
        data?: { url_viewer?: string; url?: string };
        error?: string | { message?: string };
      } | null = null;
      try {
        imgbbJson = JSON.parse(rawText);
      } catch {
        imgbbJson = null;
      }

      if (imgbbJson && imgbbJson.success === true && imgbbJson.data) {
        const viewerUrl = imgbbJson.data.url_viewer || imgbbJson.data.url || '';
        const directUrl = imgbbJson.data.url || viewerUrl;
        if (directUrl && viewerUrl) {
          return {
            success: true,
            url: directUrl,
            urlViewer: viewerUrl,
          };
        }
      }

      lastImgbbError =
        (typeof imgbbJson?.error === 'object' && imgbbJson.error !== null
          ? imgbbJson.error.message
          : undefined) ||
        (typeof imgbbJson?.error === 'string'
          ? imgbbJson.error
          : imgbbJson?.error
          ? JSON.stringify(imgbbJson.error)
          : undefined) ||
        `ImgBB upload rejected with HTTP ${response.status}`;

      const lowerErr = lastImgbbError.toLowerCase();
      const isPermanentAuthOrBan =
        response.status === 401 ||
        response.status === 403 ||
        lowerErr.includes('invalid api') ||
        lowerErr.includes('forbidden');

      if (isPermanentAuthOrBan) {
        keyCooldownUntil.set(apiKey, Date.now() + 5 * 60_000);
        console.warn(`[ImgBB] ${keyLabel} rejected (${response.status}) for ${name}: ${lastImgbbError}. Rotating...`);
        continue;
      }

      const isTransient =
        response.status === 400 ||
        response.status === 429 ||
        response.status >= 500 ||
        lowerErr.includes('limit') ||
        lowerErr.includes('internal upload error');

      if (isTransient) {
        keyCooldownUntil.set(apiKey, Date.now() + 60_000);
        console.warn(`[ImgBB] ${keyLabel} rate-limited/failed (${response.status}) for ${name}: ${lastImgbbError}. Rotating...`);
        continue;
      }

      console.warn(`[ImgBB] ${keyLabel} failed (${response.status}) for ${name}: ${lastImgbbError}. Trying next key...`);
    } catch (err: unknown) {
      lastImgbbError = err instanceof Error ? err.message : 'Unknown network error';
      console.warn(`[ImgBB] ${keyLabel} network error for ${name}: ${lastImgbbError}. Trying next key...`);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  const fallbackRes = await uploadBase64ToFreeimage(rawBase64, name);
  if (fallbackRes.success) {
    return fallbackRes;
  }

  return {
    success: false,
    url: 'Upload failed',
    urlViewer: 'Upload failed',
    error: `${lastImgbbError}; fallback failed: ${fallbackRes.error || 'unknown error'}`,
  };
}

/**
 * Captures or fetches an image buffer as base64 from a screenshot service if no base64 is available.
 */
export async function fetchFallbackScreenshotBase64(pageUrl: string): Promise<string | null> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | number | undefined;

  try {
    const serviceUrl = `https://image.thum.io/get/width/1200/crop/800/${encodeURI(pageUrl)}`;
    timer = setTimeout(() => controller.abort('Fallback screenshot fetch timed out'), 15000);

    const res = await fetch(serviceUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });

    if (res.ok) {
      const arrayBuffer = await res.arrayBuffer();
      return Buffer.from(arrayBuffer).toString('base64');
    }
  } catch (err) {
    console.warn('Fallback screenshot fetch failed:', err);
  } finally {
    if (timer) clearTimeout(timer);
  }
  return null;
}
