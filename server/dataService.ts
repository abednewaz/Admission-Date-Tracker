import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mergeMedicalExam,
  parseExamsJs,
  parseMedicalDataJs,
  parseNoticesJs,
  parseSystemStatusJs,
} from './dataParser.ts';
import type { ExamRecord, NoticeRecord, SystemStatus } from './dataParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const GITHUB_RAW_BASE =
  process.env.GITHUB_RAW_BASE ||
  'https://raw.githubusercontent.com/abednewaz/Admission-Date-Tracker/main';

const CACHE_TTL_MS = 5 * 60 * 1000;

export interface LiveAdmissionPayload {
  exams: ExamRecord[];
  notices: NoticeRecord[];
  medicalColleges: {
    public: string[];
    private: string[];
  };
  systemStatus: SystemStatus;
  source: 'github' | 'snapshot';
  fetchedAt: string;
}

let cachedPayload: LiveAdmissionPayload | null = null;
let cacheExpiresAt = 0;
let inflightPromise: Promise<LiveAdmissionPayload> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTextWithTimeout(url: string, timeoutMs = 4500, maxAttempts = 3): Promise<string> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'AdmissionTracker-Server/2.0' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts - 1) {
        await sleep(250 * 2 ** attempt);
        continue;
      }
      if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
      }
      return await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts - 1) {
        await sleep(250 * 2 ** attempt);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

export async function loadFromGitHub(): Promise<LiveAdmissionPayload> {
  const [examsRaw, noticesRaw, medicalRaw, statusRaw] = await Promise.all([
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/data.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/notices.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/medical-data.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/system-status.js`),
  ]);

  const parsedExams = parseExamsJs(examsRaw);
  const parsedMedical = parseMedicalDataJs(medicalRaw);
  const exams = mergeMedicalExam(parsedExams, parsedMedical);
  const notices = parseNoticesJs(noticesRaw);
  const systemStatus = parseSystemStatusJs(statusRaw);

  if (!exams.length) {
    throw new Error('GitHub data.js returned zero exam entries.');
  }

  return {
    exams,
    notices,
    medicalColleges: {
      public: parsedMedical.publicColleges,
      private: parsedMedical.privateColleges,
    },
    systemStatus,
    source: 'github',
    fetchedAt: new Date().toISOString(),
  };
}

export async function loadFromLocalSnapshot(): Promise<LiveAdmissionPayload> {
  try {
    const snapPath = path.join(ROOT_DIR, 'src', 'data', 'snapshot.json');
    const [raw, stat] = await Promise.all([fs.readFile(snapPath, 'utf8'), fs.stat(snapPath)]);
    const parsed = JSON.parse(raw);
    const snapshotTimestamp =
      (typeof parsed.fetchedAt === 'string' && parsed.fetchedAt) ||
      (typeof parsed.systemStatus?.courtAdmissionSuspension?.lastChecked === 'string' &&
        parsed.systemStatus.courtAdmissionSuspension.lastChecked) ||
      stat.mtime.toISOString();

    return {
      exams: Array.isArray(parsed.exams) ? parsed.exams : [],
      notices: Array.isArray(parsed.notices) ? parsed.notices : [],
      medicalColleges: parsed.medicalColleges || { public: [], private: [] },
      systemStatus: parsed.systemStatus || {},
      source: 'snapshot',
      fetchedAt: snapshotTimestamp,
    };
  } catch {
    const dataPath = path.join(ROOT_DIR, 'data.js');
    const [examsRaw, noticesRaw, medicalRaw, statusRaw, stat] = await Promise.all([
      fs.readFile(dataPath, 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'notices.js'), 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'medical-data.js'), 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'system-status.js'), 'utf8'),
      fs.stat(dataPath),
    ]);
    const parsedMedical = parseMedicalDataJs(medicalRaw);
    const systemStatus = parseSystemStatusJs(statusRaw);
    const fallbackTimestamp =
      (typeof (systemStatus.courtAdmissionSuspension as { lastChecked?: string } | undefined)?.lastChecked ===
        'string' &&
        (systemStatus.courtAdmissionSuspension as { lastChecked?: string }).lastChecked) ||
      stat.mtime.toISOString();

    return {
      exams: mergeMedicalExam(parseExamsJs(examsRaw), parsedMedical),
      notices: parseNoticesJs(noticesRaw),
      medicalColleges: {
        public: parsedMedical.publicColleges,
        private: parsedMedical.privateColleges,
      },
      systemStatus,
      source: 'snapshot',
      fetchedAt: fallbackTimestamp,
    };
  }
}

export function resetDataServiceCache(): void {
  cachedPayload = null;
  cacheExpiresAt = 0;
  inflightPromise = null;
}

export async function getAdmissionData(forceRefresh = false): Promise<LiveAdmissionPayload> {
  const now = Date.now();
  if (!forceRefresh && cachedPayload && now < cacheExpiresAt) {
    return cachedPayload;
  }

  if (inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = (async () => {
    try {
      const live = await loadFromGitHub();
      cachedPayload = live;
      cacheExpiresAt = Date.now() + CACHE_TTL_MS;
      return live;
    } catch {
      const fallback = cachedPayload || (await loadFromLocalSnapshot());
      cachedPayload = fallback;
      cacheExpiresAt = Date.now() + 60 * 1000;
      return fallback;
    } finally {
      inflightPromise = null;
    }
  })();

  return inflightPromise;
}
