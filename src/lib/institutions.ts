import rawProfiles from '../data/institutionProfiles.json';
import { isMedicalRecord } from './admission';
import type { ExamRecord, NoticeRecord } from '../types';

export interface QsRankingInfo {
  rank: string;
  year: number;
  label: string;
  sourceName: string;
  sourceUrl: string;
}

export interface InstitutionProfile {
  displayName: string;
  shortName: string;
  entityType: 'university' | 'authority' | 'cluster';
  sector: string;
  establishedYear: number | null;
  location: string | null;
  websiteUrl: string | null;
  noticeBoardUrl: string | null;
  history: string | null;
  authorityNote?: string;
  qsRanking: QsRankingInfo | null;
}

const PROFILES = rawProfiles as unknown as Record<string, InstitutionProfile>;

export const RESERVED_ROUTES = new Set<string>([
  'calendar',
  'notices',
  'tools',
  'about',
  'contact',
  'disclaimer',
  'privacy',
  'api',
  'assets',
  'data',
  'logos',
  'sw.js',
  'manifest.json',
  'manifest.webmanifest',
  'robots.txt',
  'sitemap.xml',
]);

/**
 * Alias slugs map institute/unit cards to their parent institution hub so
 * multi-unit or institute cards never create conflicting or duplicate hubs.
 */
export const INSTITUTION_SLUG_ALIASES: Record<string, string> = {
  'IBA-JU': 'JU',
  'IBAJU': 'JU',
  'RU-IBA': 'RU',
  'RUIBA': 'RU',
  'RU_IBA': 'RU',
  'MEDICAL': 'DGME',
  'MBBS': 'DGME',
};

