import type { Express } from 'express';

interface LogoSource {
  urls: string[];
  domain: string;
  wikiTitle?: string;
  website?: string;
  preferLocalSvg?: boolean;
}

const USER_AGENT = 'PragmaticBIMPortal/1.0 (https://student.pragmaticbim.com; info@pragmaticbim.com)';
const MAX_LOGO_BYTES = 512 * 1024;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const LOGO_SOURCES: Record<string, LogoSource> = {
  dar: {
    domain: 'dar.com',
    urls: ['https://commons.wikimedia.org/wiki/Special:FilePath/DarLogo2016.png'],
    website: 'https://www.dar.com/',
  },
  wsp: {
    domain: 'wsp.com',
    urls: [
      'https://commons.wikimedia.org/wiki/Special:FilePath/WSP_logo.svg',
      'https://commons.wikimedia.org/wiki/Special:FilePath/WSP_Group_Logo.svg',
    ],
    website: 'https://www.wsp.com/',
  },
  aecom: {
    domain: 'aecom.com',
    urls: [
      'https://commons.wikimedia.org/wiki/Special:FilePath/AECOM_logo.svg',
      'https://commons.wikimedia.org/wiki/Special:FilePath/AECOM.svg',
    ],
    website: 'https://aecom.com/',
  },
  stantec: {
    domain: 'stantec.com',
    urls: ['https://www.logo.wine/a/logo/Stantec/Stantec-Logo.wine.svg'],
    wikiTitle: 'Stantec',
    website: 'https://www.stantec.com/en',
  },
  zamil: {
    domain: 'zamilsteel.co.in',
    urls: [],
    website: 'https://www.zamilsteel.co.in/',
    preferLocalSvg: true,
  },
  neilsoft: {
    domain: 'neilsoft.com',
    urls: [],
    website: 'https://neilsoft.com/',
  },
  pinnacle: {
    domain: 'pinnacleinfotech.com',
    urls: [],
    website: 'https://pinnacleinfotech.com/',
    preferLocalSvg: true,
  },
  jacobs: {
    domain: 'jacobs.com',
    urls: [
      'https://commons.wikimedia.org/wiki/Special:FilePath/Jacobs_Engineering_Group_2019_logo.svg',
      'https://commons.wikimedia.org/wiki/Special:FilePath/Jacobs_Engineering_Group_logo.svg',
    ],
    website: 'https://www.jacobs.com/',
  },
  ramboll: {
    domain: 'ramboll.com',
    urls: [
      'https://commons.wikimedia.org/wiki/Special:FilePath/Ramboll_Logo.svg',
      'https://commons.wikimedia.org/wiki/Special:FilePath/Ramboll_Logo_Cyan_RGB_402x85px.png',
    ],
    website: 'https://www.ramboll.com/',
  },
  atkinsrealis: {
    domain: 'atkinsrealis.com',
    urls: ['https://commons.wikimedia.org/wiki/Special:FilePath/AtkinsR%C3%A9alis_logo.svg'],
    website: 'https://www.atkinsrealis.com/',
  },
  'mott-macdonald': {
    domain: 'mottmac.com',
    urls: ['https://commons.wikimedia.org/wiki/Special:FilePath/Mott-macdonald-new-logo.svg'],
    website: 'https://www.mottmac.com/',
  },
  lnt: {
    domain: 'larsentoubro.com',
    urls: ['https://commons.wikimedia.org/wiki/Special:FilePath/Larsen-%26-Toubro-Logo.svg'],
    website: 'https://www.larsentoubro.com/',
  },
  arup: {
    domain: 'arup.com',
    urls: [
      'https://commons.wikimedia.org/wiki/Special:FilePath/Arup_Red_RGB.png',
      'https://commons.wikimedia.org/wiki/Special:FilePath/Arup_logo.svg',
    ],
    website: 'https://www.arup.com/',
  },
  shapoorji: {
    domain: 'shapoorjipallonji.com',
    urls: [],
    wikiTitle: 'Shapoorji_Pallonji_Group',
    website: 'https://www.shapoorjipallonji.com/',
  },
};

