import type {
  AdmissionTypeFilter,
  ExamRecord,
  ExamSectionFilter,
  RequirementGroupDetail,
  SystemStatus,
} from '../types';

export const TZ = 'Asia/Dhaka';
export const CLOSE_GAP_DAYS = 3;

export const EXAM_CATEGORIES = [
  'all',
  'Engineering',
  'Science',
  'Business',
  'Arts & Humanities',
  'Social Science',
  'Law',
  'Fine Arts',
  'Architecture',
  'Medical & Health',
  'Other',
] as const;

export type ExamCategoryFilter = (typeof EXAM_CATEGORIES)[number];

export function isMedicalRecord(e: Partial<ExamRecord> | null | undefined): boolean {
  if (!e) return false;
  return Boolean(
    /medical college|medical college and hospital|medical college & hospital|medical admission|mbbs admission|mbbs\/bds admission|dgme/i.test(
      `${e.universityName || ''} ${e.unit || ''}`
    ) || e.medicalCentral
  );
}

export function isCourtSuspendedRecord(
  e: Partial<ExamRecord> | null | undefined,
  systemStatus: SystemStatus | undefined
): boolean {
  const s = systemStatus?.courtAdmissionSuspension;
  if (!s || !s.active || !e || !e.examDate || e.examDate === 'Not published yet' || e.examDate === 'Better check Yourself') {
    return false;
  }
  const publicRecord = String(e.admissionType || '').includes('Public');
  const medicalRecord = isMedicalRecord(e);
  if (!(publicRecord || medicalRecord)) return false;
  const range = String(e.examDate).match(/^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?$/i);
  if (!range) return false;
  const start = range[1];
  const end = range[2] || start;
  return (
    start <= String(s.through || '0000-00-00') &&
    end >= String(s.effectiveFrom || '9999-99-99')
  );
}

export function normalizeExams(
  rawExams: ExamRecord[],
  systemStatus: SystemStatus | undefined
): ExamRecord[] {
  return rawExams
    .filter((e) => Boolean(e && e.id && e.universityName && e.universityShortName && e.unit && e.admissionType && e.officialUrl))
    .map((e) => {
      if (!isCourtSuspendedRecord(e, systemStatus)) return e;
      const s = systemStatus?.courtAdmissionSuspension;
      return {
        ...e,
        scheduledExamDate: e.examDate,
        scheduledExamTime: e.examTime,
        scheduledExamLocation: e.examLocation,
        examDate: null,
        examTime: 'Not published yet',
        examLocation: 'Not published yet',
        courtSuspended: true,
        courtStatusLabel: s?.shortLabel || 'Admission test suspended — court order',
        status: s?.label || 'Admission test suspended — court order',
      };
    });
}

export function todayBD(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function parseDateUTC(s: string | null | undefined): Date | null {
  if (!s || s === 'Not published yet' || s === 'Better check Yourself') return null;
  const match = String(s).match(/^(\d{4}-\d{2}-\d{2})(?:\s+to\s+\d{4}-\d{2}-\d{2})?$/i);
  if (!match) return null;
  const [year, month, day] = match[1].split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return dt;
}

export function daysBetween(fromStr: string | null | undefined, toStr: string | null | undefined): number | null {
  const d1 = parseDateUTC(fromStr);
  const d2 = parseDateUTC(toStr);
  if (!d1 || !d2) return null;
  return Math.round((d2.getTime() - d1.getTime()) / 86400000);
}

export function formatExamDate(s: string | null | undefined): string {
  if (!s || s === 'Not published yet') return 'Not published yet';
  const formatOne = (value: string) => {
    const d = parseDateUTC(value);
    if (!d) return value;
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  };
  const range = String(s).match(/^(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})$/i);
  if (range) return `${formatOne(range[1])} – ${formatOne(range[2])}`;
  return formatOne(String(s));
}

export interface CountdownStatus {
  s: 'unk' | 'fin' | 'tod' | 'tom' | 'up';
  l: string;
  d: number | null;
}

