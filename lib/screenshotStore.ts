import fs from 'fs';
import os from 'os';
import path from 'path';
import { cleanBase64, DEFAULT_IMGBB_API_KEY, uploadBase64ToImgbb } from './imgbb';

const PUBLIC_SCREENSHOTS_DIR = path.join(process.cwd(), 'public', 'screenshots');
const TMP_SCREENSHOTS_DIR = path.join(os.tmpdir(), 'pagespeed-screenshots');

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};

export interface PersistedScreenshotResult {
  success: boolean;
  url: string;
  urlViewer: string;
  localUrl: string;
  dataUri: string;
}

/**
 * Stateless pass-through for Lighthouse screenshot data URIs.
 */
export function saveScreenshot(_id: string, dataUri: string): string {
  return dataUri;
}

/**
 * Returns candidate directories where captured screenshots are stored on disk.
 */
export function getScreenshotStorageDirs(): string[] {
  return [PUBLIC_SCREENSHOTS_DIR, TMP_SCREENSHOTS_DIR];
}

/**
 * Validates that a screenshot filename is a safe basename with an image extension.
 */
export function isValidScreenshotFilename(filename: string): boolean {
  return /^[a-zA-Z0-9._-]+\.(png|jpe?g|webp)$/i.test(filename) && !filename.includes('..');
}

function parseImagePayload(base64OrDataUri: string): {
  mimeType: string;
  ext: string;
  rawBase64: string;
  dataUri: string;
} {
  const trimmed = (base64OrDataUri || '').trim();
  const match = trimmed.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);

  const mimeType = match ? match[1].toLowerCase() : 'image/png';
  const ext = MIME_TO_EXT[mimeType] || 'png';
  const rawBase64 = match ? match[2].trim() : cleanBase64(trimmed);
  const dataUri = `data:${mimeType};base64,${rawBase64}`;

  return { mimeType, ext, rawBase64, dataUri };
}

function sanitizePrefix(prefix: string): string {
  return (
    (prefix || 'screenshot')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'screenshot'
  );
}

/**
 * Writes an image buffer to `public/screenshots` (falling back to OS temp dir if read-only)
 * and returns the served API path `/api/screenshots/<filename>`.
 */
export function saveScreenshotFile(
  base64OrDataUri: string,
  namePrefix: string
): { localUrl: string; filename: string; dataUri: string } {
  const { ext, rawBase64, dataUri } = parseImagePayload(base64OrDataUri);
  if (!rawBase64) {
    throw new Error('Cannot save empty screenshot data');
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  const safePrefix = sanitizePrefix(namePrefix);
  const rand = Math.random().toString(36).slice(2, 7);
  const filename = `${safePrefix}-${Date.now()}-${rand}.${ext}`;

  let saved = false;
  for (const dir of getScreenshotStorageDirs()) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, filename), buffer);
      saved = true;
      break;
    } catch {
      // Try next writable directory (e.g. /tmp on serverless platforms)
    }
  }

  if (!saved) {
    throw new Error('Failed to persist screenshot to local storage');
  }

  return {
    localUrl: `/api/screenshots/${encodeURIComponent(filename)}`,
    filename,
    dataUri,
  };
}

/**
 * Persists a captured PageSpeed screenshot locally in `/public/screenshots` (served via
 * `/api/screenshots/<filename>`) and optionally uploads to ImgBB only when a non-default
 * ImgBB API key is explicitly configured and succeeds. Never returns "Upload failed".
 */
export async function persistScreenshot(
  base64OrDataUri: string,
  namePrefix: string
): Promise<PersistedScreenshotResult> {
  const { localUrl, filename, dataUri } = saveScreenshotFile(base64OrDataUri, namePrefix);

  const configuredKey = (process.env.IMGBB_API_KEY || '').trim();
  const shouldTryImgbb =
    process.env.ENABLE_IMGBB_UPLOAD === 'true' ||
    (Boolean(configuredKey) && configuredKey !== DEFAULT_IMGBB_API_KEY);

  if (shouldTryImgbb) {
    try {
      const uploadRes = await uploadBase64ToImgbb(
        dataUri,
        filename.replace(/\.[^.]+$/, ''),
        configuredKey || undefined
      );
      if (uploadRes.success && uploadRes.url && uploadRes.url !== 'Upload failed') {
        return {
          success: true,
          url: uploadRes.url,
          urlViewer: uploadRes.urlViewer || uploadRes.url,
          localUrl,
          dataUri,
        };
      }
    } catch (err) {
      console.warn('[ScreenshotStore] Optional ImgBB upload failed, using local screenshot:', err);
    }
  }

  return {
    success: true,
    url: localUrl,
    urlViewer: localUrl,
    localUrl,
    dataUri,
  };
}
