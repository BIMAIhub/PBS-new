export interface ExtractedJobFields {
  company: string;
  position: string;
  experience: string;
  location: string;
  website: string;
  applyEmail: string;
  allEmails: string[];
  summary: string;
}

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'ymail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com',
  'me.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'aol.com',
]);

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com', 'example.org', 'linkedin.com', 'sentry.io', 'w3.org',
  'schema.org', 'wixpress.com', 'cloudflare.com', 'amazonaws.com',
]);

const NON_COMPANY_HOSTS = [
  'linkedin.com', 'lnkd.in', 'naukri.com', 'indeed.com', 'glassdoor.com',
  'glassdoor.co.in', 'foundit.in', 'shine.com', 'internshala.com', 'unstop.com',
  'wellfound.com', 'angel.co', 'bit.ly', 'tinyurl.com', 't.co', 'forms.gle',
  'docs.google.com', 'drive.google.com', 'instagram.com', 'facebook.com',
  'youtube.com', 'youtu.be', 'wa.me', 'whatsapp.com', 't.me', 'linktr.ee',
  'x.com', 'twitter.com',
];

const BIM_SKILLS: { label: string; pattern: RegExp; group?: string }[] = [
  { label: 'Revit MEP', pattern: /\brevit\s+mep\b/i, group: 'revit' },
  { label: 'Revit Architecture', pattern: /\brevit\s+arch(?:itecture|itectural)?\b/i, group: 'revit' },
  { label: 'Revit Structure', pattern: /\brevit\s+struct(?:ure|ural)?\b/i, group: 'revit' },
  { label: 'Autodesk Revit', pattern: /\b(?:autodesk\s+)?revit\b/i, group: 'revit-generic' },
  { label: 'Navisworks', pattern: /\bnavisworks(?:\s+manage)?\b/i },
  { label: 'AutoCAD', pattern: /\bautocad\b/i },
  { label: 'Civil 3D', pattern: /\bcivil\s*3d\b/i },
  { label: 'Dynamo', pattern: /\bdynamo\b/i },
  { label: 'pyRevit', pattern: /\bpyrevit\b/i },
  { label: 'Revit API', pattern: /\brevit\s*api\b/i },
  { label: 'Rhino & Grasshopper', pattern: /\b(?:rhino(?:ceros)?\s*(?:&|and|\+|\/)\s*grasshopper|grasshopper)\b/i },
  { label: 'Tekla Structures', pattern: /\btekla(?:\s+structures)?\b/i },
  { label: 'BIM 360 / ACC', pattern: /\b(?:bim\s*360|autodesk\s+construction\s+cloud|\bacc\b)\b/i },
  { label: 'ISO 19650', pattern: /\biso\s*19650\b/i },
  { label: 'Clash Detection', pattern: /\bclash\s*(?:detection|coordination|resolution)\b/i },
  { label: 'Scan to BIM', pattern: /\b(?:scan\s*[- ]?to\s*[- ]?bim|point\s*cloud|recap)\b/i },
  { label: 'Family Creation', pattern: /\b(?:family\s*creation|parametric\s*famil(?:y|ies)|\.rfa)\b/i },
  { label: 'LOD 300–400', pattern: /\blod\s*(?:300|350|400|500)(?:\s*[-–to]+\s*\d{3})?\b/i },
  { label: 'HVAC', pattern: /\bhvac\b/i },
  { label: 'Plumbing & Fire Fighting', pattern: /\b(?:plumbing|fire\s*fighting|fire\s*protection|phe)\b/i },
  { label: 'Electrical BIM', pattern: /\belectrical\b/i },
  { label: 'MEP Coordination', pattern: /\bmep(?:\s+coordination|\s+modeling|\s+modelling)?\b/i },
  { label: 'Shop Drawings', pattern: /\bshop\s+drawings?\b/i },
  { label: '4D / 5D BIM', pattern: /\b(?:4d|5d)\s*bim\b/i },
  { label: 'Python / C# Automation', pattern: /\b(?:python|c#|dotnet|\.net)\b/i },
  { label: 'Power BI', pattern: /\bpower\s*bi\b/i },
  { label: 'STAAD.Pro / ETABS', pattern: /\b(?:staad\.?pro|etabs)\b/i },
  { label: 'InfraWorks', pattern: /\binfraworks\b/i },
  { label: 'Bluebeam', pattern: /\bbluebeam\b/i },
  { label: 'Solibri / Synchro', pattern: /\b(?:solibri|synchro)\b/i },
];

const KNOWN_LOCATIONS: { label: string; pattern: RegExp }[] = [
  { label: 'Pune', pattern: /\bpune\b/i },
  { label: 'Mumbai', pattern: /\b(?:navi\s+)?mumbai\b/i },
  { label: 'Bengaluru', pattern: /\b(?:bengaluru|bangalore)\b/i },
  { label: 'Hyderabad', pattern: /\bhyderabad\b/i },
  { label: 'Chennai', pattern: /\bchennai\b/i },
  { label: 'Delhi NCR', pattern: /\b(?:delhi\s*ncr|new\s*delhi|\bdelhi\b)\b/i },
  { label: 'Noida', pattern: /\bnoida\b/i },
  { label: 'Gurugram', pattern: /\b(?:gurugram|gurgaon)\b/i },
  { label: 'Ahmedabad', pattern: /\bahmedabad\b/i },
  { label: 'Vadodara', pattern: /\bvadodara\b/i },
  { label: 'Kolkata', pattern: /\bkolkata\b/i },
  { label: 'Jaipur', pattern: /\bjaipur\b/i },
  { label: 'Indore', pattern: /\bindore\b/i },
  { label: 'Nagpur', pattern: /\bnagpur\b/i },
  { label: 'Kochi', pattern: /\bkochi\b/i },
  { label: 'Coimbatore', pattern: /\bcoimbatore\b/i },
  { label: 'Dubai', pattern: /\bdubai\b/i },
  { label: 'Abu Dhabi', pattern: /\babu\s*dhabi\b/i },
  { label: 'Riyadh', pattern: /\briyadh\b/i },
  { label: 'Doha', pattern: /\bdoha\b/i },
  { label: 'UAE', pattern: /\buae\b/i },
  { label: 'Saudi Arabia', pattern: /\b(?:saudi\s*arabia|ksa)\b/i },
  { label: 'Pan India', pattern: /\bpan\s*india\b/i },
];

function isNonCompanyHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  return NON_COMPANY_HOSTS.some((item) => host === item || host.endsWith(`.${item}`));
}

function cleanLineValue(value: string, maxLen: number): string {
  return value.replace(/^[\s:–\-|•*]+/, '').replace(/[\s|•]+$/, '').trim().slice(0, maxLen);
}

export function extractEmails(text: string): string[] {
  const matches: string[] = text.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g) || [];
  const deduped = new Map<string, string>();
  for (const m of matches) {
    const key = m.toLowerCase();
    if (!deduped.has(key)) deduped.set(key, m);
  }
  const unique: string[] = [...deduped.values()].filter((email) => {
    const lower = email.toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (/^(?:no-?reply|donotreply|mailer-daemon|postmaster)/.test(local)) return false;
    if (IGNORED_EMAIL_DOMAINS.has(domain)) return false;
    if (/\.(?:png|jpg|jpeg|svg|webp|gif)$/i.test(domain)) return false;
    return true;
  });
  const hrRank = (email: string) =>
    /^(?:hr|career|careers|job|jobs|talent|recruit|recruitment|hiring|apply|resume|cv|ta)[._+-]?/i.test(email) ? 0 : 1;
  return unique.sort((a, b) => hrRank(a) - hrRank(b));
}

