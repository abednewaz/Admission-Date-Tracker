import { describe, expect, it } from 'vitest';
import snapshot from '../../data/snapshot.json';
import { getDetailedApplicationStatus } from '../admission';
import {
  buildInstitutionDirectory,
  getInstitutionPath,
  getInstitutionSlugForExam,
  resolveInstitutionBySlug,
} from '../institutions';
import type { ExamRecord, NoticeRecord } from '../../types';

const SNAPSHOT_EXAMS = (snapshot as unknown as { exams: ExamRecord[] }).exams;
const SNAPSHOT_NOTICES = (snapshot as unknown as { notices: NoticeRecord[] }).notices || [];

describe('getDetailedApplicationStatus', () => {
  it('returns Applications open when inside verified open/deadline window in Asia/Dhaka', () => {
    // 2026-12-24 12:00 BST = 2026-12-24 06:00 UTC
    const now = Date.UTC(2026, 11, 24, 6, 0, 0);
    const res = getDetailedApplicationStatus(
      {
        applicationOpenDate: '2026-12-14',
        applicationDeadline: '2027-01-03',
        examDate: '2027-01-05',
      },
      now
    );
    expect(res.code).toBe('open');
    expect(res.label).toBe('Applications open');
    expect(res.isClosingSoon).toBe(false);
  });

  it('returns Applications closing soon within 72 hours of explicit Asia/Dhaka time deadline', () => {
    // Deadline: 2027-01-03 2:00 PM BST (= 08:00 UTC)
    // Now: 2027-01-02 10:00 AM BST (= 04:00 UTC) -> 28h left
    const now = Date.UTC(2027, 0, 2, 4, 0, 0);
    const res = getDetailedApplicationStatus(
      {
        applicationOpenDate: '2026-12-14',
        applicationDeadline: '2027-01-03',
        notes: 'Application opens 14 December 2026; form deadline 3 January 2027 at 2:00 PM;',
      },
      now
    );
    expect(res.code).toBe('closing_soon');
    expect(res.label).toBe('Applications closing soon');
    expect(res.explicitDeadlineTime).toBe('2:00 PM');
  });

  it('switches to Applications closed right after explicit Asia/Dhaka deadline time on the same day', () => {
    // Deadline: 2027-01-03 2:00 PM BST (= 08:00:59 UTC)
    // Now: 2027-01-03 2:05 PM BST (= 08:05 UTC)
    const now = Date.UTC(2027, 0, 3, 8, 5, 0);
    const res = getDetailedApplicationStatus(
      {
        applicationOpenDate: '2026-12-14',
        applicationDeadline: '2027-01-03',
        notes: 'form deadline 3 January 2027 at 2:00 PM',
        examDate: '2027-01-05',
      },
      now
    );
    expect(res.code).toBe('closed');
    expect(res.label).toBe('Applications closed');
  });

  it('returns Applications upcoming when open date is in the future', () => {
    const now = Date.UTC(2026, 11, 10, 6, 0, 0);
    const res = getDetailedApplicationStatus(
      {
        applicationOpenDate: '2026-12-20',
        applicationDeadline: '2027-01-02',
      },
      now
    );
    expect(res.code).toBe('upcoming');
    expect(res.label).toBe('Applications upcoming');
  });

  it('NEVER marks applications open just because exam date is in the future', () => {
    const now = Date.UTC(2026, 11, 24, 6, 0, 0);
    const res = getDetailedApplicationStatus(
      {
        applicationOpenDate: 'Not published yet',
        applicationDeadline: 'Not published yet',
        examDate: '2027-05-15',
      },
      now
    );
    expect(res.code).toBe('unknown');
    expect(res.label).toBe('Status not confirmed');
  });
});

describe('buildInstitutionDirectory', () => {
  it('generates a unique, reachable hub for every exam card in snapshot.json', () => {
    const dir = buildInstitutionDirectory(SNAPSHOT_EXAMS, SNAPSHOT_NOTICES);
    expect(dir.size).toBeGreaterThanOrEqual(30);

    for (const exam of SNAPSHOT_EXAMS) {
      const slug = getInstitutionSlugForExam(exam);
      expect(slug).toBeTruthy();
      expect(getInstitutionPath(slug)).toBe(`/${slug}`);
      const hub = resolveInstitutionBySlug(dir, slug);
      expect(hub, `Missing hub for ${exam.id} (${exam.universityShortName})`).not.toBeNull();
      expect(hub?.exams.some((e) => e.id === exam.id)).toBe(true);
    }
  });

  it('groups IBA-JU under JU and RU IBA under RU and resolves aliases & lowercase paths', () => {
    const dir = buildInstitutionDirectory(SNAPSHOT_EXAMS, SNAPSHOT_NOTICES);
    expect(resolveInstitutionBySlug(dir, 'iba-ju')?.slug).toBe('JU');
    expect(resolveInstitutionBySlug(dir, 'RU IBA')?.slug).toBe('RU');
    expect(resolveInstitutionBySlug(dir, 'du')?.slug).toBe('DU');
    expect(resolveInstitutionBySlug(dir, 'buet')?.slug).toBe('BUET');
    expect(resolveInstitutionBySlug(dir, 'dgme')?.isMedicalCentral).toBe(true);

    const juHub = resolveInstitutionBySlug(dir, 'JU');
    expect(juHub?.exams.some((e) => e.canonicalUnitKey === 'iba_ju')).toBe(true);
    expect(juHub?.exams.filter((e) => e.canonicalUnitKey === 'iba_ju')).toHaveLength(1);
  });

  it('automatically generates a hub for any newly added future institution', () => {
    const futureExam: ExamRecord = {
      id: 'future-neu-2027',
      universityName: 'Northern Example University (NEU)',
      universityShortName: 'NEU',
      unit: 'Unit A — Engineering',
      admissionType: 'Public',
      officialUrl: 'https://neu.example.edu.bd/',
      examDate: '2027-06-10',
    };
    const dir = buildInstitutionDirectory([...SNAPSHOT_EXAMS, futureExam], SNAPSHOT_NOTICES);
    const hub = resolveInstitutionBySlug(dir, 'neu');
    expect(hub).not.toBeNull();
    expect(hub?.slug).toBe('NEU');
    expect(hub?.exams).toHaveLength(1);
  });
});
