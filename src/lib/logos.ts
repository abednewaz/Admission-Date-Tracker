import type { ExamRecord } from '../types';

const AVAILABLE_LOGO_FILES = new Set([
  'AAUB.png',
  'AIUB.webp',
  'Ahsanullah_University_of_Science_and_Technology.webp',
  'BMU.png',
  'BRAC.webp',
  'BUET.webp',
  'BUP.webp',
  'BUTEX.svg',
  'CUET.webp',
  'Comilla_University.png',
  'DGME.png',
  'DU.webp',
  'EWU.webp',
  'GST_Guccho_Universities_Integrated_Admission_Test.webp',
  'GUB.webp',
  'HSTU.png',
  'IIUC.webp',
  'Independent_University_Bangladesh.webp',
  'Islamic_University_of_Technology.webp',
  'JU.png',
  'Jagannath_University.webp',
  'KU.webp',
  'KUET.webp',
  'MIST.webp',
  'RU.webp',
  'RUET.webp',
  'SUST.png',
  'UIU.webp',
  'University_of_Chittagong.webp',
  'University_of_Liberal_Arts_Bangladesh.webp',
  'nsu.webp',
]);

const CLEAR_LOGOS: Record<string, string> = {
  'american international university-bangladesh': 'AIUB.webp',
  'brac university': 'BRAC.webp',
  'north south university': 'nsu.webp',
  'university of liberal arts bangladesh': 'University_of_Liberal_Arts_Bangladesh.webp',
  'united international university': 'UIU.webp',
  'east west university': 'EWU.webp',
  'bangladesh university of professionals': 'BUP.webp',
  'khulna university of engineering & technology': 'KUET.webp',
  'khulna university': 'KU.webp',
  'rajshahi university': 'RU.webp',
  'rajshahi university of engineering & technology': 'RUET.webp',
  'university of chittagong': 'University_of_Chittagong.webp',
  'chittagong university of engineering & technology': 'CUET.webp',
  'bangladesh university of engineering and technology': 'BUET.webp',
  'ahsanullah university of science and technology': 'Ahsanullah_University_of_Science_and_Technology.webp',
  'green university of bangladesh': 'GUB.webp',
  'independent university, bangladesh': 'Independent_University_Bangladesh.webp',
  'military institute of science and technology': 'MIST.webp',
  'islamic university of technology': 'Islamic_University_of_Technology.webp',
  'jagannath university': 'Jagannath_University.webp',
  'shahjalal university of science & technology': 'SUST.png',
  'university of dhaka': 'DU.webp',
  'university of rajshahi': 'RU.webp',
  'gst cluster': 'GST_Guccho_Universities_Integrated_Admission_Test.webp',
  'international islamic university chittagong': 'IIUC.webp',
  'comilla university': 'Comilla_University.png',
  'bangladesh university of textiles': 'BUTEX.svg',
  'hajee mohammad danesh science and technology university': 'HSTU.png',
  'aviation and aerospace university, bangladesh': 'AAUB.png',
  'bangladesh maritime university': 'BMU.png',
  'jahangirnagar university': 'JU.png',
  'medical admission': 'DGME.png',
};

export function resolveUniversityLogo(e: Partial<ExamRecord> | { universityName?: string; officialUrl?: string }): string | null {
  const n = String(e.universityName || '').toLowerCase().trim();
  let file = '';

  if (/^du\s*-/.test(n)) file = CLEAR_LOGOS['university of dhaka'];
  else if (/^ru\s*-/.test(n)) file = CLEAR_LOGOS['university of rajshahi'];
  else if (/^cu\s*-/.test(n)) file = CLEAR_LOGOS['university of chittagong'];
  else if (/^jnu\s*-/.test(n)) file = CLEAR_LOGOS['jagannath university'];
  else if (/^kuet\b/.test(n)) file = CLEAR_LOGOS['khulna university of engineering & technology'];
  else if (/^buet\b/.test(n)) file = CLEAR_LOGOS['bangladesh university of engineering and technology'];
  else if (/^ruet\b/.test(n)) file = CLEAR_LOGOS['rajshahi university of engineering & technology'];
  else if (/^cuet\b/.test(n)) file = CLEAR_LOGOS['chittagong university of engineering & technology'];
  else if (/^mist\b/.test(n)) file = CLEAR_LOGOS['military institute of science and technology'];
  else if (/^iut\b/.test(n)) file = CLEAR_LOGOS['islamic university of technology'];
  else if (/jahangirnagar|\biba-ju\b/.test(n)) file = CLEAR_LOGOS['jahangirnagar university'];
  else if (/medical admission|\bdgme\b|mbbs|dental/.test(n)) file = CLEAR_LOGOS['medical admission'];
  else if (/\biiuc\b|international islamic university chittagong/.test(n)) file = CLEAR_LOGOS['international islamic university chittagong'];
  else if (/comilla university|\bcou\b/.test(n)) file = CLEAR_LOGOS['comilla university'];
  else if (/bangladesh university of textiles|\bbutex\b/.test(n)) file = CLEAR_LOGOS['bangladesh university of textiles'];
  else if (/hajee mohammad danesh|\bhstu\b/.test(n)) file = CLEAR_LOGOS['hajee mohammad danesh science and technology university'];
  else if (/aviation and aerospace|\baaub\b/.test(n)) file = CLEAR_LOGOS['aviation and aerospace university, bangladesh'];
  else if (/maritime university|\bbmu\b/.test(n)) file = CLEAR_LOGOS['bangladesh maritime university'];
  else {
    const base = n.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (CLEAR_LOGOS[base]) {
      file = CLEAR_LOGOS[base];
    } else {
      for (const [k, v] of Object.entries(CLEAR_LOGOS)) {
        if (base.includes(k) || k.includes(base)) {
          file = v;
          break;
        }
      }
    }
  }

  if (file && AVAILABLE_LOGO_FILES.has(file)) {
    return `/logos/${file}`;
  }
  return null;
}

export function getInitials(name: string, shortName?: string): string {
  if (shortName && shortName.trim().length <= 5) {
    return shortName.trim().toUpperCase();
  }
  const words = name
    .replace(/\([^)]*\)/g, '')
    .split(/[\s\-&]+/)
    .filter((w) => w.length > 0 && !['of', 'and', 'the', 'for', 'in'].includes(w.toLowerCase()));
  return words
    .slice(0, 3)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'U';
}
