export interface CourseCoverPreset {
  id: string;
  label: string;
  url: string;
}

export const COURSE_COVER_PRESETS: CourseCoverPreset[] = [
  { id: 'revit-mep', label: 'Revit MEP', url: '/course-covers/revit-mep.svg' },
  { id: 'revit-architecture', label: 'Revit Architecture', url: '/course-covers/revit-architecture.svg' },
  { id: 'revit-structure', label: 'Revit Structure', url: '/course-covers/revit-structure.svg' },
  { id: 'navisworks-manage', label: 'Navisworks Manage', url: '/course-covers/navisworks-manage.svg' },
  { id: 'dynamo-revit', label: 'Dynamo for Revit', url: '/course-covers/dynamo-revit.svg' },
  { id: 'computational-design', label: 'Computational Design', url: '/course-covers/computational-design.svg' },
  { id: 'bim-management', label: 'BIM Management & ISO', url: '/course-covers/bim-management.svg' },
  { id: 'civil-infrastructure', label: 'Civil 3D & Infra', url: '/course-covers/civil-infrastructure.svg' },
  { id: 'revit-families', label: 'Parametric Families', url: '/course-covers/revit-families.svg' },
  { id: 'bim-ai-automation', label: 'BIM AI & Automation', url: '/course-covers/bim-ai-automation.svg' },
  { id: 'classic-model', label: 'Classic BIM Model', url: '/bim-study-model.webp' },
];

export function defaultCourseCover(course: { title?: string; category?: string }): string {
  const text = `${course.title || ''} ${course.category || ''}`.toLowerCase();
  if (/(navisworks|clash|timeliner|4d)/.test(text)) return '/course-covers/navisworks-manage.svg';
  if (/(dynamo|pyrevit|visual\s*script)/.test(text)) return '/course-covers/dynamo-revit.svg';
  if (/(computational|rhino|grasshopper|parametric\s*design)/.test(text)) return '/course-covers/computational-design.svg';
  if (/(mep|hvac|plumbing|electrical|mechanical|firefighting|services)/.test(text)) return '/course-covers/revit-mep.svg';
  if (/(structure|structural|steel|rebar|concrete)/.test(text)) return '/course-covers/revit-structure.svg';
  if (/(architecture|architectural|interior|facade)/.test(text)) return '/course-covers/revit-architecture.svg';
  if (/(famil|rfa|lod\s*400|content\s*creation)/.test(text)) return '/course-covers/revit-families.svg';
  if (/(civil|infra|bridge|highway|corridor|road)/.test(text)) return '/course-covers/civil-infrastructure.svg';
  if (/(ai|automation|python|revit\s*api|c#|plugin|add-?in)/.test(text)) return '/course-covers/bim-ai-automation.svg';
  if (/(management|iso\s*19650|coordinator|manager|cde|bim\s*execution)/.test(text)) return '/course-covers/bim-management.svg';
  // Deterministic spread across the 10 themed artworks for other courses
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = ((hash * 31) + text.charCodeAt(i)) | 0;
  return COURSE_COVER_PRESETS[Math.abs(hash) % 10].url;
}

export function resolveCourseCover(course: { title?: string; category?: string; coverImage?: string }): string {
  return course.coverImage?.trim() || defaultCourseCover(course);
}

export function coverLabel(coverImage: string | undefined, course?: { title?: string; category?: string }): string {
  if (!coverImage) {
    const autoUrl = defaultCourseCover(course || {});
    const preset = COURSE_COVER_PRESETS.find(item => item.url === autoUrl);
    return `Auto default (${preset?.label || 'PBS theme'})`;
  }
  const preset = COURSE_COVER_PRESETS.find(item => item.url === coverImage);
  return preset ? preset.label : 'Custom uploaded image';
}

export async function compressCourseCoverFile(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
    throw new Error('Upload a PNG, JPG, or WebP image.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Choose an image smaller than 12 MB.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not read that image file.'));
      img.src = objectUrl;
    });
    const targetW = 960, targetH = 600;
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser canvas is unavailable.');
    ctx.fillStyle = '#0A1D30';
    ctx.fillRect(0, 0, targetW, targetH);
    const scale = Math.max(targetW / image.naturalWidth, targetH / image.naturalHeight);
    const drawW = image.naturalWidth * scale;
    const drawH = image.naturalHeight * scale;
    ctx.drawImage(image, (targetW - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);
    for (const quality of [0.84, 0.72, 0.58]) {
      const webp = canvas.toDataURL('image/webp', quality);
      if (webp.startsWith('data:image/webp') && webp.length <= 320_000) return webp;
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.length <= 320_000) return jpeg;
    }
    throw new Error('Image could not be compressed below 250 KB. Try a simpler image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
