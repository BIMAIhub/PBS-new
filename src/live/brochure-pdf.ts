import { drawPdfBrand, fitPdfImage } from './pdf-image.js';
import { installPdfFonts } from './pdf-fonts.js';
import type { CertificateTemplate } from './academy-types.js';
import type { CourseBrochure } from './education-types.js';
import type { DocumentStamp } from './document-types.js';
import { drawPdfStamp } from './pdf-stamp.js';
import { HIRING_COMPANIES, loadCompanyLogoPngs } from './company-logos.js';
import { renderOfficialSampleCertificatePng } from './sample-certificate-render.js';

interface BrochureFeedbackRow {
  studentName: string;
  qualification?: string;
  courseTitle: string;
  completedAt?: string;
  placed: boolean;
  company?: string;
  roleTitle?: string;
  placedAt?: string;
  rating: number;
  textFeedback: string;
}

async function svgUrlToPng(url: string, width: number, height: number): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !url) return '';
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve('');
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = url;
  });
}

async function fetchShowcaseData(origin: string): Promise<{ brochureReviews: BrochureFeedbackRow[]; sampleTemplate?: CertificateTemplate }> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined' || !origin) return { brochureReviews: [] };
  try {
    const base = origin.replace(/\/$/, '');
    const res = await fetch(`${base}/api/public/showcase-feedback`);
    if (!res.ok) return { brochureReviews: [] };
    const data = (await res.json()) as { brochureReviews?: BrochureFeedbackRow[]; sampleTemplate?: CertificateTemplate };
    return {
      brochureReviews: Array.isArray(data.brochureReviews) ? data.brochureReviews.slice(0, 5) : [],
      sampleTemplate: data.sampleTemplate,
    };
  } catch {
    return { brochureReviews: [] };
  }
}

