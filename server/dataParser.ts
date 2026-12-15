export interface RequirementGroupDetail {
  eligible: boolean | null;
  text: string;
  previousText?: string;
  sscMin?: number;
  hscMin?: number;
  combinedMin?: number;
  requiredSubjects?: string[];
  minimumGrades?: string;
  equivalenceCondition?: string;
  otherRestrictions?: string;
  status?: 'verified' | 'not_published' | 'check_official';
}

export interface ExamRecord {
  id: string;
  universityName: string;
  universityShortName: string;
  unit: string;
  canonicalUnitKey?: string | null;
  admissionType: string;
  applicationOpenDate?: string;
  applicationDeadline?: string;
  admitCardDate?: string | null;
  examDate?: string | null;
  examDateStart?: string | null;
  examDateEnd?: string | null;
  examDateStatus?: 'confirmed' | 'tentative' | 'postponed' | 'rescheduled' | 'cancelled';
  examDateType?: 'exact' | 'range' | 'preliminary' | 'final' | 'written' | 'mcq';
  examTime?: string;
  examShift?: string;
  examLocation?: string;
  officialUrl?: string;
  status?: string;
  dateChanged?: boolean;
  previousExamDate?: string | null;
  notes?: string;
  cycle?: string;
  requirements?: string;
  requirementsStatus?: string;
  requirementsSource?: string;
  requirementsByGroup?: Record<string, RequirementGroupDetail | string>;
  applicationFee?: string;
  circularPdfUrl?: string;
  gpaRequirements?: {
    sscMin?: number;
    hscMin?: number;
    combinedMin?: number;
    summary?: string;
  };
  subjectEligibility?: string;
  marksDistribution?: string;
  syllabus?: string;
  applicationInstructions?: string;
  requiredDocuments?: string;
  specialConditions?: string;
  documentTitle?: string;
  publicationDate?: string;
  evidencePageNumber?: number;
  ocrMethod?: string;
  fieldProvenance?: Record<string, Record<string, unknown>>;
  manualOverrides?: Record<string, boolean>;
  confidenceScore?: number;
  lastVerifiedAt?: string;
  medicalCentral?: boolean;
  medicalColleges?: {
    public: string[];
    private: string[];
  };
  scheduledExamDate?: string | null;
  scheduledExamTime?: string;
  scheduledExamLocation?: string;
  courtSuspended?: boolean;
  courtStatusLabel?: string;
}

export interface NoticeRecord {
  university: string;
  title: string;
  date: string;
  url?: string;
  source?: string;
  sourceUrl?: string;
  summary?: string;
  notify?: boolean;
  important?: boolean;
  noticeBoardUrl?: string;
  generatedBy?: string;
}

export interface SystemStatus {
  courtAdmissionSuspension?: {
    active: boolean;
    effectiveFrom: string;
    through: string;
    appliesTo: string;
    label: string;
    shortLabel: string;
    source: string;
    sourceUrl: string;
    appealStatus?: string;
    lastVerified?: string;
    lastChecked?: string;
    lastStatusChange?: string;
    verificationStatus?: string;
  };
}

export interface MedicalDataResult {
  publicColleges: string[];
  privateColleges: string[];
  centralCard: ExamRecord | null;
}

function stripLeadingComments(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
}

export function parseExamsJs(raw: string): ExamRecord[] {
  const cleaned = stripLeadingComments(raw)
    .replace(/^window\.ADMISSION_EXAMS\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  return Array.isArray(parsed) ? parsed : [];
}

export function parseNoticesJs(raw: string): NoticeRecord[] {
  const cleaned = stripLeadingComments(raw)
    .replace(/^window\.ADMISSION_NOTICES\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  return Array.isArray(parsed) ? parsed : [];
}

export function parseSystemStatusJs(raw: string): SystemStatus {
  const cleaned = stripLeadingComments(raw)
    .replace(/^window\.ADMISSION_SYSTEM_STATUS\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();
  const parsed = JSON.parse(jsLiteralToJson(cleaned, {}));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

/**
 * Lightweight, eval-free parser for medical-data.js.
 * Extracts publicColleges, privateColleges, and the centralMedicalCard() return literal.
 */
export function parseMedicalDataJs(raw: string): MedicalDataResult {
  const pubMatch = raw.match(/var\s+publicColleges\s*=\s*(\[[\s\S]*?\])\s*;/);
  const privMatch = raw.match(/var\s+privateColleges\s*=\s*(\[[\s\S]*?\])\s*;/);
  const publicColleges: string[] = pubMatch ? JSON.parse(pubMatch[1]) : [];
  const privateColleges: string[] = privMatch ? JSON.parse(privMatch[1]) : [];

  const fnMatch = raw.match(/function\s+centralMedicalCard\s*\(\s*\)\s*\{\s*return\s*(\{[\s\S]*?\})\s*;\s*\}/);
  let centralCard: ExamRecord | null = null;

  if (fnMatch) {
    const objLiteral = fnMatch[1];
    const jsonText = jsLiteralToJson(objLiteral, {
      publicColleges: JSON.stringify(publicColleges),
      privateColleges: JSON.stringify(privateColleges),
    });
    centralCard = JSON.parse(jsonText) as ExamRecord;
  }

  return { publicColleges, privateColleges, centralCard };
}

function jsLiteralToJson(source: string, identifiers: Record<string, string>): string {
  let out = '';
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];

    // Skip whitespace
    if (/\s/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    // String literals (single or double quoted)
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

    // Punctuation
    if ('{}[],:'.includes(ch)) {
      out += ch;
      i++;
      continue;
    }

    // Identifier, keyword, or number
    if (/[A-Za-z0-9_$-]/.test(ch)) {
      let token = '';
      while (i < len && /[A-Za-z0-9_$.-]/.test(source[i])) {
        token += source[i];
        i++;
      }
      // Look ahead for colon -> object key
      let j = i;
      while (j < len && /\s/.test(source[j])) j++;
      if (source[j] === ':') {
        out += JSON.stringify(token);
      } else if (token === 'true' || token === 'false' || token === 'null' || /^-?\d+(\.\d+)?$/.test(token)) {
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

  // Remove any trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, '$1');
}

export function mergeMedicalExam(exams: ExamRecord[], medical: MedicalDataResult): ExamRecord[] {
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