type CachedLogo = { body: Buffer; contentType: string; expiresAt: number };
const memoryCache = new Map<string, CachedLogo>();

function detectImageType(buffer: Buffer, headerType: string): string {
  const ct = headerType.split(';')[0].trim().toLowerCase();
  if (buffer.length >= 8 && buffer.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  const head = buffer.subarray(0, 512).toString('utf8').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  if (ct.startsWith('image/') && !ct.includes('html')) return ct;
  return '';
}

function isRasterType(contentType: string) {
  return contentType === 'image/png' || contentType === 'image/jpeg' || contentType === 'image/webp';
}

function asRasterCandidate(url: string): string {
  if (url.includes('commons.wikimedia.org/wiki/Special:FilePath/') && url.toLowerCase().endsWith('.svg')) {
    return `${url}?width=320`;
  }
  return url;
}

async function fetchImage(url: string, rasterOnly = false): Promise<{ body: Buffer; contentType: string } | null> {
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: rasterOnly ? 'image/png,image/webp,image/jpeg,*/*;q=0.5' : 'image/svg+xml,image/png,image/webp,image/jpeg,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const contentLength = Number(response.headers.get('content-length') || '0');
    if (contentLength > MAX_LOGO_BYTES) {
      await response.body?.cancel();
      return null;
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length < 120 || body.length > MAX_LOGO_BYTES) return null;
    const contentType = detectImageType(body, response.headers.get('content-type') || '');
    if (!contentType) return null;
    if (rasterOnly && !isRasterType(contentType)) return null;
    return { body, contentType };
  } catch {
    return null;
  }
}

async function fetchWikipediaLogoUrl(title: string): Promise<string[]> {
  try {
    const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages&format=json&pithumbsize=440`;
    const res = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = (await res.json()) as { query?: { pages?: Record<string, { thumbnail?: { source?: string } }> } };
    const pages = data.query?.pages ? Object.values(data.query.pages) : [];
    const src = pages[0]?.thumbnail?.source;
    return src && src.startsWith('https://') ? [src] : [];
  } catch {
    return [];
  }
}

async function discoverOfficialSiteLogos(siteUrl: string, rasterOnly = false): Promise<string[]> {
  try {
    const res = await fetch(siteUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const html = (await res.text()).slice(0, 65000);
    const baseUrl = res.url || siteUrl;
    const candidates: { url: string; score: number }[] = [];
    const imgRegex = /<img\b[^>]*>/gi;
    let match: RegExpExecArray | null;
    while ((match = imgRegex.exec(html)) !== null) {
      const tag = match[0];
      const srcMatch = tag.match(/\b(?:src|data-src)\s*=\s*["']([^"']+)["']/i);
      if (!srcMatch) continue;
      const rawSrc = srcMatch[1].trim();
      if (!rawSrc || rawSrc.startsWith('data:')) continue;
      const lowerTag = tag.toLowerCase();
      const lowerSrc = rawSrc.toLowerCase();
      if (!lowerTag.includes('logo') && !lowerSrc.includes('logo')) continue;
      if (rasterOnly && lowerSrc.includes('.svg')) continue;
      try {
        const resolved = new URL(rawSrc, baseUrl).toString();
        if (!resolved.startsWith('https://')) continue;
        let score = 10;
        if (!rasterOnly && lowerSrc.endsWith('.svg')) score += 5;
        else if (lowerSrc.endsWith('.png') || lowerSrc.endsWith('.webp')) score += 4;
        if (/white|wht|light|invert|footer/.test(lowerSrc) || /white|footer/.test(lowerTag)) score -= 6;
        if (match.index < 20000) score += 2;
        candidates.push({ url: resolved, score });
      } catch { /* ignore malformed URL */ }
    }
    candidates.sort((a, b) => b.score - a.score);
    return [...new Set(candidates.map((c) => c.url))].slice(0, 4);
  } catch {
    return [];
  }
}

async function fetchGoogleFavicon(domain: string): Promise<{ body: Buffer; contentType: string } | null> {
  return fetchImage(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`, true);
}

