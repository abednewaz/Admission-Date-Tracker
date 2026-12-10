import type { ExamRecord, NoticeRecord, SystemStatus } from '../server/dataParser.ts';

export interface AdmissionDataPayload {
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

export function loadFromGitHub(): Promise<AdmissionDataPayload>;
export function loadFromLocalSnapshot(): Promise<AdmissionDataPayload>;
export function resetDataServiceCache(): void;
export function getAdmissionData(forceRefresh?: boolean): Promise<AdmissionDataPayload>;
