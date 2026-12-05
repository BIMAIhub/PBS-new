import { defaultBrandSettings, type Branding } from './branding-types.js';
import { buildCertificatePdf } from './certificate-pdf.js';

let cachedSamplePng: string | undefined;
let inflightSample: Promise<string> | undefined;

export async function renderOfficialSampleCertificatePng(brandInput?: Branding): Promise<string> {
  if (cachedSamplePng) return cachedSamplePng;
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  if (inflightSample) return inflightSample;

  inflightSample = (async () => {
    try {
      const brand: Branding = brandInput || { ...defaultBrandSettings, hasLogo: false, logoRevision: '' };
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
          template: {
            courseId: '',
            title: 'Certificate of completion',
            issuer: brand.academyName || 'Pragmatic BIM Solution',
            signer: 'Academic Director',
            signerRole: 'Authorized signatory',
            design: 'architectural',
            primaryColor: brand.primaryColor || '#176BB7',
            accentColor: brand.accentColor || '#D4A94D',
          },
          historical: {
            completedAt: '2026-11-01',
            mode: 'offline',
            originalNumber: 'PBS-CERT-SAMPLE2026',
            qualification: '',
            scoreRecorded: false,
            hasOriginal: false,
          },
        },
        brand
      );

      const bytes = new Uint8Array(pdf.output('arraybuffer'));
      const [engine, worker] = await Promise.all([
        import('pdfjs-dist/legacy/build/pdf.mjs'),
        import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
      ]);
      engine.GlobalWorkerOptions.workerSrc = worker.default;
      const doc = await engine.getDocument({ data: bytes, enableXfa: false }).promise;
      try {
        const page = await doc.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const targetWidth = 1400;
        const viewport = page.getViewport({ scale: targetWidth / base.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return '';
        await page.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL('image/png');
        cachedSamplePng = dataUrl;
        return dataUrl;
      } finally {
        await doc.destroy();
      }
    } catch {
      return '';
    } finally {
      inflightSample = undefined;
    }
  })();

  return inflightSample;
}
