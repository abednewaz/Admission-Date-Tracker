import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Check, Share2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  fieldValue,
  getCountdownStatus,
  getLiveCountdown,
  getScheduleStatusInfo,
} from '../lib/admission';
import { getInstitutionPath, getInstitutionSlugForExam } from '../lib/institutions';
import { shareExam } from '../lib/share';
import type { ExamRecord, ViewMode } from '../types';
import { ApplicationStatusBadge } from './ApplicationStatusBadge';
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
  const { isMarked, toggleMarked, navigateToInstitution, nowMs, language, t } = useApp();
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
  const sched = getScheduleStatusInfo(exam, language);
  const hubSlug = getInstitutionSlugForExam(exam);
  const hubPath = getInstitutionPath(hubSlug);

  const countdownDisplay = exam.courtSuspended
    ? (isBn ? 'আদালতের স্থগিতাদেশ' : 'Court suspended')
    : sched.suppressCountdown && sched.kind !== 'unknown'
      ? sched.summaryText
      : marked && live.state === 'active'
        ? live.text
        : cd.l;

  const statusToneClass =
    exam.courtSuspended || exam.dateChanged || sched.tone === 'warn'
      ? 'text-[var(--warn)]'
      : sched.tone === 'danger'
        ? 'text-[var(--danger)]'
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

  const handleSeeMoreClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    navigateToInstitution(hubSlug);
  };

  return (
    <article
      ref={cardRef}
      data-tour={index === 0 ? 'exam-card' : undefined}
      style={{ transitionDelay: `${Math.min(index, 6) * 24}ms` }}
      className={`reveal-card ${visible ? 'is-visible' : ''} min-w-0 flex flex-col justify-between rounded-2xl border bg-[var(--surface)] p-3.5 sm:p-4.5 ${
        marked
          ? 'border-[var(--pri)]/55 shadow-[var(--shadow-card)]'
          : 'border-[var(--border)] hover:border-[var(--pri)]/45 hover:shadow-[var(--shadow-card)]'
      } ${isGridCard ? 'h-full' : ''}`}
    >
      {isGridCard ? (
        <>
          <button
            type="button"
            onClick={() => onOpenDetails(exam)}
            className="w-full min-w-0 text-left flex flex-col cursor-pointer group focus-visible:outline-2 focus-visible:outline-[var(--pri)] rounded-xl"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <UniversityLogo exam={exam} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--text)] group-hover:text-[var(--pri)] transition-colors truncate">
                    {exam.universityShortName}
                  </span>
                  {marked && (
                    <span className="text-[11px] font-bold text-[var(--accent)] shrink-0">
                      {t.marked}
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-medium text-[var(--muted)] truncate">
                  {typeLabel}
                  {sched.badgeLabel && sched.kind !== 'confirmed' ? (
                    <span className={`font-bold ${sched.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}`}>
                      {' '}· {sched.badgeLabel}
                    </span>
                  ) : null}
                  {exam.dateChanged ? (
                    <span className="font-bold text-[var(--warn)]"> · {t.dateChanged}</span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mt-2.5">
              <ApplicationStatusBadge exam={exam} nowMs={nowMs} language={language} />
            </div>

            <p className="mt-2.5 text-xs sm:text-sm font-semibold text-[var(--text)]/90 line-clamp-2 break-words leading-snug">
              {exam.universityName}
              {exam.unit ? ` — ${exam.unit}` : ''}
            </p>

            <div className="mt-2.5 space-y-0.5 text-xs min-w-0">
              <div className="font-semibold text-[var(--text)] break-words">
                {dateDisplay}
              </div>
              <div className={`font-mono font-bold tabular-nums break-words ${statusToneClass}`}>
                {countdownDisplay}
              </div>
            </div>
          </button>

          <div className="mt-3.5 pt-3 border-t border-[var(--border)]/75 flex items-center justify-between gap-1.5 min-w-0">
            <a
              href={hubPath}
              onClick={handleSeeMoreClick}
              data-hub-link="true"
              className="btn-press text-xs font-extrabold text-[var(--pri)] hover:text-[var(--accent)] hover:underline whitespace-nowrap shrink-0 rounded-lg py-1"
            >
              {t.seeMoreHub}
            </a>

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
                className={`btn-press h-8 w-8 sm:h-9 sm:w-9 flex items-center justify-center rounded-lg border cursor-pointer ${
                  copied
                    ? 'border-[var(--good)]/50 bg-[var(--good-soft)] text-[var(--good)]'
                    : 'border-[var(--border)] bg-[var(--bg)]/80 text-[var(--muted)] hover:border-[var(--pri)] hover:text-[var(--pri)]'
                }`}
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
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
                className={`btn-press h-8 w-8 sm:h-9 sm:w-9 flex items-center justify-center rounded-lg cursor-pointer ${
                  marked
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`}
              >
                {marked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onOpenDetails(exam)}
            className="flex-1 min-w-0 text-left flex items-start gap-2.5 sm:gap-3.5 cursor-pointer group focus-visible:outline-2 focus-visible:outline-[var(--pri)] rounded-xl"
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
                {marked && (
                  <span className="text-[11px] font-bold text-[var(--accent)]">· {t.marked}</span>
                )}
                {sched.badgeLabel && sched.kind !== 'confirmed' && (
                  <span className={`text-[11px] font-bold ${sched.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}`}>
                    · {sched.badgeLabel}
                  </span>
                )}
                {exam.dateChanged && (
                  <span className="text-[11px] font-bold text-[var(--warn)]">· {t.dateChanged}</span>
                )}
              </div>

              <div className="mt-1.5">
                <ApplicationStatusBadge exam={exam} nowMs={nowMs} language={language} />
              </div>

              <p className="text-xs sm:text-sm font-medium text-[var(--muted)] line-clamp-2 break-words mt-1.5 leading-snug">
                {exam.universityName}
                {exam.unit ? ` — ${exam.unit}` : ''}
              </p>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="font-semibold text-[var(--text)]">
                  {dateDisplay}
                </span>
                <span className={`font-mono font-bold tabular-nums ${statusToneClass}`}>
                  {countdownDisplay}
                </span>
              </div>
            </div>
          </button>

          <div className="flex items-center justify-between sm:justify-end gap-2 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-[var(--border)]/70 shrink-0">
            <a
              href={hubPath}
              onClick={handleSeeMoreClick}
              data-hub-link="true"
              className="btn-press inline-flex items-center h-9 px-3 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] text-xs font-extrabold whitespace-nowrap transition-colors"
            >
              {t.seeMoreHub}
            </a>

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
                className={`btn-press h-9 w-9 flex items-center justify-center rounded-xl border text-xs font-bold cursor-pointer ${
                  copied
                    ? 'border-[var(--good)]/50 bg-[var(--good-soft)] text-[var(--good)]'
                    : 'border-[var(--border)] bg-[var(--bg)]/80 text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)]'
                }`}
              >
                {copied ? <Check className="h-4 w-4 shrink-0" /> : <Share2 className="h-4 w-4 shrink-0" />}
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
                className={`btn-press h-9 w-9 flex items-center justify-center rounded-xl cursor-pointer ${
                  marked
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`}
              >
                {marked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
