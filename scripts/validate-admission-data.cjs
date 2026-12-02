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

const ids = new Set();
const validDate = (value) =>
  value == null ||
  value === '' ||
  value === 'Not published yet' ||
  value === 'Better check Yourself' ||
  /^\d{4}-\d{2}-\d{2}(?:\s+to\s+\d{4}-\d{2}-\d{2})?$/.test(String(value));

for (const exam of exams) {
  for (const field of ['id', 'universityName', 'universityShortName', 'unit', 'admissionType', 'officialUrl']) {
    if (!exam[field]) throw new Error('Exam record missing ' + field + ': ' + (exam.id || exam.universityName || 'unknown'));
  }
  if (ids.has(exam.id)) throw new Error('Duplicate exam id: ' + exam.id);
  ids.add(exam.id);

  try {
    if (new URL(exam.officialUrl).protocol !== 'https:') throw new Error('not HTTPS');
  } catch {
    throw new Error('Invalid official URL for ' + exam.id + ': ' + exam.officialUrl);
  }

  for (const field of ['applicationOpenDate', 'applicationDeadline', 'examDate']) {
    if (!validDate(exam[field])) throw new Error('Invalid ' + field + ' for ' + exam.id + ': ' + exam[field]);
  }
}

const medical = exams.filter((exam) => exam.medicalCentral === true);
if (medical.length !== 1 || medical[0].id !== 'medical-2026-27-central') {
  throw new Error('Expected exactly one central medical admission record');
}

const postgraduate = /post\s*graduate|postgraduate|\bphd\b|\bm\.?\s*(?:phil|pharm|ed|sc|engg?|arch|com|ss)\b|\bmss\b|\bmba\b|\bemba\b|masters?|master of|মাস্টার্স|এম\.?\s*(?:এড|এসসি|এস|ফিল|ফার্ম)|পিএইচডি|স্নাতকোত্তর/i;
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
  if (notice.notify !== false && postgraduate.test(notice.title)) {
    throw new Error('Postgraduate notice is marked for broadcast: ' + notice.title);
  }
  const key = [notice.university, notice.title, notice.date || ''].join('|');
  if (noticeKeys.has(key)) throw new Error('Duplicate notice: ' + key);
  noticeKeys.add(key);
}

const srcSnapshot = JSON.parse(fs.readFileSync('src/data/snapshot.json', 'utf8'));
const publicSnapshot = JSON.parse(fs.readFileSync('public/data/snapshot.json', 'utf8'));
const expected = {
  exams,
  notices,
  medicalColleges: srcSnapshot.medicalColleges,
  systemStatus,
  source: 'github',
};
if (JSON.stringify(srcSnapshot) !== JSON.stringify(expected)) {
  throw new Error('src/data/snapshot.json is not synchronized with source data');
}
if (JSON.stringify(publicSnapshot) !== JSON.stringify(expected)) {
  throw new Error('public/data/snapshot.json is not synchronized with source data');
}

console.log('Admission data validated:', exams.length, 'exam records,', notices.length, 'notices.');
