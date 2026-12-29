const fs = require('fs');
const vm = require('vm');

const sandbox = { window: {} };
vm.createContext(sandbox);
for (const file of ['data.js', 'medical-data.js', 'notices.js', 'system-status.js']) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file, timeout: 5000 });
}

const exams = (sandbox.window.ADMISSION_EXAMS || []).map((exam) => {
  const { medicalColleges, ...record } = exam;
  return record;
});
const notices = sandbox.window.ADMISSION_NOTICES;
const systemStatus = sandbox.window.ADMISSION_SYSTEM_STATUS;
if (!Array.isArray(exams) || exams.length === 0) throw new Error('Admission exam dataset is empty');
if (!Array.isArray(notices)) throw new Error('Admission notice dataset is invalid');
if (!systemStatus || typeof systemStatus.courtAdmissionSuspension !== 'object') {
  throw new Error('system-status.js is missing courtAdmissionSuspension');
}

const court = systemStatus.courtAdmissionSuspension;
if (typeof court.active !== 'boolean') throw new Error('courtAdmissionSuspension.active must be boolean');
for (const field of ['effectiveFrom', 'through', 'appliesTo', 'label', 'source', 'appealStatus', 'lastVerified', 'lastChecked', 'lastStatusChange']) {
  if (!court[field] || typeof court[field] !== 'string') {
    throw new Error('courtAdmissionSuspension missing ' + field);
  }
}

const PLACEHOLDERS = new Set(['Not published yet', 'Better check Yourself']);
const NOISE_REQUIREMENT_RE =
  /skip to (?:main )?content|useful links|important links|quick links|students information|upcoming students|notices search notices|(?<!under)graduate admission requirement|post\s*graduate|postgraduate program|\bmscse\b|reputed journal|dissertation|edusoft consultants|select\s+pass\s+year|check\s+info\s+cancel|days\s+hours\s+minutes\s+seconds|^seconds\s+eligibility|apply\s+now\s+login|login\s+home\s+circular|something\s+went\s+wrong|official\s+web\s+site\s*-|dealing\s+(?:the\s+)?unfair\s+means|new\s+bus\s+schedule|\bread\s+more\s+\d{2}\s+[a-z]{3}\s+20\d{2}\b|contact[_\s]*phone|close\s*×|4360 ঠিকানাঃ/i;
const VALID_REQUIREMENTS_STATUS = new Set(['verified', 'check_official', 'not_published']);
const VALID_EXAM_DATE_STATUS = new Set(['confirmed', 'tentative', 'postponed', 'rescheduled', 'cancelled']);
const VALID_EXAM_DATE_TYPE = new Set(['exact', 'range', 'preliminary', 'final', 'written', 'mcq']);

function parseIsoDateStrict(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  if (y < 2025 || y > 2028) return null;
  return dt;
}

function parseDateFieldRange(value) {
  if (value == null || value === '' || PLACEHOLDERS.has(value)) return { ok: true, start: null, end: null };
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?$/);
  if (!match) return { ok: false };
  const start = parseIsoDateStrict(match[1]);
  const end = match[2] ? parseIsoDateStrict(match[2]) : start;
  if (!start || !end || start.getTime() > end.getTime()) return { ok: false };
  return { ok: true, start, end };
}

const ids = new Set();
const unitKeys = new Set();