export function extractExperience(text: string): string {
  const labeled = text.match(/(?:^|\n)\s*[^\w\n]{0,4}\s*(?:experience|exp\.?|years?\s+of\s+experience|work\s+exp(?:erience)?)\s*[:\-–|]\s*([^\n]{1,50})/i);
  if (labeled?.[1]) return cleanLineValue(labeled[1], 60);
  const range = text.match(/\b(\d{1,2}\s*(?:to|–|-)\s*\d{1,2}\+?\s*(?:years?|yrs?))\b/i);
  if (range?.[1]) return range[1].replace(/\s+/g, ' ').trim();
  const minExp = text.match(/\b(\d{1,2}\s*\+\s*(?:years?|yrs?)|\d{1,2}\s*(?:years?|yrs?)\s*(?:of\s+)?(?:relevant\s+)?experience)\b/i);
  if (minExp?.[1]) return minExp[1].replace(/\s+/g, ' ').trim();
  const fresherRange = text.match(/\b(freshers?\s*(?:to|–|-)\s*\d{1,2}\s*(?:years?|yrs?))\b/i);
  if (fresherRange?.[1]) return fresherRange[1].replace(/\s+/g, ' ').trim();
  if (/\bfreshers?\b/i.test(text)) return 'Fresher / Entry Level';
  return '';
}

