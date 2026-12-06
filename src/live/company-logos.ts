export interface CompanyLogo {
  id: string;
  name: string;
  website: string;
  src: string;
  fallbackSrc: string;
  accent: string;
}

export const HIRING_COMPANIES: CompanyLogo[] = [
  { id: 'dar', name: 'Dar Al-Handasah', website: 'https://www.dar.com', src: '/api/company-logos/dar', fallbackSrc: '/company-logos/dar.svg', accent: '#006B54' },
  { id: 'wsp', name: 'WSP', website: 'https://www.wsp.com', src: '/api/company-logos/wsp', fallbackSrc: '/company-logos/wsp.svg', accent: '#FF372F' },
  { id: 'aecom', name: 'AECOM', website: 'https://aecom.com', src: '/api/company-logos/aecom', fallbackSrc: '/company-logos/aecom.svg', accent: '#111111' },
  { id: 'stantec', name: 'Stantec', website: 'https://www.stantec.com', src: '/api/company-logos/stantec', fallbackSrc: '/company-logos/stantec.svg', accent: '#333333' },
  { id: 'zamil', name: 'Zamil Steel', website: 'https://www.zamilsteel.co.in', src: '/company-logos/zamil.svg?v=2', fallbackSrc: '/company-logos/zamil.svg?v=2', accent: '#0C72BA' },
  { id: 'neilsoft', name: 'Neilsoft', website: 'https://neilsoft.com', src: '/api/company-logos/neilsoft', fallbackSrc: '/company-logos/neilsoft.svg', accent: '#0093DD' },
  { id: 'pinnacle', name: 'Pinnacle Infotech', website: 'https://pinnacleinfotech.com', src: '/company-logos/pinnacle.svg?v=2', fallbackSrc: '/company-logos/pinnacle.svg?v=2', accent: '#1C366A' },
  { id: 'jacobs', name: 'Jacobs', website: 'https://www.jacobs.com', src: '/api/company-logos/jacobs', fallbackSrc: '/company-logos/jacobs.svg', accent: '#1B2A4A' },
  { id: 'ramboll', name: 'Ramboll', website: 'https://www.ramboll.com', src: '/api/company-logos/ramboll', fallbackSrc: '/company-logos/ramboll.svg', accent: '#009DE0' },
  { id: 'atkinsrealis', name: 'AtkinsRéalis', website: 'https://www.atkinsrealis.com', src: '/api/company-logos/atkinsrealis', fallbackSrc: '/company-logos/atkinsrealis.svg', accent: '#1E1656' },
  { id: 'mott-macdonald', name: 'Mott MacDonald', website: 'https://www.mottmac.com', src: '/api/company-logos/mott-macdonald', fallbackSrc: '/company-logos/mott-macdonald.svg', accent: '#002B5C' },
  { id: 'lnt', name: 'Larsen & Toubro', website: 'https://www.larsentoubro.com', src: '/api/company-logos/lnt', fallbackSrc: '/company-logos/lnt.svg', accent: '#003A70' },
  { id: 'arup', name: 'Arup', website: 'https://www.arup.com', src: '/api/company-logos/arup', fallbackSrc: '/company-logos/arup.svg', accent: '#E61E2A' },
  { id: 'shapoorji', name: 'Shapoorji Pallonji', website: 'https://www.shapoorjipallonji.com', src: '/api/company-logos/shapoorji', fallbackSrc: '/company-logos/shapoorji.svg', accent: '#004B8D' },
];

let cachedPngMap: Promise<Record<string, string>> | undefined;

async function imageUrlToPng(url: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 440;
        const natH = img.naturalHeight || 144;
        const maxDim = 480;
        const scale = Math.min(maxDim / natW, maxDim / natH, 2);
        const w = Math.max(40, Math.round(natW * scale));
        const h = Math.max(20, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve('');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = url;
  });
}

export function loadCompanyLogoPngs(origin: string): Promise<Record<string, string>> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve({});
  }
  const base = origin ? origin.replace(/\/$/, '') : '';
  cachedPngMap ??= Promise.all(
    HIRING_COMPANIES.map(async (company) => {
      const primary = await imageUrlToPng(`${base}${company.src}`);
      if (primary) return [company.id, primary] as const;
      const fallback = await imageUrlToPng(`${base}${company.fallbackSrc}`);
      return [company.id, fallback] as const;
    })
  ).then((entries) => Object.fromEntries(entries.filter(([, value]) => Boolean(value))));
  return cachedPngMap;
}