for (const exam of exams) {
  for (const field of ['id', 'universityName', 'universityShortName', 'unit', 'admissionType', 'officialUrl']) {
    if (!exam[field]) throw new Error('Exam record missing ' + field + ': ' + (exam.id || exam.universityName || 'unknown'));
  }
  if (ids.has(exam.id)) throw new Error('Duplicate exam id: ' + exam.id);
  ids.add(exam.id);

  const unitKey = `${String(exam.universityName).trim().toLowerCase()}|${String(exam.unit).trim().toLowerCase()}|${String(exam.cycle || '').trim().toLowerCase()}`;
  if (unitKeys.has(unitKey)) throw new Error('Duplicate university unit record: ' + unitKey);
  unitKeys.add(unitKey);

  try {
    if (new URL(exam.officialUrl).protocol !== 'https:') throw new Error('not HTTPS');
  } catch {
    throw new Error('Invalid official URL for ' + exam.id + ': ' + exam.officialUrl);
  }
  if (exam.circularPdfUrl) {
    try {
      if (new URL(exam.circularPdfUrl).protocol !== 'https:') throw new Error('not HTTPS');
    } catch {
      throw new Error('Invalid circularPdfUrl for ' + exam.id + ': ' + exam.circularPdfUrl);
    }
  }

  const parsedDates = {};
  for (const field of ['applicationOpenDate', 'applicationDeadline', 'admitCardDate', 'examDate']) {
    const parsed = parseDateFieldRange(exam[field]);
    if (!parsed.ok) throw new Error('Invalid or out-of-range ' + field + ' for ' + exam.id + ': ' + exam[field]);
    parsedDates[field] = parsed;
  }

  if (parsedDates.applicationOpenDate.start && parsedDates.applicationDeadline.end &&
      parsedDates.applicationOpenDate.start.getTime() > parsedDates.applicationDeadline.end.getTime()) {
    throw new Error('applicationOpenDate is after applicationDeadline for ' + exam.id);
  }
  if (parsedDates.applicationDeadline.start && parsedDates.examDate.end &&
      parsedDates.applicationDeadline.start.getTime() > parsedDates.examDate.end.getTime()) {
    throw new Error('applicationDeadline is after examDate for ' + exam.id);
  }

  if (exam.examDateStatus && !VALID_EXAM_DATE_STATUS.has(exam.examDateStatus)) {
    throw new Error('Invalid examDateStatus for ' + exam.id + ': ' + exam.examDateStatus);
  }
  if (exam.examDateType && !VALID_EXAM_DATE_TYPE.has(exam.examDateType)) {
    throw new Error('Invalid examDateType for ' + exam.id + ': ' + exam.examDateType);
  }
  if (exam.examDateStart != null || exam.examDateEnd != null) {
    const startDt = exam.examDateStart ? parseIsoDateStrict(String(exam.examDateStart)) : null;
    const endDt = exam.examDateEnd ? parseIsoDateStrict(String(exam.examDateEnd)) : null;
    if (exam.examDateStart && !startDt) {
      throw new Error('Invalid examDateStart for ' + exam.id + ': ' + exam.examDateStart);
    }
    if (exam.examDateEnd && !endDt) {
      throw new Error('Invalid examDateEnd for ' + exam.id + ': ' + exam.examDateEnd);
    }
    if (startDt && endDt && startDt.getTime() > endDt.getTime()) {
      throw new Error(`examDateStart (${exam.examDateStart}) is after examDateEnd (${exam.examDateEnd}) for ${exam.id}`);
    }
    if (parsedDates.examDate.start && startDt && startDt.getTime() !== parsedDates.examDate.start.getTime()) {
      throw new Error(`examDateStart (${exam.examDateStart}) does not match examDate (${exam.examDate}) for ${exam.id}`);
    }
    if (parsedDates.examDate.end && endDt && endDt.getTime() !== parsedDates.examDate.end.getTime()) {
      throw new Error(`examDateEnd (${exam.examDateEnd}) does not match examDate (${exam.examDate}) for ${exam.id}`);
    }
  }

  if (exam.requirementsStatus && !VALID_REQUIREMENTS_STATUS.has(exam.requirementsStatus)) {
    throw new Error('Invalid requirementsStatus for ' + exam.id + ': ' + exam.requirementsStatus);
  }
  if (typeof exam.requirements === 'string' && NOISE_REQUIREMENT_RE.test(exam.requirements)) {
    throw new Error('Contaminated scraped HTML/postgrad text detected in requirements for ' + exam.id);
  }
  if (exam.requirementsByGroup && typeof exam.requirementsByGroup === 'object') {
    for (const [group, entry] of Object.entries(exam.requirementsByGroup)) {
      if (entry && typeof entry.text === 'string' && NOISE_REQUIREMENT_RE.test(entry.text)) {
        throw new Error(`Contaminated scraped text in ${exam.id}.requirementsByGroup.${group}`);
      }
    }
  }
}

