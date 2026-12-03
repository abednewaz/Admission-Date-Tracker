import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Bookmark, BookmarkCheck, ChevronDown, Check, Share2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  fieldValue,
  getApplicationStatus,
  getCountdownStatus,
  getLiveCountdown,
} from '../lib/admission';
import type { ExamRecord, ViewMode } from '../types';
import { UniversityDetailsBody } from './UniversityDetailsBody';
import { UniversityLogo } from './UniversityLogo';

interface UniversityCardProps {
  exam: ExamRecord;
  viewMode: ViewMode;
  expanded: boolean;
  onToggleExpand: () => void;
  index: number;
}

export function UniversityCard({
  exam,
  viewMode,
  expanded,
  onToggleExpand,
  index,
}: UniversityCardProps) {
  const { isMarked, toggleMarked, nowMs } = useApp();
  const cardRef = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(index < 8);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '60px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  const marked = isMarked(exam.universityName);
  const cd = getCountdownStatus(exam.examDate);
  const live = getLiveCountdown(exam, nowMs);
  const app = getApplicationStatus(exam);

  const handleShare = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const shareUrl = new URL(window.location.href);
    shareUrl.pathname = '/';
    shareUrl.search = '';
    shareUrl.searchParams.set('share', exam.id);
    const url = shareUrl.toString();

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${exam.universityShortName} — ${exam.unit}`,
          text: `${exam.universityName} (${exam.unit}) · ${fieldValue(exam, 'examDate')}`,
          url,
        });
        return;
      } catch {
        // Fall through to clipboard when native sharing is cancelled/unavailable.
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Ignore clipboard restrictions.
    }
  };

  // Live countdown timer is active only when the university is marked; unmarked cards show default status writing
  const countdownDisplay = exam.courtSuspended
    ? 'Court suspended'
    : marked && live.state === 'active'
      ? live.text
      : cd.l;

  const statusToneClass =
    exam.courtSuspended || exam.dateChanged
      ? 'text-[var(--warn)]'
      : cd.s === 'tod' || cd.s === 'tom'
        ? 'text-[var(--accent)]'
        : cd.s === 'fin'
          ? 'text-[var(--muted)]'
          : 'text-[var(--pri)]';

  const spanClass = expanded && viewMode === 'grid' ? 'sm:col-span-2 lg:col-span-3' : '';

  return (
    <article
      ref={cardRef}
      data-tour={index === 0 ? 'exam-card' : undefined}
      style={{ transitionDelay: `${Math.min(index, 6) * 24}ms` }}
      className={`reveal-card ${visible ? 'is-visible' : ''} ${spanClass} rounded-2xl border bg-[var(--surface)] shadow-[var(--shadow-card)] ${
        expanded
          ? 'border-[var(--pri)] ring-1 ring-[var(--pri)]/30 p-4 sm:p-5'
          : 'border-[var(--border)] hover:border-[var(--pri)]/60 p-3.5 sm:p-4'
      }`}
    >
      <div
        className={`flex gap-3 ${
          viewMode === 'list' || expanded
            ? 'flex-row items-center justify-between'
            : 'flex-col sm:flex-row sm:items-start sm:justify-between'
        }`}
      >
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="flex-1 min-w-0 text-left flex items-start gap-3 cursor-pointer group focus:outline-none"
        >
          <UniversityLogo exam={exam} size={viewMode === 'list' ? 'sm' : 'md'} />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--text)] group-hover:text-[var(--pri)] transition-colors">
                {exam.universityShortName}
              </span>
              <span className="text-[11px] font-medium text-[var(--muted)]">
                · {exam.admissionType}
              </span>
              {exam.dateChanged && (
                <span className="text-[11px] font-bold text-[var(--warn)]">· Date Changed</span>
              )}
            </div>

            <p className="text-xs sm:text-sm font-medium text-[var(--muted)] line-clamp-2 mt-0.5 leading-snug">
              {exam.universityName}
              {exam.unit ? ` — ${exam.unit}` : ''}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">
                {fieldValue(exam, 'examDate')}
              </span>
              <span className={`font-mono font-bold tabular-nums ${statusToneClass}`}>
                {countdownDisplay}
              </span>
              {viewMode === 'list' && (
                <span
                  className={`hidden sm:inline font-semibold ${
                    app.tone === 'closed'
                      ? 'text-[var(--danger)]'
                      : app.tone === 'ongoing'
                        ? 'text-[var(--good)]'
                        : 'text-[var(--muted)]'
                  }`}
                >
                  · {app.label}
                </span>
              )}
            </div>
          </div>
        </button>

        <div
          className={`flex items-center gap-1 shrink-0 ${
            viewMode === 'grid' && !expanded ? 'self-end sm:self-start' : ''
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleMarked(exam.universityName);
            }}
            aria-label={
              marked
                ? `Remove ${exam.universityShortName} bookmark`
                : `Bookmark ${exam.universityShortName}`
            }
            title={marked ? 'Marked' : 'Mark University'}
            className={`h-10 w-10 flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
              marked
                ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
            }`}
          >
            {marked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={(e) => void handleShare(e)}
            aria-label={copied ? 'Share link copied' : `Share ${exam.universityShortName}`}
            title={copied ? 'Link copied' : 'Share'}
            className="h-10 w-10 flex items-center justify-center rounded-xl text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--pri)] transition-colors cursor-pointer"
          >
            {copied ? <Check className="h-4 w-4 text-[var(--good)]" /> : <Share2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={expanded ? 'Collapse details' : 'Expand details'}
            className="h-10 w-10 flex items-center justify-center rounded-xl text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] transition-colors cursor-pointer"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-300 ${
                expanded ? 'rotate-180 text-[var(--pri)]' : ''
              }`}
            />
          </button>
        </div>
      </div>

      <div className="expand-panel" data-open={expanded}>
        <div>
          {expanded && (
            <div className="mt-3">
              <UniversityDetailsBody exam={exam} />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
