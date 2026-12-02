import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ExamRecord } from '../types';
import { UniversityDetailsBody } from './UniversityDetailsBody';
import { UniversityLogo } from './UniversityLogo';

interface UniversityDetailModalProps {
  exam: ExamRecord | null;
  onClose: () => void;
}

export function UniversityDetailModal({ exam, onClose }: UniversityDetailModalProps) {
  const { t } = useApp();

  useEffect(() => {
    if (!exam) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [exam, onClose]);

  if (!exam) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shared-exam-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-modal w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-start gap-3 min-w-0">
            <UniversityLogo exam={exam} size="lg" />
            <div className="min-w-0">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--pri)]">
                {exam.universityShortName} · {exam.admissionType}
              </div>
              <h2 id="shared-exam-title" className="text-lg sm:text-xl font-extrabold text-[var(--text)] mt-0.5">
                {exam.universityName}
              </h2>
              <p className="text-sm text-[var(--muted)] mt-0.5">{exam.unit}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="h-10 w-10 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <UniversityDetailsBody exam={exam} />
      </div>
    </div>
  );
}
