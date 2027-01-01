export type DivisionRule =
  | 'std_6_8_9_12'
  | 'lensation_6_10_11_12'
  | 'combined'
  | 'gender'
  | 'none';

const STD_DIVISION_IDS = new Set([
  'pin-point-on-map',
  'survival-saga',
  'glyph-matrix',
  'obstacle-ground',
  'tetris',
  'pacman',
]);

const STD_DIVISION_TITLES = new Set([
  'pin point on map',
  'pinpoint on map',
  'survival saga',
  'glyph matrix',
  'obstacle ground',
  'tetris',
  'pacman',
]);

export function getSegmentDivisionRule(segmentId: string, segmentTitle = ''): DivisionRule {
  const id = (segmentId || '').trim().toLowerCase();
  const title = (segmentTitle || '').trim().toLowerCase();

  if (id === 'lensation' || title === 'lensation') return 'lensation_6_10_11_12';
  if (id === 'bingo' || title === 'bingo') return 'combined';
  if (id === 'tic-tac-toe' || title === 'tic tac toe' || title === 'tic-tac-toe') return 'gender';
  if (STD_DIVISION_IDS.has(id) || STD_DIVISION_TITLES.has(title)) return 'std_6_8_9_12';
  return 'none';
}

export function parseClassGrade(raw: string): number | null {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return null;

  if (/\bhsc\b/.test(s)) return 12;
  if (/\bssc\b/.test(s)) return 10;

  const numMatch = s.match(/\b(1[0-2]|[6-9])\b/);
  if (numMatch && numMatch[1]) {
    return Number(numMatch[1]);
  }

  if (/\b(?:class\s*)?xii\b/.test(s) || /\btwelve\b|\btwelfth\b/.test(s)) return 12;
  if (/\b(?:class\s*)?xi\b/.test(s) || /\beleven\b|\beleventh\b/.test(s)) return 11;
  if (/\b(?:class\s*)?x\b/.test(s) || /\bten\b|\btenth\b/.test(s)) return 10;
  if (/\b(?:class\s*)?ix\b/.test(s) || /\bnine\b|\bninth\b/.test(s)) return 9;
  if (/\b(?:class\s*)?viii\b/.test(s) || /\beight\b|\beighth\b/.test(s)) return 8;
  if (/\b(?:class\s*)?vii\b/.test(s) || /\bseven\b|\bseventh\b/.test(s)) return 7;
  if (/\b(?:class\s*)?vi\b/.test(s) || /\bsix\b|\bsixth\b/.test(s)) return 6;

  return null;
}

export function resolveAuthoritativeDivision(input: {
  segmentId: string;
  segmentTitle: string;
  classBatch: string;
  subCategory?: string;
  gender?: string;
}): string {
  const rule = getSegmentDivisionRule(input.segmentId, input.segmentTitle);
  if (rule === 'none') return '';
  if (rule === 'combined') return 'Combined (Junior + Senior)';

  if (rule === 'gender') {
    const g = (input.gender || '').trim().toLowerCase();
    if (g.startsWith('boy') || g === 'male') return 'Boys (Classes 6–12)';
    if (g.startsWith('girl') || g === 'female') return 'Girls (Classes 6–12)';
    throw new Error('Please select Boys or Girls category for Tic Tac Toe.');
  }

  const grade = parseClassGrade(input.classBatch);
  if (rule === 'std_6_8_9_12') {
    if (grade === null) {
      throw new Error('Please select a valid Class (6–12) or HSC/SSC batch so your division can be assigned automatically.');
    }
    return grade <= 8 ? 'Junior Division (Class 6–8)' : 'Senior Division (Class 9–12)';
  }

  if (rule === 'lensation_6_10_11_12') {
    if (grade === null) {
      throw new Error('Please select a valid Class (6–12) or HSC-25+ batch for Lensation.');
    }
    const base = grade <= 10 ? 'Junior Division (Class 6–10)' : 'Senior Division (Class 11–12)';
    const sub = (input.subCategory || '').trim().toLowerCase();
    let subLabel = '';
    if (sub === 'a' || sub.includes('camera') || sub.includes('dslr') || sub.includes('digital')) {
      subLabel = 'A. Digital Camera Photography';
    } else if (sub === 'b' || sub.includes('mobile') || sub.includes('phone')) {
      subLabel = 'B. Mobile Photography';
    } else {
      throw new Error('Please choose Digital Camera (A) or Mobile Photography (B) for Lensation.');
    }
    return `${base} — ${subLabel}`;
  }

  return '';
}
