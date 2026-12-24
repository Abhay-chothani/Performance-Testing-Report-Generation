import { NextRequest, NextResponse } from 'next/server';

export const maxDuration = 30;

const LOC_REGEX = /<loc>\s*(?:<!\[CDATA\[\s*)?(https?:\/\/[^\s<\]]+)(?:\s*\]\]>)?\s*<\/loc>/gi;

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 private, loopback, link-local / cloud metadata ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, aStr, bStr] = ipv4Match;
    const a = Number(aStr);
    const b = Number(bStr);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  // IPv6 unique local / link-local
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }

  return false;
}

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return !isPrivateOrBlockedHost(parsed.hostname);
  } catch {
    return false;
  }
}

function extractLocUrls(xml: string): string[] {
  const urls: string[] = [];
  let match: RegExpExecArray | null;
  const regex = new RegExp(LOC_REGEX.source, 'gi');
  while ((match = regex.exec(xml)) !== null) {
    const candidate = match[1]?.trim();
    if (candidate && isSafePublicHttpUrl(candidate)) {
      urls.push(candidate);
    }
  }
  return urls;
}

export async function POST(req: NextRequest) {
  try {
    const { url } = await req.json();

    if (!url || typeof url !== 'string') {
      return NextResponse.json({ error: 'Valid URL is required' }, { status: 400 });
    }

    let targetUrl = url.trim();
    if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
      targetUrl = 'https://' + targetUrl;
    }

    // If targetUrl doesn't end in .xml, check /sitemap.xml
    if (!targetUrl.toLowerCase().endsWith('.xml')) {
      const parsed = new URL(targetUrl);
      targetUrl = `${parsed.origin}/sitemap.xml`;
    }

    if (!isSafePublicHttpUrl(targetUrl)) {
      return NextResponse.json(
        { error: 'Only public HTTP/HTTPS sitemap URLs are allowed.' },
        { status: 400 }
      );
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    let response: Response;
    try {
      response = await fetch(targetUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/xml, text/xml, */*',
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      return NextResponse.json(
        { error: `Could not fetch sitemap from ${targetUrl} (HTTP ${response.status})` },
        { status: 404 }
      );
    }

    const xml = await response.text();
    const extractedUrls = extractLocUrls(xml);

    if (extractedUrls.length === 0) {
      return NextResponse.json(
        { error: 'No URLs found in the specified sitemap.' },
        { status: 404 }
      );
    }

    // Check if extracted URLs are sub-sitemaps (e.g. sitemap_pages.xml)
    const xmlSubSitemaps = extractedUrls.filter((u) => u.toLowerCase().endsWith('.xml'));

    if (xmlSubSitemaps.length > 0 && xmlSubSitemaps.length === extractedUrls.length) {
      // It's a sitemap index! Fetch up to first 3 sub-sitemaps to gather URLs
      const subUrls: string[] = [];
      for (const subSitemap of xmlSubSitemaps.slice(0, 3)) {
        if (!isSafePublicHttpUrl(subSitemap)) continue;
        const subController = new AbortController();
        const subTimeout = setTimeout(() => subController.abort(), 8000);
        try {
          const subRes = await fetch(subSitemap, {
            signal: subController.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            },
          });
          if (subRes.ok) {
            const subXml = await subRes.text();
            for (const subUrl of extractLocUrls(subXml)) {
              if (!subUrl.toLowerCase().endsWith('.xml')) {
                subUrls.push(subUrl);
              }
            }
          }
        } catch {
          // ignore individual sub-sitemap failure or timeout
        } finally {
          clearTimeout(subTimeout);
        }
      }

      const unique = Array.from(new Set(subUrls));
      return NextResponse.json({
        sitemapUrl: targetUrl,
        count: unique.length,
        urls: unique,
      });
    }

    const unique = Array.from(new Set(extractedUrls));
    return NextResponse.json({
      sitemapUrl: targetUrl,
      count: unique.length,
      urls: unique,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch sitemap';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
