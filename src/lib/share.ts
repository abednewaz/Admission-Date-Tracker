import { fieldValue } from './admission';
import type { ExamRecord } from '../types';

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export function buildExamShareUrl(examId: string): string {
  if (typeof window === 'undefined') {
    return `https://www.admissiontracker.site/?share=${encodeURIComponent(examId)}`;
  }
  const u = new URL(window.location.href);
  u.pathname = '/';
  u.search = '';
  u.searchParams.set('share', examId);
  return u.toString();
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  return fallbackCopyText(text);
}

export async function shareExam(exam: Pick<ExamRecord, 'id' | 'universityShortName' | 'universityName' | 'unit' | 'examDate' | 'courtSuspended' | 'courtStatusLabel' | 'status'>): Promise<ShareOutcome> {
  const url = buildExamShareUrl(exam.id);

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: `${exam.universityShortName} — ${exam.unit}`,
        text: `${exam.universityName} (${exam.unit}) · ${fieldValue(exam, 'examDate')}`,
        url,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to clipboard copy when Web Share is unavailable/blocked
    }
  }

  const copied = await copyToClipboard(url);
  return copied ? 'copied' : 'failed';
}

export function buildInstitutionShareUrl(slug: string): string {
  const clean = encodeURIComponent(String(slug || '').trim().toUpperCase());
  if (typeof window === 'undefined') {
    return `https://www.admissiontracker.site/${clean}`;
  }
  const u = new URL(window.location.href);
  u.pathname = `/${clean}`;
  u.search = '';
  u.hash = '';
  return u.toString();
}

export async function shareInstitution(hub: { slug: string; shortName: string; name: string }): Promise<ShareOutcome> {
  const url = buildInstitutionShareUrl(hub.slug);
  const title = `${hub.shortName} Admission Hub — ${hub.name}`;
  const text = `Check ${hub.name} (${hub.shortName}) application status, exam dates, fees, eligibility, and official circulars on Admission Tracker.`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  const copied = await copyToClipboard(url);
  return copied ? 'copied' : 'failed';
}