export function getCountdownStatus(
  examDate: string | null | undefined,
  todayStr: string = todayBD(),
  language: 'en' | 'bn' = 'en'
): CountdownStatus {
  const isBn = language === 'bn';
  if (!examDate || examDate === 'Not published yet' || examDate === 'Better check Yourself') {
    return { s: 'unk', l: isBn ? 'এখনো প্রকাশিত হয়নি' : 'Not published yet', d: null };
  }
  const days = daysBetween(todayStr, examDate);
  if (days === null) {
    return { s: 'unk', l: isBn ? 'এখনো প্রকাশিত হয়নি' : 'Not published yet', d: null };
  }
  const range = String(examDate).match(/^\d{4}-\d{2}-\d{2}\s+to\s+(\d{4}-\d{2}-\d{2})$/i);
  const endDays = range ? daysBetween(todayStr, range[1]) : days;
  if (endDays !== null && endDays < 0) {
    return { s: 'fin', l: isBn ? 'পরীক্ষা শেষ হয়েছে' : 'Exam finished', d: endDays };
  }
  if (days < 0 && endDays !== null && endDays >= 0) {
    return { s: 'tod', l: isBn ? 'পরীক্ষা চলছে' : 'Exam in progress', d: 0 };
  }
  if (days === 0) return { s: 'tod', l: isBn ? 'আজ' : 'Today', d: 0 };
  if (days === 1) return { s: 'tom', l: isBn ? 'আগামীকাল' : 'Tomorrow', d: 1 };
  return { s: 'up', l: isBn ? `${days} দিন বাকি` : `${days} days left`, d: days };
}

export interface ApplicationStatus {
  closed: boolean;
  label: string;
  tone: 'closed' | 'ongoing' | 'unknown';
}

function isKnownDateValue(value: string | null | undefined): boolean {
  return Boolean(
    value &&
      value !== 'Not published yet' &&
      value !== 'Better check Yourself' &&
      parseDateUTC(value) !== null
  );
}

export function getApplicationStatus(
  e: Partial<ExamRecord> | null | undefined,
  todayStr: string = todayBD(),
  language: 'en' | 'bn' = 'en'
): ApplicationStatus {
  const isBn = language === 'bn';
  const dl = e?.applicationDeadline;
  const open = e?.applicationOpenDate;

  if (isKnownDateValue(dl)) {
    const range = String(dl).match(/^\d{4}-\d{2}-\d{2}\s+to\s+(\d{4}-\d{2}-\d{2})$/i);
    const endDays = range ? daysBetween(todayStr, range[1]) : daysBetween(todayStr, dl);
    if (endDays !== null) {
      if (endDays < 0) {
        return { closed: true, label: isBn ? 'আবেদন শেষ' : 'Application closed', tone: 'closed' };
      }
      if (isKnownDateValue(open)) {
        const openDays = daysBetween(todayStr, open);
        if (openDays !== null && openDays > 0) {
          return {
            closed: false,
            label: isBn ? 'আবেদন শীঘ্রই শুরু' : 'Application opens soon',
            tone: 'unknown',
          };
        }
      }
      return { closed: false, label: isBn ? 'আবেদন চলছে' : 'Application ongoing', tone: 'ongoing' };
    }
  }

  if (isKnownDateValue(open)) {
    const openDays = daysBetween(todayStr, open);
    if (openDays !== null && openDays > 0) {
      return {
        closed: false,
        label: isBn ? 'আবেদন শীঘ্রই শুরু' : 'Application opens soon',
        tone: 'unknown',
      };
    }
  }

  return {
    closed: false,
    label: isBn ? 'আবেদনের শেষ তারিখ যাচাইকৃত নয়' : 'Deadline not verified',
    tone: 'unknown',
  };
}

export function examMoment(e: Partial<ExamRecord> | null | undefined): Date | null {
  if (!e || !e.examDate || e.examDate === 'Not published yet' || e.examDate === 'Better check Yourself') {
    return null;
  }
  const m = String(e.examDate).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const t = String(e.examTime || '').trim();
  if (!t || t === 'Not published yet' || t === 'Better check Yourself') return null;
  const tm = t.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!tm) return null;
  let hh = Number(tm[1]);
  const mm = Number(tm[2]);
  const ap = (tm[3] || '').toUpperCase();
  if (ap === 'PM' && hh < 12) hh += 12;
  if (ap === 'AM' && hh === 12) hh = 0;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh - 6, mm, 0));
}

export interface LiveCountdown {
  state: 'active' | 'done' | 'unknown';
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  text: string;
}

function pad2(n: number): string {
  return String(Math.max(0, n)).padStart(2, '0');
}

export interface ScheduleStatusInfo {
  kind: 'confirmed' | 'tentative' | 'postponed' | 'rescheduled' | 'cancelled' | 'unknown';
  isRange: boolean;
  suppressCountdown: boolean;
  badgeLabel: string | null;
  summaryText: string;
  tone: 'good' | 'warn' | 'danger' | 'muted';
}

