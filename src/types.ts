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

export type RequirementGroupKey =
  | 'science'
  | 'business'
  | 'humanities'
  | 'madrasa'
  | 'technical'
  | 'oLevelALevel'
  | 'others';

export type ExamDateStatus = 'confirmed' | 'tentative' | 'postponed' | 'rescheduled' | 'cancelled';
export type ExamDateType = 'exact' | 'range' | 'preliminary' | 'final' | 'written' | 'mcq';

export interface FieldProvenanceEntry {
  aiValue?: unknown;
  manualValue?: unknown;
  activeSource: 'ai' | 'manual';
  updatedAt?: string;
  sourceUrl?: string;
  documentHash?: string;
  confidence?: number;
  ocrMethod?: string;
  pageNumber?: number;
  editor?: string;
  overrideActive?: boolean;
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
  examDateStatus?: ExamDateStatus;
  examDateType?: ExamDateType;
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
  requirementsByGroup?: Partial<Record<RequirementGroupKey, RequirementGroupDetail | string>>;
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
  fieldProvenance?: Record<string, FieldProvenanceEntry>;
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

export interface MonitoringErrorEntry {
  university: string;
  shortName: string;
  error: string;
  at: string;
}

export interface UnitCompletenessInfo {
  expectedCount: number;
  verifiedCount: number;
  presentKeys: string[];
  missingKeys: string[];
  missingLabels: string[];
  missingRegularUnits?: string[];
  missingIbaJu?: boolean;
  complete: boolean;
  warnings?: string[];
}

export interface IncompleteUniversityAlert extends UnitCompletenessInfo {
  slug: string;
  shortName: string;
  name: string;
}

export interface MonitoredUniversityStatus {
  slug: string;
  name: string;
  shortName: string;
  institutionType: string;
  conductsAdmissionTest: boolean;
  lastScannedAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: string;
  lastError: string | null;
  admissionPortalUrl: string | null;
  unitCompleteness?: UnitCompletenessInfo;
}

export interface MonitoringStatusSummary {
  runKey?: string | null;
  mode?: string;
  timezone: string;
  status: string;
  totalMonitoredUniversities: number;
  excludedNonTestUniversities: number;
  successfullyScannedUniversities: number;
  failedScans: number;
  newlyDetectedCirculars: number;
  autoPublishedBoxes: number;
  updatedCirculars: number;
  heldForReview: number;
  newlyDiscoveredUniversities: number;
  ocrPagesProcessed: number;
  incompleteMultiUnitCount?: number;
  incompleteMultiUnitUniversities?: IncompleteUniversityAlert[];
  lastSuccessfulScanAt: string | null;
  durationSec?: number;
  recentErrors: MonitoringErrorEntry[];
  universities?: MonitoredUniversityStatus[];
  source?: 'supabase' | 'github' | 'snapshot';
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
  manualReview?: boolean;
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

export type DataSyncStatus = 'live' | 'cached' | 'bundled-fallback';

export interface LiveAdmissionPayload {
  exams: ExamRecord[];
  notices: NoticeRecord[];
  medicalColleges: {
    public: string[];
    private: string[];
  };
  systemStatus: SystemStatus;
  monitoringSummary?: MonitoringStatusSummary;
  source?: 'github' | 'snapshot';
  fetchedAt?: string;
}

export interface ReviewItem {
  id: string | number;
  rating: number;
  review: string;
  name: string;
  created_at: string;
}

export type AppearanceMode = 'dark' | 'light';
export type Language = 'en' | 'bn';
export type ExamSectionFilter = 'upcoming' | 'all' | 'finished';
export type AdmissionTypeFilter = 'all' | 'Public' | 'Private';
export type ViewMode = 'grid' | 'list';
export type StaticAppRoute =
  | '/'
  | '/calendar'
  | '/notices'
  | '/tools'
  | '/about'
  | '/contact'
  | '/disclaimer'
  | '/privacy';
export type AppRoute = StaticAppRoute | `/${string}`;
