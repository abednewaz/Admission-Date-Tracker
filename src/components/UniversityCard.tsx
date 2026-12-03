import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Check, ChevronRight, Share2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  fieldValue,
  getApplicationStatus,
  getCountdownStatus,
  getLiveCountdown,
} from '../lib/admission';
import { shareExam } from '../lib/share';
import type { ExamRecord, ViewMode } from '../types';
import { UniversityLogo } from './UniversityLogo';

interface UniversityCardProps {
  exam: ExamRecord;
  viewMode: ViewMode;
  onOpenDetails: (exam: ExamRecord) => void;
  index: number;
}

export function UniversityCard({
  exam,
  viewMode,
  onOpenDetails,
  index,
}: UniversityCardProps) {
  const { isMarked, toggleMarked, nowMs, language, t } = useApp();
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

  const isBn = language === 'bn';
  const marked = isMarked(exam.universityName);
  const cd = getCountdownStatus(exam.examDate, undefined, language);
  const live = getLiveCountdown(exam, nowMs);
  const app = getApplicationStatus(exam, undefined, language);

  // Live countdown timer is active only when the university is marked; unmarked cards show default status writing
  const countdownDisplay = exam.courtSuspended
    ? (isBn ? 'আদালতের স্থগিতাদেশ' : 'Court suspended')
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

  const typeLabel = isBn
    ? exam.admissionType === 'Public'
      ? t.publicType
      : exam.admissionType === 'Private'
        ? t.privateType
        : exam.admissionType
    : exam.admissionType;

  const rawDateText = fieldValue(exam, 'examDate');
  const dateDisplay =
    isBn && rawDateText === 'Not published yet'
      ? 'এখনো প্রকাশিত হয়নি'
      : isBn && rawDateText === 'Better check Yourself'
        ? 'অফিশিয়াল সাইটে যাচাই করুন'
        : rawDateText;

  const isGridCard = viewMode === 'grid';

  const handleCardShare = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const outcome = await shareExam(exam);
    if (outcome === 'copied') {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <article
      ref={cardRef}
      data-tour={index === 0 ? 'exam-card' : undefined}
      style={{ transitionDelay: `${Math.min(index, 6) * 24}ms` }}
      className={`reveal-card ${visible ? 'is-visible' : ''} min-w-0 flex flex-col justify-between rounded-2xl border border-[var(--border)] hover:border-[var(--pri)]/60 bg-[var(--surface)] shadow-[var(--shadow-card)] p-3 sm:p-4 ${
        isGridCard ? 'h-full' : ''
      }`}
    >
      {isGridCard ? (
        /* Grid View Card: adapts seamlessly to 1-col (<360px), 2-col (mobile/tablet), and 3-col (desktop) */
        <>
          <button
            type="button"
            onClick={() => onOpenDetails(exam)}
            className="w-full min-w-0 text-left flex flex-col cursor-pointer group focus-visible:outline-2 focus-visible:outline-[var(--pri)] rounded-xl"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <UniversityLogo exam={exam} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-xs sm:text-sm font-extrabold tracking-tight text-[var(--text)] group-hover:text-[var(--pri)] transition-colors truncate">
                    {exam.universityShortName}
                  </span>
                </div>
                <div className="text-[11px] font-medium text-[var(--muted)] truncate">
                  {typeLabel}
                  {exam.dateChanged ? (
                    <span className="font-bold text-[var(--warn)]"> · {t.dateChanged}</span>
                  ) : null}
                </div>
              </div>
            </div>

            <p className="mt-2.5 text-xs sm:text-sm font-semibold text-[var(--text)]/90 line-clamp-2 break-words leading-snug">
              {exam.universityName}
              {exam.unit ? ` — ${exam.unit}` : ''}
            </p>

            <div className="mt-2.5 space-y-0.5 text-[11px] sm:text-xs min-w-0">
              <div className="font-semibold text-[var(--text)] break-words">
                {dateDisplay}
              </div>
              <div className={`font-mono font-bold tabular-nums break-words ${statusToneClass}`}>
                {countdownDisplay}
              </div>
            </div>
          </button>

          {/* Grid Card Action Footer: Share (never opens modal) + Bookmark + View Details */}
          <div className="mt-3 pt-2.5 border-t border-[var(--border)]/70 flex items-center justify-between gap-1.5 min-w-0">
            <button
              type="button"
              data-card-share="true"
              onClick={(e) => void handleCardShare(e)}
              aria-label={
                copied
                  ? `${t.linkCopied} (${exam.universityShortName})`
                  : `${t.share} ${exam.universityShortName}`
              }
              title={t.share}
              className={`h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer min-w-0 shrink-0 ${
                copied
                  ? 'border-[var(--good)]/50 bg-[var(--good-soft)] text-[var(--good)]'
                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)]'
              }`}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Share2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{copied ? t.copiedShort : t.share}</span>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMarked(exam.universityName);
                }}
                aria-label={
                  marked
                    ? `${t.unmark} ${exam.universityShortName}`
                    : `${t.markUniversity} ${exam.universityShortName}`
                }
                aria-pressed={marked}
                title={marked ? t.marked : t.markUniversity}
                className={`h-8 w-8 sm:h-9 sm:w-9 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  marked
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`}
              >
                {marked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDetails(exam);
                }}
                aria-label={
                  isBn
                    ? `${exam.universityShortName} বিস্তারিত দেখুন`
                    : `View ${exam.universityShortName} details`
                }
                title={isBn ? 'বিস্তারিত দেখুন' : 'View details'}
                className="h-8 w-8 sm:h-9 sm:w-9 flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] transition-colors cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </>
      ) : (
        /* List View Row: opens full UniversityDetailModal on click */
        <div className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onOpenDetails(exam)}
            className="flex-1 min-w-0 text-left flex items-start gap-2.5 sm:gap-3 cursor-pointer group focus-visible:outline-2 focus-visible:outline-[var(--pri)] rounded-xl"
          >
            <UniversityLogo exam={exam} size="sm" />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--text)] group-hover:text-[var(--pri)] transition-colors">
                  {exam.universityShortName}
                </span>
                <span className="text-[11px] font-medium text-[var(--muted)]">
                  · {typeLabel}
                </span>
                {exam.dateChanged && (
                  <span className="text-[11px] font-bold text-[var(--warn)]">· {t.dateChanged}</span>
                )}
              </div>

              <p className="text-xs sm:text-sm font-medium text-[var(--muted)] line-clamp-2 break-words mt-0.5 leading-snug">
                {exam.universityName}
                {exam.unit ? ` — ${exam.unit}` : ''}
              </p>

              <div className="mt-1.5 sm:mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="font-semibold text-[var(--text)]">
                  {dateDisplay}
                </span>
                <span className={`font-mono font-bold tabular-nums ${statusToneClass}`}>
                  {countdownDisplay}
                </span>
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
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-card-share="true"
              onClick={(e) => void handleCardShare(e)}
              aria-label={
                copied
                  ? `${t.linkCopied} (${exam.universityShortName})`
                  : `${t.share} ${exam.universityShortName}`
              }
              title={t.share}
              className={`h-9 w-9 sm:w-auto sm:px-2.5 flex items-center justify-center gap-1 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                copied
                  ? 'border-[var(--good)]/50 bg-[var(--good-soft)] text-[var(--good)]'
                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)]'
              }`}
            >
              {copied ? <Check className="h-4 w-4 shrink-0" /> : <Share2 className="h-4 w-4 shrink-0" />}
              <span className="hidden sm:inline">{copied ? t.copiedShort : t.share}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleMarked(exam.universityName);
              }}
              aria-label={
                marked
                  ? `${t.unmark} ${exam.universityShortName}`
                  : `${t.markUniversity} ${exam.universityShortName}`
              }
              aria-pressed={marked}
              title={marked ? t.marked : t.markUniversity}
              className={`h-9 w-9 sm:h-10 sm:w-10 flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                marked
                  ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                  : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
              }`}
            >
              {marked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenDetails(exam);
              }}
              aria-label={
                isBn
                  ? `${exam.universityShortName} বিস্তারিত দেখুন`
                  : `View ${exam.universityShortName} details`
              }
              title={isBn ? 'বিস্তারিত দেখুন' : 'View details'}
              className="h-9 w-9 sm:h-10 sm:w-10 flex items-center justify-center rounded-xl text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] transition-colors cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