export function getScheduleStatusInfo(
  e: Partial<ExamRecord> | null | undefined,
  language: 'en' | 'bn' = 'en'
): ScheduleStatusInfo {
  const isBn = language === 'bn';
  const rawDate = String(e?.examDate || '');
  const isRange =
    Boolean(/^\d{4}-\d{2}-\d{2}\s+to\s+\d{4}-\d{2}-\d{2}$/i.test(rawDate)) ||
    e?.examDateType === 'range';

  if (e?.courtSuspended) {
    return {
      kind: 'postponed',
      isRange,
      suppressCountdown: true,
      badgeLabel: isBn ? 'স্থগিত' : 'Suspended',
      summaryText: e.courtStatusLabel || (isBn ? 'আদালতের আদেশে স্থগিত' : 'Suspended by court order'),
      tone: 'warn',
    };
  }

  const st = e?.examDateStatus;
  if (st === 'cancelled') {
    return {
      kind: 'cancelled',
      isRange,
      suppressCountdown: true,
      badgeLabel: isBn ? 'বাতিল' : 'Cancelled',
      summaryText: isBn ? 'পরীক্ষা বাতিল করা হয়েছে' : 'Exam cancelled — check official notice',
      tone: 'danger',
    };
  }
  if (st === 'postponed') {
    return {
      kind: 'postponed',
      isRange,
      suppressCountdown: true,
      badgeLabel: isBn ? 'স্থগিত' : 'Postponed',
      summaryText: isBn ? 'পরীক্ষা স্থগিত — নতুন তারিখ আসন্ন' : 'Exam postponed — new schedule pending',
      tone: 'warn',
    };
  }
  if (st === 'tentative' || e?.examDateType === 'preliminary' || (isRange && !examMoment(e) && st !== 'confirmed')) {
    return {
      kind: 'tentative',
      isRange,
      suppressCountdown: true,
      badgeLabel: isBn
        ? e?.examDateType === 'preliminary'
          ? 'প্রাথমিক'
          : 'সম্ভাব্য'
        : e?.examDateType === 'preliminary'
          ? 'Preliminary'
          : 'Tentative',
      summaryText: isRange
        ? isBn
          ? 'সম্ভাব্য সময়সীমা · চূড়ান্ত তারিখ বাকি'
          : 'Tentative window · final unit date pending'
        : isBn
          ? 'সম্ভাব্য তারিখ · চূড়ান্ত ঘোষণা বাকি'
          : 'Tentative schedule · final confirmation pending',
      tone: 'warn',
    };
  }
  if (st === 'rescheduled') {
    return {
      kind: 'rescheduled',
      isRange,
      suppressCountdown: false,
      badgeLabel: isBn ? 'পুনঃনির্ধারিত' : 'Rescheduled',
      summaryText: isBn ? 'পুনঃনির্ধারিত তারিখ' : 'Rescheduled exam date',
      tone: 'warn',
    };
  }
  if (!rawDate || rawDate === 'Not published yet' || rawDate === 'Better check Yourself') {
    return {
      kind: 'unknown',
      isRange: false,
      suppressCountdown: true,
      badgeLabel: null,
      summaryText: isBn ? 'এখনো প্রকাশিত হয়নি' : 'Not published yet',
      tone: 'muted',
    };
  }
  return {
    kind: 'confirmed',
    isRange,
    suppressCountdown: false,
    badgeLabel: e?.examDateType === 'final' ? (isBn ? 'চূড়ান্ত' : 'Final') : null,
    summaryText: isBn ? 'নিশ্চিত সময়সূচি' : 'Confirmed schedule',
    tone: 'good',
  };
}

