import { describe, expect, it } from 'vitest';
import {
  fieldValue,
  filterExams,
  findNearestUpcomingExam,
  getApplicationStatus,
  getCountdownStatus,
  getLiveCountdown,
  getScheduleStatusInfo,
  isCourtSuspendedRecord,
  normalizeExams,
  formatExamDate,
  parseDateUTC,
  requirementNeedsOfficialCheck,
} from '../admission';
import { estimatePcmRank, getPcmCutoffs, getPcmVerdict, PCM_CAP, PCM_FLOOR } from '../ranking';
import type { ExamRecord, SystemStatus } from '../../types';

const SAMPLE_EXAMS: ExamRecord[] = [
  {
    id: 'ex-upcoming',
    universityName: 'University of Dhaka (DU)',
    universityShortName: 'DU',
    unit: 'A Unit (Science)',
    admissionType: 'Public',
    examDate: '2026-12-20',
    examTime: '11:00 AM',
    applicationDeadline: '2026-12-10',
    officialUrl: 'https://admission.eis.du.ac.bd',
  },
  {
    id: 'ex-finished',
    universityName: 'BRAC University',
    universityShortName: 'BRAC',
    unit: 'Undergraduate Spring',
    admissionType: 'Private',
    examDate: '2026-11-01',
    examTime: '09:30 AM',
    applicationDeadline: '2026-10-20',
    officialUrl: 'https://admissions.bracu.ac.bd',
  },
  {
    id: 'ex-tba',
    universityName: 'GST Cluster',
    universityShortName: 'GST',
    unit: 'A Unit (Science)',
    admissionType: 'Public',
    examDate: 'Not published yet',
    officialUrl: 'https://gstadmission.ac.bd',
  },
];

