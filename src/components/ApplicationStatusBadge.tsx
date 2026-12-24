import { AlertCircle, CheckCircle2, Clock, HelpCircle, XCircle } from 'lucide-react';
import { getDetailedApplicationStatus } from '../lib/admission';
import type { ExamRecord, Language } from '../types';

interface ApplicationStatusBadgeProps {
  exam: Partial<ExamRecord>;
  nowMs: number;
  language: Language;
  compact?: boolean;
  showDetail?: boolean;
  className?: string;
}

export function ApplicationStatusBadge({
  exam,
  nowMs,
  language,
  compact = false,
  showDetail = false,
  className = '',
}: ApplicationStatusBadgeProps) {
  const status = getDetailedApplicationStatus(exam, nowMs, language);

  const styleMap = {
    open: {
      box: 'border-[var(--good)]/45 bg-[var(--good-soft)] text-[var(--good)]',
      Icon: CheckCircle2,
    },
    closing_soon: {
      box: 'border-[var(--warn)]/50 bg-[var(--warn-soft)] text-[var(--warn)]',
      Icon: AlertCircle,
    },
    upcoming: {
      box: 'border-[var(--pri)]/45 bg-[var(--pri-soft)] text-[var(--pri)]',
      Icon: Clock,
    },
    closed: {
      box: 'border-[var(--danger)]/45 bg-[var(--danger-soft,color-mix(in_oklch,var(--danger)_12%,transparent))] text-[var(--danger)]',
      Icon: XCircle,
    },
    unknown: {
      box: 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)]',
      Icon: HelpCircle,
    },
  } as const;

  const { box, Icon } = styleMap[status.code];
  const displayText = compact ? status.shortLabel : status.label;

  return (
    <div className={`min-w-0 ${className}`}>
      <span
        role="status"
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-bold leading-none max-w-full ${box}`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{displayText}</span>
      </span>
      {showDetail && status.detail && (
        <p className="mt-1 text-[11px] font-medium text-[var(--muted)] leading-snug break-words">
          {status.detail}
        </p>
      )}
    </div>
  );
}