export function getLiveCountdown(e: Partial<ExamRecord> | null | undefined, nowMs: number): LiveCountdown {
  if (e?.courtSuspended) {
    return {
      state: 'unknown',
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      text: e.courtStatusLabel || 'Admission test suspended — court order',
    };
  }
  if (!e || !e.examDate || e.examDate === 'Not published yet' || e.examDate === 'Better check Yourself') {
    return { state: 'unknown', days: 0, hours: 0, minutes: 0, seconds: 0, text: 'Not published yet' };
  }
  const sched = getScheduleStatusInfo(e, 'en');
  if (sched.kind === 'cancelled' || sched.kind === 'postponed') {
    return { state: 'unknown', days: 0, hours: 0, minutes: 0, seconds: 0, text: sched.summaryText };
  }
  if (sched.kind === 'tentative') {
    const dayStatus = getCountdownStatus(e.examDate, todayBD(new Date(nowMs)));
    if (dayStatus.s === 'fin') {
      return { state: 'done', days: 0, hours: 0, minutes: 0, seconds: 0, text: 'Exam finished' };
    }
    return {
      state: 'unknown',
      days: dayStatus.d ?? 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      text: sched.summaryText,
    };
  }
  const moment = examMoment(e);
  if (!moment) {
    // Check date-only status so finished exams with missing time still read cleanly
    const dayStatus = getCountdownStatus(e.examDate, todayBD(new Date(nowMs)));
    if (dayStatus.s === 'fin') {
      return { state: 'done', days: 0, hours: 0, minutes: 0, seconds: 0, text: 'Exam finished' };
    }
    return {
      state: 'unknown',
      days: dayStatus.d ?? 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      text: dayStatus.d !== null ? `${dayStatus.l} · time TBA` : 'Exam date confirmed · time TBA',
    };
  }
  const ms = moment.getTime() - nowMs;
  if (ms <= 0) {
    const today = todayBD(new Date(nowMs));
    const range = String(e.examDate || '').match(/^(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})$/i);
    if (range && today >= range[1] && today <= range[2]) {
      return { state: 'active', days: 0, hours: 0, minutes: 0, seconds: 0, text: 'Exam in progress' };
    }
    return { state: 'done', days: 0, hours: 0, minutes: 0, seconds: 0, text: 'Exam finished' };
  }
  let sec = Math.floor(ms / 1000);
  const days = Math.floor(sec / 86400);
  sec %= 86400;
  const hours = Math.floor(sec / 3600);
  sec %= 3600;
  const minutes = Math.floor(sec / 60);
  const seconds = sec % 60;
  return {
    state: 'active',
    days,
    hours,
    minutes,
    seconds,
    text: `${days}d ${pad2(hours)}h ${pad2(minutes)}m ${pad2(seconds)}s`,
  };
}

export function fieldValue(
  e: Partial<ExamRecord> | null | undefined,
  field: 'examDate' | 'examTime' | 'examLocation' | 'applicationDeadline' | 'admitCardDate'
): string {
  const v = e?.[field];
  if (e?.courtSuspended && field === 'examDate') {
    return e.courtStatusLabel || 'Admission test suspended — court order';
  }
  if (
    e?.status === 'Better check Yourself' &&
    (field === 'examDate' || field === 'examTime' || field === 'examLocation') &&
    (!v || v === 'Not published yet')
  ) {
    return 'Better check Yourself';
  }
  if (field === 'examDate' || field === 'applicationDeadline' || field === 'admitCardDate') {
    return formatExamDate(v);
  }
  return v || 'Not published yet';
}

export function matchExamQuery(e: ExamRecord, q: string): boolean {
  if (!q || !q.trim()) return true;
  const terms = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const name = (e.universityName || '').toLowerCase();
  const short = (e.universityShortName || '').toLowerCase();
  const unit = (e.unit || '').toLowerCase();
  const date = (e.examDate || e.scheduledExamDate || '').toLowerCase();
  const time = (e.examTime || '').toLowerCase();
  let datePretty = '';
  if (e.examDate && e.examDate !== 'Not published yet' && e.examDate !== 'Better check Yourself') {
    try {
      datePretty = new Date(`${e.examDate}T00:00:00Z`)
        .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
        .toLowerCase();
    } catch {
      datePretty = '';
    }
  }
  const hasWord = (text: string, w: string) => {
    if (!text) return false;
    if (w.length <= 2) return short === w || name.split(/[\s\-/()]+/).includes(w);
    return text.includes(w);
  };
  return terms.every(
    (w) =>
      short === w ||
      hasWord(name, w) ||
      hasWord(unit, w) ||
      hasWord(date, w) ||
      hasWord(datePretty, w) ||
      hasWord(time, w)
  );
}

