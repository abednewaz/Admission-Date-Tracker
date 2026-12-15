import type { ExamRecord, MedicalDataResult, NoticeRecord, SystemStatus } from './dataParser.ts';
import {
  getAdmissionData as getAdmissionDataCore,
  getMonitoringStatus as getMonitoringStatusCore,
  loadFromGitHub as loadFromGitHubCore,
  loadFromLocalSnapshot as loadFromLocalSnapshotCore,
  resetDataServiceCache as resetDataServiceCacheCore,
  type MonitoringStatusSummary,
} from '../api/_admissionData.js';

export interface LiveAdmissionPayload {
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

export async function loadFromGitHub(): Promise<LiveAdmissionPayload> {
  return (await loadFromGitHubCore()) as LiveAdmissionPayload;
}

export async function loadFromLocalSnapshot(): Promise<LiveAdmissionPayload> {
  return (await loadFromLocalSnapshotCore()) as LiveAdmissionPayload;
}

export async function getMonitoringStatus(forceRefresh = false): Promise<MonitoringStatusSummary> {
  return await getMonitoringStatusCore(forceRefresh);
}

export function resetDataServiceCache(): void {
  resetDataServiceCacheCore();
}

export async function getAdmissionData(forceRefresh = false): Promise<LiveAdmissionPayload> {
  return (await getAdmissionDataCore(forceRefresh)) as LiveAdmissionPayload;
}

export type { MedicalDataResult, MonitoringStatusSummary };