export async function buildBrochurePdf(course: CourseBrochure, origin: string, stamp: DocumentStamp, logo?: string) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
  await installPdfFonts(pdf);

  const baseOrigin = origin ? origin.replace(/\/$/, '') : '';
  const showcase = await fetchShowcaseData(origin);

  const [logoPngs, officialCertPng] = await Promise.all([
    loadCompanyLogoPngs(origin).catch(() => ({} as Record<string, string>)),
    renderOfficialSampleCertificatePng(course.brand, showcase.sampleTemplate, logo).catch(() => ''),
  ]);
  const sampleCertPng =
    officialCertPng ||
    (baseOrigin ? await svgUrlToPng(`${baseOrigin}/brochure-assets/sample-certificate.svg`, 1400, 1050).catch(() => '') : '');
  const topFeedback = showcase.brochureReviews;

  // EXACT OFFICIAL PBS CERTIFICATE BLUEPRINT COLOR THEME
  // Sky-Ice Page Canvas (#EBF4FA), Soft Sky Sidebar (#CEE4F3), Warm Gold Divider (#D9B24C / #B68928),
  // Deep Slate Navy Headings (#142B42), Blueprint Frame (#6D8FA8)
  const brand = course.brand;
  const pageSky = '#EBF4FA';
  const sidebarSky = '#CEE4F3';
  const cardWhite = '#F7FBFE';
  const navy = '#142B42';
  const blue = brand.primaryColor || '#176BB7';
  const gold = '#D9B24C';
  const goldTitle = '#B68928';
  const borderBlue = '#7DA1BC';
  const gridLine = '#CFE2F0';
  const slate = '#2F4A63';
  const muted = '#4A6780';

  const margin = 17;
  const width = 176;
  const bottom = 250;
  const courseUrl = `${baseOrigin}/courses/${encodeURIComponent(course.id)}`;
  const exploreUrl = `${baseOrigin}/explore`;
  const feedbackUrl = `${baseOrigin}/feedback`;
  const mailtoUrl = `mailto:${brand.supportEmail}?subject=${encodeURIComponent(`Course Inquiry — ${course.title}`)}`;
  const lessonCount = course.modules.reduce((sum, module) => sum + module.lessons.length, 0);
  const recipient = course.recipient;
  let y = 0;

  const clean = (value: string) =>
    value
      .replace(/₹/g, 'INR ')
      .replace(/[–—]/g, '-')
      .replace(/[•·]/g, '|')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'");
  const formatDate = (value: string) =>
    new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(value));
  const amount = (value: number) => `INR ${(value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

  function fill(hex: string) {
    const c = isHex(hex) ? hex : '#142B42';
    pdf.setFillColor(Number.parseInt(c.slice(1, 3), 16), Number.parseInt(c.slice(3, 5), 16), Number.parseInt(c.slice(5, 7), 16));
  }
  function stroke(hex: string) {
    const c = isHex(hex) ? hex : '#7DA1BC';
    pdf.setDrawColor(Number.parseInt(c.slice(1, 3), 16), Number.parseInt(c.slice(3, 5), 16), Number.parseInt(c.slice(5, 7), 16));
  }
  function label(value: string, x: number, at: number, size: number, color: string, bold = false, align: 'left' | 'center' | 'right' = 'left') {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    pdf.setTextColor(color);
    pdf.text(clean(value), x, at, { align });
  }
  function fitted(value: string, x: number, top: number, w: number, h: number, size: number, color: string, bold = false) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setTextColor(color);
    let lines: string[] = [];
    do {
      pdf.setFontSize(size);
      lines = pdf.splitTextToSize(clean(value), w) as string[];
      if (lines.length * size * 0.35278 * 1.22 <= h) break;
      size -= 0.5;
    } while (size > 6);
    pdf.text(lines, x, top + size * 0.35278, { lineHeightFactor: 1.22 });
  }

  // Exact Certificate Blueprint Page Canvas (Sky-Ice + Subtle Blueprint Grid + Left Sky Strip + Gold Vertical Line + Slate Hairline Frame)
  function pageBackdrop(isCover = false) {
    fill('#F4F8FB');
    pdf.rect(0, 0, 210, 297, 'F');
    // Main Sky-Ice Certificate Sheet
    fill(pageSky);
    pdf.rect(7, 7, 196, 283, 'F');
    // Subtle Blueprint Gridlines
    stroke(gridLine);
    pdf.setLineWidth(0.15);
    for (let gx = 27; gx < 200; gx += 22) pdf.line(gx, 7, gx, 290);
    for (let gy = 27; gy < 288; gy += 22) pdf.line(7, gy, 203, gy);
    // Left Sky Sidebar Accent Strip + Gold Vertical Divider (Signature Certificate Motif)
    const stripW = isCover ? 6 : 5;
    fill(sidebarSky);
    pdf.rect(7, 7, stripW, 283, 'F');
    fill(gold);
    pdf.rect(7 + stripW, 7, 1.1, 283, 'F');
    // Outer Blueprint Hairline Frame
    stroke(borderBlue);
    pdf.setLineWidth(0.45);
    pdf.rect(7, 7, 196, 283, 'S');
  }

  function innerHeader() {
    pageBackdrop(false);
    fill(sidebarSky);
    pdf.rect(13.1, 7, 189.9, 25, 'F');
    fill(gold);
    pdf.rect(13.1, 32, 189.9, 0.9, 'F');
    drawPdfBrand(pdf, margin, 10, 19, 18, logo);
    fitted(brand.academyName, 39, 12.2, 118, 7, 10.5, navy, true);
    fitted(recipient ? `${course.title}  |  Prepared for ${recipient.name}` : course.title, 39, 20.5, 118, 7, 7.6, muted);
    // Interactive APPLY ONLINE button
    fill(navy);
    pdf.roundedRect(161, 13.5, 32, 10.5, 2, 2, 'F');
    stroke(gold);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(161, 13.5, 32, 10.5, 2, 2, 'S');
    label('APPLY ONLINE', 177, 20, 6.9, '#FFFFFF', true, 'center');
    pdf.link(161, 13.5, 32, 10.5, { url: courseUrl });
    y = 41;
  }

  function ensure(height: number) {
    if (y + height > bottom) {
      pdf.addPage();
      innerHeader();
    }
  }

  function write(value: string, size = 9.5, bold = false, color = slate, indent = 0) {
    if (!value) return;
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(clean(value), width - indent) as string[];
    const leading = size * 0.35278 * 1.36;
    for (const line of lines) {
      ensure(leading);
      label(line, margin + indent, y, size, color, bold);
      y += leading;
    }
    y += 2.5;
  }

  function section(titleText: string, subtitle?: string) {
    ensure(subtitle ? 25 : 19);
    y += 2.5;
    fill(gold);
    pdf.rect(margin, y - 4.5, 16, 1.1, 'F');
    label(titleText.toUpperCase(), margin, y + 1.5, 11.8, goldTitle, true);
    y += 5.2;
    if (subtitle) {
      label(subtitle, margin, y, 8.2, muted);
      y += 4.5;
    }
  }

  // ==================== PAGE 1: CERTIFICATE BLUEPRINT THEME COVER (NO WELCOME KIT IMAGE) ====================
  function drawCoverPage() {
    pageBackdrop(true);

    // Top Architectural Sky-Blue Split Header matching Official Certificate
    fill(sidebarSky);
    pdf.rect(14.1, 7, 188.9, 86, 'F');
    fill(gold);
    pdf.rect(14.1, 93, 188.9, 1.2, 'F');

    drawPdfBrand(pdf, margin, 13, 22, 20, logo);
    fitted(brand.academyName, 43, 15, 96, 8, 12.5, navy, true);
    fitted(brand.tagline || 'BIM learning & professional practice', 43, 24.5, 96, 7, 7.8, muted);

    // Gold Brochure Title (matching CERTIFICATE OF COMPLETION styling)
    label('OFFICIAL COURSE BROCHURE', margin, 42, 9.2, goldTitle, true);
    fitted(course.title, margin, 46, 122, 34, 21, navy, true);
    fill(gold);
    pdf.rect(margin, 81.5, 72, 1.2, 'F');
    label(`${course.modules.length} Structured Modules  |  ${lessonCount} Practical Lessons  |  Live Industrial Mentorship`, margin, 88.5, 7.8, slate);

    // Right Header Highlight Box
    fill(cardWhite);
    pdf.roundedRect(142, 15, 52, 71, 2.5, 2.5, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(142, 15, 52, 71, 2.5, 2.5, 'S');
    fill(gold);
    pdf.rect(142, 15, 52, 1.4, 'F');

    label('PROGRAM SUMMARY', 168, 23, 6.8, goldTitle, true, 'center');
    label('50+ Placed', 168, 32, 10.5, navy, true, 'center');
    label('14+ Global AEC Firms', 168, 36.8, 6.6, muted, false, 'center');
    stroke('#CBE0EE');
    pdf.setLineWidth(0.25);
    pdf.line(148, 40.5, 188, 40.5);

    label('15+ Yrs Mentors', 168, 47.5, 9.2, navy, true, 'center');
    label('Live Industrial Workflows', 168, 52, 6.5, muted, false, 'center');
    pdf.line(148, 55.5, 188, 55.5);

    label('INR 2,000 Kit FREE', 168, 62.5, 8.8, blue, true, 'center');
    label('Pocket-Friendly Fee', 168, 67, 6.6, muted, false, 'center');

    fill(navy);
    pdf.roundedRect(147, 72, 42, 10, 2, 2, 'F');
    label('APPLY ONLINE >', 168, 78.3, 6.8, '#F4D892', true, 'center');
    pdf.link(147, 72, 42, 10, { url: courseUrl });

    y = 100;

    // Personalized Student Banner
    if (recipient) {
      fill(cardWhite);
      pdf.roundedRect(margin, y, width, 18.5, 2, 2, 'F');
      stroke(borderBlue);
      pdf.setLineWidth(0.3);
      pdf.roundedRect(margin, y, width, 18.5, 2, 2, 'S');
      fill(gold);
      pdf.rect(margin, y, 2.4, 18.5, 'F');
      label('PREPARED EXCLUSIVELY FOR', margin + 6.5, y + 5.2, 6.5, goldTitle, true);
      label(recipient.name, margin + 6.5, y + 11.4, 11.2, navy, true);
      const meta = [recipient.email, recipient.phone, recipient.qualification].filter(Boolean).join('  |  ');
      if (meta) label(meta, margin + 6.5, y + 16.4, 7.1, slate);
      label(recipient.requestedAt ? `Issued ${formatDate(recipient.requestedAt)}` : 'Personalized Copy', margin + width - 5, y + 11.4, 7.1, muted, false, 'right');
      y += 22.5;
    }

    // Exact Official PBS Certificate Highlight Right on Cover (Full Crisp 4:3 Render matching image_45355f.jpg)
    label('OFFICIAL VERIFIED PBS CERTIFICATE OF COMPLETION (SAMPLE)', margin, y, 7.8, goldTitle, true);
    y += 3;
    const certBoxH = 88;
    fill(cardWhite);
    pdf.roundedRect(margin, y, width, certBoxH, 2.5, 2.5, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.45);
    pdf.roundedRect(margin, y, width, certBoxH, 2.5, 2.5, 'S');

    const imgW = 106;
    const imgH = 79.5; // Exact 4:3 aspect ratio matching official certificate
    if (sampleCertPng) {
      fitPdfImage(pdf, sampleCertPng, margin + 4, y + 4.2, imgW, imgH);
      stroke(borderBlue);
      pdf.setLineWidth(0.3);
      pdf.rect(margin + 4, y + 4.2, imgW, imgH, 'S');
    }

    const tx = margin + imgW + 8.5;
    const tw = width - imgW - 12.5;
    label('VERIFIED CREDENTIAL', tx, y + 11, 7.6, goldTitle, true);
    const certPoints = [
      'Exact official Pragmatic BIM Solution blueprint certificate awarded on completion.',
      'Unique PBS-CERT credential ID verifiable online by global AEC recruiters.',
      'Official PBS Authorized Record seal & dual academic signatories.',
      'One-click LinkedIn Licenses & Certifications integration.',
    ];
    let cy = y + 17;
    certPoints.forEach((pt) => {
      fill(gold);
      pdf.rect(tx, cy + 1.2, 2.2, 2.2, 'F');
      fitted(pt, tx + 4.5, cy, tw - 4.5, 13, 7.4, navy, false);
      cy += 13.5;
    });
    fill(blue);
    pdf.roundedRect(tx, y + certBoxH - 13, tw, 9, 1.8, 1.8, 'F');
    label('EXPLORE COURSES >', tx + tw / 2, y + certBoxH - 7.3, 6.7, '#FFFFFF', true, 'center');
    pdf.link(tx, y + certBoxH - 13, tw, 9, { url: exploreUrl });
    y += certBoxH + 6;

    // Clean Text-Only Free ₹2,000 Welcome Kit Strip (NO Welcome Kit Image)
    fill(sidebarSky);
    pdf.roundedRect(margin, y, width, 20, 2, 2, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(margin, y, width, 20, 2, 2, 'S');
    fill(gold);
    pdf.rect(margin, y, 2.6, 20, 'F');
    label('FREE OFFICIAL PBS WELCOME KIT WORTH INR 2,000 — INCLUDED WITH ENROLLMENT', margin + 6.5, y + 6.5, 7.5, goldTitle, true);
    fitted(
      'Includes PBS Branded Laptop Backpack, Insulated Steel Bottle, Executive Diary, Metal Pen & Branded USB Pen Drive loaded with Revit Templates & Families — zero extra cost.',
      margin + 6.5,
      y + 10.2,
      width - 11,
      9,
      7.6,
      navy,
      false
    );
    y += 24;

    // Interactive Quick-Action Links
    if (y + 12 < bottom) {
      const actions = [
        { text: 'VIEW COURSE & SYLLABUS >', link: courseUrl, bg: navy, fg: '#FFFFFF' },
        { text: 'WATCH STUDENT VIDEOS >', link: exploreUrl, bg: blue, fg: '#FFFFFF' },
        { text: 'EMAIL ADMISSIONS >', link: mailtoUrl, bg: cardWhite, fg: navy },
      ];
      const gap = 4;
      const btnW = (width - gap * 2) / 3;
      actions.forEach((act, idx) => {
        const bx = margin + idx * (btnW + gap);
        fill(act.bg);
        pdf.roundedRect(bx, y, btnW, 10.5, 2, 2, 'F');
        stroke(gold);
        pdf.setLineWidth(0.35);
        pdf.roundedRect(bx, y, btnW, 10.5, 2, 2, 'S');
        label(act.text, bx + btnW / 2, y + 6.7, 7, act.fg, true, 'center');
        pdf.link(bx, y, btnW, 10.5, { url: act.link });
      });
      y += 14;
    }
  }

  // ==================== PAGE 2: ALIGNED 14 COMPANIES + FEE COMPARISON + TOP 5 REVIEWS ====================
  function drawPlacementsAndOutcomesPage() {
    pdf.addPage();
    innerHeader();

    section('Where Our 50+ Placed Learners Work', 'Aligned directory of 14+ leading global & Indian AEC engineering firms hiring PBS-trained BIM talent.');

    // Uniformly Aligned 14-Company Grid (5 + 5 + 4 centered)
    const rows = [
      HIRING_COMPANIES.slice(0, 5),
      HIRING_COMPANIES.slice(5, 10),
      HIRING_COMPANIES.slice(10, 14),
    ];
    const cellGap = 3;
    const cellH = 22;
    const pad = 4;
    const totalGridH = rows.length * cellH + (rows.length - 1) * cellGap + pad * 2;
    ensure(totalGridH + 6);

    fill(cardWhite);
    pdf.roundedRect(margin, y, width, totalGridH, 2.5, 2.5, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.4);
    pdf.roundedRect(margin, y, width, totalGridH, 2.5, 2.5, 'S');

    const cols5W = (width - pad * 2 - cellGap * 4) / 5;
    rows.forEach((rowItems, rIdx) => {
      const count = rowItems.length;
      const rowTotalW = count * cols5W + (count - 1) * cellGap;
      const startX = margin + (width - rowTotalW) / 2;
      const ry = y + pad + rIdx * (cellH + cellGap);

      rowItems.forEach((firm, cIdx) => {
        const cx = startX + cIdx * (cols5W + cellGap);
        fill('#FFFFFF');
        pdf.roundedRect(cx, ry, cols5W, cellH, 1.8, 1.8, 'F');
        stroke('#C4D9E8');
        pdf.setLineWidth(0.25);
        pdf.roundedRect(cx, ry, cols5W, cellH, 1.8, 1.8, 'S');

        const png = logoPngs[firm.id];
        if (png) {
          fitPdfImage(pdf, png, cx + 2.5, ry + 2, cols5W - 5, 11);
        } else {
          label(firm.name.slice(0, 12).toUpperCase(), cx + cols5W / 2, ry + 9.2, 7, firm.accent, true, 'center');
        }
        stroke('#DCEAF4');
        pdf.setLineWidth(0.2);
        pdf.line(cx + 3, ry + 14.8, cx + cols5W - 3, ry + 14.8);
        label(firm.name, cx + cols5W / 2, ry + 19.2, 6.4, navy, true, 'center');
      });
    });
    y += totalGridH + 7;

    // Industry Tool Stack & Live Workflows Ribbon (Certificate Sky + Gold Accent)
    ensure(22);
    fill(sidebarSky);
    pdf.roundedRect(margin, y, width, 19.5, 2, 2, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(margin, y, width, 19.5, 2, 2, 'S');
    fill(gold);
    pdf.rect(margin, y, 2.4, 19.5, 'F');
    label('LIVE INDUSTRIAL WORKFLOWS & CAREER PREPARATION COVERED AT PBS', margin + 6.5, y + 6, 7.2, goldTitle, true);
    fitted(
      'Autodesk Revit (MEP / Arch / Struct)  |  Navisworks Clash Detection  |  LOD 350-400 Modeling  |  Shop Drawings & BOQ  |  ISO 19650 Standards  |  BIM Automation & Portfolio Review  |  Mock Interviews & Job Alerts',
      margin + 6.5,
      y + 10,
      width - 10,
      9,
      7.4,
      navy,
      false
    );
    y += 24;
  }

  function drawQuickFacts() {
    const entries: [string, string][] = [
      ['Skill Level', course.page.level || 'Beginner to Industry-Ready'],
      ['Format & Schedule', course.page.duration || course.schedule || 'Live + Recorded Practical Training'],
      ['Program Depth', `${course.modules.length} Modules  |  ${lessonCount} Lessons`],
    ];
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.8);
    const cell = width / 3;
    const lines = entries.map(([, v]) => pdf.splitTextToSize(clean(v), cell - 8) as string[]);
    const height = Math.max(...lines.map((v) => v.length)) * 4 + 12;
    ensure(height + 5);
    fill(cardWhite);
    pdf.roundedRect(margin, y - 1, width, height, 2, 2, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(margin, y - 1, width, height, 2, 2, 'S');
    entries.forEach(([name], index) => {
      const x = margin + index * cell + 4.5;
      if (index > 0) {
        stroke('#C8DCEA');
        pdf.setLineWidth(0.25);
        pdf.line(margin + index * cell, y + 2, margin + index * cell, y + height - 4);
      }
      label(name.toUpperCase(), x, y + 4, 6.6, goldTitle, true);
      lines[index].forEach((line, n) => label(line, x, y + 10 + n * 4, 8.8, navy, true));
    });
    y += height + 6;
  }

  function drawFeeComparison() {
    const hasDiscount = Boolean(course.price.discount);
    const offer = hasDiscount
      ? `Regular fee ${amount(course.fee)}  |  ${course.price.promotionTitle}  |  Save ${amount(course.price.discount)} + FREE Welcome Kit worth INR 2,000.`
      : 'Pocket-friendly transparent course fee + FREE Official PBS Welcome Kit worth INR 2,000 included on enrollment.';
    const lines = pdf.splitTextToSize(clean(offer), width - 14) as string[];
    const height = 34 + lines.length * 3.8;
    ensure(height + 6);

    fill(sidebarSky);
    pdf.roundedRect(margin, y - 1, width, height, 2.5, 2.5, 'F');
    stroke(borderBlue);
    pdf.setLineWidth(0.45);
    pdf.roundedRect(margin, y - 1, width, height, 2.5, 2.5, 'S');
    fill(gold);
    pdf.rect(margin, y - 1, 2.8, height, 'F');

    label('POCKET-FRIENDLY COURSE FEE  (INCLUDES FREE INR 2,000 WELCOME KIT)', margin + 7, y + 5.5, 7.2, goldTitle, true);
    label(amount(course.price.total), margin + 7, y + 17.5, 20, navy, true);
    label('vs. INR 2,50,000+ typical market programs', margin + width - 6, y + 15.5, 8.2, slate, true, 'right');
    lines.forEach((line, i) => label(line, margin + 7, y + 25.5 + i * 3.8, 7.8, slate));
    y += height + 7;
  }

  function drawTopFiveFeedback() {
    const fallbackFeedback: BrochureFeedbackRow[] = [
      {
        studentName: 'PBS Placed Alumni Community',
        courseTitle: course.title,
        placed: true,
        company: 'DAR, WSP, AECOM, Stantec & Top AEC Firms',
        roleTitle: 'BIM Engineers & Modelers',
        rating: 5,
        textFeedback: '50+ students placed across global and Indian BIM consultancies through live industrial mentorship, real production project files, and dedicated interview preparation.',
      },
    ];
    const items = topFeedback.length ? topFeedback : fallbackFeedback;

    section(
      topFeedback.length ? `Top ${items.length} Student Reviews & Placement Stories` : 'Student Outcomes & Placement Stories',
      'Verified alumni reviews curated by Pragmatic BIM Solution.'
    );

    items.forEach((fb) => {
      const quoteLines = pdf.splitTextToSize(clean(`"${fb.textFeedback}"`), width - 14) as string[];
      const trimmedLines = quoteLines.slice(0, 4);
      const placementParts = [
        fb.placed && fb.company ? `Placed at ${fb.company}` : '',
        fb.placed && fb.roleTitle ? fb.roleTitle : '',
        fb.placed && fb.placedAt ? fb.placedAt : '',
      ].filter(Boolean);
      const hasPlacement = placementParts.length > 0;
      const cardH = 16 + trimmedLines.length * 3.7 + (hasPlacement ? 5.5 : 0);
      ensure(cardH + 5);

      fill(cardWhite);
      pdf.roundedRect(margin, y, width, cardH, 2, 2, 'F');
      stroke('#B4CDE0');
      pdf.setLineWidth(0.35);
      pdf.roundedRect(margin, y, width, cardH, 2, 2, 'S');
      fill(gold);
      pdf.rect(margin, y, 2.2, cardH, 'F');

      const stars = `${'*'.repeat(Math.max(1, Math.min(5, fb.rating)))} (${fb.rating}/5)`;
      label(fb.studentName, margin + 6, y + 6, 9, navy, true);
      label(stars, margin + width - 5, y + 6, 7.6, goldTitle, true, 'right');

      const courseMeta = [fb.qualification, fb.courseTitle, fb.completedAt ? `Completed ${fb.completedAt}` : ''].filter(Boolean).join('  |  ');
      label(courseMeta, margin + 6, y + 10.6, 7, muted);

      let qy = y + 15.5;
      if (hasPlacement) {
        label(placementParts.join('  |  '), margin + 6, qy, 7.4, blue, true);
        qy += 5.2;
      }
      trimmedLines.forEach((line, idx) => {
        label(line, margin + 6, qy + idx * 3.7, 7.8, slate);
      });
      y += cardH + 4;
    });

    ensure(11);
    label('Watch our Top 5 Portrait Student Video Testimonials online on Explore Courses ->', margin, y + 3, 8.2, blue, true);
    pdf.link(margin, y - 1, 145, 7, { url: exploreUrl });
    y += 9;
  }

  // ==================== BUILD FULL DOCUMENT ====================
  drawCoverPage();
  drawPlacementsAndOutcomesPage();
  drawQuickFacts();
  drawFeeComparison();
  drawTopFiveFeedback();

  section('Course Overview');
  write(course.description, 9.6);

  section('What You Will Master');
  if (course.page.audience) write(course.page.audience, 9.6);
  for (const item of course.page.outcomes) write(`- ${item}`, 9.4, false, slate, 2);
  if (course.instructor) write(`Lead Mentor / Instructor: ${course.instructor}`, 9, true, blue);

  if (course.batches.length) {
    section('Upcoming Batches & Deadlines');
    for (const batch of course.batches) {
      ensure(22);
      write(batch.name, 10.5, true, blue);
      write(`Starts ${formatDate(batch.startsAt)}  |  Apply by ${formatDate(batch.deadline)}  |  ${batch.seatsLeft} seats available`, 8.8);
    }
  }

  if (course.page.requirements.length) {
    section('Before You Begin');
    for (const item of course.page.requirements) write(`- ${item}`, 9, false, slate, 2);
  }

  section('Detailed Course Curriculum');
  for (const [index, module] of course.modules.entries()) {
    ensure(30);
    write(`${String(index + 1).padStart(2, '0')}  ${module.title}`, 11.2, true, navy);
    if (module.summary) write(module.summary, 9.4);
    for (const item of module.objectives) write(`- ${item}`, 8.8, false, slate, 2);
    for (const [n, lesson] of module.lessons.entries()) {
      write(`${String(n + 1).padStart(2, '0')}  ${lesson.title}${lesson.duration ? ` (${lesson.duration})` : ''}`, 8.8, false, slate, 4);
    }
    y += 1.5;
  }

  section('Start Your BIM Career with Pragmatic BIM Solution');
  write(
    `This personalized brochure${recipient ? ` for ${recipient.name}` : ''} includes our FREE Welcome Kit worth INR 2,000, verified PBS Certificate of Completion, and pocket-friendly fee structure.`,
    9.4
  );
  ensure(14);
  label(`Admissions & Counseling: ${brand.supportEmail}`, margin, y, 9.5, blue, true);
  pdf.link(margin, y - 4, 110, 6, { url: mailtoUrl });
  y += 6;
  label(`Explore Courses & Portrait Student Videos: ${exploreUrl}`, margin, y, 8.8, navy, true);
  pdf.link(margin, y - 4, 145, 6, { url: exploreUrl });
  y += 6;
  label(`Past PBS Student? Share your story: ${feedbackUrl}`, margin, y, 8.2, muted);
  pdf.link(margin, y - 4, 140, 6, { url: feedbackUrl });
  y += 6;
  write('Fees, offers and seat availability reflect the brochure request date. Live-session schedules, practice files and verified certificates appear inside your PBS student workspace.', 7.8, false, muted);

  const qr = await (await import('qrcode')).toDataURL(courseUrl, { margin: 1, width: 180, errorCorrectionLevel: 'M' });
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    drawPdfStamp(pdf, stamp, 179, 267, 12);
    if (i === pages) {
      fitPdfImage(pdf, qr, margin, 257, 18, 18);
      pdf.link(margin, 257, 18, 18, { url: courseUrl });
      label('Scan or Tap to Explore & Enroll', margin + 23, 263.5, 9, navy, true);
      label('Opens live batch schedule, portrait video reviews & enrollment form', margin + 23, 270, 7.2, muted);
      pdf.link(margin + 23, 258, 110, 16, { url: courseUrl });
    } else {
      label('50+ Placed  |  15+ Yrs Industry Mentors  |  Official PBS Certification', margin, 264.5, 7.8, navy, true);
      label('Pocket-Friendly Fee + FREE Official Welcome Kit Worth INR 2,000 Included', margin, 270.5, 6.9, muted);
    }
    stroke(gold);
    pdf.setLineWidth(0.4);
    pdf.line(margin, 282, 193, 282);
    label(recipient ? `${brand.supportEmail}  |  Prepared for ${recipient.name}` : brand.supportEmail, margin, 287.2, 7, muted);
    label(`Page ${i} of ${pages}`, 193, 287.2, 7, muted, false, 'right');
  }

  pdf.setProperties({
    title: `${course.title} — Official PBS Course Brochure`,
    author: brand.academyName,
    creator: brand.academyName,
  });
  return pdf;
}