async function resolveCompanyLogo(id: string, rasterOnly = false): Promise<{ body: Buffer; contentType: string } | null> {
  const source = LOGO_SOURCES[id];
  if (!source) return null;
  if (source.preferLocalSvg && !rasterOnly) return null;

  for (const rawUrl of source.urls) {
    const url = rasterOnly ? asRasterCandidate(rawUrl) : rawUrl;
    const img = await fetchImage(url, rasterOnly);
    if (img) return img;
  }
  if (source.wikiTitle && rasterOnly) {
    const wikiUrls = await fetchWikipediaLogoUrl(source.wikiTitle);
    for (const url of wikiUrls) {
      const img = await fetchImage(url, true);
      if (img) return img;
    }
  }
  if (source.website && !source.preferLocalSvg) {
    const discovered = await discoverOfficialSiteLogos(source.website, rasterOnly);
    for (const url of discovered) {
      const img = await fetchImage(url, rasterOnly);
      if (img) return img;
    }
  }
  if (source.wikiTitle && !rasterOnly) {
    const wikiUrls = await fetchWikipediaLogoUrl(source.wikiTitle);
    for (const url of wikiUrls) {
      const img = await fetchImage(url, false);
      if (img) return img;
    }
  }
  if (rasterOnly && source.domain) {
    return fetchGoogleFavicon(source.domain);
  }
  return null;
}

function sanitizePublicDomain(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
  if (!cleaned || cleaned.length > 180) return '';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) return '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(cleaned) || /\.(local|internal|localhost|invalid|test)$/i.test(cleaned)) return '';
  return cleaned;
}

function sendLogoResponse(res: Parameters<Parameters<Express['get']>[1]>[1], data: { body: Buffer; contentType: string }) {
  res.set('Content-Type', data.contentType);
  res.set('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
  if (data.contentType === 'image/svg+xml') {
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  }
  return res.send(data.body);
}

export function mountCompanyLogos(app: Express) {
  app.get('/api/company-logos/site', async (req, res) => {
    const domain = sanitizePublicDomain(String(req.query.domain || ''));
    if (!domain) return res.status(400).end();
    const rasterOnly = req.query.format === 'png';
    const knownId = Object.keys(LOGO_SOURCES).find((id) => LOGO_SOURCES[id].domain === domain || domain.endsWith(`.${LOGO_SOURCES[id].domain}`));
    const cacheKey = `site:${knownId || domain}:${rasterOnly ? 'png' : 'any'}`;
    const now = Date.now();
    const cached = memoryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) return sendLogoResponse(res, cached);

    let fetched: { body: Buffer; contentType: string } | null = null;
    if (knownId) {
      fetched = await resolveCompanyLogo(knownId, rasterOnly);
    } else {
      const discovered = await discoverOfficialSiteLogos(`https://${domain}`, rasterOnly);
      for (const url of discovered) {
        fetched = await fetchImage(url, rasterOnly);
        if (fetched) break;
      }
      if (!fetched) fetched = await fetchGoogleFavicon(domain);
    }
    if (fetched) {
      memoryCache.set(cacheKey, { ...fetched, expiresAt: now + CACHE_TTL_MS });
      return sendLogoResponse(res, fetched);
    }
    return res.status(404).end();
  });

  app.get('/api/company-logos/:id', async (req, res) => {
    const id = String(req.params.id || '').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(LOGO_SOURCES, id)) {
      return res.status(404).end();
    }
    const rasterOnly = req.query.format === 'png';
    const cacheKey = `${id}:${rasterOnly ? 'png' : 'any'}`;
    const now = Date.now();
    const cached = memoryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return sendLogoResponse(res, cached);
    }
    const fetched = await resolveCompanyLogo(id, rasterOnly);
    if (fetched) {
      memoryCache.set(cacheKey, { ...fetched, expiresAt: now + CACHE_TTL_MS });
      return sendLogoResponse(res, fetched);
    }
    res.set('Cache-Control', 'public, max-age=3600');
    return res.redirect(302, `/company-logos/${id}.svg?v=2`);
  });
}