describe('admission date and filtering utilities', () => {
  it('computes countdown status accurately relative to Dhaka today string', () => {
    expect(getCountdownStatus('2026-12-02', '2026-12-02')).toEqual({ s: 'tod', l: 'Today', d: 0 });
    expect(getCountdownStatus('2026-12-03', '2026-12-02')).toEqual({ s: 'tom', l: 'Tomorrow', d: 1 });
    expect(getCountdownStatus('2026-12-10', '2026-12-02')).toEqual({
      s: 'up',
      l: '8 days left',
      d: 8,
    });
    expect(getCountdownStatus('2026-11-30', '2026-12-02')).toEqual({
      s: 'fin',
      l: 'Exam finished',
      d: -2,
    });
    expect(getCountdownStatus('Not published yet', '2026-12-02')).toEqual({
      s: 'unk',
      l: 'Not published yet',
      d: null,
    });
  });

  it('supports multi-day exam date ranges in parsing, formatting and countdowns', () => {
    const dateRange = '2027-02-05 to 2027-02-07';
    expect(parseDateUTC(dateRange)?.toISOString()).toBe('2027-02-05T00:00:00.000Z');
    expect(formatExamDate(dateRange)).toBe('5 February 2027 – 7 February 2027');
    expect(getCountdownStatus(dateRange, '2027-02-01')).toEqual({
      s: 'up',
      l: '4 days left',
      d: 4,
    });
    expect(getCountdownStatus(dateRange, '2027-02-06')).toEqual({
      s: 'tod',
      l: 'Exam in progress',
      d: 0,
    });
    expect(getCountdownStatus(dateRange, '2027-02-08')).toEqual({
      s: 'fin',
      l: 'Exam finished',
      d: -1,
    });
  });

  it('keeps a timed multi-day exam active after the first day starts', () => {
    const exam: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      examDate: '2027-02-05 to 2027-02-07',
      examTime: '09:00 AM',
    };
    // 10:00 AM Dhaka on the first day, after the 9:00 AM start.
    const afterFirstDayStart = Date.UTC(2027, 1, 5, 4, 0, 0);
    const countdown = getLiveCountdown(exam, afterFirstDayStart);
    expect(countdown.state).toBe('active');
    expect(countdown.text).toBe('Exam in progress');
  });

  it('suppresses misleading single-day countdowns on tentative/range/preliminary/cancelled/postponed schedules (T24)', () => {
    const juTentative: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      id: 'ju-tentative',
      examDate: '2027-01-10 to 2027-01-21',
      examDateStatus: 'tentative',
      examDateType: 'range',
      examTime: '10:00 AM',
    };
    const schedTentative = getScheduleStatusInfo(juTentative, 'en');
    expect(schedTentative.kind).toBe('tentative');
    expect(schedTentative.suppressCountdown).toBe(true);
    const cdTentative = getLiveCountdown(juTentative, Date.UTC(2026, 11, 20, 4, 0, 0));
    expect(cdTentative.state).toBe('unknown');
    expect(cdTentative.text).toContain('Tentative window');

    const prelim: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      id: 'prelim-only',
      examDate: '2027-01-15',
      examDateType: 'preliminary',
      examTime: '10:00 AM',
    };
    expect(getScheduleStatusInfo(prelim, 'en').suppressCountdown).toBe(true);
    expect(getLiveCountdown(prelim, Date.UTC(2026, 11, 20, 4, 0, 0)).state).toBe('unknown');

    const postponed: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      id: 'postponed-ex',
      examDateStatus: 'postponed',
    };
    expect(getScheduleStatusInfo(postponed, 'en').kind).toBe('postponed');
    expect(getLiveCountdown(postponed, Date.UTC(2026, 11, 10, 4, 0, 0)).state).toBe('unknown');

    // findNearestUpcomingExam skips cancelled/postponed/tentative-timed unless confirmed or fallback
    const nearest = findNearestUpcomingExam(
      [postponed, SAMPLE_EXAMS[0]],
      Date.UTC(2026, 11, 15, 4, 0, 0)
    );
    expect(nearest?.id).toBe('ex-upcoming');
  });

  it('flags postgraduate text, not_published groups, and cross-unit copied requirements (T25)', () => {
    const aUnit = { ...SAMPLE_EXAMS[0], unit: 'A Unit (Science)', admitCardDate: '2026-12-15' };
    expect(fieldValue(aUnit, 'admitCardDate')).toBe('15 December 2026');
    expect(requirementNeedsOfficialCheck(aUnit, {
      eligible: true,
      text: 'Graduate Program Requirements — MSc and MBA eligibility.',
    })).toBe(true);
    expect(requirementNeedsOfficialCheck(aUnit, {
      eligible: true,
      text: 'D Unit applicants need a combined GPA of 6.00.',
    })).toBe(true);
    expect(requirementNeedsOfficialCheck(aUnit, {
      eligible: null,
      text: '',
      status: 'not_published',
    })).toBe(true);
    expect(requirementNeedsOfficialCheck(aUnit, {
      eligible: true,
      text: 'Applicants need a combined SSC and HSC GPA of 8.00.',
      status: 'verified',
    })).toBe(false);
  });

  it('computes application status from deadline and verified signals', () => {
    expect(getApplicationStatus(SAMPLE_EXAMS[0], '2026-12-02').tone).toBe('ongoing');
    expect(getApplicationStatus(SAMPLE_EXAMS[1], '2026-12-02').tone).toBe('closed');
    expect(getApplicationStatus(SAMPLE_EXAMS[2], '2026-12-02').tone).toBe('unknown');

    // Never claim Application ongoing when deadline is unverified, even if examDate/requirements exist
    const missingDeadlineWithSignals: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      applicationOpenDate: '2026-10-01',
      applicationDeadline: 'Not published yet',
      requirementsStatus: 'verified',
      requirements: 'GPA 8.00 required',
    };
    const missingStatus = getApplicationStatus(missingDeadlineWithSignals, '2026-12-02');
    expect(missingStatus.tone).toBe('unknown');
    expect(missingStatus.label).toBe('Deadline not verified');

    // Future application open date must not show Application ongoing prematurely
    const preOpenExam: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      applicationOpenDate: '2026-12-10',
      applicationDeadline: '2026-12-25',
    };
    expect(getApplicationStatus(preOpenExam, '2026-12-02').tone).toBe('unknown');
    expect(getApplicationStatus(preOpenExam, '2026-12-02').label).toBe('Application opens soon');

    // Range deadlines remain ongoing through the end date
    const rangeDeadlineExam: ExamRecord = {
      ...SAMPLE_EXAMS[0],
      applicationDeadline: '2026-12-01 to 2026-12-15',
    };
    expect(getApplicationStatus(rangeDeadlineExam, '2026-12-14').tone).toBe('ongoing');
    expect(getApplicationStatus(rangeDeadlineExam, '2026-12-16').tone).toBe('closed');
  });

  it('formats live countdown in DDd HHh MMm SSs when exam time is known', () => {
    // 2026-12-20 11:00 AM Asia/Dhaka = 2026-12-20T05:00:00Z
    const oneHourBefore = Date.UTC(2026, 11, 20, 4, 0, 0);
    const cd = getLiveCountdown(SAMPLE_EXAMS[0], oneHourBefore);
    expect(cd.state).toBe('active');
    expect(cd.hours).toBe(1);
    expect(cd.text).toBe('0d 01h 00m 00s');
  });

  it('filters Upcoming, Finished, and All sections properly', () => {
    const upcoming = filterExams(SAMPLE_EXAMS, { section: 'upcoming', todayStr: '2026-12-02' });
    expect(upcoming.map((e) => e.id)).toEqual(['ex-upcoming', 'ex-tba']);

    const finished = filterExams(SAMPLE_EXAMS, { section: 'finished', todayStr: '2026-12-02' });
    expect(finished.map((e) => e.id)).toEqual(['ex-finished']);

    const priv = filterExams(SAMPLE_EXAMS, {
      section: 'all',
      typeFilter: 'Private',
      todayStr: '2026-12-02',
    });
    expect(priv.map((e) => e.id)).toEqual(['ex-finished']);
  });

  it('applies court suspension only when active=true and date falls in suspension window', () => {
    const inactive: SystemStatus = {
      courtAdmissionSuspension: {
        active: false,
        effectiveFrom: '2026-12-01',
        through: '2026-12-31',
        appliesTo: 'Public',
        label: 'Suspended',
        shortLabel: 'Suspended',
        source: 'Test',
        sourceUrl: 'https://example.com',
      },
    };
    expect(isCourtSuspendedRecord(SAMPLE_EXAMS[0], inactive)).toBe(false);

    const active: SystemStatus = {
      courtAdmissionSuspension: { ...inactive.courtAdmissionSuspension!, active: true },
    };
    expect(isCourtSuspendedRecord(SAMPLE_EXAMS[0], active)).toBe(true);
    expect(isCourtSuspendedRecord(SAMPLE_EXAMS[1], active)).toBe(false); // Private university unaffected
    const multiDay = { ...SAMPLE_EXAMS[0], examDate: '2026-12-31 to 2027-01-02' };
    const throughDate = {
      ...active,
      courtAdmissionSuspension: {
        ...active.courtAdmissionSuspension!,
        effectiveFrom: '2026-12-31',
        through: '2026-12-31',
      },
    };
    expect(isCourtSuspendedRecord(multiDay, throughDate)).toBe(true);
    const normalized = normalizeExams(SAMPLE_EXAMS, active);
    expect(normalized[0].courtSuspended).toBe(true);
    expect(normalized[0].examDate).toBeNull();
  });
});

