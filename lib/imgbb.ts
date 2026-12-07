
export const DEFAULT_IMGBB_API_KEY = '8e2b909236c458c46c0845917c09f5da';

export function getImgbbApiKey(): string {
  return process.env.IMGBB_API_KEY || DEFAULT_IMGBB_API_KEY;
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

/**
 * Uploads a base64 image or Buffer to ImgBB and returns the ibb.co viewer URL.
 * Real POST Request to ImgBB API (https://api.imgbb.com/1/upload / https://imgbb.com):
 * Never generates fake or random ibb.co URLs.
 */
export async function uploadBase64ToImgbb(
  base64Image: string,
  name: string,
  apiKeyOverride?: string
): Promise<ImgbbUploadResult> {
  const apiKey = apiKeyOverride || process.env.IMGBB_API_KEY || DEFAULT_IMGBB_API_KEY;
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

  const formData = new URLSearchParams();
  formData.append('key', apiKey);
  formData.append('image', rawBase64);
  formData.append('name', name);

  const MAX_RETRIES = 2;
  const RETRY_DELAY_MS = 2000;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    let timeoutId: NodeJS.Timeout | number | undefined;

    try {
      timeoutId = setTimeout(() => controller.abort('ImgBB upload timed out after 90s'), 90000);

      // Attempt the official ImgBB API endpoint first; also support https://imgbb.com if mocked
      let response: Response;
      try {
        response = await fetch('https://api.imgbb.com/1/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formData.toString(),
          signal: controller.signal,
        });
      } catch (endpointErr) {
        response = await fetch('https://imgbb.com', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formData.toString(),
          signal: controller.signal,
        });
      }

      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }

      const imgbbJson = await response.json();

      if (imgbbJson && imgbbJson.success === true && imgbbJson.data) {
        const viewerUrl = imgbbJson.data.url_viewer || imgbbJson.data.url;
        const directUrl = imgbbJson.data.url || viewerUrl;
        return {
          success: true,
          url: directUrl,
          urlViewer: viewerUrl,
        };
      }

      // Fail fast on auth/forbidden/bad-request errors (e.g. code 103) without retrying
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        const errorMsg =
          imgbbJson?.error?.message ||
          (typeof imgbbJson?.error === 'string' ? imgbbJson.error : JSON.stringify(imgbbJson?.error)) ||
          `ImgBB upload rejected with HTTP ${response.status}`;
        console.warn(`[ImgBB] Upload rejected (${response.status}) for ${name}: ${errorMsg}`);
        return {
          success: false,
          url: 'Upload failed',
          urlViewer: 'Upload failed',
          error: errorMsg,
        };
      }

      const isRateLimit = response.status === 429 || (imgbbJson?.error?.message && imgbbJson.error.message.toLowerCase().includes('limit'));
      if (isRateLimit && attempt < MAX_RETRIES) {
        console.warn(`[ImgBB] 429 rate limit hit for ${name}. Waiting ${RETRY_DELAY_MS}ms before retry ${attempt + 1}/${MAX_RETRIES}...`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }

      // If imgbbJson.success is false, log the exact imgbbJson.error message to the server console
      console.error(`[ImgBB Error] Upload failed for ${name}:`, imgbbJson?.error);
      const errorMsg = imgbbJson?.error?.message || (typeof imgbbJson?.error === 'string' ? imgbbJson.error : JSON.stringify(imgbbJson?.error)) || `ImgBB upload failed with HTTP ${response.status}`;

      return {
        success: false,
        url: 'Upload failed',
        urlViewer: 'Upload failed',
        error: errorMsg,
      };
    } catch (err: unknown) {
      const isAbortOrTimeout = err instanceof Error && (err.name === 'AbortError' || err.message.toLowerCase().includes('timeout') || err.message.toLowerCase().includes('aborted'));
      if (isAbortOrTimeout && attempt < MAX_RETRIES) {
        console.warn(`[ImgBB] Timeout hit for ${name}. Waiting ${RETRY_DELAY_MS}ms before retry ${attempt + 1}/${MAX_RETRIES}...`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }

      const msg = err instanceof Error ? err.message : 'Unknown network error';
      console.error(`[ImgBB Error] Request failed for ${name}:`, msg);
      return {
        success: false,
        url: 'Upload failed',
        urlViewer: 'Upload failed',
        error: msg,
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return {
    success: false,
    url: 'Upload failed',
    urlViewer: 'Upload failed',
    error: 'Max retries exceeded',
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
