import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  CalendarClock,
  ChevronRight,
  LayoutGrid,
  List,
  Search,
  X,
} from 'lucide-react';
import { HelpersStrip } from '../components/HelpersStrip';
import { ReviewsSection } from '../components/ReviewsSection';
import { UniversityCard } from '../components/UniversityCard';
import { UniversityDetailModal } from '../components/UniversityDetailModal';
import { UniversityLogo } from '../components/UniversityLogo';
import { safeHttpUrl, useApp } from '../context/AppContext';
import {
  compareExamRecords,
  EXAM_CATEGORIES,
  fieldValue,
  filterExams,
  findNearestUpcomingExam,
  getCountdownStatus,
  getLiveCountdown,
  todayBD,
} from '../lib/admission';
import type { AdmissionTypeFilter, ExamRecord, ExamSectionFilter } from '../types';

const INITIAL_VISIBLE_LIMIT = 24;

export function HomePage() {
  const {
    exams,
    systemStatus,
    nowMs,
    isMarked,
    toggleMarked,
    query,
    setQuery,
    statusFilter,
    setStatusFilter,
    typeFilter,
    setTypeFilter,
    categoryFilter,
    setCategoryFilter,
    viewMode,
    setViewMode,
    t,
  } = useApp();

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [heroModalExam, setHeroModalExam] = useState<ExamRecord | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);

  const todayStr = todayBD(new Date(nowMs));
  const nextExam = useMemo(() => findNearestUpcomingExam(exams, nowMs), [exams, nowMs]);
  const nextCountdown = useMemo(() => getLiveCountdown(nextExam, nowMs), [nextExam, nowMs]);

  const court = systemStatus?.courtAdmissionSuspension;
  const courtSourceHref = safeHttpUrl(court?.sourceUrl);

  const filteredExams = useMemo(() => {
    const list = filterExams(exams, {
      query,
      section: statusFilter,
      typeFilter,
      categoryFilter,
      todayStr,
    });
    return list.slice().sort(compareExamRecords);
  }, [exams, query, statusFilter, typeFilter, categoryFilter, todayStr]);

  const stats = useMemo(() => {
    const uniqueUnis = new Set<string>();
    let upcomingCount = 0;
    let datedCount = 0;
    for (const e of exams) {
      uniqueUnis.add(e.universityName);
      const cd = getCountdownStatus(e.examDate, todayStr);
      if (cd.s === 'up' || cd.s === 'tod' || cd.s === 'tom') {
        upcomingCount++;
      }
      if (cd.d !== null) {
        datedCount++;
      }
    }
    return {
      upcomingCount,
      universitiesCount: uniqueUnis.size,
      datedCount,
    };
  }, [exams, todayStr]);

  const isFiltering = Boolean(query.trim()) || typeFilter !== 'all' || categoryFilter !== 'all';
  const displayedExams =
    isFiltering || showAllRows ? filteredExams : filteredExams.slice(0, INITIAL_VISIBLE_LIMIT);
  const hasMore = !isFiltering && !showAllRows && filteredExams.length > INITIAL_VISIBLE_LIMIT;

  const nextExamMarked = nextExam ? isMarked(nextExam.universityName) : false;

  const filterKey = `${statusFilter}-${typeFilter}-${categoryFilter}-${viewMode}`;

  return (
    <div className="space-y-6">
      {/* Hero Next Upcoming Exam Card */}
      {nextExam && (
        <section
          aria-label={t.nextExamTitle}
          className="theme-surface relative overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7 shadow-[var(--shadow-card)]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full opacity-25 blur-3xl"
            style={{ background: 'linear-gradient(135deg, var(--pri), var(--accent))' }}
          />

          <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-start gap-4 min-w-0">
              <UniversityLogo exam={nextExam} size="lg" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                  <span>{t.nextExamTitle}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setHeroModalExam(nextExam)}
                  className="text-left group cursor-pointer focus:outline-none"
                >
                  <h1 className="mt-1 text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text)] group-hover:text-[var(--pri)] transition-colors">
                    {nextExam.universityName}
                  </h1>
                </button>
                <p className="text-sm text-[var(--muted)] mt-0.5">
                  {nextExam.unit} · {fieldValue(nextExam, 'examDate')}
                  {nextExam.examTime && nextExam.examTime !== 'Not published yet'
                    ? ` · ${nextExam.examTime}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-start sm:items-center lg:items-end xl:items-center gap-3.5 shrink-0">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/80 px-4 py-2.5 text-left sm:text-right">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                  Countdown
                </div>
                <div className="font-mono text-xl sm:text-2xl font-bold text-[var(--pri)] tabular-nums mt-0.5">
                  {nextCountdown.text}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleMarked(nextExam.universityName)}
                  className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                    nextExamMarked
                      ? 'bg-[var(--pri-soft)] text-[var(--pri)] border border-[var(--pri)]/40'
                      : 'bg-[var(--pri)] text-[var(--pri-fg)] hover:opacity-90'
                  }`}
                >
                  {nextExamMarked ? (
                    <BookmarkCheck className="h-4 w-4" />
                  ) : (
                    <Bookmark className="h-4 w-4" />
                  )}
                  <span>{nextExamMarked ? t.inCalendar : t.addToCalendar}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setHeroModalExam(nextExam)}
                  aria-label="Open exam details"
                  className="h-11 w-11 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:border-[var(--pri)] transition-colors cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Court Status Banner — rendered ONLY when active === true */}
          {court?.active === true && (
            <div className="relative mt-5 rounded-2xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--text)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-[var(--warn)] shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-[var(--warn)]">{t.courtNoticeTitle}: </span>
                  <span>{court.label}</span>
                  {court.appealStatus && (
                    <span className="block text-xs text-[var(--muted)] mt-0.5">
                      {court.appealStatus}
                    </span>
                  )}
                </div>
              </div>
              {courtSourceHref && (
                <a
                  href={courtSourceHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-xs font-bold text-[var(--warn)] hover:underline"
                >
                  {t.courtNoticeAction} →
                </a>
              )}
            </div>
          )}
        </section>
      )}

      {/* Non-intrusive Inline Helper + Install + Notification Strip */}
      <HelpersStrip />

      {/* Overview Stats + Filter Controls */}
      <section aria-label="Search and filter exams" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Unboxed clean overview stats */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div>
              <span className="font-mono text-lg sm:text-xl font-extrabold text-[var(--text)] tabular-nums">
                {stats.upcomingCount}
              </span>
              <span className="ml-1.5 text-xs font-medium text-[var(--muted)]">
                {t.upcomingExamsStat}
              </span>
            </div>
            <div>
              <span className="font-mono text-lg sm:text-xl font-extrabold text-[var(--text)] tabular-nums">
                {stats.universitiesCount}
              </span>
              <span className="ml-1.5 text-xs font-medium text-[var(--muted)]">
                {t.universitiesStat}
              </span>
            </div>
            <div>
              <span className="font-mono text-lg sm:text-xl font-extrabold text-[var(--text)] tabular-nums">
                {stats.datedCount}
              </span>
              <span className="ml-1.5 text-xs font-medium text-[var(--muted)]">
                {t.withExamDateStat}
              </span>
            </div>
          </div>

          {/* Grid / List View Toggle */}
          <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label={t.gridView}
              aria-pressed={viewMode === 'grid'}
              className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.gridView}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label={t.listView}
              aria-pressed={viewMode === 'list'}
              className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.listView}</span>
            </button>
          </div>
        </div>

        {/* Search Input + Filter Chips */}
        <div className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--muted)]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              aria-label={t.searchPlaceholder}
              className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-10 text-sm text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t.clearSearch}
                className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Status Chips */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Exam timing filter">
              {(
                [
                  { id: 'upcoming', label: t.upcoming },
                  { id: 'all', label: t.all },
                  { id: 'finished', label: t.finished },
                ] as { id: ExamSectionFilter; label: string }[]
              ).map((chip) => {
                const active = statusFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setStatusFilter(chip.id)}
                    aria-pressed={active}
                    className={`h-9 px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                        : 'bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {/* University Type Chips + Track Select */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5" role="group" aria-label="University type filter">
                {(
                  [
                    { id: 'all', label: t.allTypes },
                    { id: 'Public', label: t.publicType },
                    { id: 'Private', label: t.privateType },
                  ] as { id: AdmissionTypeFilter; label: string }[]
                ).map((chip) => {
                  const active = typeFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setTypeFilter(chip.id)}
                      aria-pressed={active}
                      className={`h-9 px-3 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40'
                          : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>

              <select
                aria-label={t.allCategories}
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-bold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
              >
                {EXAM_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'all' ? t.allCategories : cat}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* University Cards Grid / List */}
      <section aria-label="Universities list">
        {displayedExams.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--muted)]">
              {isFiltering ? t.noMatchingUniversities : t.noExamsInSection}
            </p>
            {(isFiltering || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setTypeFilter('all');
                  setCategoryFilter('all');
                  setStatusFilter('all');
                }}
                className="h-10 px-4 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] text-xs font-bold hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] transition-colors cursor-pointer"
              >
                {t.all}
              </button>
            )}
          </div>
        ) : (
          <div
            key={filterKey}
            className={`animate-settle grid gap-3 sm:gap-4 ${
              viewMode === 'grid'
                ? 'grid-cols-2 lg:grid-cols-3'
                : 'grid-cols-1'
            }`}
          >
            {displayedExams.map((exam, idx) => (
              <UniversityCard
                key={exam.id}
                exam={exam}
                viewMode={viewMode}
                expanded={expandedId === exam.id}
                onToggleExpand={() =>
                  setExpandedId((prev) => (prev === exam.id ? null : exam.id))
                }
                index={idx}
              />
            ))}
          </div>
        )}

        {(hasMore || (showAllRows && filteredExams.length > INITIAL_VISIBLE_LIMIT && !isFiltering)) && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={() => setShowAllRows((v) => !v)}
              className="h-11 px-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] transition-colors cursor-pointer"
            >
              {showAllRows
                ? t.showLess
                : `${t.seeMore} (${filteredExams.length - INITIAL_VISIBLE_LIMIT}+)`}
            </button>
          </div>
        )}
      </section>

      {/* Experience Reviews */}
      <ReviewsSection />

      {/* Focused Detail Modal for Hero Next Exam */}
      <UniversityDetailModal exam={heroModalExam} onClose={() => setHeroModalExam(null)} />
    </div>
  );
}
