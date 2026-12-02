import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  Bell,
  Bookmark,
  BookmarkCheck,
  CalendarClock,
  ChevronRight,
  LayoutGrid,
  List,
  Search,
  Wrench,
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
    appearance,
    language,
    nowMs,
    isMarked,
    toggleMarked,
    navigate,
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

  const scrollToCatalog = () => {
    document.getElementById('exams-catalog')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="space-y-8">
      {/* Editorial Website Hero Banner with Campus Artwork & Next Exam Spotlight */}
      <section
        aria-label="Admission Tracker overview"
        className="theme-surface relative overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
      >
        {/* Full-bleed responsive campus artwork backdrop */}
        <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
          <img
            src={appearance === 'dark' ? '/assets/banner-dark.webp' : '/assets/banner-light.webp'}
            alt=""
            className="h-full w-full object-cover object-center opacity-35 dark:opacity-45 transition-opacity duration-500 scale-105"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(105deg, var(--surface) 18%, color-mix(in oklch, var(--surface) 78%, transparent) 62%, color-mix(in oklch, var(--bg) 82%, transparent) 100%)',
            }}
          />
          <div
            className="absolute inset-x-0 bottom-0 h-28"
            style={{
              background: 'linear-gradient(to top, var(--surface), transparent)',
            }}
          />
        </div>

        <div className="relative z-10 p-6 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-7 items-center">
          {/* Left Column: Editorial Headline, Value Proposition, Website Actions, Stats */}
          <div className="lg:col-span-7 space-y-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-[var(--accent)]">
                {language === 'bn'
                  ? 'বাংলাদেশ স্নাতক ভর্তি · ২০২৬–২৭ শিক্ষাবর্ষ'
                  : 'Bangladesh Undergraduate Admissions · 2026–27'}
              </p>
              <h1 className="mt-2 text-2xl sm:text-4xl font-extrabold tracking-tight text-[var(--text)] leading-[1.15]">
                {language === 'bn'
                  ? 'সব বিশ্ববিদ্যালয়ের পরীক্ষার তারিখ, যোগ্যতা ও নোটিশ এক ওয়েবসাইটে।'
                  : 'Every University Exam Date, Requirement & Circular in One Place.'}
              </h1>
              <p className="mt-3 text-sm sm:text-base text-[var(--muted)] max-w-xl leading-relaxed">
                {t.tagline}
              </p>
            </div>

            {/* Website CTAs */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={scrollToCatalog}
                className="h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold inline-flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
              >
                <span>{t.browseExams}</span>
                <ArrowDownRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => navigate('/notices')}
                className="h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur-md text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Bell className="h-4 w-4 text-[var(--accent)]" />
                <span>{t.navNotices}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('/tools')}
                className="h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur-md text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Wrench className="h-4 w-4 text-[var(--pri)]" />
                <span>{t.navTools}</span>
              </button>
            </div>

            {/* Unboxed Clean Metric Strip */}
            <div className="flex flex-wrap items-center gap-x-7 gap-y-2 pt-2 border-t border-[var(--border)]/70">
              <div>
                <span className="font-mono text-xl font-extrabold text-[var(--text)] tabular-nums">
                  {stats.upcomingCount}
                </span>
                <span className="ml-1.5 text-xs font-semibold text-[var(--muted)]">
                  {t.upcomingExamsStat}
                </span>
              </div>
              <div>
                <span className="font-mono text-xl font-extrabold text-[var(--text)] tabular-nums">
                  {stats.universitiesCount}
                </span>
                <span className="ml-1.5 text-xs font-semibold text-[var(--muted)]">
                  {t.universitiesStat}
                </span>
              </div>
              <div>
                <span className="font-mono text-xl font-extrabold text-[var(--text)] tabular-nums">
                  {stats.datedCount}
                </span>
                <span className="ml-1.5 text-xs font-semibold text-[var(--muted)]">
                  {t.withExamDateStat}
                </span>
              </div>
            </div>
          </div>

          {/* Right Column: Next Exam Spotlight Card */}
          {nextExam && (
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl p-5 shadow-lg space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                    <CalendarClock className="h-3.5 w-3.5" />
                    <span>{t.nextExamTitle}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setHeroModalExam(nextExam)}
                    className="text-xs font-bold text-[var(--pri)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>Details</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setHeroModalExam(nextExam)}
                  className="w-full text-left flex items-start gap-3.5 group cursor-pointer focus:outline-none"
                >
                  <UniversityLogo exam={nextExam} size="lg" />
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-extrabold text-[var(--text)] group-hover:text-[var(--pri)] transition-colors leading-snug">
                      {nextExam.universityName}
                    </h2>
                    <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                      {nextExam.unit}
                    </p>
                  </div>
                </button>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/80 px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                      {fieldValue(nextExam, 'examDate')}
                    </div>
                    <div className="text-xs text-[var(--muted)] mt-0.5">
                      {nextExam.examTime && nextExam.examTime !== 'Not published yet'
                        ? nextExam.examTime
                        : 'Time TBA'}
                    </div>
                  </div>
                  <div className="font-mono text-lg sm:text-xl font-extrabold text-[var(--pri)] tabular-nums text-right">
                    {nextCountdown.text}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => toggleMarked(nextExam.universityName)}
                  className={`w-full h-10 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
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
              </div>
            </div>
          )}
        </div>

        {/* Court Status Banner — rendered ONLY when active === true */}
        {court?.active === true && (
          <div className="relative z-10 mx-6 sm:mx-8 lg:mx-10 mb-6 rounded-2xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--text)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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

      {/* Subtle Non-Intrusive Helper Strip */}
      <HelpersStrip />

      {/* Universities Schedule & Search Directory */}
      <section id="exams-catalog" aria-labelledby="catalog-heading" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="catalog-heading" className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text)]">
              {language === 'bn' ? 'বিশ্ববিদ্যালয় ভর্তি পরীক্ষার তালিকা' : 'Admission Exam Directory'}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
              {language === 'bn'
                ? 'তারিখ, স্থান, বিভাগভিত্তিক যোগ্যতা ও শেয়ার লিংক দেখতে যেকোনো কার্ডে ক্লিক করুন।'
                : 'Click any university card to view dates, location, applicant requirements, and shareable links.'}
            </p>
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

        {/* University Cards Grid / List */}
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
              viewMode === 'grid' ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'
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
