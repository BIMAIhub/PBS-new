import { badRequest } from './http.js';
import { extractJobDetailsFromText } from '../src/live/job-extract.js';

export interface JobSourcePreview {
  url: string;
  isLinkedIn: boolean;
  author: string;
  headline: string;
  text: string;
  imageUrl: string;
  company: string;
  position: string;
  experience: string;
  location: string;
  website: string;
  applyEmail: string;
  allEmails: string[];
  summary: string;
  note: string;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  bull: '•',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

function decodeEntitiesPreserveLines(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_m, code) => {
      const cp = Number(code);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITY_MAP[name.toLowerCase()] ?? match)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function htmlToPreservedText(htmlFragment: string): string {
  const withBreaks = htmlFragment
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '');
  return decodeEntitiesPreserveLines(withBreaks);
}

function readMeta(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([\\s\\S]*?)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([\\s\\S]*?)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntitiesPreserveLines(match[1]);
  }
  return '';
}

function readTitleTag(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? decodeEntitiesPreserveLines(match[1]) : '';
}

interface JsonLdExtracted {
  author: string;
  text: string;
  headline: string;
  image: string;
  company: string;
  position: string;
  location: string;
  website: string;
  experience: string;
  skills: string;
}

function collectJsonLdNodes(raw: unknown): Record<string, unknown>[] {
  if (!raw || typeof raw !== 'object') return [];
  if (Array.isArray(raw)) return raw.flatMap(collectJsonLdNodes);
  const obj = raw as Record<string, unknown>;
  const graph = Array.isArray(obj['@graph']) ? obj['@graph'].flatMap(collectJsonLdNodes) : [];
  return [obj, ...graph];
}

function formatJsonLdLocation(loc: unknown): string {
  if (!loc) return '';
  if (typeof loc === 'string') return decodeEntitiesPreserveLines(loc);
  if (Array.isArray(loc)) {
    return [...new Set(loc.map(formatJsonLdLocation).filter(Boolean))].slice(0, 3).join(', ');
  }
  if (typeof loc === 'object') {
    const record = loc as Record<string, unknown>;
    if (record.address && typeof record.address === 'object') {
      const addr = record.address as Record<string, unknown>;
      const parts = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => decodeEntitiesPreserveLines(v));
      return [...new Set(parts)].join(', ');
    }
    if (typeof record.name === 'string') return decodeEntitiesPreserveLines(record.name);
  }
  return '';
}

function readJsonLd(html: string): JsonLdExtracted {
  const out: JsonLdExtracted = {
    author: '', text: '', headline: '', image: '',
    company: '', position: '', location: '', website: '', experience: '', skills: '',
  };
  const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const nodes = collectJsonLdNodes(JSON.parse(match[1]));
      for (const parsed of nodes) {
        const typeVal = String(parsed['@type'] || '').toLowerCase();
        const isJob = typeVal.includes('jobposting');

        const rawDesc = typeof parsed.articleBody === 'string' ? parsed.articleBody
          : typeof parsed.text === 'string' ? parsed.text
            : typeof parsed.description === 'string' ? parsed.description : '';
        const cleanDesc = rawDesc.includes('<') ? htmlToPreservedText(rawDesc) : decodeEntitiesPreserveLines(rawDesc);
        if (cleanDesc.length > out.text.length) out.text = cleanDesc;

        const headline = typeof parsed.headline === 'string' ? parsed.headline
          : typeof parsed.title === 'string' ? parsed.title : '';
        if (headline && !out.headline) out.headline = decodeEntitiesPreserveLines(headline);
        if (isJob && headline && !out.position) out.position = decodeEntitiesPreserveLines(headline);

        const org = parsed.hiringOrganization as Record<string, unknown> | undefined;
        if (org && typeof org === 'object') {
          if (typeof org.name === 'string' && !out.company) out.company = decodeEntitiesPreserveLines(org.name);
          if (typeof org.sameAs === 'string' && org.sameAs.startsWith('https://') && !out.website) out.website = org.sameAs;
        }
        const authorObj = parsed.author as Record<string, unknown> | undefined;
        if (authorObj && typeof authorObj.name === 'string' && !out.author) {
          out.author = decodeEntitiesPreserveLines(authorObj.name);
        }
        const loc = formatJsonLdLocation(parsed.jobLocation);
        if (loc && !out.location) out.location = loc;

        const exp = parsed.experienceRequirements as Record<string, unknown> | string | undefined;
        if (typeof exp === 'string' && !out.experience) out.experience = decodeEntitiesPreserveLines(exp);
        else if (exp && typeof exp === 'object' && typeof exp.monthsOfExperience === 'number' && !out.experience) {
          const yrs = Math.round((exp.monthsOfExperience / 12) * 10) / 10;
          out.experience = `${yrs}+ Years`;
        }

        if (typeof parsed.skills === 'string' && !out.skills) {
          out.skills = decodeEntitiesPreserveLines(parsed.skills);
        } else if (Array.isArray(parsed.skills) && !out.skills) {
          out.skills = parsed.skills.filter((s): s is string => typeof s === 'string').join(', ');
        }

        const imageVal = parsed.image as Record<string, unknown> | string | undefined;
        const image = typeof imageVal === 'string' ? imageVal
          : typeof imageVal?.url === 'string' ? imageVal.url : '';
        if (image.startsWith('https://') && !out.image) out.image = image;
      }
    } catch { /* ignore invalid JSON-LD block */ }
  }
  return out;
}