const juBoxes = exams.filter(
  (exam) =>
    exam.universityShortName === 'JU' ||
    exam.universityShortName === 'IBA-JU' ||
    /jahangirnagar university/i.test(String(exam.universityName || ''))
);
const juKeys = new Set(juBoxes.map((exam) => exam.canonicalUnitKey).filter(Boolean));
for (const reqKey of ['unit_a', 'unit_b', 'unit_c', 'unit_c1', 'unit_d', 'unit_e', 'iba_ju']) {
  if (!juKeys.has(reqKey)) {
    throw new Error('Jahangirnagar University missing required canonical box: ' + reqKey);
  }
}

const medical = exams.filter((exam) => exam.medicalCentral === true);
if (medical.length !== 1 || medical[0].id !== 'medical-2026-27-central') {
  throw new Error('Expected exactly one central medical admission record');
}

const postgraduate = /post\s*graduate|postgraduate|\bphd\b|\bm\.?\s*(?:phil|pharm|ed|sc|engg?|arch|com|ss)\b|\bmss\b|\bmba\b|\bemba\b|masters?|master of|মাস্টার্স|এম\.?\s*(?:এড|এসসি|এস|ফিল|ফার্ম)|পিএইচডি|স্নাতকোত্তর/i;
const NAV_NOTICE_NOISE_RE = /\b(?:home\s+faq|how\s+to\s+apply\s+mphil\/phd|skip\s+to\s+(?:main\s+)?content)\b/i;
const noticeKeys = new Set();
for (const notice of notices) {
  if (!notice.title || !notice.university) throw new Error('Notice missing title or university');
  const source = notice.url || notice.sourceUrl;
  if (!source) throw new Error('Notice missing source link: ' + notice.title);
  try {
    if (new URL(source).protocol !== 'https:') throw new Error('not HTTPS');
  } catch {
    throw new Error('Invalid notice source URL: ' + source);
  }
  if (notice.date && !parseIsoDateStrict(String(notice.date))) {
    throw new Error('Invalid calendar date on notice: ' + notice.date + ' (' + notice.title + ')');
  }
  if (notice.notify !== false && postgraduate.test(notice.title)) {
    throw new Error('Postgraduate notice is marked for broadcast: ' + notice.title);
  }
  if (typeof notice.summary === 'string' && NAV_NOTICE_NOISE_RE.test(notice.summary)) {
    throw new Error('Navigation chrome noise detected in notice summary: ' + notice.title);
  }
  const key = [notice.university, notice.title, notice.date || ''].join('|');
  if (noticeKeys.has(key)) throw new Error('Duplicate notice: ' + key);
  noticeKeys.add(key);
}

let expectedMonitoringSummary = null;
if (fs.existsSync('monitoring-status.json')) {
  try {
    const rawStatus = JSON.parse(fs.readFileSync('monitoring-status.json', 'utf8'));
    if (rawStatus && typeof rawStatus === 'object') {
      const { universities: _universities, ...summaryFields } = rawStatus;
      expectedMonitoringSummary = summaryFields;
    }
  } catch {
    expectedMonitoringSummary = null;
  }
}

const srcSnapshot = JSON.parse(fs.readFileSync('src/data/snapshot.json', 'utf8'));
const publicSnapshot = JSON.parse(fs.readFileSync('public/data/snapshot.json', 'utf8'));
const expectedFetchedAt =
  (typeof systemStatus?.courtAdmissionSuspension?.lastChecked === 'string' &&
    systemStatus.courtAdmissionSuspension.lastChecked) ||
  (typeof srcSnapshot.fetchedAt === 'string' ? srcSnapshot.fetchedAt : null);
const expected = {
  exams,
  notices,
  medicalColleges: srcSnapshot.medicalColleges,
  systemStatus,
  ...(expectedMonitoringSummary ? { monitoringSummary: expectedMonitoringSummary } : {}),
  source: 'snapshot',
  ...(expectedFetchedAt ? { fetchedAt: expectedFetchedAt } : {}),
};
if (JSON.stringify(srcSnapshot) !== JSON.stringify(expected)) {
  throw new Error('src/data/snapshot.json is not synchronized with source data');
}
if (JSON.stringify(publicSnapshot) !== JSON.stringify(expected)) {
  throw new Error('public/data/snapshot.json is not synchronized with source data');
}

console.log('Admission data validated:', exams.length, 'exam records,', notices.length, 'notices.');
