const fs = require('fs');
const vm = require('vm');

const snapshotPath = 'src/data/snapshot.json';
const current = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const sandbox = { window: {} };
vm.createContext(sandbox);

for (const file of ['data.js', 'medical-data.js', 'notices.js', 'system-status.js']) {
  const source = fs.readFileSync(file, 'utf8');
  vm.runInContext(source, sandbox, { filename: file, timeout: 5000 });
}

const exams = (sandbox.window.ADMISSION_EXAMS || []).map((exam) => {
  // The legacy medical-data.js card embeds the directory for the old UI.
  // The React snapshot keeps the directory once at the top level.
  const { medicalColleges, ...record } = exam;
  return record;
});

let monitoringSummary = null;
if (fs.existsSync('monitoring-status.json')) {
  try {
    const rawStatus = JSON.parse(fs.readFileSync('monitoring-status.json', 'utf8'));
    if (rawStatus && typeof rawStatus === 'object') {
      const { universities: _universities, ...summaryFields } = rawStatus;
      monitoringSummary = summaryFields;
    }
  } catch {
    monitoringSummary = current.monitoringSummary || null;
  }
}

const systemStatus = sandbox.window.ADMISSION_SYSTEM_STATUS || current.systemStatus || {};
const payloadBase = {
  exams,
  notices: sandbox.window.ADMISSION_NOTICES || [],
  medicalColleges: current.medicalColleges || { public: [], private: [] },
  systemStatus,
  ...(monitoringSummary ? { monitoringSummary } : {}),
  source: 'snapshot',
};

const currentBase = {
  exams: current.exams || [],
  notices: current.notices || [],
  medicalColleges: current.medicalColleges || { public: [], private: [] },
  systemStatus: current.systemStatus || {},
  ...(current.monitoringSummary ? { monitoringSummary: current.monitoringSummary } : {}),
  source: 'snapshot',
};

// Update the timestamp only when snapshot content changes. Otherwise an
// integrity check would create a timestamp-only diff on every run.
const contentUnchanged = JSON.stringify(currentBase) === JSON.stringify(payloadBase);
const fetchedAt = contentUnchanged && typeof current.fetchedAt === 'string'
  ? current.fetchedAt
  : new Date().toISOString();

const payload = { ...payloadBase, fetchedAt };

if (!payload.exams.length) throw new Error('Refusing to publish an empty admission dataset');
fs.writeFileSync(snapshotPath, JSON.stringify(payload, null, 2) + '\n');
fs.mkdirSync('public/data', { recursive: true });
fs.writeFileSync('public/data/snapshot.json', JSON.stringify(payload) + '\n');
console.log('Synced live snapshot:', payload.exams.length, 'exams,', payload.notices.length, 'notices');