const PG_NOTICE_NOISE_RE =
  /\b(postgraduate|post-graduate|graduate program|m\.?sc\.?|m\.?engg\.?|m\.?phil\.?|m\.?pharm\.?|m\.?ed\.?|mba\b|emba\b|mss\b|llm\b|ph\.?d\.?|doctoral|evening mba|weekend program|master'?s)\b/i;

export function sanitizeSlugSegment(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

export function normalizeInstitutionSlugKey(raw: string | null | undefined): string {
  const clean = sanitizeSlugSegment(String(raw || ''));
  if (!clean) return '';
  if (INSTITUTION_SLUG_ALIASES[clean]) {
    return INSTITUTION_SLUG_ALIASES[clean];
  }
  const compact = clean.replace(/-/g, '');
  if (INSTITUTION_SLUG_ALIASES[compact]) {
    return INSTITUTION_SLUG_ALIASES[compact];
  }
  return clean;
}

export function canonicalSlugFromExam(exam: Partial<ExamRecord>): string {
  if (isMedicalRecord(exam) && exam.medicalCentral) {
    return 'DGME';
  }
  const shortKey = normalizeInstitutionSlugKey(exam.universityShortName);
  if (shortKey && !RESERVED_ROUTES.has(shortKey.toLowerCase())) {
    return shortKey;
  }
  const fallbackName = normalizeInstitutionSlugKey(exam.universityName);
  if (fallbackName && !RESERVED_ROUTES.has(fallbackName.toLowerCase())) {
    return fallbackName;
  }
  return sanitizeSlugSegment(exam.id || 'INSTITUTION');
}

function cleanDisplayTitle(raw: string): string {
  return String(raw || '')
    .replace(/\s+[—–-]\s+(?:Unit\s+[A-Z0-9]+|[A-Z0-9]+\s+Unit|IBA(?:[- ]JU)?|BBA.*|Science.*|Arts.*|Business.*|Social.*|Fine Arts.*|Law.*|Central Exam.*)$/i, '')
    .trim();
}

function resolveDisplayShortName(canonicalSlug: string, sampleExam: ExamRecord, profile?: InstitutionProfile): string {
  if (profile?.shortName) return profile.shortName;
  if (canonicalSlug === 'JU') return 'JU';
  if (canonicalSlug === 'RU') return 'RU';
  if (canonicalSlug === 'DGME') return 'DGME';
  return sampleExam.universityShortName || canonicalSlug;
}

function resolveDisplayName(canonicalSlug: string, sampleExam: ExamRecord, profile?: InstitutionProfile): string {
  if (profile?.displayName) return profile.displayName;
  const cleaned = cleanDisplayTitle(sampleExam.universityName || '');
  return cleaned || sampleExam.universityName || canonicalSlug;
}

export function getInstitutionPath(slug: string): string {
  return `/${encodeURIComponent(sanitizeSlugSegment(slug))}`;
}

export interface CircularLinkItem {
  label: string;
  url: string;
  kind: 'pdf' | 'portal' | 'notice' | 'source';
  unit?: string;
}

export interface InstitutionHub {
  slug: string;
  shortName: string;
  name: string;
  admissionType: string;
  sector: string;
  cycle: string | null;
  isMedicalCentral: boolean;
  exams: ExamRecord[];
  notices: NoticeRecord[];
  officialPortals: string[];
  noticeBoardUrls: string[];
  circularLinks: CircularLinkItem[];
  lastVerifiedAt: string | null;
  profile: InstitutionProfile;
}

function isPdfUrl(url: string): boolean {
  return /\.pdf(?:$|\?|#)/i.test(url) || /\/file\/\d+/i.test(url) || /download/i.test(url);
}

function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function noticeMatchesInstitution(notice: NoticeRecord, hubSlug: string, shortName: string, fullName: string): boolean {
  const noticeUni = String(notice.university || '').trim();
  if (!noticeUni) return false;
  if (PG_NOTICE_NOISE_RE.test(notice.title || '') || PG_NOTICE_NOISE_RE.test(notice.summary || '')) {
    return false;
  }

  const noticeUpper = noticeUni.toUpperCase();
  const normNoticeSlug = normalizeInstitutionSlugKey(noticeUni);
  if (normNoticeSlug === hubSlug) return true;

  // Match parenthetical short name e.g. "Bangladesh University of Professionals (BUP)"
  const parenMatch = noticeUpper.match(/\(([A-Z0-9 -]{2,12})\)/);
  if (parenMatch) {
    if (normalizeInstitutionSlugKey(parenMatch[1]) === hubSlug) return true;
  }

  if (hubSlug === 'DGME' && /medical\s+admission|mbbs|bds|dgme/i.test(noticeUni)) {
    return true;
  }

  if (hubSlug === 'GST' && /\bgst\b/i.test(noticeUni)) {
    return true;
  }

  // Exact full-name token containment (skip very short strings)
  const cleanHubName = fullName.replace(/\([^)]*\)/g, '').trim().toLowerCase();
  const cleanNoticeUni = noticeUni.replace(/\([^)]*\)/g, '').trim().toLowerCase();
  if (cleanHubName.length >= 10 && cleanNoticeUni.length >= 10) {
    if (cleanNoticeUni === cleanHubName) return true;
  }

  // Guard short acronyms with word boundary match
  if (shortName.length >= 2) {
    const esc = shortName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[^a-zA-Z0-9])${esc}(?:$|[^a-zA-Z0-9])`, 'i');
    if (re.test(noticeUni)) return true;
  }

  return false;
}

function buildFallbackProfile(
  slug: string,
  shortName: string,
  name: string,
  admissionType: string,
  officialUrl: string | null,
  isMedicalCentral: boolean
): InstitutionProfile {
  if (isMedicalCentral) {
    return {
      displayName: name,
      shortName,
      entityType: 'authority',
      sector: 'Government',
      establishedYear: null,
      location: 'Bangladesh',
      websiteUrl: officialUrl,
      noticeBoardUrl: officialUrl,
      history: null,
      authorityNote: 'Central admission authority; university rankings do not apply.',
      qsRanking: null,
    };
  }
  return {
    displayName: name,
    shortName,
    entityType: 'university',
    sector: admissionType || 'Not verified',
    establishedYear: null,
    location: 'Bangladesh',
    websiteUrl: officialUrl,
    noticeBoardUrl: officialUrl,
    history: null,
    qsRanking: null,
  };
}

function extractUnitOrder(unit: string): [number, string] {
  const m = String(unit || '').match(/\b(?:unit\s+([a-z]\d?)|([a-z]\d?)\s+unit)\b/i);
  if (m) {
    const code = (m[1] || m[2]).toUpperCase();
    return [0, code];
  }
  if (/iba/i.test(unit)) return [2, unit];
  return [1, unit];
}

export function buildInstitutionDirectory(
  exams: ExamRecord[],
  notices: NoticeRecord[] = []
): Map<string, InstitutionHub> {
  const grouped = new Map<string, ExamRecord[]>();
  const slugOwnership = new Map<string, string>();

  for (const exam of exams) {
    if (!exam || !exam.id) continue;
    let slug = canonicalSlugFromExam(exam);
    const nameToken = cleanDisplayTitle(exam.universityName || '').toLowerCase();

    // Collision guard for future institutions with identical short names
    const existingOwner = slugOwnership.get(slug);
    const isSameCanonicalGroup =
      slug === 'JU' ||
      slug === 'RU' ||
      slug === 'DU' ||
      slug === 'CU' ||
      slug === 'KU' ||
      slug === 'JNU' ||
      slug === 'DGME' ||
      slug === 'GST' ||
      slug === 'BUP' ||
      slug === 'BUET' ||
      slug === 'CUET' ||
      slug === 'KUET' ||
      slug === 'RUET';

    if (
      existingOwner &&
      !isSameCanonicalGroup &&
      nameToken &&
      existingOwner !== nameToken &&
      !nameToken.includes(existingOwner) &&
      !existingOwner.includes(nameToken)
    ) {
      const disambiguated = sanitizeSlugSegment(exam.universityName || exam.id);
      if (disambiguated && !RESERVED_ROUTES.has(disambiguated.toLowerCase())) {
        slug = disambiguated;
      }
    } else if (!existingOwner && nameToken) {
      slugOwnership.set(slug, nameToken);
    }

    const bucket = grouped.get(slug);
    if (bucket) bucket.push(exam);
    else grouped.set(slug, [exam]);
  }

  const directory = new Map<string, InstitutionHub>();

  for (const [slug, unitExams] of grouped.entries()) {
    const profileFromFile = PROFILES[slug];
    const sortedExams = unitExams.slice().sort((a, b) => {
      const [oa, ca] = extractUnitOrder(a.unit || '');
      const [ob, cb] = extractUnitOrder(b.unit || '');
      if (oa !== ob) return oa - ob;
      return ca.localeCompare(cb);
    });

    const sample =
      sortedExams.find((e) => normalizeInstitutionSlugKey(e.universityShortName) === slug && sanitizeSlugSegment(e.universityShortName) === slug) ||
      sortedExams[0];

    const isMedicalCentral = sortedExams.some((e) => Boolean(e.medicalCentral));
    const shortName = resolveDisplayShortName(slug, sample, profileFromFile);
    const name = resolveDisplayName(slug, sample, profileFromFile);
    const admissionType = isMedicalCentral ? 'Government / Central' : sample.admissionType || 'Not verified';
    const profile =
      profileFromFile ||
      buildFallbackProfile(slug, shortName, name, admissionType, safeUrl(sample.officialUrl), isMedicalCentral);

    const officialPortals = new Set<string>();
    const noticeBoardUrls = new Set<string>();
    const circularLinksMap = new Map<string, CircularLinkItem>();
    let lastVerifiedAt: string | null = null;
    let cycle: string | null = null;

    if (profile.websiteUrl) {
      const u = safeUrl(profile.websiteUrl);
      if (u) officialPortals.add(u);
    }
    if (profile.noticeBoardUrl) {
      const u = safeUrl(profile.noticeBoardUrl);
      if (u) noticeBoardUrls.add(u);
    }

    for (const exam of sortedExams) {
      if (!cycle && exam.cycle) cycle = exam.cycle;
      if (exam.lastVerifiedAt && (!lastVerifiedAt || exam.lastVerifiedAt > lastVerifiedAt)) {
        lastVerifiedAt = exam.lastVerifiedAt;
      }
      const portal = safeUrl(exam.officialUrl);
      if (portal) officialPortals.add(portal);

      const pdf = safeUrl(exam.circularPdfUrl);
      if (pdf && !circularLinksMap.has(pdf)) {
        circularLinksMap.set(pdf, {
          label: exam.documentTitle || `${exam.unit || shortName} — Admission Circular`,
          url: pdf,
          kind: isPdfUrl(pdf) ? 'pdf' : 'source',
          unit: exam.unit,
        });
      }

      const reqSrc = safeUrl(exam.requirementsSource);
      if (reqSrc && !circularLinksMap.has(reqSrc)) {
        circularLinksMap.set(reqSrc, {
          label: `${exam.unit || shortName} — Verified Eligibility Source`,
          url: reqSrc,
          kind: isPdfUrl(reqSrc) ? 'pdf' : 'source',
          unit: exam.unit,
        });
      }
    }

    const matchedNotices = notices
      .filter((n) => noticeMatchesInstitution(n, slug, shortName, name))
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    for (const notice of matchedNotices) {
      const nb = safeUrl(notice.noticeBoardUrl);
      if (nb) noticeBoardUrls.add(nb);
      const nUrl = safeUrl(notice.url || notice.sourceUrl);
      if (nUrl && isPdfUrl(nUrl) && !circularLinksMap.has(nUrl)) {
        circularLinksMap.set(nUrl, {
          label: notice.title || `${shortName} Official Notice`,
          url: nUrl,
          kind: 'pdf',
        });
      }
    }

    directory.set(slug, {
      slug,
      shortName,
      name,
      admissionType,
      sector: profile.sector,
      cycle,
      isMedicalCentral,
      exams: sortedExams,
      notices: matchedNotices,
      officialPortals: [...officialPortals],
      noticeBoardUrls: [...noticeBoardUrls],
      circularLinks: [...circularLinksMap.values()],
      lastVerifiedAt,
      profile,
    });
  }

  return directory;
}

export function resolveInstitutionBySlug(
  directory: Map<string, InstitutionHub>,
  rawSlug: string | null | undefined
): InstitutionHub | null {
  if (!rawSlug) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(rawSlug);
    } catch {
      return rawSlug;
    }
  })();
  const key = normalizeInstitutionSlugKey(decoded);
  if (!key || RESERVED_ROUTES.has(key.toLowerCase())) return null;
  const direct = directory.get(key);
  if (direct) return direct;

  // Case-insensitive exact fallback on sanitizeSlugSegment
  const sanitized = sanitizeSlugSegment(decoded);
  if (directory.has(sanitized)) return directory.get(sanitized) || null;
  return null;
}

export function getInstitutionSlugForExam(exam: Partial<ExamRecord>): string {
  return canonicalSlugFromExam(exam);
}

export function listAllInstitutionHubs(directory: Map<string, InstitutionHub>): InstitutionHub[] {
  return [...directory.values()].sort((a, b) => a.shortName.localeCompare(b.shortName));
}