function extractLinkedInCommentaryHtml(html: string): string {
  const patterns = [
    /<p[^>]*class=["'][^"']*attributed-text-segment-list__content[^"']*["'][^>]*>([\s\S]*?)<\/p>/i,
    /<div[^>]*class=["'][^"']*show-more-less-html__markup[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<section[^>]*class=["'][^"']*description[^"']*["'][^>]*>([\s\S]*?)<\/section>/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) {
      const text = htmlToPreservedText(match[1]);
      if (text.length >= 20) return text;
    }
  }
  return '';
}

function isLinkedInHost(hostname: string) {
  const host = hostname.toLowerCase();
  return host === 'linkedin.com' || host.endsWith('.linkedin.com') || host === 'lnkd.in';
}

function isUnsafeHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host === '::1' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return true;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  return false;
}

export async function fetchJobSourcePreview(rawUrl: string): Promise<JobSourcePreview> {
  let target: URL;
  try {
    target = new URL(rawUrl.trim());
  } catch {
    throw badRequest('Paste a valid https:// LinkedIn post or job page URL.');
  }
  if (target.protocol !== 'https:' || isUnsafeHost(target.hostname)) {
    throw badRequest('Enter a public https:// LinkedIn post or job listing URL.');
  }

  const linkedIn = isLinkedInHost(target.hostname);
  const emptyResult = (url: string, note: string): JobSourcePreview => ({
    url,
    isLinkedIn: isLinkedInHost(new URL(url).hostname),
    author: '',
    headline: '',
    text: '',
    imageUrl: '',
    company: '',
    position: '',
    experience: '',
    location: '',
    website: linkedIn ? '' : target.origin,
    applyEmail: '',
    allEmails: [],
    summary: '',
    note,
  });

  try {
    const response = await fetch(target.toString(), {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });

    const finalUrl = response.url && response.url.startsWith('https://') && !isUnsafeHost(new URL(response.url).hostname)
      ? response.url
      : target.toString();

    if (!response.ok) {
      await response.body?.cancel();
      return emptyResult(
        finalUrl,
        linkedIn
          ? 'LinkedIn restricted automated preview for this post. Paste the post text below and click "Auto-fill from post text" to extract skills, email & role details.'
          : 'This job website blocked automated reading. Paste the job description below and click "Auto-fill from post text".'
      );
    }

    const html = (await response.text()).slice(0, 260_000);
    const ld = readJsonLd(html);
    const ogTitle = readMeta(html, 'og:title') || readTitleTag(html);
    const ogDesc = readMeta(html, 'og:description') || readMeta(html, 'description');
    const ogImage = readMeta(html, 'og:image');
    const ogSiteName = readMeta(html, 'og:site_name');
    const commentaryText = extractLinkedInCommentaryHtml(html);

    const titleClean = (ld.headline || ogTitle).replace(/\s*\|\s*LinkedIn.*$/i, '').trim();
    const authorFromTitle = /^(.+?)\s+on LinkedIn:/i.exec(titleClean)?.[1]?.trim() || '';
    const author = (ld.author || ld.company || authorFromTitle).slice(0, 120);

    // Prefer full line-preserved commentary HTML or JSON-LD body over truncated single-line og:description
    let text = commentaryText.length >= ld.text.length ? commentaryText : ld.text;
    if (!text) text = ogDesc;
    text = text.trim();
    if (/^(sign in|join linkedin|log in to linkedin|view .* profile on linkedin)/i.test(text)) {
      text = '';
    }

    const imageUrl = (
      ld.image ||
      (ogImage.startsWith('https://') && !/static\.licdn\.com\/aero-v1\/sc\/h\//.test(ogImage) ? ogImage : '')
    ).slice(0, 500);

    const extracted = extractJobDetailsFromText(
      [titleClean, text].filter(Boolean).join('\n'),
      { title: titleClean, url: finalUrl, author, siteName: ogSiteName }
    );

    const company = (ld.company || extracted.company).slice(0, 120);
    const position = (ld.position || extracted.position).slice(0, 140);
    const experience = (ld.experience || extracted.experience).slice(0, 80);
    const location = (ld.location || extracted.location).slice(0, 120);
    const website = (ld.website || extracted.website).slice(0, 300);
    const summary = (ld.skills ? `Skills: ${ld.skills}` : extracted.summary).slice(0, 1000);
    const applyEmail = extracted.applyEmail.slice(0, 160);

    const filledParts = [
      company && 'company',
      position && 'position',
      experience && 'experience',
      location && 'location',
      applyEmail && `email (${applyEmail})`,
      summary && 'skills',
    ].filter(Boolean);

    const note = text
      ? `Fetched post with original formatting! Auto-detected: ${filledParts.length ? filledParts.join(', ') : 'post text'}. Review or edit any field below.`
      : 'This page requires login to read full text. Paste the post text below and click "Auto-fill from post text" to extract skills, email, experience & location.';

    return {
      url: finalUrl,
      isLinkedIn: isLinkedInHost(new URL(finalUrl).hostname),
      author,
      headline: titleClean.slice(0, 180),
      text: text.slice(0, 2200),
      imageUrl,
      company,
      position,
      experience,
      location,
      website,
      applyEmail,
      allEmails: extracted.allEmails,
      summary,
      note,
    };
  } catch {
    return emptyResult(
      target.toString(),
      'Could not reach that link right now. Paste the post text below and click "Auto-fill from post text".'
    );
  }
}

export const fetchLinkedInPreview = fetchJobSourcePreview;
