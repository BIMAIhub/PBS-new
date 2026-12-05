import type { Branding } from '../src/live/branding-types.js';

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

function safeHttps(value: string): string {
  const trimmed = value.trim();
  if (!/^https:\/\/[^\s<>"']+$/i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function safeEmail(value: string): string {
  const trimmed = value.trim();
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed) ? trimmed : '';
}

function isLinkedInUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'linkedin.com' || host.endsWith('.linkedin.com') || host === 'lnkd.in';
  } catch {
    return false;
  }
}

interface ParsedJobCard {
  company: string;
  position: string;
  experience: string;
  location: string;
  website: string;
  logo: string;
  applyEmail: string;
  summary: string;
  linkedin: string;
  linkedinAuthor: string;
  linkedinPost: string;
  linkedinImage: string;
}

function parseJobBlock(raw: string): ParsedJobCard {
  const data: ParsedJobCard = {
    company: '', position: '', experience: '', location: '', website: '', logo: '',
    applyEmail: '', summary: '', linkedin: '', linkedinAuthor: '', linkedinPost: '', linkedinImage: '',
  };

  let remaining = raw;
  const postBlock = remaining.match(/\[\[PBS_POST_START\]\]\r?\n?([\s\S]*?)\r?\n?\[\[PBS_POST_END\]\]/);
  if (postBlock) {
    data.linkedinPost = postBlock[1].replace(/\r\n?/g, '\n');
    remaining = remaining.replace(postBlock[0], '');
  }

  let activeKey: keyof ParsedJobCard | '' = '';
  for (const rawLine of remaining.split(/\r?\n/)) {
    const match = rawLine.match(/^(Company|Position|Experience|Location|Website|Logo|ApplyEmail|Summary|LinkedIn|LinkedInAuthor|LinkedInPost|LinkedInImage):\s*(.*)$/i);
    if (match) {
      const keyMap: Record<string, keyof ParsedJobCard> = {
        company: 'company',
        position: 'position',
        experience: 'experience',
        location: 'location',
        website: 'website',
        logo: 'logo',
        applyemail: 'applyEmail',
        summary: 'summary',
        linkedin: 'linkedin',
        linkedinauthor: 'linkedinAuthor',
        linkedinpost: 'linkedinPost',
        linkedinimage: 'linkedinImage',
      };
      activeKey = keyMap[match[1].toLowerCase()] || '';
      if (activeKey && !(activeKey === 'linkedinPost' && postBlock)) {
        data[activeKey] = match[2].trim();
      }
    } else if (activeKey === 'summary' || (activeKey === 'linkedinPost' && !postBlock)) {
      data[activeKey] = data[activeKey] ? `${data[activeKey]}\n${rawLine}` : rawLine;
    }
  }
  data.summary = data.summary.trim();
  data.linkedinPost = data.linkedinPost.replace(/^\n+|\n+$/g, '');
  return data;
}

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function linkifyLine(escapedLine: string, accentColor: string): string {
  return escapedLine
    .replace(/https:\/\/[^\s<&]+/g, (url) => `<a href="${url}" style="color:${accentColor};text-decoration:underline;word-break:break-all">${url}</a>`)
    .replace(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g, (email) => `<a href="mailto:${email}" style="color:${accentColor};font-weight:bold;text-decoration:underline">${email}</a>`)
    .replace(/(^|\s)(#[A-Za-z][A-Za-z0-9_]{1,40})\b/g, `$1<span style="color:#0A66C2;font-weight:bold">$2</span>`);
}

function renderPreservedLines(text: string, accentColor = '#0A66C2'): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.map((line) => {
    if (!line.trim()) {
      return '<div style="height:10px;line-height:10px;font-size:10px">&nbsp;</div>';
    }
    const leadingSpaces = line.match(/^[ \t]+/)?.[0].replace(/\t/g, '  ') || '';
    const leadingHtml = leadingSpaces.replace(/ /g, '&nbsp;');
    const bodyEscaped = escapeHtml(line.slice(leadingSpaces.length)).replace(/ {2}/g, ' &nbsp;');
    return `<div style="margin:0;padding:0;line-height:1.58;word-break:break-word">${leadingHtml}${linkifyLine(bodyEscaped, accentColor)}</div>`;
  }).join('');
}

function renderJobCardHtml(job: ParsedJobCard, brand: Branding): string {
  const blue = brand.primaryColor || '#176BB7';
  const gold = brand.accentColor || '#D4A94D';
  const navy = '#0A1D30';
  const logoUrl = safeHttps(job.logo);
  const websiteUrl = safeHttps(job.website);
  const sourceUrl = safeHttps(job.linkedin);
  const isLinkedIn = sourceUrl ? isLinkedInUrl(sourceUrl) : Boolean(job.linkedinAuthor || job.linkedinPost);
  const linkedinImg = safeHttps(job.linkedinImage);
  const applyEmail = safeEmail(job.applyEmail);
  const companyName = job.company || 'Hiring Partner';
  const positionTitle = job.position || 'BIM Career Opportunity';
  const mailtoHref = applyEmail
    ? `mailto:${encodeURIComponent(applyEmail)}?subject=${encodeURIComponent(`Application for ${positionTitle} — ${companyName}`)}`
    : '';

  const logoCell = logoUrl
    ? `<td width="64" valign="middle" style="padding-right:14px"><div style="width:58px;height:58px;border-radius:10px;background:#ffffff;border:1px solid #d9e4ee;text-align:center;line-height:58px;overflow:hidden"><img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(companyName)}" width="48" style="max-width:48px;max-height:46px;width:auto;height:auto;vertical-align:middle;border:0"></div></td>`
    : `<td width="56" valign="middle" style="padding-right:14px"><div style="width:50px;height:50px;border-radius:10px;background:${navy};color:${gold};font-size:20px;font-weight:bold;text-align:center;line-height:50px">${escapeHtml(companyName.slice(0, 2).toUpperCase())}</div></td>`;

  const websiteLine = websiteUrl
    ? `<a href="${escapeHtml(websiteUrl)}" style="color:${blue};text-decoration:none;font-size:12px;font-weight:bold">${escapeHtml(formatHost(websiteUrl))} &nearr;</a>`
    : '';

  const metaItems = [
    { label: 'POSITION', value: positionTitle },
    { label: 'EXPERIENCE', value: job.experience || 'Check details' },
    { label: 'LOCATION', value: job.location || 'India / Remote' },
  ];
  const metaCells = metaItems.map((item, idx) =>
    `<td width="33%" valign="top" style="padding:10px 11px;${idx > 0 ? 'border-left:1px solid #dfd3b5;' : ''}"><div style="font-size:10px;font-weight:bold;letter-spacing:0.8px;color:#6c5a30;text-transform:uppercase">${item.label}</div><div style="margin-top:4px;font-size:13px;font-weight:bold;color:${navy};line-height:1.35">${escapeHtml(item.value)}</div></td>`
  ).join('');

  const applyEmailStrip = applyEmail ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:12px;background:#eaf4fd;border:1px solid #bfd9f2;border-radius:8px">
      <tr>
        <td style="padding:10px 13px;font-size:13px;color:${navy};line-height:1.45">
          <span style="font-size:10.5px;font-weight:bold;letter-spacing:0.7px;color:${blue};text-transform:uppercase;display:block;margin-bottom:2px">DIRECT APPLY EMAIL</span>
          Send your updated CV &amp; BIM portfolio to <a href="${escapeHtml(mailtoHref)}" style="color:${blue};font-weight:bold;text-decoration:underline">${escapeHtml(applyEmail)}</a>
        </td>
      </tr>
    </table>` : '';

  const summaryHtml = job.summary
    ? `<div style="margin:12px 0 0;padding:11px 14px;background:#f7fafe;border-left:3px solid ${blue};border-radius:0 8px 8px 0;font-size:13px;line-height:1.58;color:#203b52">${renderPreservedLines(job.summary, blue)}</div>`
    : '';

  const postBadgeIcon = isLinkedIn
    ? `<span style="display:inline-block;width:22px;height:22px;border-radius:4px;background:#0A66C2;color:#ffffff;font-family:Arial,sans-serif;font-size:13px;font-weight:bold;text-align:center;line-height:22px;vertical-align:middle;margin-right:8px">in</span>`
    : `<span style="display:inline-block;padding:2px 7px;border-radius:4px;background:${navy};color:${gold};font-family:Arial,sans-serif;font-size:10px;font-weight:bold;vertical-align:middle;margin-right:8px">JOB</span>`;

  const postHeaderLabel = isLinkedIn ? 'LINKEDIN POST' : 'ORIGINAL JOB POSTING';
  const postLinkLabel = isLinkedIn ? 'Open original post on LinkedIn &rarr;' : 'Open original job posting &rarr;';

  const linkedinSection = (sourceUrl || job.linkedinPost) ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:15px;border:1px solid #cbd9e6;border-radius:10px;overflow:hidden;background:#ffffff">
      <tr>
        <td style="padding:10px 14px;background:#f3f7fb;border-bottom:1px solid #d9e4ee">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              <td valign="middle">
                ${postBadgeIcon}<strong style="font-size:13px;color:#0A1D30;vertical-align:middle">${escapeHtml(job.linkedinAuthor || `${companyName} — Official Post`)}</strong>
              </td>
              <td align="right" valign="middle" style="font-size:10.5px;font-weight:bold;color:${isLinkedIn ? '#0A66C2' : blue};letter-spacing:0.5px">${postHeaderLabel}</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 15px;font-size:13.5px;color:#1d2f40;font-family:Arial,sans-serif">
          ${job.linkedinPost ? `<div style="margin:0 0 ${linkedinImg || sourceUrl ? '12px' : '0'}">${renderPreservedLines(job.linkedinPost, isLinkedIn ? '#0A66C2' : blue)}</div>` : `<p style="margin:0 0 10px;color:#4a6073">Official job opening shared by <strong>${escapeHtml(companyName)}</strong>. Open the link below to view full details and apply.</p>`}
          ${linkedinImg ? `<div style="margin:0 0 12px"><img src="${escapeHtml(linkedinImg)}" alt="Job post preview" width="510" style="display:block;width:100%;max-width:510px;height:auto;border-radius:8px;border:1px solid #e1eaf2"></div>` : ''}
          ${sourceUrl ? `<div style="padding-top:10px;border-top:1px solid #edf2f7"><a href="${escapeHtml(sourceUrl)}" style="display:inline-block;font-size:12.5px;font-weight:bold;color:${isLinkedIn ? '#0A66C2' : blue};text-decoration:none">${postLinkLabel}</a></div>` : ''}
        </td>
      </tr>
    </table>` : '';

  const buttons: string[] = [];
  if (applyEmail) {
    buttons.push(`<a href="${escapeHtml(mailtoHref)}" style="display:inline-block;background:${blue};color:#ffffff;padding:11px 17px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:bold;margin:4px 8px 4px 0">Send CV via Email</a>`);
  }
  if (sourceUrl) {
    buttons.push(`<a href="${escapeHtml(sourceUrl)}" style="display:inline-block;background:${isLinkedIn ? '#0A66C2' : navy};color:#ffffff;padding:11px 17px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:bold;margin:4px 8px 4px 0">${isLinkedIn ? 'View LinkedIn Post' : 'Open Job Link'}</a>`);
  }
  if (websiteUrl) {
    buttons.push(`<a href="${escapeHtml(websiteUrl)}" style="display:inline-block;background:#ffffff;color:${blue};border:1.5px solid ${blue};padding:9.5px 15px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:bold;margin:4px 8px 4px 0">Company Website</a>`);
  }

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0 22px;border:1px solid #d9c492;border-top:4px solid ${blue};border-radius:12px;overflow:hidden;background:#ffffff">
      <tr>
        <td style="padding:18px 18px 16px">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              ${logoCell}
              <td valign="middle">
                <div style="font-size:11px;font-weight:bold;letter-spacing:0.8px;color:${gold};text-transform:uppercase;margin-bottom:3px">HIRING OPPORTUNITY</div>
                <div style="font-size:18px;font-weight:bold;color:${navy};line-height:1.25">${escapeHtml(positionTitle)}</div>
                <div style="margin-top:4px;font-size:13.5px;color:#355068;font-weight:bold">${escapeHtml(companyName)}${websiteLine ? ` &nbsp;&middot;&nbsp; ${websiteLine}` : ''}</div>
              </td>
            </tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;background:#EFE7D5;border:1px solid #e0cfa5;border-radius:8px">
            <tr>${metaCells}</tr>
          </table>
          ${applyEmailStrip}
          ${summaryHtml}
          ${linkedinSection}
          ${buttons.length ? `<div style="margin-top:16px">${buttons.join('')}</div>` : ''}
        </td>
      </tr>
    </table>`;
}

function renderPlainSegment(segment: string, brand: Branding): string {
  return segment.split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    if (!trimmed) return '';
    if (/^https:\/\/[^\s<>]+$/.test(trimmed)) {
      const url = escapeHtml(trimmed);
      return `<p style="margin:20px 0"><a href="${url}" style="display:inline-block;background:${brand.primaryColor};color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px">Open PBS portal</a></p>`;
    }
    return `<p style="margin:0 0 14px;line-height:1.68;color:#203b52;font-size:14.5px">${escapeHtml(line)}</p>`;
  }).join('');
}

export function brandedEmail(brand: Branding, subject: string, body: string, unsubscribeUrl = '') {
  const hasJobCards = body.includes('[[PBS_JOB_START]]');
  let contentHtml = '';
  if (hasJobCards) {
    const parts = body.split(/(\[\[PBS_JOB_START\]\][\s\S]*?\[\[PBS_JOB_END\]\])/g);
    contentHtml = parts.map((part) => {
      if (part.startsWith('[[PBS_JOB_START]]') && part.endsWith('[[PBS_JOB_END]]')) {
        const inner = part.slice('[[PBS_JOB_START]]'.length, -'[[PBS_JOB_END]]'.length);
        return renderJobCardHtml(parseJobBlock(inner), brand);
      }
      return renderPlainSegment(part, brand);
    }).join('');
  } else {
    contentHtml = renderPlainSegment(body, brand);
  }

  const headerBg = hasJobCards ? '#0A1D30' : brand.primaryColor;
  const eyebrow = hasJobCards
    ? `<div style="display:inline-block;margin-bottom:8px;padding:4px 10px;border-radius:999px;background:${brand.accentColor};color:#0A1D30;font-size:10.5px;font-weight:bold;letter-spacing:0.9px;text-transform:uppercase">PBS Career &amp; Job Updates</div><br>`
    : '';
  const mentorBand = hasJobCards
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:18px;border-radius:10px;background:#0A1D30;border-left:4px solid ${brand.accentColor}"><tr><td style="padding:14px 16px;color:#e6eff7;font-size:12.5px;line-height:1.55"><strong style="color:${brand.accentColor}">PBS Placement &amp; Career Support</strong><br>50+ learners placed across DAR, WSP, AECOM, Stantec, Neilsoft, Pinnacle &amp; more. Reach out to our 15+ years experienced mentors for portfolio review or interview preparation.</td></tr></table>`
    : '';

  const unsubscribe = unsubscribeUrl ? `<p style="font-size:12px;line-height:1.6;color:#586e80">You received this PBS update because you are on the academy mailing list. <a href="${escapeHtml(unsubscribeUrl)}" style="color:${brand.primaryColor}">Unsubscribe from offers and updates</a>.</p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#F4F7FA;font-family:Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="620" cellspacing="0" cellpadding="0" style="width:100%;max-width:620px;border:1px solid #d9c492;border-radius:14px;overflow:hidden;background:#fffdf7"><tr><td style="padding:26px;background:${headerBg};border-bottom:4px solid ${brand.accentColor};color:#ffffff">${eyebrow}<strong style="font-size:22px">${escapeHtml(brand.academyName)}</strong><p style="margin:7px 0 0;color:#d6e4f0;font-size:13px">${escapeHtml(brand.tagline)}</p></td></tr><tr><td style="padding:28px 24px"><h1 style="margin:0 0 22px;font-size:22px;line-height:1.35;color:#152c42">${escapeHtml(subject)}</h1>${contentHtml}${mentorBand}<p style="margin-top:24px;color:#203b52;font-size:14px">Warm regards,<br><strong>${escapeHtml(brand.academyName)}</strong></p></td></tr><tr><td style="padding:20px 24px;background:#f1e7cf;border-top:1px solid #dfc790;font-size:12px;color:#4a6073"><p>${escapeHtml(brand.supportEmail)}</p>${unsubscribe}<p>Keep your sign-in credentials private. PBS will not ask you to reply with your password.</p></td></tr></table></td></tr></table></body></html>`;
}
