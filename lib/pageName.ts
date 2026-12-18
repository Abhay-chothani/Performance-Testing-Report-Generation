/**
 * Derives a clean, human-readable Page Name from an optional HTML `<title>` or the target URL path.
 * Safe for both client components and server routes (no Node built-in dependencies).
 */
export function derivePageName(urlStr: string, htmlTitle?: string | null): string {
  try {
    if (htmlTitle && htmlTitle.trim() && htmlTitle.trim().toLowerCase() !== 'auditing...') {
      let cleaned = htmlTitle.trim();
      const parts = cleaned.split(/[|\-–—]/);
      if (parts.length > 1 && parts[0].trim().length > 2) {
        cleaned = parts[0].trim();
      }
      if (cleaned.length < 50 && !cleaned.toLowerCase().includes('404')) {
        return cleaned;
      }
    }

    const trimmed = (urlStr || '').trim();
    if (!trimmed) return 'Web Page';
    const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

    const parsed = new URL(normalizedUrl);
    const pathname = parsed.pathname.replace(/\/+$/, '');

    if (!pathname || pathname === '') {
      return 'Home page';
    }

    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) {
      return 'Home page';
    }

    const rawName = segments[segments.length - 1];

    const formatted = rawName
      .replace(/[-_]+/g, ' ')
      .replace(/\.html?$/i, '')
      .split(' ')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');

    return formatted || 'Home page';
  } catch {
    return 'Web Page';
  }
}

/**
 * Ensures any stored or incoming pageName is never a placeholder like `"Auditing..."`.
 */
export function resolveDisplayPageName(
  pageName: string | null | undefined,
  pageUrl: string
): string {
  const raw = (pageName || '').trim();
  if (!raw || raw.toLowerCase() === 'auditing...') {
    return derivePageName(pageUrl);
  }
  return raw;
}
