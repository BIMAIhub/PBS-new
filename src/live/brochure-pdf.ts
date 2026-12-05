import { drawPdfBrand, fitPdfImage } from './pdf-image.js';
import { installPdfFonts } from './pdf-fonts.js';
import type { CourseBrochure } from './education-types.js';
import type { DocumentStamp } from './document-types.js';
import { drawPdfStamp } from './pdf-stamp.js';
import { HIRING_COMPANIES, loadCompanyLogoPngs } from './company-logos.js';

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

async function svgAssetToPng(url: string, width: number, height: number): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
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

async function fetchTopBrochureFeedback(origin: string): Promise<BrochureFeedbackRow[]> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined' || !origin) return [];
  try {
    const res = await fetch(`${origin.replace(/\/$/, '')}/api/public/showcase-feedback`);
    if (!res.ok) return [];
    const data = (await res.json()) as { brochureReviews?: BrochureFeedbackRow[] };
    return Array.isArray(data.brochureReviews) ? data.brochureReviews.slice(0, 5) : [];
  } catch {
    return [];
  }
}

export async function buildBrochurePdf(course: CourseBrochure, origin: string, stamp: DocumentStamp, logo?: string) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
  await installPdfFonts(pdf);

  const baseOrigin = origin ? origin.replace(/\/$/, '') : '';
  const [logoPngs, welcomeKitPng, sampleCertPng, topFeedback] = await Promise.all([
    loadCompanyLogoPngs(origin).catch(() => ({} as Record<string, string>)),
    baseOrigin ? svgAssetToPng(`${baseOrigin}/brochure-assets/welcome-kit.svg`, 1260, 510).catch(() => '') : Promise.resolve(''),
    baseOrigin ? svgAssetToPng(`${baseOrigin}/brochure-assets/sample-certificate.svg`, 1260, 891).catch(() => '') : Promise.resolve(''),
    fetchTopBrochureFeedback(origin),
  ]);

  // Certification Color Theme: Deep Navy, Royal Blue, Antique Gold, Warm Ivory & Parchment Cream
  const brand = course.brand;
  const navy = '#0A1D30';
  const navyMid = '#112E4D';
  const ivory = '#FBF8F0';
  const cream = '#EFE7D5';
  const blue = brand.primaryColor || '#176BB7';
  const gold = brand.accentColor || '#D4A94D';
  const goldDark = '#9C7422';
  const slate = '#2F4A60';
  const muted = '#536B7E';

  const margin = 16;
  const width = 178;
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
    const c = isHex(hex) ? hex : '#0A1D30';
    pdf.setFillColor(Number.parseInt(c.slice(1, 3), 16), Number.parseInt(c.slice(3, 5), 16), Number.parseInt(c.slice(5, 7), 16));
  }
  function stroke(hex: string) {
    const c = isHex(hex) ? hex : '#D4A94D';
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

  // Certification-style prestige page frame
  function pageBackdrop(isCover = false) {
    fill(ivory);
    pdf.rect(0, 0, 210, 297, 'F');
    // Left vertical Royal Blue + Antique Gold certification ribbon
    fill(blue);
    pdf.rect(0, 0, 4.2, 297, 'F');
    fill(gold);
    pdf.rect(4.2, 0, 1.2, 297, 'F');
    // Subtle ornamental inner certification border
    stroke(gold);
    pdf.setLineWidth(isCover ? 0.55 : 0.3);
    pdf.rect(9, 7, 194, 283, 'S');
    if (isCover) {
      stroke(navy);
      pdf.setLineWidth(0.25);
      pdf.rect(10.6, 8.6, 190.8, 279.8, 'S');
    }
  }

  function innerHeader() {
    pageBackdrop(false);
    fill(navy);
    pdf.rect(5.4, 0, 204.6, 30, 'F');
    fill(gold);
    pdf.rect(5.4, 30, 204.6, 1.1, 'F');
    drawPdfBrand(pdf, margin, 5, 22, 19, logo);
    fitted(brand.academyName.toUpperCase(), 42, 7.5, 118, 8, 10.5, '#FFFFFF', true);
    fitted(recipient ? `${course.title}  |  Prepared for ${recipient.name}` : course.title, 42, 17, 118, 8, 7.8, '#D7E4F0');
    // Interactive top-right clickable link on every inner page
    fill(blue);
    pdf.roundedRect(162, 8.5, 32, 11, 2, 2, 'F');
    stroke(gold);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(162, 8.5, 32, 11, 2, 2, 'S');
    label('APPLY ONLINE', 178, 15.2, 7, '#FFFFFF', true, 'center');
    pdf.link(162, 8.5, 32, 11, { url: courseUrl });
    y = 40;
  }

  function ensure(height: number) {
    if (y + height > bottom) {
      pdf.addPage();
      innerHeader();
    }
  }

  function write(value: string, size = 9.6, bold = false, color = slate, indent = 0) {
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
    y += 2.6;
  }

  function section(titleText: string, subtitle?: string) {
    ensure(subtitle ? 26 : 20);
    y += 3;
    fill(gold);
    pdf.rect(margin, y - 4.8, 14, 1.1, 'F');
    label(titleText, margin, y + 1.5, 13, navy, true);
    y += 5.5;
    if (subtitle) {
      label(subtitle, margin, y, 8.2, muted);
      y += 4.5;
    }
  }

  // ==================== PAGE 1: PRESTIGE CERTIFICATION-THEMED COVER ====================
  function drawCoverPage() {
    pageBackdrop(true);

    // Top Prestige Navy Banner
    fill(navy);
    pdf.rect(5.4, 0, 204.6, 102, 'F');
    fill(navyMid);
    pdf.rect(134, 0, 76, 102, 'F');
    fill(gold);
    pdf.rect(5.4, 102, 204.6, 1.5, 'F');
    stroke(gold);
    pdf.setLineWidth(0.45);
    pdf.line(134, 0, 134, 102);

    drawPdfBrand(pdf, margin, 9, 23, 21, logo);
    fitted(brand.academyName.toUpperCase(), 43, 11, 88, 8, 11.2, '#FFFFFF', true);
    fitted(brand.tagline || 'Industry-Ready BIM & Automation Academy', 43, 21.5, 88, 7, 7.2, '#D7E5F2');

    // Course Category Pill
    fill(gold);
    pdf.roundedRect(margin, 36, 56, 6.2, 3, 3, 'F');
    label((course.category || 'BIM PROFESSIONAL PROGRAM').toUpperCase().slice(0, 28), margin + 28, 40.3, 6.6, navy, true, 'center');

    fitted(course.title, margin, 46, 114, 38, 20.5, '#FFFFFF', true);
    label(`${course.modules.length} Structured Modules  |  ${lessonCount} Practical Lessons  |  Live Industrial Mentorship`, margin, 94, 7.8, '#D7E5F2');

    // Right Cover Pillar — Certification & Welcome Kit Offer
    label('OFFICIAL COURSE BROCHURE', 172, 16, 6.8, gold, true, 'center');
    stroke(gold);
    pdf.setLineWidth(0.35);
    pdf.line(144, 19, 200, 19);

    label('FREE WELCOME KIT', 172, 29, 8.2, '#FFFFFF', true, 'center');
    label('WORTH INR 2,000', 172, 38, 12.5, gold, true, 'center');
    const kitBullets = [
      'Branded PBS Gift Box',
      'Insulated Steel Bottle',
      'PBS Laptop Backpack/Bag',
      'USB Pen Drive + Templates',
    ];
    kitBullets.forEach((item, idx) => {
      label(`+ ${item}`, 140, 49 + idx * 7.2, 7.3, '#E8F0F7');
    });

    fill(blue);
    pdf.roundedRect(140, 79, 62, 16, 2.5, 2.5, 'F');
    stroke(gold);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(140, 79, 62, 16, 2.5, 2.5, 'S');
    label('EXPLORE & APPLY ONLINE', 171, 86.2, 6.8, '#FFFFFF', true, 'center');
    label('Tap here for live batches', 171, 91.5, 6.3, '#F2D488', false, 'center');
    pdf.link(140, 79, 62, 16, { url: courseUrl });

    y = 109;

    // Personalized Student Banner
    if (recipient) {
      fill(cream);
      pdf.roundedRect(margin, y, width, 19.5, 2, 2, 'F');
      fill(gold);
      pdf.rect(margin, y, 2.5, 19.5, 'F');
      label('PREPARED EXCLUSIVELY FOR', margin + 6.5, y + 5.5, 6.6, goldDark, true);
      label(recipient.name, margin + 6.5, y + 12, 11.5, navy, true);
      const meta = [recipient.email, recipient.phone, recipient.qualification].filter(Boolean).join('  |  ');
      if (meta) label(meta, margin + 6.5, y + 17.2, 7.2, slate);
      label(recipient.requestedAt ? `Issued ${formatDate(recipient.requestedAt)}` : 'Personalized Copy', margin + width - 5, y + 12, 7.2, muted, false, 'right');
      y += 24;
    }

    // Open Certification-Style KPI Strip
    const stats = [
      { num: '50+', title: 'Students Placed', sub: '14+ Top AEC Firms' },
      { num: '15+ Yrs', title: 'Industry Mentors', sub: 'Live Project Delivery' },
      { num: 'INR 2,000', title: 'Welcome Kit Free', sub: 'Box, Bottle, Bag & USB' },
      { num: 'Pocket Fee', title: 'Smart Career ROI', sub: 'vs. INR 2.5L+ Programs' },
    ];
    const colW = width / 4;
    stroke(gold);
    pdf.setLineWidth(0.5);
    pdf.line(margin, y, margin + width, y);
    stats.forEach((c, i) => {
      const x = margin + i * colW;
      if (i > 0) {
        stroke('#D5C7A3');
        pdf.setLineWidth(0.25);
        pdf.line(x, y + 3, x, y + 20);
      }
      label(c.num, x + colW / 2, y + 9, 11.5, i === 0 || i === 3 ? blue : navy, true, 'center');
      label(c.title, x + colW / 2, y + 14.5, 7.6, navy, true, 'center');
      label(c.sub, x + colW / 2, y + 19.2, 6.2, muted, false, 'center');
    });
    stroke('#D5C7A3');
    pdf.setLineWidth(0.35);
    pdf.line(margin, y + 22.5, margin + width, y + 22.5);
    y += 27.5;

    // Branded PBS Welcome Kit Full Set Visual Showcase (Box, Bottle, Bag & Pen Drive)
    label('FREE OFFICIAL PBS WELCOME KIT (WORTH INR 2,000) — INCLUDED WITH ENROLLMENT', margin, y, 7.8, goldDark, true);
    y += 3;
    if (welcomeKitPng) {
      const kitH = 70;
      fitPdfImage(pdf, welcomeKitPng, margin, y, width, kitH);
      y += kitH + 5;
    } else {
      fill(navy);
      pdf.roundedRect(margin, y, width, 34, 2.5, 2.5, 'F');
      stroke(gold);
      pdf.setLineWidth(0.5);
      pdf.roundedRect(margin, y, width, 34, 2.5, 2.5, 'S');
      label('OFFICIAL PBS WELCOME KIT BOX (WORTH INR 2,000)', margin + width / 2, y + 11, 10.5, gold, true, 'center');
      label('PBS Branded Gift Box  |  Insulated Steel Bottle  |  Laptop Backpack/Bag  |  USB Pen Drive + Templates', margin + width / 2, y + 21, 8, '#FFFFFF', false, 'center');
      label('Included FREE for every enrolled Pragmatic BIM Solution learner', margin + width / 2, y + 28, 7.2, '#D7E5F2', false, 'center');
      y += 40;
    }

    // Interactive Quick-Navigation Bar (Clickable PDF Links)
    if (y + 16 < bottom) {
      const actions = [
        { text: 'VIEW COURSE ONLINE >', link: courseUrl, bg: blue, fg: '#FFFFFF' },
        { text: 'WATCH STUDENT VIDEOS >', link: exploreUrl, bg: navy, fg: gold },
        { text: 'EMAIL ADMISSIONS >', link: mailtoUrl, bg: cream, fg: navy },
      ];
      const gap = 4;
      const btnW = (width - gap * 2) / 3;
      actions.forEach((act, idx) => {
        const bx = margin + idx * (btnW + gap);
        fill(act.bg);
        pdf.roundedRect(bx, y, btnW, 11.5, 2, 2, 'F');
        stroke(gold);
        pdf.setLineWidth(0.35);
        pdf.roundedRect(bx, y, btnW, 11.5, 2, 2, 'S');
        label(act.text, bx + btnW / 2, y + 7.2, 7.2, act.fg, true, 'center');
        pdf.link(bx, y, btnW, 11.5, { url: act.link });
      });
      y += 16;
    }
  }

  // ==================== PAGE 2: ALIGNED 14 COMPANIES + SAMPLE CERTIFICATE ====================
  function drawPlacementsAndCertificatePage() {
    pdf.addPage();
    innerHeader();

    section('Where Our 50+ Placed Learners Work', 'Aligned directory of 14+ leading global & Indian AEC engineering firms hiring PBS-trained BIM talent.');

    // Uniformly Aligned 14-Company Grid (5 + 5 + 4) — Every logo AND company name cleanly aligned!
    const rows = [
      HIRING_COMPANIES.slice(0, 5),
      HIRING_COMPANIES.slice(5, 10),
      HIRING_COMPANIES.slice(10, 14),
    ];
    const cellGap = 3;
    const cellH = 22.5;
    const pad = 4;
    const totalGridH = rows.length * cellH + (rows.length - 1) * cellGap + pad * 2;
    ensure(totalGridH + 6);

    fill('#FFFFFF');
    pdf.roundedRect(margin, y, width, totalGridH, 2.5, 2.5, 'F');
    stroke(gold);
    pdf.setLineWidth(0.45);
    pdf.roundedRect(margin, y, width, totalGridH, 2.5, 2.5, 'S');

    const cols5W = (width - pad * 2 - cellGap * 4) / 5;
    rows.forEach((rowItems, rIdx) => {
      const count = rowItems.length;
      const rowTotalW = count * cols5W + (count - 1) * cellGap;
      const startX = margin + (width - rowTotalW) / 2; // Center the 4-item bottom row symmetrically
      const ry = y + pad + rIdx * (cellH + cellGap);

      rowItems.forEach((firm, cIdx) => {
        const cx = startX + cIdx * (cols5W + cellGap);
        fill('#FBF9F4');
        pdf.roundedRect(cx, ry, cols5W, cellH, 1.8, 1.8, 'F');
        stroke('#E2D9C2');
        pdf.setLineWidth(0.22);
        pdf.roundedRect(cx, ry, cols5W, cellH, 1.8, 1.8, 'S');

        const png = logoPngs[firm.id];
        if (png) {
          fitPdfImage(pdf, png, cx + 2.5, ry + 2.2, cols5W - 5, 11.2);
        } else {
          label(firm.name.slice(0, 12).toUpperCase(), cx + cols5W / 2, ry + 9.5, 7, firm.accent, true, 'center');
        }
        // Uniform bottom divider + crisp aligned company name in every cell
        stroke('#ECE4D0');
        pdf.setLineWidth(0.2);
        pdf.line(cx + 3, ry + 15.2, cx + cols5W - 3, ry + 15.2);
        label(firm.name, cx + cols5W / 2, ry + 19.6, 6.4, navy, true, 'center');
      });
    });
    y += totalGridH + 8;

    // Sample Verified Certification Section
    section('Verified PBS Certification (Sample Credential)', 'Tamper-proof completion certificate with online QR verification & LinkedIn credential support.');

    const certBlockH = 74;
    ensure(certBlockH + 8);
    fill(cream);
    pdf.roundedRect(margin, y, width, certBlockH, 2.5, 2.5, 'F');
    stroke(gold);
    pdf.setLineWidth(0.5);
    pdf.roundedRect(margin, y, width, certBlockH, 2.5, 2.5, 'S');

    const imgW = 98;
    const imgH = 66;
    if (sampleCertPng) {
      fitPdfImage(pdf, sampleCertPng, margin + 4, y + 4, imgW, imgH);
    } else {
      fill(navy);
      pdf.roundedRect(margin + 4, y + 4, imgW, imgH, 2, 2, 'F');
      stroke(gold);
      pdf.rect(margin + 7, y + 7, imgW - 6, imgH - 6, 'S');
      label('PRAGMATIC BIM SOLUTION', margin + 4 + imgW / 2, y + 26, 9, gold, true, 'center');
      label('SAMPLE CERTIFICATE OF COMPLETION', margin + 4 + imgW / 2, y + 36, 7.5, '#FFFFFF', true, 'center');
      label('Verified Online Credential + QR Code', margin + 4 + imgW / 2, y + 45, 7, '#D7E5F2', false, 'center');
    }

    const tx = margin + imgW + 9;
    const tw = width - imgW - 13;
    label('CERTIFICATION HIGHLIGHTS', tx, y + 10.5, 7.5, goldDark, true);
    const certPoints = [
      'Unique Credential ID & instant QR scan verification on student.pragmaticbim.com.',
      'Direct one-click Add-to-LinkedIn profile integration for AEC recruiters.',
      'Awarded after completing recorded lessons, practical projects & assessment.',
      'Industry-recognized validation of Revit, Navisworks, LOD 350-400 & ISO 19650 workflows.',
    ];
    let cy = y + 16;
    certPoints.forEach((pt) => {
      fitted(`+ ${pt}`, tx, cy, tw, 11, 7.4, navy, false);
      cy += 11.8;
    });
    // Interactive Verify / Explore CTA inside certificate box
    fill(navy);
    pdf.roundedRect(tx, y + certBlockH - 12.5, tw, 8.5, 1.8, 1.8, 'F');
    label('SEE SAMPLE & STUDENT PORTFOLIOS >', tx + tw / 2, y + certBlockH - 7, 6.5, gold, true, 'center');
    pdf.link(tx, y + certBlockH - 12.5, tw, 8.5, { url: exploreUrl });
    y += certBlockH + 8;

    // Industry Tool Stack & Mastery Ribbon
    ensure(24);
    fill(navy);
    pdf.roundedRect(margin, y, width, 21, 2, 2, 'F');
    fill(gold);
    pdf.rect(margin, y, 2.2, 21, 'F');
    label('LIVE INDUSTRIAL WORKFLOWS & CAREER PREPARATION COVERED AT PBS', margin + 6, y + 6.5, 7.2, gold, true);
    fitted(
      'Autodesk Revit (MEP / Arch / Struct)  |  Navisworks Clash Detection  |  LOD 350-400 Modeling  |  Shop Drawings & BOQ  |  ISO 19650 Standards  |  BIM Automation & Portfolio Review  |  Mock Interviews & Job Alerts',
      margin + 6,
      y + 10.5,
      width - 10,
      9,
      7.5,
      '#EDF4FA',
      false
    );
    y += 26;
  }

  // ==================== FEE COMPARISON & TOP 5 STUDENT FEEDBACK ====================
  function drawFeeComparison() {
    const hasDiscount = Boolean(course.price.discount);
    const offer = hasDiscount
      ? `Regular fee ${amount(course.fee)}  |  ${course.price.promotionTitle}  |  Save ${amount(course.price.discount)} + FREE Welcome Kit worth INR 2,000.`
      : 'Pocket-friendly transparent course fee + FREE Branded Welcome Kit (Box, Bottle, Bag & Pen Drive) worth INR 2,000.';
    const lines = pdf.splitTextToSize(clean(offer), width - 14) as string[];
    const height = 34 + lines.length * 3.8;
    ensure(height + 6);

    fill(cream);
    pdf.roundedRect(margin, y - 1, width, height, 2.5, 2.5, 'F');
    stroke(gold);
    pdf.setLineWidth(0.5);
    pdf.roundedRect(margin, y - 1, width, height, 2.5, 2.5, 'S');
    fill(gold);
    pdf.rect(margin, y - 1, 2.6, height, 'F');

    label('POCKET-FRIENDLY COURSE FEE  (INCLUDES FREE INR 2,000 WELCOME KIT)', margin + 7, y + 5.5, 7.2, goldDark, true);
    label(amount(course.price.total), margin + 7, y + 17.5, 20, blue, true);
    label('vs. INR 2,50,000+ typical market programs', margin + width - 6, y + 15.5, 8.2, muted, true, 'right');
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
      'Verified text feedback curated by Pragmatic BIM Solution.'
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

      fill('#FFFFFF');
      pdf.roundedRect(margin, y, width, cardH, 2, 2, 'F');
      stroke('#DECFA8');
      pdf.setLineWidth(0.35);
      pdf.roundedRect(margin, y, width, cardH, 2, 2, 'S');
      fill(blue);
      pdf.rect(margin, y, 2, cardH, 'F');

      const stars = `${'*'.repeat(Math.max(1, Math.min(5, fb.rating)))} (${fb.rating}/5)`;
      label(fb.studentName, margin + 6, y + 6, 9, navy, true);
      label(stars, margin + width - 5, y + 6, 7.6, goldDark, true, 'right');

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

    // Clickable link to watch video testimonials on Explore Courses
    ensure(12);
    label('Watch our Top 5 Student Video Testimonials online on Explore Courses ->', margin, y + 3, 8.2, blue, true);
    pdf.link(margin, y - 1, 130, 7, { url: exploreUrl });
    y += 9;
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
    fill('#EFF4F9');
    pdf.roundedRect(margin, y - 1, width, height, 2, 2, 'F');
    stroke('#D2DFEC');
    pdf.setLineWidth(0.25);
    pdf.roundedRect(margin, y - 1, width, height, 2, 2, 'S');
    entries.forEach(([name], index) => {
      const x = margin + index * cell + 4.5;
      label(name.toUpperCase(), x, y + 4, 6.6, muted, true);
      lines[index].forEach((line, n) => label(line, x, y + 10 + n * 4, 8.8, navy, true));
    });
    y += height + 6;
  }

  // ==================== BUILD FULL DOCUMENT ====================
  drawCoverPage();
  drawPlacementsAndCertificatePage();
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
    write(`${String(index + 1).padStart(2, '0')}  ${module.title}`, 11.2, true, blue);
    if (module.summary) write(module.summary, 9.4);
    for (const item of module.objectives) write(`- ${item}`, 8.8, false, slate, 2);
    for (const [n, lesson] of module.lessons.entries()) {
      write(`${String(n + 1).padStart(2, '0')}  ${lesson.title}${lesson.duration ? ` (${lesson.duration})` : ''}`, 8.8, false, slate, 4);
    }
    y += 1.5;
  }

  section('Start Your BIM Career with Pragmatic BIM Solution');
  write(
    `This personalized brochure${recipient ? ` for ${recipient.name}` : ''} includes our FREE Branded Welcome Kit worth INR 2,000 (Gift Box, Insulated Bottle, Laptop Bag & USB Pen Drive) and pocket-friendly fee structure.`,
    9.4
  );
  ensure(14);
  label(`Admissions & Counseling: ${brand.supportEmail}`, margin, y, 9.5, blue, true);
  pdf.link(margin, y - 4, 110, 6, { url: mailtoUrl });
  y += 6;
  label(`Explore Courses & Video Testimonials: ${exploreUrl}`, margin, y, 8.8, navy, true);
  pdf.link(margin, y - 4, 140, 6, { url: exploreUrl });
  y += 6;
  label(`Past PBS Student? Share your story: ${feedbackUrl}`, margin, y, 8.2, muted);
  pdf.link(margin, y - 4, 140, 6, { url: feedbackUrl });
  y += 6;
  write('Fees, offers and seat availability reflect the brochure request date. Live-session schedules, practice files and verified certificates appear inside your PBS student workspace.', 7.8, false, muted);

  // ==================== INTERACTIVE FOOTER & QR STAMP ON ALL PAGES ====================
  const qr = await (await import('qrcode')).toDataURL(courseUrl, { margin: 1, width: 180, errorCorrectionLevel: 'M' });
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    drawPdfStamp(pdf, stamp, 179, 267, 12);
    if (i === pages) {
      fitPdfImage(pdf, qr, margin, 257, 18, 18);
      pdf.link(margin, 257, 18, 18, { url: courseUrl });
      label('Scan or Tap to Explore & Enroll', margin + 23, 263.5, 9, blue, true);
      label('Opens live batch schedule, video reviews & enrollment form', margin + 23, 270, 7.2, muted);
      pdf.link(margin + 23, 258, 110, 16, { url: courseUrl });
    } else {
      label('50+ Placed  |  15+ Yrs Industry Mentors  |  Verified PBS Certification', margin, 264.5, 7.8, navy, true);
      label('Pocket-Friendly Fee + FREE Branded Welcome Kit Worth INR 2,000 (Box, Bottle, Bag & Pen Drive)', margin, 270.5, 6.9, muted);
    }
    stroke(gold);
    pdf.setLineWidth(0.35);
    pdf.line(margin, 282, 194, 282);
    label(recipient ? `${brand.supportEmail}  |  Prepared for ${recipient.name}` : brand.supportEmail, margin, 287.2, 7, muted);
    label(`Page ${i} of ${pages}`, 194, 287.2, 7, muted, false, 'right');
  }

  pdf.setProperties({
    title: `${course.title} — Official PBS Course Brochure`,
    author: brand.academyName,
    creator: brand.academyName,
  });
  return pdf;
}