export function extractLocation(text: string): string {
  const labeled = text.match(/(?:^|\n)\s*[^\w\n]{0,4}\s*(?:job\s+location|work\s+location|location|office\s+location|city)\s*[:\-–|]\s*([^\n]{2,70})/i);
  if (labeled?.[1]) return cleanLineValue(labeled[1], 90);
  const found: string[] = [];
  for (const loc of KNOWN_LOCATIONS) {
    if (loc.pattern.test(text) && !found.includes(loc.label)) {
      found.push(loc.label);
      if (found.length >= 3) break;
    }
  }
  const mode = /\bhybrid\b/i.test(text) ? 'Hybrid' : /\b(?:remote|work\s+from\s+home|\bwfh\b)\b/i.test(text) ? 'Remote' : /\b(?:on-?site|work\s+from\s+office|\bwfo\b)\b/i.test(text) ? 'On-site' : '';
  if (found.length) {
    const joined = found.join(', ');
    return mode ? `${joined} (${mode})` : joined;
  }
  return mode;
}

export function extractSkillsSummary(text: string): string {
  const labeled = text.match(/(?:^|\n)\s*[^\w\n]{0,4}\s*(?:key\s+skills|required\s+skills|skills|software(?:\s+required)?|tools)\s*[:\-–|]\s*([^\n]{3,220})/i);
  const matched: string[] = [];
  let hasSpecificRevit = false;
  for (const skill of BIM_SKILLS) {
    if (skill.pattern.test(text)) {
      if (skill.group === 'revit') hasSpecificRevit = true;
      if (skill.group === 'revit-generic' && hasSpecificRevit) continue;
      if (!matched.includes(skill.label)) matched.push(skill.label);
    }
  }
  if (labeled?.[1]) {
    const cleaned = cleanLineValue(labeled[1], 240);
    if (matched.length > 0 && cleaned.length < 25) {
      return `Skills: ${matched.slice(0, 8).join(', ')}`;
    }
    return `Skills: ${cleaned}`;
  }
  if (matched.length > 0) {
    const qual = text.match(/\b((?:B\.?\s?E\.?|B\.?\s?Tech|M\.?\s?Tech|B\.?\s?Arch|M\.?\s?Arch|Diploma)(?:\s*\/\s*(?:B\.?\s?E\.?|B\.?\s?Tech|M\.?\s?Tech|B\.?\s?Arch|Diploma))*)/i)?.[1];
    const base = `Skills: ${matched.slice(0, 8).join(', ')}`;
    return qual ? `${base} · Qualification: ${qual.replace(/\s+/g, ' ').trim()}` : base;
  }
  return '';
}

