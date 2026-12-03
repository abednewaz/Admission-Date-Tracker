export interface BoardCurve {
  name: string;
  top: number;
  n: number;
  pts?: [number, number][];
}

export const PCM_BOARDS: BoardCurve[] = [
  {
    name: 'Dhaka',
    top: 589,
    n: 7214,
    pts: [
      [589, 1],
      [557, 1000],
      [546, 2000],
      [537, 3000],
      [530, 4000],
      [523, 5000],
      [517, 6000],
      [511, 7000],
      [510, 7214],
    ],
  },
  {
    name: 'Rajshahi',
    top: 591,
    n: 1591,
    pts: [
      [591, 1],
      [546, 500],
      [528, 1000],
      [510, 1591],
    ],
  },
  { name: 'Comilla', top: 585, n: 432 },
  { name: 'Jessore', top: 593, n: 925 },
  { name: 'Chittagong', top: 585, n: 1096 },
  { name: 'Barisal', top: 583, n: 166 },
  { name: 'Sylhet', top: 576, n: 396 },
  { name: 'Dinajpur', top: 585, n: 872 },
  { name: 'Mymensingh', top: 586, n: 739 },
  { name: 'Madrasah', top: 587, n: 570 },
];

export const PCM_FLOOR = 510;
export const PCM_CAP = 10000;

const SHAPE: [number, number][] = (() => {
  const dhaka = PCM_BOARDS[0];
  const pts = dhaka.pts || [];
  return pts
    .map(([m, rank]): [number, number] => [
      (m - PCM_FLOOR) / (dhaka.top - PCM_FLOOR),
      (rank - 1) / (dhaka.n - 1),
    ])
    .sort((a, b) => a[0] - b[0]);
})();

function shapeF(t: number): number {
  if (t <= SHAPE[0][0]) return SHAPE[0][1];
  for (let i = 1; i < SHAPE.length; i++) {
    if (t <= SHAPE[i][0]) {
      const a = SHAPE[i - 1];
      const b = SHAPE[i];
      return a[1] + ((t - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    }
  }
  return 0;
}

export function studentsAboveInBoard(board: BoardCurve, mark: number, mode: 'likely' | 'worst'): number {
  if (mark >= board.top) return 0;
  if (mark <= PCM_FLOOR) return board.n - 1;
  if (board.pts) {
    const p = board.pts;
    for (let i = 1; i < p.length; i++) {
      if (mark >= p[i][0]) {
        const r = p[i - 1][1] + ((p[i - 1][0] - mark) / (p[i - 1][0] - p[i][0])) * (p[i][1] - p[i - 1][1]);
        return r - 1;
      }
    }
  }
  const t = (mark - PCM_FLOOR) / (board.top - PCM_FLOOR);
  const f = mode === 'worst' ? 1 - t : shapeF(t);
  return f * (board.n - 1);
}

export function nationalRank(mark: number, mode: 'likely' | 'worst'): number {
  let sum = 0;
  for (const board of PCM_BOARDS) {
    sum += studentsAboveInBoard(board, mark, mode);
  }
  return 1 + sum;
}

export interface PcmEstimateRow {
  name: string;
  above: number;
  rank: number;
}

export interface PcmEstimate {
  likely: number;
  worst: number;
  topPercent: number;
  rows: PcmEstimateRow[];
}

export function estimatePcmRank(mark: number): PcmEstimate {
  const rows = PCM_BOARDS.map((b) => {
    const above = studentsAboveInBoard(b, mark, 'likely');
    return {
      name: b.name,
      above,
      rank: above + 1,
    };
  });
  const likely = nationalRank(mark, 'likely');
  const worst = nationalRank(mark, 'worst');
  const total510 = nationalRank(PCM_FLOOR, 'likely');
  return {
    likely,
    worst,
    topPercent: Math.max(0.01, (likely / total510) * 100),
    rows,
  };
}

export function getPcmCutoffs(): { likely: number | null; worst: number | null } {
  let likely: number | null = null;
  let worst: number | null = null;
  for (let k = PCM_FLOOR; k <= 600; k++) {
    if (likely === null && nationalRank(k, 'likely') <= PCM_CAP) likely = k;
    if (worst === null && nationalRank(k, 'worst') <= PCM_CAP) worst = k;
  }
  return { likely, worst };
}

export interface PcmVerdict {
  tone: 'good' | 'warn' | 'bad';
  label: string;
  text: string;
}

export function getPcmVerdict(
  estimate: { likely: number; worst: number },
  language: 'en' | 'bn' = 'en'
): PcmVerdict {
  const isBn = language === 'bn';
  if (estimate.worst <= PCM_CAP) {
    return {
      tone: 'good',
      label: isBn ? 'নিরাপদ অবস্থান' : 'Safe zone',
      text: isBn
        ? 'সর্বনিম্ন সম্ভাব্য হিসাবেও আপনি শীর্ষ ১০,০০০ তালিকার ভেতরে রয়েছেন।'
        : 'Even in the worst-case model you are inside the top 10,000.',
    };
  }
  if (estimate.likely <= PCM_CAP) {
    return {
      tone: 'warn',
      label: isBn ? 'সম্ভাবনা আছে, তবে ঝুঁকিপূর্ণ' : 'Likely in, but borderline',
      text: isBn
        ? 'সম্ভাব্য হিসাব শীর্ষ ১০,০০০-এর ভেতরে, তবে খারাপ ক্ষেত্রে তালিকা থেকে বাদ পড়তে পারেন।'
        : 'The likely estimate is inside the top 10,000, but the worst case is not.',
    };
  }
  if (estimate.likely <= PCM_CAP * 1.1) {
    return {
      tone: 'warn',
      label: isBn ? 'ঝুঁকিপূর্ণ অবস্থান' : 'At risk',
      text: isBn
        ? 'সম্ভাব্য হিসাবে আপনি শীর্ষ ১০,০০০-এর সামান্য বাইরে রয়েছেন। অফিশিয়াল তালিকা যাচাই করুন।'
        : 'You are slightly outside the top 10,000 in the likely estimate. Check the official list.',
    };
  }
  return {
    tone: 'bad',
    label: isBn ? 'শীর্ষ ১০,০০০-এ থাকার সম্ভাবনা কম' : 'Unlikely for the top 10,000',
    text: isBn
      ? '১০,০০০ শর্টলিস্টের সীমা পূর্ণভাবে কার্যকর হলে এই নম্বরে শর্টলিস্ট হওয়ার সম্ভাবনা কম।'
      : 'This mark is probably outside the 10,000 shortlist if the cap applies in full.',
  };
}

export function roundRank10(x: number): number {
  return Math.max(1, Math.round(x / 10) * 10);
}
