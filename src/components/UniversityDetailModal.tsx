import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDialogA11y } from '../hooks/useDialogA11y';
import type { ExamRecord } from '../types';
import { UniversityDetailsBody } from './UniversityDetailsBody';
import { UniversityLogo } from './UniversityLogo';

interface UniversityDetailModalProps {
  exam: ExamRecord | null;
  onClose: () => void;
}

export function UniversityDetailModal({ exam, onClose }: UniversityDetailModalProps) {
  const { language, t } = useApp();
  const dialogRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(Boolean(exam));
  useDialogA11y(Boolean(exam), dialogRef, onClose);

  if (!exam || typeof document === 'undefined') return null;

  const isBn = language === 'bn';
  const typeLabel = isBn
    ? exam.admissionType === 'Public'
      ? t.publicType
      : exam.admissionType === 'Private'
        ? t.privateType
        : exam.admissionType
    : exam.admissionType;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shared-exam-title"
      className="animate-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="animate-modal w-full max-w-2xl max-h-[88svh] sm:max-h-[90vh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-[var(--border)]/60">
          <div className="flex items-start gap-3 min-w-0">
            <UniversityLogo exam={exam} size="lg" />
            <div className="min-w-0">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--pri)] break-words">
                {exam.universityShortName} · {typeLabel}
              </div>
              <h2
                id="shared-exam-title"
                className="text-base sm:text-xl font-extrabold text-[var(--text)] mt-0.5 break-words leading-snug"
              >
                {exam.universityName}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5 break-words">{exam.unit}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="btn-press h-10 w-10 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 pb-5 sm:pb-6">
          <UniversityDetailsBody exam={exam} />
        </div>
      </div>
    </div>,
    document.body
  );
}