export function recordCategory(e: ExamRecord): Exclude<ExamCategoryFilter, 'all'> {
  const t = `${e.unit || ''} ${e.universityName || ''} ${e.universityShortName || ''}`.toLowerCase();
  if (/fine arts|fine-art|charukala|চারুকলা|b1.*fine|b1 unit/.test(t)) return 'Fine Arts';
  if (/architecture|archi/.test(t)) return 'Architecture';
  if (/pharmacy|medicine|medical|dental|dgme|health|mbbs|bds/.test(t)) return 'Medical & Health';
  if (/law|ll\.b|llb/.test(t)) return 'Law';
  if (/business|bba|fbs|fms|management|commerce|accounting|finance|marketing/.test(t)) return 'Business';
  if (/social science|fsss|social sciences|sociology|political science|public administration|economics/.test(t)) {
    return 'Social Science';
  }
  if (/arts|humanities|fass|english|bangla|literature|language|journalism|media/.test(t)) {
    return 'Arts & Humanities';
  }
  if (
    /engineering|engineer|cse|computer science|eee|ece|civil|mechanical|mechatronics|iut|mist|buet|cuet|kuet|ruet|aust|rajshahi university of engineering|chittagong university of engineering|khulna university of engineering/.test(
      t
    )
  ) {
    return 'Engineering';
  }
  if (/du\s*-\s*science|science unit.*a unit|a unit.*science/.test(t)) return 'Engineering';
  if (/science|fst|science and technology|physics|chemistry|mathematics|biology/.test(t)) return 'Science';
  return 'Other';
}

export function categoryMatches(e: ExamRecord, category: string): boolean {
  if (!category || category === 'all') return true;
  const n = String(e.universityName || '').toLowerCase();
  const u = String(e.unit || '').toLowerCase();
  const engineering =
    /bangladesh university of engineering and technology|chittagong university of engineering and technology|rajshahi university of engineering and technology|khulna university of engineering and technology|\bbuet\b|\bcuet\b|\bruet\b|\bkuet\b/.test(
      n
    );
  const medical = isMedicalRecord(e);
  if (category === 'Engineering') return engineering;
  if (category === 'Science') return !engineering && !medical;
  if (category === 'Business') {
    return /business studies|business administration|management|commerce|bba|fbs|faculty of business|e unit|c unit.*business|d unit.*management/.test(
      u
    );
  }
  if (category === 'Arts & Humanities') return /arts|humanities|fass|fine arts/.test(u);
  if (category === 'Social Science') return /social science|social sciences|fsss|fss|security and strategic/.test(u);
  if (category === 'Law') return /law|ll\.b|llb/.test(u);
  if (category === 'Fine Arts') return /fine arts|fine-art|charukala|চারুকলা|b1.*fine|b2.*fine|c1.*fine/.test(u);
  if (category === 'Architecture') return /architecture|archi/.test(u);
  if (category === 'Medical & Health') return medical;
  return recordCategory(e) === category;
}

export function compareExamRecords(a: ExamRecord, b: ExamRecord): number {
  const ad = String(a.examDate || '');
  const bd = String(b.examDate || '');
  const av = Boolean(ad && ad !== 'Not published yet' && ad !== 'Better check Yourself');
  const bv = Boolean(bd && bd !== 'Not published yet' && bd !== 'Better check Yourself');
  if (av !== bv) return av ? -1 : 1;
  if (av && ad !== bd) return ad.localeCompare(bd);
  const am = examMoment(a);
  const bm = examMoment(b);
  const at = am ? am.getTime() : null;
  const bt = bm ? bm.getTime() : null;
  if (at !== null || bt !== null) {
    if (at === null) return 1;
    if (bt === null) return -1;
    if (at !== bt) return at - bt;
  }
  return String(a.universityName || '').localeCompare(String(b.universityName || ''), undefined, {
    sensitivity: 'base',
  });
}

export interface FilterExamsParams {
  query?: string;
  section?: ExamSectionFilter;
  typeFilter?: AdmissionTypeFilter;
  categoryFilter?: string;
  todayStr?: string;
}

export function filterExams(exams: ExamRecord[], params: FilterExamsParams): ExamRecord[] {
  const {
    query = '',
    section = 'all',
    typeFilter = 'all',
    categoryFilter = 'all',
    todayStr = todayBD(),
  } = params;

  return exams.filter((e) => {
    const isMed = isMedicalRecord(e);
    if (categoryFilter !== 'Medical & Health' && isMed && !e.medicalCentral) return false;
    if (typeFilter !== 'all') {
      if (e.medicalCentral) {
        if (typeFilter !== 'Public') return false;
      } else if (!String(e.admissionType || '').includes(typeFilter)) {
        return false;
      }
    }
    if (!categoryMatches(e, categoryFilter)) return false;
    if (!matchExamQuery(e, query)) return false;

    const status = getCountdownStatus(e.examDate, todayStr).s;
    if (section === 'upcoming') {
      return status === 'up' || status === 'tod' || status === 'tom' || status === 'unk';
    }
    if (section === 'finished') {
      return status === 'fin';
    }
    return true;
  });
}

