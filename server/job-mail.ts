import { badRequest } from './http.js';

export interface LinkedInPostPreview {
  url: string;
  author: string;
  headline: string;
  text: string;
  imageUrl: string;
  note: string;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITY_MAP[name.toLowerCase()] ?? match)
    .replace(/\s+/g, ' ')
    .trim();
}

function readMeta(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntities(match[1]);
  }
  return '';
}

function readJsonLdPost(html: string): { author: string; text: string; headline: string; image: string } {
  const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1]) as Record<string, unknown>;
      const text = typeof parsed.articleBody === 'string' ? parsed.articleBody
        : typeof parsed.text === 'string' ? parsed.text
          : typeof parsed.description === 'string' ? parsed.description : '';
      const headline = typeof parsed.headline === 'string' ? parsed.headline
        : typeof parsed.title === 'string' ? parsed.title : '';
      const authorObj = parsed.author as Record<string, unknown> | undefined;
      const author = typeof authorObj?.name === 'string' ? authorObj.name : '';
      const imageVal = parsed.image as Record<string, unknown> | string | undefined;
      const image = typeof imageVal === 'string' ? imageVal
        : typeof imageVal?.url === 'string' ? imageVal.url : '';
      if (text || headline) {
        return {
          author: decodeEntities(author),
          text: decodeEntities(text),
          headline: decodeEntities(headline),
          image: image.startsWith('https://') ? image : '',
        };
      }
    } catch { /* ignore invalid JSON-LD block */ }
  }
  return { author: '', text: '', headline: '', image: '' };
}

function isLinkedInHost(hostname: string) {
  const host = hostname.toLowerCase();
  return host === 'linkedin.com' || host.endsWith('.linkedin.com') || host === 'lnkd.in';
}

export async function fetchLinkedInPreview(rawUrl: string): Promise<LinkedInPostPreview> {
  let target: URL;
  try {
    target = new URL(rawUrl.trim());
  } catch {
    throw badRequest('Paste a valid https:// LinkedIn post link.');
  }
  if (target.protocol !== 'https:' || !isLinkedInHost(target.hostname)) {
    throw badRequest('Enter a LinkedIn post or job link (linkedin.com or lnkd.in).');
  }

  try {
    const response = await fetch(target.toString(), {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });

    const finalUrl = response.url && isLinkedInHost(new URL(response.url).hostname) ? response.url : target.toString();
    if (!response.ok) {
      await response.body?.cancel();
      return {
        url: finalUrl,
        author: '',
        headline: '',
        text: '',
        imageUrl: '',
        note: 'LinkedIn restricted automated preview for this link. The LinkedIn link is attached—paste the post text below so it displays directly inside the email.',
      };
    }

    const html = (await response.text()).slice(0, 220_000);
    const ld = readJsonLdPost(html);
    const ogTitle = readMeta(html, 'og:title');
    const ogDesc = readMeta(html, 'og:description') || readMeta(html, 'description');
    const ogImage = readMeta(html, 'og:image');

    const titleClean = (ld.headline || ogTitle).replace(/\s*\|\s*LinkedIn.*$/i, '').trim();
    const authorFromTitle = /^(.+?)\s+on LinkedIn:/i.exec(titleClean)?.[1]?.trim() || '';
    const author = (ld.author || authorFromTitle).slice(0, 120);
    let text = (ld.text || ogDesc || '').trim();
    if (/^(sign in|join linkedin|log in to linkedin|view .* profile on linkedin)/i.test(text)) {
      text = '';
    }
    const imageUrl = (ld.image || (ogImage.startsWith('https://') && !/static\.licdn\.com\/aero-v1\/sc\/h\//.test(ogImage) ? ogImage : '')).slice(0, 500);

    return {
      url: finalUrl,
      author,
      headline: titleClean.slice(0, 180),
      text: text.slice(0, 1200),
      imageUrl,
      note: text
        ? 'LinkedIn post content fetched! You can edit the post snippet below before sending.'
        : 'LinkedIn requires sign-in to read this post automatically. Paste the post text below so learners can read it directly inside the email.',
    };
  } catch {
    return {
      url: target.toString(),
      author: '',
      headline: '',
      text: '',
      imageUrl: '',
      note: 'Could not reach LinkedIn right now. Paste the post text below so it displays directly inside the email.',
    };
  }
}
