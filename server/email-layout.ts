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

interface ParsedJobCard {
  company: string;
  position: string;
  experience: string;
  location: string;
  website: string;
  logo: string;
  summary: string;
  linkedin: string;
  linkedinAuthor: string;
  linkedinPost: string;
  linkedinImage: string;
}

function parseJobBlock(raw: string): ParsedJobCard {
  const data: ParsedJobCard = {
    company: '', position: '', experience: '', location: '', website: '', logo: '',
    summary: '', linkedin: '', linkedinAuthor: '', linkedinPost: '', linkedinImage: '',
  };
  let activeKey: keyof ParsedJobCard | '' = '';
  for (const rawLine of raw.split(/\r?\n/)) {
    const match = rawLine.match(/^(Company|Position|Experience|Location|Website|Logo|Summary|LinkedIn|LinkedInAuthor|LinkedInPost|LinkedInImage):\s*(.*)$/i);
    if (match) {
      const keyMap: Record<string, keyof ParsedJobCard> = {
        company: 'company',
        position: 'position',
        experience: 'experience',
        location: 'location',
        website: 'website',
        logo: 'logo',
        summary: 'summary',
        linkedin: 'linkedin',
        linkedinauthor: 'linkedinAuthor',
        linkedinpost: 'linkedinPost',
        linkedinimage: 'linkedinImage',
      };
      activeKey = keyMap[match[1].toLowerCase()] || '';
      if (activeKey) data[activeKey] = match[2].trim();
    } else if (activeKey && (activeKey === 'summary' || activeKey === 'linkedinPost') && rawLine.trim()) {
      data[activeKey] = data[activeKey] ? `${data[activeKey]}\n${rawLine.trim()}` : rawLine.trim();
    }
  }
  return data;
}

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function renderMultiline(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, '<br>');
}

function renderJobCardHtml(job: ParsedJobCard, brand: Branding): string {
  const blue = brand.primaryColor || '#176BB7';
  const gold = brand.accentColor || '#D4A94D';
  const navy = '#0A1D30';
  const logoUrl = safeHttps(job.logo);
  const websiteUrl = safeHttps(job.website);
  const linkedinUrl = safeHttps(job.linkedin);
  const linkedinImg = safeHttps(job.linkedinImage);
  const companyName = job.company || 'Hiring Partner';
  const positionTitle = job.position || 'BIM Career Opportunity';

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

  const summaryHtml = job.summary
    ? `<div style="margin:14px 0 0;padding:12px 14px;background:#f7fafe;border-left:3px solid ${blue};border-radius:0 8px 8px 0;font-size:13.5px;line-height:1.6;color:#203b52">${renderMultiline(job.summary)}</div>`
    : '';

  const linkedinSection = (linkedinUrl || job.linkedinPost) ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;border:1px solid #cbd9e6;border-radius:10px;overflow:hidden;background:#ffffff">
      <tr>
        <td style="padding:10px 14px;background:#eef5fc;border-bottom:1px solid #d5e4f2">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              <td valign="middle">
                <span style="display:inline-block;width:22px;height:22px;border-radius:4px;background:#0A66C2;color:#ffffff;font-family:Arial,sans-serif;font-size:13px;font-weight:bold;text-align:center;line-height:22px;vertical-align:middle;margin-right:8px">in</span>
                <strong style="font-size:13px;color:#0A1D30;vertical-align:middle">${escapeHtml(job.linkedinAuthor || `${companyName} — LinkedIn Post`)}</strong>
              </td>
              <td align="right" valign="middle" style="font-size:11px;font-weight:bold;color:#0A66C2">LINKEDIN UPDATE</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:14px;font-size:13px;line-height:1.6;color:#1f3447">
          ${job.linkedinPost ? `<p style="margin:0 0 ${linkedinImg ? '12px' : '10px'}">${renderMultiline(job.linkedinPost)}</p>` : `<p style="margin:0 0 10px;color:#4a6073">Official job opening shared on LinkedIn by <strong>${escapeHtml(companyName)}</strong>. Tap below to open the original LinkedIn post and apply directly.</p>`}
          ${linkedinImg ? `<div style="margin:0 0 12px"><img src="${escapeHtml(linkedinImg)}" alt="LinkedIn job post preview" width="510" style="display:block;width:100%;max-width:510px;height:auto;border-radius:8px;border:1px solid #e1eaf2"></div>` : ''}
          ${linkedinUrl ? `<a href="${escapeHtml(linkedinUrl)}" style="display:inline-block;font-size:12.5px;font-weight:bold;color:#0A66C2;text-decoration:none">Read full post on LinkedIn &rarr;</a>` : ''}
        </td>
      </tr>
    </table>` : '';

  const buttons: string[] = [];
  if (linkedinUrl) {
    buttons.push(`<a href="${escapeHtml(linkedinUrl)}" style="display:inline-block;background:#0A66C2;color:#ffffff;padding:11px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:bold;margin:4px 8px 4px 0">View LinkedIn Post &amp; Apply</a>`);
  }
  if (websiteUrl) {
    buttons.push(`<a href="${escapeHtml(websiteUrl)}" style="display:inline-block;background:${linkedinUrl ? '#ffffff' : blue};color:${linkedinUrl ? blue : '#ffffff'};border:1.5px solid ${blue};padding:10px 16px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:bold;margin:4px 8px 4px 0">Visit Company Website</a>`);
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
