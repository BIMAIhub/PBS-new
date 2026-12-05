import type { CertificateTemplate } from './academy-types.js';
import { brandLogoData } from './Branding.js';
import { defaultBrandSettings, type Branding } from './branding-types.js';
import { buildCertificatePdf } from './certificate-pdf.js';

const sampleCache = new Map<string, string>();
const inflightCache = new Map<string, Promise<string>>();

export async function renderPdfBytesToImageDataUrl(bytes: Uint8Array, targetWidth = 1480, quality = 0.92): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  const [engine, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  engine.GlobalWorkerOptions.workerSrc = worker.default;

  // Use a fresh copy of the Uint8Array because pdfjs transfers the buffer to its worker
  const pending = engine.getDocument({ data: new Uint8Array(bytes), enableXfa: false });
  let doc: Awaited<typeof pending.promise> | undefined;
  try {
    doc = await pending.promise;
    const sheet = await doc.getPage(1);
    const base = sheet.getViewport({ scale: 1 });
    const viewport = sheet.getViewport({ scale: targetWidth / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    // pdfjs-dist v6 requires `{ canvas, viewport }` (identical to PdfDocument.tsx)
    await sheet.render({ canvas, viewport }).promise;
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    try {
      if (typeof pending?.destroy === 'function') {
        await pending.destroy();
      } else if (doc && typeof (doc as unknown as { destroy?: () => Promise<void> }).destroy === 'function') {
        await (doc as unknown as { destroy: () => Promise<void> }).destroy();
      }
    } catch {
      // Ignore cleanup errors after canvas export succeeds
    }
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

export function clearSampleCertificateCache() {
  sampleCache.clear();
  inflightCache.clear();
}

export async function renderOfficialSampleCertificatePng(
  brandInput?: Branding,
  templateOverride?: Partial<CertificateTemplate>,
  logoOverride?: string,
  courseTitleOverride?: string
): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  const courseTitle = (courseTitleOverride || 'Autodesk Revit MEP').trim();
  const key = [
    courseTitle,
    brandInput?.academyName || '',
    brandInput?.logoRevision || '',
    templateOverride?.signer || '',
    templateOverride?.signerRole || '',
    templateOverride?.secondSigner || '',
    templateOverride?.secondSignerRole || '',
    templateOverride?.durationLabel || '',
    templateOverride?.detailText || '',
    (templateOverride?.signatureImage || '').length,
    (templateOverride?.secondSignatureImage || '').length,
    (templateOverride?.logoImage || '').length,
  ].join('|');

  const cached = sampleCache.get(key);
  if (cached) return cached;
  const inflight = inflightCache.get(key);
  if (inflight) return inflight;

  const task = (async () => {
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

      // Matches Certificates -> Live preview exactly (real blueprint artwork, seal, logo & uploaded signatures)
      const pdf = await buildCertificatePdf(
        {
          id: 'DESIGN-PREVIEW',
          studentId: '',
          courseId: '',
          studentName: 'Your Full Name',
          courseTitle,
          score: 0,
          issuedAt: '2026-11-29T12:00:00Z',
          publicToken: '',
          published: false,
          revokedAt: '',
          template,
          historical: {
            completedAt: '2026-11-01',
            mode: 'online',
            originalNumber: '',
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
      if (dataUrl) sampleCache.set(key, dataUrl);
      return dataUrl;
    } catch {
      return '';
    } finally {
      inflightCache.delete(key);
    }
  })();

  inflightCache.set(key, task);
  return task;
}
