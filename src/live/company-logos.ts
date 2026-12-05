export interface CompanyLogo {
  id: string;
  name: string;
  src: string;
  accent: string;
}

export const HIRING_COMPANIES: CompanyLogo[] = [
  { id: 'dar', name: 'Dar Al-Handasah', src: '/company-logos/dar.svg', accent: '#006B54' },
  { id: 'wsp', name: 'WSP', src: '/company-logos/wsp.svg', accent: '#FF372F' },
  { id: 'aecom', name: 'AECOM', src: '/company-logos/aecom.svg', accent: '#111111' },
  { id: 'stantec', name: 'Stantec', src: '/company-logos/stantec.svg', accent: '#E35205' },
  { id: 'zamil', name: 'Zamil Industrial', src: '/company-logos/zamil.svg', accent: '#00549E' },
  { id: 'neilsoft', name: 'Neilsoft', src: '/company-logos/neilsoft.svg', accent: '#0B4F8A' },
  { id: 'pinnacle', name: 'Pinnacle Infotech', src: '/company-logos/pinnacle.svg', accent: '#0E4B8E' },
  { id: 'jacobs', name: 'Jacobs', src: '/company-logos/jacobs.svg', accent: '#1B2A4A' },
  { id: 'ramboll', name: 'Ramboll', src: '/company-logos/ramboll.svg', accent: '#009DE0' },
  { id: 'atkinsrealis', name: 'AtkinsRéalis', src: '/company-logos/atkinsrealis.svg', accent: '#1E1656' },
  { id: 'mott-macdonald', name: 'Mott MacDonald', src: '/company-logos/mott-macdonald.svg', accent: '#002B5C' },
  { id: 'lnt', name: 'Larsen & Toubro', src: '/company-logos/lnt.svg', accent: '#003A70' },
  { id: 'arup', name: 'Arup', src: '/company-logos/arup.svg', accent: '#E61E2A' },
  { id: 'shapoorji', name: 'Shapoorji Pallonji', src: '/company-logos/shapoorji.svg', accent: '#004B8D' },
];

let cachedPngMap: Promise<Record<string, string>> | undefined;

async function svgUrlToPng(url: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 440;
        canvas.height = 144;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve('');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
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
  cachedPngMap ??= Promise.all(
    HIRING_COMPANIES.map(async (company) => {
      const fullUrl = origin ? `${origin.replace(/\/$/, '')}${company.src}` : company.src;
      const dataUrl = await svgUrlToPng(fullUrl);
      return [company.id, dataUrl] as const;
    })
  ).then((entries) => Object.fromEntries(entries.filter(([, value]) => Boolean(value))));
  return cachedPngMap;
}
