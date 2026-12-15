import type { ExamRecord, NoticeRecord, SystemStatus } from '../server/dataParser.ts';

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
  incompleteMultiUnitUniversities?: Array<UnitCompletenessInfo & { slug: string; shortName: string; name: string }>;
  lastSuccessfulScanAt: string | null;
  durationSec?: number;
  recentErrors: MonitoringErrorEntry[];
  universities?: MonitoredUniversityStatus[];
  source?: 'supabase' | 'github' | 'snapshot';
}

export interface AdmissionDataPayload {
  exams: ExamRecord[];
  notices: NoticeRecord[];
  medicalColleges: {
    public: string[];
    private: string[];
  };
  systemStatus: SystemStatus;
  monitoringSummary?: MonitoringStatusSummary;
  source: 'github' | 'snapshot';
  fetchedAt: string;
}

export function loadFromGitHub(): Promise<AdmissionDataPayload>;
export function loadFromLocalSnapshot(): Promise<AdmissionDataPayload>;
export function getMonitoringStatus(forceRefresh?: boolean): Promise<MonitoringStatusSummary>;
export function sanitizeMonitoringSummary(raw: unknown, source?: string): MonitoringStatusSummary;
export function resetDataServiceCache(): void;
export function getAdmissionData(forceRefresh?: boolean): Promise<AdmissionDataPayload>;
