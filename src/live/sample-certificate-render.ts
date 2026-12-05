import type { CertificateTemplate } from './academy-types.js';
import { brandLogoData } from './Branding.js';
import { defaultBrandSettings, type Branding } from './branding-types.js';
import { buildCertificatePdf } from './certificate-pdf.js';

let cachedKey = '';
let cachedSamplePng = '';
let inflightSample: Promise<string> | undefined;

export async function renderPdfBytesToImageDataUrl(bytes: Uint8Array, targetWidth = 1480, quality = 0.9): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  const [engine, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  engine.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await engine.getDocument({ data: bytes, enableXfa: false }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: targetWidth / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    await doc.destroy();
  }
}

export async function convertSampleCertFileToDataUrl(file: File): Promise<string> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dataUrl = await renderPdfBytesToImageDataUrl(bytes, 1520, 0.9);
    if (!dataUrl) throw new Error('Could not render the first page of this PDF.');
    return dataUrl;
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Upload a valid PDF, JPG, PNG, or WebP certificate file.'));
      img.onload = () => {
        const max = 1600;
        const scale = Math.min(max / img.width, max / img.height, 1);
        const w = Math.max(80, Math.round(img.width * scale));
        const h = Math.max(80, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function renderOfficialSampleCertificatePng(
  brandInput?: Branding,
  templateOverride?: Partial<CertificateTemplate>,
  logoOverride?: string
): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  const key = `${brandInput?.academyName || ''}|${brandInput?.logoRevision || ''}|${templateOverride?.signer || ''}|${templateOverride?.secondSigner || ''}|${Boolean(templateOverride?.signatureImage)}|${Boolean(templateOverride?.secondSignatureImage)}`;
  if (cachedSamplePng && cachedKey === key) return cachedSamplePng;
  if (inflightSample && cachedKey === key) return inflightSample;

  cachedKey = key;
  inflightSample = (async () => {
    try {
      const brand: Branding = brandInput || { ...defaultBrandSettings, hasLogo: false, logoRevision: '' };
      const logo = logoOverride || templateOverride?.logoImage || (await brandLogoData(brand).catch(() => undefined));

      const template: CertificateTemplate = {
        courseId: '',
        title: templateOverride?.title || 'Certificate of completion',
        issuer: templateOverride?.issuer || brand.academyName || 'Pragmatic BIM Solution',
        signer: templateOverride?.signer || 'Academic Director',
        signerRole: templateOverride?.signerRole || 'Authorized signatory',
        secondSigner: templateOverride?.secondSigner || 'Authorized signatory',
        secondSignerRole: templateOverride?.secondSignerRole || 'Pragmatic BIM Solution',
        design: templateOverride?.design || 'architectural',
        primaryColor: templateOverride?.primaryColor || brand.primaryColor || '#176BB7',
        accentColor: templateOverride?.accentColor || brand.accentColor || '#D4A94D',
        logoImage: templateOverride?.logoImage || logo || '',
        signatureImage: templateOverride?.signatureImage || '',
        secondSignatureImage: templateOverride?.secondSignatureImage || '',
        detailText: templateOverride?.detailText || '',
        durationLabel: templateOverride?.durationLabel || '6 months of training',
      };

      const pdf = await buildCertificatePdf(
        {
          id: 'PBS-CERT-SAMPLE2026',
          studentId: 'SAMPLE',
          courseId: 'sample',
          studentName: 'Your Full Name',
          courseTitle: 'Autodesk Revit MEP',
          score: 0,
          issuedAt: '2026-11-29T12:00:00Z',
          publicToken: '',
          published: false,
          revokedAt: '',
          template,
          historical: {
            completedAt: '2026-11-01',
            mode: 'offline',
            originalNumber: 'PBS-CERT-SAMPLE2026',
            qualification: '',
            scoreRecorded: false,
            hasOriginal: false,
          },
        },
        brand,
        { logo, duration: template.durationLabel || '6 months of training' }
      );

      const bytes = new Uint8Array(pdf.output('arraybuffer'));
      const dataUrl = await renderPdfBytesToImageDataUrl(bytes, 1480, 0.92);
      if (dataUrl) cachedSamplePng = dataUrl;
      return dataUrl;
    } catch {
      return '';
    } finally {
      inflightSample = undefined;
    }
  })();

  return inflightSample;
}