export function findNearestUpcomingExam(
  exams: ExamRecord[],
  nowMs: number = Date.now()
): ExamRecord | null {
  const todayStr = todayBD(new Date(nowMs));
  const candidates = exams
    .filter((e) => {
      if (e.courtSuspended || e.examDateStatus === 'cancelled' || e.examDateStatus === 'postponed') {
        return false;
      }
      const moment = examMoment(e);
      if (moment && e.examDateStatus !== 'tentative') return moment.getTime() > nowMs;
      const cd = getCountdownStatus(e.examDate, todayStr);
      return cd.s === 'up' || cd.s === 'tod' || cd.s === 'tom';
    })
    .sort(compareExamRecords);
  return candidates[0] || null;
}

export function computeGapWarnings(exams: ExamRecord[]): Map<string, string> {
  const chrono = exams
    .filter((e) => e.examDate && e.examDate !== 'Not published yet' && e.examDate !== 'Better check Yourself')
    .slice()
    .sort(compareExamRecords);
  const gapMap = new Map<string, string>();
  for (let i = 1; i < chrono.length; i++) {
    const gap = daysBetween(chrono[i - 1].examDate, chrono[i].examDate);
    if (gap !== null && gap >= 0 && gap <= CLOSE_GAP_DAYS) {
      const txt =
        gap === 0
          ? 'Only 0 days between these exams'
          : gap === 1
            ? 'Only 1 day between these exams'
            : `Only ${gap} days between these exams`;
      gapMap.set(chrono[i].id, txt);
    }
  }
  return gapMap;
}

export function nextExamForUniversity(exams: ExamRecord[], universityName: string, nowMs: number = Date.now()): ExamRecord | null {
  const matching = exams.filter((e) => e.universityName === universityName);
  const futureTimed = matching
    .filter((e) => {
      const m = examMoment(e);
      return m !== null && m.getTime() > nowMs;
    })
    .sort((a, b) => (examMoment(a)?.getTime() ?? 0) - (examMoment(b)?.getTime() ?? 0));
  if (futureTimed[0]) return futureTimed[0];

  const dated = matching
    .filter((e) => e.examDate && e.examDate !== 'Not published yet' && e.examDate !== 'Better check Yourself')
    .sort(compareExamRecords);
  return dated[0] || matching[0] || null;
}

export function requirementNeedsOfficialCheck(
  e: ExamRecord | null | undefined,
  raw: RequirementGroupDetail | string | undefined
): boolean {
  if (!e) return true;
  if (e.requirementsStatus === 'check_official' || e.requirementsStatus === 'not_published') return true;
  if (typeof raw === 'object' && raw !== null) {
    if (raw.status === 'not_published' || raw.status === 'check_official') return true;
    if (raw.eligible === null && !(raw.text || '').trim()) return true;
  }
  const text = typeof raw === 'string' ? raw : raw?.text || '';
  if (!text.trim()) return true;
  const normalized = text.toLowerCase();
  const bad = [
    'skins settings',
    'general settings',
    'playlist_play',
    'assignment সাধারণ',
    'central admission office',
    'official web site - just admission',
    'skip to content',
    'contact_phone',
    '4360 ঠিকানাঃ',
    'foreign students',
    'international students',
    'report panel',
    'notifications auto updates',
    'graduate admission requirements',
    'graduate program requirements',
    'postgraduate',
    'post graduate',
    'm.pharm',
    'm. pharm',
    'm.ed',
    'm. ed',
    'm.sc',
    'm. sc',
    'm.engg',
    'm.arch',
    'mss in ',
    'mba in ',
    'phd',
    'tender',
    'procurement',
    'project proposal',
    'photo/selfie instructions',
    'payment instructions',
    'helpline faq',
    '<![cdata[',
    '<!--',
  ];
  if (bad.some((x) => normalized.includes(x))) return true;
  if (text.length > 1400) return true;
  const unit = String(e.unit || '').toLowerCase();
  const unitMatch = normalized.match(/\b([a-e])\s+unit\b/i);
  if (unitMatch && !unit.includes(`${unitMatch[1]} unit`)) return true;
  return false;
}
