import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const GITHUB_RAW_BASE =
  process.env.GITHUB_RAW_BASE ||
  'https://raw.githubusercontent.com/abednewaz/Admission-Date-Tracker/main';

const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedPayload = null;
let cacheExpiresAt = 0;
let inflightPromise = null;

let cachedMonitoringStatus = null;
let monitoringExpiresAt = 0;
let monitoringInflight = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET ||
    process.env.SUPABASE_SECRET_KEY_2 ||
    ''
  ).trim();
  return { url, key };
}

async function fetchSupabaseJson(cfg, path, timeoutMs = 4000) {
  if (!cfg.url || !cfg.key) return null;
  const endpoint = `${cfg.url.replace(/\/$/, '')}/rest/v1/${path}`;
  const res = await fetch(endpoint, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) return null;
  return await res.json();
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

function mapSupabaseAdmissionRow(row) {
  return {
    id: row.id,
    universityName: row.university_name,
    universityShortName: row.university_short_name,
    unit: row.unit,
    canonicalUnitKey: row.canonical_unit_key || undefined,
    cycle: row.cycle || undefined,
    admissionType: row.admission_type,
    applicationOpenDate: row.application_open_date || undefined,
    applicationDeadline: row.application_deadline || undefined,
    admitCardDate: row.admit_card_date || undefined,
    examDate: row.exam_date ?? null,
    examDateStart: row.exam_date_start || undefined,
    examDateEnd: row.exam_date_end || undefined,
    examDateStatus: row.exam_date_status || undefined,
    examDateType: row.exam_date_type || undefined,
    examTime: row.exam_time || undefined,
    examShift: row.exam_shift || undefined,
    examLocation: row.exam_location || undefined,
    officialUrl: row.official_url,
    circularPdfUrl: row.circular_pdf_url || undefined,
    applicationFee: row.application_fee || undefined,
    status: row.status || undefined,
    notes: row.notes || undefined,
    dateChanged: Boolean(row.date_changed),
    previousExamDate: row.previous_exam_date ?? null,
    requirements: row.requirements || undefined,
    previousRequirements: row.previous_requirements || undefined,
    requirementsChanged: Boolean(row.requirements_changed),
    requirementsStatus: row.requirements_status || undefined,
    requirementsSource: row.requirements_source || undefined,
    requirementsByGroup: row.requirements_by_group || {},
    gpaRequirements: row.gpa_requirements || undefined,
    subjectEligibility: row.subject_eligibility || undefined,
    marksDistribution: row.marks_distribution || undefined,
    syllabus: row.syllabus || undefined,
    applicationInstructions: row.application_instructions || undefined,
    requiredDocuments: row.required_documents || undefined,
    specialConditions: row.special_conditions || undefined,
    documentTitle: row.document_title || undefined,
    publicationDate: row.publication_date || undefined,
    evidencePageNumber: typeof row.evidence_page_number === 'number' ? row.evidence_page_number : undefined,
    ocrMethod: row.ocr_method || undefined,
    fieldProvenance: row.field_provenance || undefined,
    manualOverrides: row.manual_overrides || undefined,
    confidenceScore: typeof row.confidence_score === 'number' ? row.confidence_score : undefined,
    lastVerifiedAt: row.last_verified_at || undefined,
  };
}

function sanitizeErrorMessage(errText) {
  return String(errText || '')
    .replace(/https?:\/\/[^\s]*token=[^\s]+/gi, '[redacted-url]')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .slice(0, 200);
}

export function sanitizeMonitoringSummary(raw, source = 'snapshot') {
  if (!raw || typeof raw !== 'object') {
    return {
      status: 'pending',
      timezone: 'Asia/Dhaka',
      totalMonitoredUniversities: 0,
      excludedNonTestUniversities: 0,
      successfullyScannedUniversities: 0,
      failedScans: 0,
      newlyDetectedCirculars: 0,
      autoPublishedBoxes: 0,
      updatedCirculars: 0,
      heldForReview: 0,
      newlyDiscoveredUniversities: 0,
      ocrPagesProcessed: 0,
      lastSuccessfulScanAt: null,
      recentErrors: [],
      universities: [],
      source,
    };
  }
  const recentErrors = Array.isArray(raw.recentErrors)
    ? raw.recentErrors.slice(0, 15).map((item) => ({
        university: String(item?.university || ''),
        shortName: String(item?.shortName || ''),
        error: sanitizeErrorMessage(item?.error || ''),
        at: String(item?.at || ''),
      }))
    : [];
  const universities = Array.isArray(raw.universities)
    ? raw.universities.map((u) => ({
        slug: String(u?.slug || ''),
        name: String(u?.name || ''),
        shortName: String(u?.shortName || ''),
        institutionType: String(u?.institutionType || 'Public'),
        conductsAdmissionTest: Boolean(u?.conductsAdmissionTest ?? true),
        lastScannedAt: u?.lastScannedAt || null,
        lastSuccessAt: u?.lastSuccessAt || null,
        lastStatus: String(u?.lastStatus || 'pending'),
        lastError: u?.lastError ? sanitizeErrorMessage(u.lastError) : null,
        admissionPortalUrl: u?.admissionPortalUrl || null,
        unitCompleteness: u?.unitCompleteness || undefined,
      }))
    : [];

  return {
    runKey: raw.runKey || null,
    mode: raw.mode || 'autonomous-daily',
    timezone: raw.timezone || 'Asia/Dhaka',
    status: String(raw.status || 'pending'),
    totalMonitoredUniversities: Number(raw.totalMonitoredUniversities || 0),
    excludedNonTestUniversities: Number(raw.excludedNonTestUniversities || 0),
    successfullyScannedUniversities: Number(raw.successfullyScannedUniversities || 0),
    failedScans: Number(raw.failedScans || 0),
    newlyDetectedCirculars: Number(raw.newlyDetectedCirculars || 0),
    autoPublishedBoxes: Number(raw.autoPublishedBoxes || 0),
    updatedCirculars: Number(raw.updatedCirculars || 0),
    heldForReview: Number(raw.heldForReview || 0),
    newlyDiscoveredUniversities: Number(raw.newlyDiscoveredUniversities || 0),
    ocrPagesProcessed: Number(raw.ocrPagesProcessed || 0),
    incompleteMultiUnitCount: Number(raw.incompleteMultiUnitCount || 0),
    incompleteMultiUnitUniversities: Array.isArray(raw.incompleteMultiUnitUniversities)
      ? raw.incompleteMultiUnitUniversities
      : [],
    lastSuccessfulScanAt: raw.lastSuccessfulScanAt || null,
    durationSec: typeof raw.durationSec === 'number' ? raw.durationSec : 0,
    recentErrors,
    universities,
    source,
  };
}

async function loadMonitoringStatusFromSupabase() {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.key) return null;
  const [runs, unis] = await Promise.all([
    fetchSupabaseJson(
      cfg,
      'monitoring_runs?select=run_key,mode,timezone,status,total_monitored_universities,excluded_non_test_universities,successfully_scanned_universities,failed_scans,newly_detected_circulars,auto_published_boxes,updated_circulars,held_for_review,newly_discovered_universities,ocr_pages_processed,duration_sec,last_successful_scan_at,recent_errors,unit_completeness&order=started_at.desc&limit=1'
    ),
    fetchSupabaseJson(
      cfg,
      'monitored_universities?select=slug,name,short_name,institution_type,conducts_admission_test,last_scanned_at,last_success_at,last_status,last_error,admission_portal_url&conducts_admission_test=eq.true&monitoring_enabled=eq.true&order=name.asc'
    ),
  ]);

  if (!Array.isArray(runs) || runs.length === 0) return null;
  const r = runs[0];
  const incompleteList = Array.isArray(r.unit_completeness) ? r.unit_completeness : [];
  return sanitizeMonitoringSummary(
    {
      runKey: r.run_key,
      mode: r.mode,
      timezone: r.timezone,
      status: r.status,
      totalMonitoredUniversities: r.total_monitored_universities,
      excludedNonTestUniversities: r.excluded_non_test_universities,
      successfullyScannedUniversities: r.successfully_scanned_universities,
      failedScans: r.failed_scans,
      newlyDetectedCirculars: r.newly_detected_circulars,
      autoPublishedBoxes: r.auto_published_boxes,
      updatedCirculars: r.updated_circulars,
      heldForReview: r.held_for_review,
      newlyDiscoveredUniversities: r.newly_discovered_universities,
      ocrPagesProcessed: r.ocr_pages_processed,
      incompleteMultiUnitCount: incompleteList.length,
      incompleteMultiUnitUniversities: incompleteList,
      durationSec: r.duration_sec,
      lastSuccessfulScanAt: r.last_successful_scan_at,
      recentErrors: r.recent_errors,
      universities: Array.isArray(unis)
        ? unis.map((u) => ({
            slug: u.slug,
            name: u.name,
            shortName: u.short_name,
            institutionType: u.institution_type,
            conductsAdmissionTest: u.conducts_admission_test,
            lastScannedAt: u.last_scanned_at,
            lastSuccessAt: u.last_success_at,
            lastStatus: u.last_status,
            lastError: u.last_error,
            admissionPortalUrl: u.admission_portal_url,
          }))
        : [],
    },
    'supabase'
  );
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
  const [examsRaw, noticesRaw, medicalRaw, statusRaw, monStatusRaw] = await Promise.all([
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/data.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/notices.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/medical-data.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/system-status.js`),
    fetchTextWithTimeout(`${GITHUB_RAW_BASE}/monitoring-status.json`).catch(() => ''),
  ]);

  let parsedExams = parseExamsJs(examsRaw);
  const cfg = getSupabaseConfig();
  if (cfg.url && cfg.key) {
    try {
      const dbExams = await fetchSupabaseJson(
        cfg,
        'admission_records?select=*&is_published=eq.true&limit=300'
      );
      if (Array.isArray(dbExams) && dbExams.length > 0) {
        const mapped = dbExams.map(mapSupabaseAdmissionRow);
        const byId = new Map(parsedExams.map((e) => [e.id, e]));
        for (const dbRow of mapped) {
          byId.set(dbRow.id, { ...(byId.get(dbRow.id) || {}), ...dbRow });
        }
        parsedExams = Array.from(byId.values());
      }
    } catch {
      // Fall back silently to GitHub raw dataset when Supabase table is unavailable.
    }
  }

  const parsedMedical = parseMedicalDataJs(medicalRaw);
  const exams = mergeMedicalExam(parsedExams, parsedMedical);
  const notices = parseNoticesJs(noticesRaw);
  const systemStatus = parseSystemStatusJs(statusRaw);

  let monitoringSummary = null;
  if (monStatusRaw) {
    try {
      const parsedMon = JSON.parse(monStatusRaw);
      const { universities: _u, ...rest } = parsedMon;
      monitoringSummary = sanitizeMonitoringSummary(rest, 'github');
    } catch {
      monitoringSummary = null;
    }
  }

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
    ...(monitoringSummary ? { monitoringSummary } : {}),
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
        ...(parsed.monitoringSummary
          ? { monitoringSummary: sanitizeMonitoringSummary(parsed.monitoringSummary, 'snapshot') }
          : {}),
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

export async function getMonitoringStatus(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedMonitoringStatus && now < monitoringExpiresAt) {
    return cachedMonitoringStatus;
  }
  if (monitoringInflight) {
    return monitoringInflight;
  }

  monitoringInflight = (async () => {
    try {
      const fromSupabase = await loadMonitoringStatusFromSupabase().catch(() => null);
      if (fromSupabase) {
        cachedMonitoringStatus = fromSupabase;
        monitoringExpiresAt = Date.now() + CACHE_TTL_MS;
        return fromSupabase;
      }

      try {
        const ghText = await fetchTextWithTimeout(`${GITHUB_RAW_BASE}/monitoring-status.json`);
        const parsed = JSON.parse(ghText);
        const sanitized = sanitizeMonitoringSummary(parsed, 'github');
        cachedMonitoringStatus = sanitized;
        monitoringExpiresAt = Date.now() + CACHE_TTL_MS;
        return sanitized;
      } catch {
        // Fallback to local monitoring-status.json then snapshot
      }

      try {
        const localRaw = await fs.readFile(
          fileURLToPath(new URL('../monitoring-status.json', import.meta.url)),
          'utf8'
        );
        const sanitized = sanitizeMonitoringSummary(JSON.parse(localRaw), 'snapshot');
        cachedMonitoringStatus = sanitized;
        monitoringExpiresAt = Date.now() + 60 * 1000;
        return sanitized;
      } catch {
        const snap = await loadFromLocalSnapshot();
        const sanitized = sanitizeMonitoringSummary(snap.monitoringSummary || null, 'snapshot');
        cachedMonitoringStatus = sanitized;
        monitoringExpiresAt = Date.now() + 60 * 1000;
        return sanitized;
      }
    } finally {
      monitoringInflight = null;
    }
  })();

  return monitoringInflight;
}

export function resetDataServiceCache() {
  cachedPayload = null;
  cacheExpiresAt = 0;
  inflightPromise = null;
  cachedMonitoringStatus = null;
  monitoringExpiresAt = 0;
  monitoringInflight = null;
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
