import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const GITHUB_RAW_BASE =
  process.env.GITHUB_RAW_BASE ||
  'https://raw.githubusercontent.com/abednewaz/Admission-Date-Tracker/main';

const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedPayload = null;
let cacheExpiresAt = 0;
let inflightPromise = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripLeadingComments(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
}

function jsLiteralToJson(source, identifiers) {
  let out = '';
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];

    if (/\s/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      let str = '"';
      i++;
      while (i < len) {
        const c = source[i];
        if (c === '\\' && i + 1 < len) {
          const next = source[i + 1];
          if (next === "'") {
            str += "'";
          } else if (next === '"') {
            str += '\\"';
          } else {
            str += '\\' + next;
          }
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        if (c === '"') {
          str += '\\"';
        } else if (c === '\n') {
          str += '\\n';
        } else if (c === '\r') {
          str += '\\r';
        } else {
          str += c;
        }
        i++;
      }
      str += '"';
      out += str;
      continue;
    }

    if ('{}[],:'.includes(ch)) {
      out += ch;
      i++;
      continue;
    }

    if (/[A-Za-z0-9_$-]/.test(ch)) {
      let token = '';
      while (i < len && /[A-Za-z0-9_$.-]/.test(source[i])) {
        token += source[i];
        i++;
      }
      let j = i;
      while (j < len && /\s/.test(source[j])) j++;
      if (source[j] === ':') {
        out += JSON.stringify(token);
      } else if (
        token === 'true' ||
        token === 'false' ||
        token === 'null' ||
        /^-?\d+(\.\d+)?$/.test(token)
      ) {
        out += token;
      } else if (Object.prototype.hasOwnProperty.call(identifiers, token)) {
        out += identifiers[token];
      } else {
        out += JSON.stringify(token);
      }
      continue;
    }

    out += ch;
    i++;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

export function parseExamsJs(raw) {
  const cleaned = stripLeadingComments(raw)
    .replace(/^window\.ADMISSION_EXAMS\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  return Array.isArray(parsed) ? parsed : [];
}

export function parseNoticesJs(raw) {
  const cleaned = stripLeadingComments(raw)
    .replace(/^window\.ADMISSION_NOTICES\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  return Array.isArray(parsed) ? parsed : [];
}

export function parseSystemStatusJs(raw) {
  const cleaned = stripLeadingComments(raw)
    .replace(/^window\.ADMISSION_SYSTEM_STATUS\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();
  const parsed = JSON.parse(jsLiteralToJson(cleaned, {}));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export function parseMedicalDataJs(raw) {
  const pubMatch = String(raw || '').match(/var\s+publicColleges\s*=\s*(\[[\s\S]*?\])\s*;/);
  const privMatch = String(raw || '').match(/var\s+privateColleges\s*=\s*(\[[\s\S]*?\])\s*;/);
  const publicColleges = pubMatch ? JSON.parse(pubMatch[1]) : [];
  const privateColleges = privMatch ? JSON.parse(privMatch[1]) : [];

  const fnMatch = String(raw || '').match(
    /function\s+centralMedicalCard\s*\(\s*\)\s*\{\s*return\s*(\{[\s\S]*?\})\s*;\s*\}/
  );
  let centralCard = null;

  if (fnMatch) {
    const jsonText = jsLiteralToJson(fnMatch[1], {
      publicColleges: JSON.stringify(publicColleges),
      privateColleges: JSON.stringify(privateColleges),
    });
    centralCard = JSON.parse(jsonText);
  }

  return { publicColleges, privateColleges, centralCard };
}

export function mergeMedicalExam(exams, medical) {
  const filtered = exams.filter(
    (e) =>
      e &&
      e.universityName !== 'DGME Combined MBBS / BDS' &&
      !/medical college|medical college and hospital|medical college & hospital/i.test(
        String(e.universityName || '')
      )
  );
  if (medical.centralCard) {
    return [...filtered, medical.centralCard];
  }
  return filtered;
}

async function fetchTextWithTimeout(url, timeoutMs = 4500, maxAttempts = 3) {
  let lastError = null;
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

export async function loadFromGitHub() {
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

export async function loadFromLocalSnapshot() {
  const snapshotCandidates = [
    fileURLToPath(new URL('../src/data/snapshot.json', import.meta.url)),
    fileURLToPath(new URL('../public/data/snapshot.json', import.meta.url)),
  ];

  for (const snapPath of snapshotCandidates) {
    try {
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
      // Try next snapshot candidate
    }
  }

  const dataPath = fileURLToPath(new URL('../data.js', import.meta.url));
  const [examsRaw, noticesRaw, medicalRaw, statusRaw, stat] = await Promise.all([
    fs.readFile(dataPath, 'utf8'),
    fs.readFile(fileURLToPath(new URL('../notices.js', import.meta.url)), 'utf8'),
    fs.readFile(fileURLToPath(new URL('../medical-data.js', import.meta.url)), 'utf8'),
    fs.readFile(fileURLToPath(new URL('../system-status.js', import.meta.url)), 'utf8'),
    fs.stat(dataPath),
  ]);
  const parsedMedical = parseMedicalDataJs(medicalRaw);
  const systemStatus = parseSystemStatusJs(statusRaw);
  const fallbackTimestamp =
    (typeof systemStatus?.courtAdmissionSuspension?.lastChecked === 'string' &&
      systemStatus.courtAdmissionSuspension.lastChecked) ||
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

export function resetDataServiceCache() {
  cachedPayload = null;
  cacheExpiresAt = 0;
  inflightPromise = null;
}

export async function getAdmissionData(forceRefresh = false) {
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