describe('PCM ranking estimator', () => {
  it('monotonically improves rank as marks increase and evaluates cutoffs', () => {
    const low = estimatePcmRank(PCM_FLOOR);
    const mid = estimatePcmRank(550);
    const high = estimatePcmRank(595);

    expect(high.likely).toBeLessThan(mid.likely);
    expect(mid.likely).toBeLessThan(low.likely);

    const cutoffs = getPcmCutoffs();
    expect(cutoffs.likely).not.toBeNull();
    expect(cutoffs.worst).not.toBeNull();
    expect(cutoffs.likely!).toBeLessThanOrEqual(cutoffs.worst!);

    expect(getPcmVerdict({ likely: 500, worst: 900 }).tone).toBe('good');
    expect(getPcmVerdict({ likely: PCM_CAP - 100, worst: PCM_CAP + 500 }).tone).toBe('warn');
    expect(getPcmVerdict({ likely: PCM_CAP + 4000, worst: PCM_CAP + 6000 }).tone).toBe('bad');
  });
});

describe('API rate limiting, SSRF validation, and exam reminder scheduling', () => {
  it('blocks insecure protocols and private/metadata hosts in isSafeHttpsUrl', async () => {
    const { isSafeHttpsUrl } = await import('../../../api/_rateLimit.js');
    expect(isSafeHttpsUrl('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(isSafeHttpsUrl('https://chrome.browserless.io/function', ['browserless.io'])).toBe(true);
    expect(isSafeHttpsUrl('https://evil.example.com/hook', ['browserless.io'])).toBe(false);
    expect(isSafeHttpsUrl('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isSafeHttpsUrl('https://127.0.0.1/admin')).toBe(false);
    expect(isSafeHttpsUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeHttpsUrl('https://10.0.0.5/internal')).toBe(false);
    expect(isSafeHttpsUrl('https://localhost:3000/api')).toBe(false);
  });

  it('enforces sliding-window request limits and emits rate-limit headers', async () => {
    const { applyRateLimit } = await import('../../../api/_rateLimit.js');
    const makeRes = () => {
      const headers: Record<string, string> = {};
      return {
        headers,
        setHeader(k: string, v: string) {
          headers[k] = v;
        },
      };
    };
    const fakeReq = { headers: { 'x-forwarded-for': '203.0.113.42' } };
    const scope = `vitest-rl-${Date.now()}`;

    const r1 = await applyRateLimit(fakeReq, makeRes(), { scope, limit: 2, windowMs: 60000 });
    const r2 = await applyRateLimit(fakeReq, makeRes(), { scope, limit: 2, windowMs: 60000 });
    const blockedRes = makeRes();
    const r3 = await applyRateLimit(fakeReq, blockedRes, { scope, limit: 2, windowMs: 60000 });

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(blockedRes.headers['X-RateLimit-Limit']).toBe('2');
    expect(blockedRes.headers['X-RateLimit-Remaining']).toBe('0');
    expect(Number(blockedRes.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
  });

  it('parses examTime ranges like 10:00 AM–12:00 PM in Asia/Dhaka UTC-6 offset', async () => {
    const { examDateTime } = await import('../../../api/push-exam-reminders.js');
    const parsed = examDateTime({ examDate: '2026-12-20', examTime: '10:00 AM–12:00 PM' });
    // 10:00 AM BDT = 04:00 AM UTC
    expect(parsed?.toISOString()).toBe('2026-12-20T04:00:00.000Z');
  });
});