export function extractPosition(text: string, titleHint = ''): string {
  const labeled = text.match(/(?:^|\n)\s*[^\w\n]{0,4}\s*(?:position|job\s*title|role|designation|profile|open\s+position|vacancy|hiring\s+for|opening\s+for)\s*[:\-–|]\s*([^\n]{2,90})/i);
  if (labeled?.[1]) return cleanLineValue(labeled[1], 120);

  const inlineRole = text.slice(0, 500).match(/(?:we\s+are\s+hiring|hiring\s+for|looking\s+for|opening\s+for|openings?\s+for|seeking)\s+(?:an?\s+|multiple\s+)?([A-Z][A-Za-z0-9/&(). -]{2,65}?(?:Modellers?|Modelers?|Engineers?|Coordinators?|Managers?|Architects?|Specialists?|Technicians?|Leads?|Designers?|Detailers?|Interns?|Trainees?|Developers?))\b/i);
  if (inlineRole?.[1]) return cleanLineValue(inlineRole[1], 120);

  if (titleHint) {
    const cleanedTitle = titleHint
      .replace(/\s*\|\s*LinkedIn.*$/i, '')
      .replace(/^.+?\s+on\s+LinkedIn:\s*["“]?/i, '')
      .replace(/["”]$/, '')
      .trim();
    if (cleanedTitle.length >= 4 && cleanedTitle.length <= 90 && !/^https?:/i.test(cleanedTitle)) {
      return cleanedTitle;
    }
  }
  return '';
}

export function extractCompany(text: string, hints: { author?: string; siteName?: string; website?: string; title?: string } = {}): string {
  const labeled = text.match(/(?:^|\n)\s*[^\w\n]{0,4}\s*(?:company|organisation|organization|firm)\s*[:\-–|]\s*([^\n]{2,80})/i);
  if (labeled?.[1]) return cleanLineValue(labeled[1], 100);

  if (hints.title) {
    const atMatch = hints.title.match(/\bat\s+([A-Z][A-Za-z0-9&.,' -]{2,55})(?:\s*[-|,(]|$)/);
    if (atMatch?.[1] && !/linkedin/i.test(atMatch[1])) return cleanLineValue(atMatch[1], 100);
  }
  if (hints.siteName && !/linkedin|naukri|indeed|glassdoor/i.test(hints.siteName)) {
    return cleanLineValue(hints.siteName, 100);
  }
  if (hints.author && !/linkedin/i.test(hints.author)) {
    return cleanLineValue(hints.author, 100);
  }
  if (hints.website) {
    try {
      const host = new URL(hints.website).hostname.replace(/^www\./i, '');
      const root = host.split('.')[0] || '';
      if (root && !isNonCompanyHost(host)) {
        return root.charAt(0).toUpperCase() + root.slice(1);
      }
    } catch { /* ignore */ }
  }
  return '';
}

export function extractWebsite(text: string, emails: string[], sourceUrl = ''): string {
  const urlMatches = text.match(/https?:\/\/[^\s<>"')]+|\bwww\.[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s<>"')]*)?/gi) || [];
  for (const raw of urlMatches) {
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const parsed = new URL(normalized.replace(/[.,;!?]+$/, ''));
      if (parsed.protocol === 'https:' && !isNonCompanyHost(parsed.hostname)) {
        return `${parsed.origin}${parsed.pathname === '/' ? '/' : parsed.pathname}`;
      }
    } catch { /* ignore */ }
  }
  if (sourceUrl) {
    try {
      const parsed = new URL(sourceUrl);
      if (parsed.protocol === 'https:' && !isNonCompanyHost(parsed.hostname)) {
        return parsed.origin;
      }
    } catch { /* ignore */ }
  }
  for (const email of emails) {
    const domain = email.split('@')[1]?.toLowerCase() || '';
    if (domain && !FREE_EMAIL_DOMAINS.has(domain) && !IGNORED_EMAIL_DOMAINS.has(domain)) {
      return `https://${domain}`;
    }
  }
  return '';
}

export function extractJobDetailsFromText(
  text: string,
  hints: { title?: string; url?: string; author?: string; siteName?: string } = {}
): ExtractedJobFields {
  const allEmails = extractEmails(text);
  const applyEmail = allEmails[0] || '';
  const website = extractWebsite(text, allEmails, hints.url || '');
  const company = extractCompany(text, { author: hints.author, siteName: hints.siteName, website, title: hints.title });
  const position = extractPosition(text, hints.title || '');
  const experience = extractExperience(text);
  const location = extractLocation(text);
  const summary = extractSkillsSummary(text);
  return { company, position, experience, location, website, applyEmail, allEmails, summary };
}
