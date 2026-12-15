export interface RequirementGroupDetail {
  eligible: boolean | null;
  text: string;
  previousText?: string;
}

export type RequirementGroupKey =
  | 'science'
  | 'business'
  | 'humanities'
  | 'madrasa'
  | 'technical'
  | 'oLevelALevel'
  | 'others';

export interface ExamRecord {
  id: string;
  universityName: string;
  universityShortName: string;
  unit: string;
  admissionType: string;
  applicationOpenDate?: string;
  applicationDeadline?: string;
  examDate?: string | null;
  examTime?: string;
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
export type AppRoute =
  | '/'
  | '/calendar'
  | '/notices'
  | '/tools'
  | '/about'
  | '/contact'
  | '/disclaimer'
  | '/privacy';
