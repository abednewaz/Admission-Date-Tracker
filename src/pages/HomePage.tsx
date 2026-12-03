import { lazy, Suspense, useMemo, useState } from 'react';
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
  RefreshCw,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import { HelpersStrip } from '../components/HelpersStrip';
import { ReviewsSection } from '../components/ReviewsSection';
import { UniversityCard } from '../components/UniversityCard';
import { UniversityLogo } from '../components/UniversityLogo';

const UniversityDetailModal = lazy(() =>
  import('../components/UniversityDetailModal').then((m) => ({ default: m.UniversityDetailModal }))
);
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
    dataStatus,
    lastSuccessfulUpdate,
    dataFetchError,
    isRefreshingData,
    refreshData,
    appearance,
    language,
    nowMs,
    marked,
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

  const [selectedExam, setSelectedExam] = useState<ExamRecord | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);

  const formattedLastUpdate = useMemo(() => {
    if (!lastSuccessfulUpdate) return null;
    try {
      const dt = new Date(lastSuccessfulUpdate);
      if (Number.isNaN(dt.getTime())) return null;
      return dt.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-GB', {
        timeZone: 'Asia/Dhaka',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return null;
    }
  }, [lastSuccessfulUpdate, language]);

  const todayStr = todayBD(new Date(nowMs));

  // Personal exam timer applies ONLY when the user has marked at least one university
  const markedNextExam = useMemo(() => {
    if (marked.length === 0) return null;
    const markedList = exams.filter((e) => marked.includes(e.universityName));
    if (markedList.length === 0) return null;
    return (
      findNearestUpcomingExam(markedList, nowMs) ||
      markedList.slice().sort(compareExamRecords)[0] ||
      null
    );
  }, [exams, marked, nowMs]);

  const markedCountdown = useMemo(
    () => getLiveCountdown(markedNextExam, nowMs),
    [markedNextExam, nowMs]
  );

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

  const filterKey = `${statusFilter}-${typeFilter}-${categoryFilter}-${viewMode}`;

  const scrollToCatalog = () => {
    document.getElementById('exams-catalog')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="space-y-8">
      {/* Editorial Website Hero Banner */}
      <section
        aria-label="Admission Tracker overview"
        className="theme-surface relative overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
      >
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

        <div className="relative z-10 p-4 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-7 items-center">
          {/* Left Column: Website Hero Copy & Actions */}
          <div className="lg:col-span-7 min-w-0 space-y-5">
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

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={scrollToCatalog}
                className="h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold inline-flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
              >
                <span>{t.browseExams}</span>
                <ArrowDownRight className="h-4 w-4" />
              </button>

              <div data-tour="tools-btn" className="flex flex-wrap items-center gap-2.5">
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
            </div>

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

          {/* Right Column: Marked-Only Timer OR Default Writing */}
          <div className="lg:col-span-5 min-w-0" data-tour="hero-timer">
            {markedNextExam ? (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl p-4 sm:p-5 shadow-lg space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                    <CalendarClock className="h-3.5 w-3.5" />
                    <span>
                      {language === 'bn' ? 'আপনার পরবর্তী সংরক্ষিত পরীক্ষা' : 'Your Next Marked Exam'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedExam(markedNextExam)}
                    className="text-xs font-bold text-[var(--pri)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>{language === 'bn' ? 'বিস্তারিত' : 'Details'}</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedExam(markedNextExam)}
                  className="w-full text-left flex items-start gap-3.5 group cursor-pointer focus:outline-none"
                >
                  <UniversityLogo exam={markedNextExam} size="lg" />
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-extrabold text-[var(--text)] group-hover:text-[var(--pri)] transition-colors leading-snug">
                      {markedNextExam.universityName}
                    </h2>
                    <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                      {markedNextExam.unit}
                    </p>
                  </div>
                </button>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/80 px-3.5 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)] break-words">
                      {fieldValue(markedNextExam, 'examDate')}
                    </div>
                    <div className="text-xs text-[var(--muted)] mt-0.5 break-words">
                      {markedNextExam.examTime && markedNextExam.examTime !== 'Not published yet'
                        ? markedNextExam.examTime
                        : 'Time TBA'}
                    </div>
                  </div>
                  <div className="font-mono text-base sm:text-xl font-extrabold text-[var(--pri)] tabular-nums">
                    {markedCountdown.text}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/calendar')}
                    className="flex-1 min-w-[140px] h-10 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <BookmarkCheck className="h-4 w-4 shrink-0" />
                    <span>{t.navCalendar} ({marked.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleMarked(markedNextExam.universityName)}
                    className="h-10 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--muted)] hover:text-[var(--danger)] transition-colors cursor-pointer"
                  >
                    {t.unmark}
                  </button>
                </div>
              </div>
            ) : (
              /* Default writing when user has NOT marked any university (no countdown timer shown) */
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl p-4 sm:p-6 shadow-lg space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  <Bookmark className="h-4 w-4" />
                  <span>{language === 'bn' ? 'ব্যক্তিগত পরীক্ষার টাইমার' : 'Personal Exam Timer'}</span>
                </div>

                <div className="space-y-2">
                  <h2 className="text-lg sm:text-xl font-extrabold text-[var(--text)] leading-snug">
                    {language === 'bn'
                      ? 'কাউন্টডাউন দেখতে একটি বিশ্ববিদ্যালয় মার্ক করুন'
                      : 'Mark a University to Start Your Countdown'}
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                    {language === 'bn'
                      ? 'এখনো কোনো বিশ্ববিদ্যালয় সংরক্ষিত নেই। নিচের তালিকা থেকে আপনার পছন্দের বিশ্ববিদ্যালয় বুকমার্ক করলে এখানে লাইভ টাইমার ও আপনার ব্যক্তিগত ভর্তি ক্যালেন্ডার চালু হবে।'
                      : 'No universities are marked yet. Bookmark any target university from the directory below to activate its live countdown timer here and track it on My Calendar.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={scrollToCatalog}
                  className="w-full h-10 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <Bookmark className="h-4 w-4" />
                  <span>
                    {language === 'bn' ? 'তালিকা থেকে মার্ক করুন' : 'Browse & Mark Universities'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Court Status Banner — rendered ONLY when active === true */}
        {court?.active === true && (
          <div className="relative z-10 mx-4 sm:mx-8 lg:mx-10 mb-5 sm:mb-6 rounded-2xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--text)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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

      {/* Subtle Website Guide & Alert Strip */}
      <HelpersStrip />

      {/* Explicit Stale / Cached / Bundled Fallback Data Notice */}
      {!isRefreshingData && dataStatus !== 'live' && (
        <div
          role="status"
          className="rounded-2xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--text)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 text-[var(--warn)] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-[var(--warn)]">
                {dataStatus === 'cached'
                  ? language === 'bn'
                    ? 'ক্যাশ করা তথ্য দেখানো হচ্ছে (সর্বশেষ লাইভ ফিড পাওয়া যায়নি)'
                    : 'Showing cached schedule data (latest live feed unavailable)'
                  : language === 'bn'
                    ? 'অফলাইন বান্ডেলড তথ্য দেখানো হচ্ছে'
                    : 'Showing offline bundled fallback data'}
              </p>
              <p className="text-xs text-[var(--muted)] break-words">
                {formattedLastUpdate
                  ? language === 'bn'
                    ? `সর্বশেষ সফল আপডেট: ${formattedLastUpdate} (বাংলাদেশ সময়)`
                    : `Last successful update: ${formattedLastUpdate} (BDT)`
                  : dataFetchError ||
                    (language === 'bn'
                      ? 'তথ্যগুলো বর্তমান কিনা তা নিশ্চিত নয় — অফিশিয়াল ওয়েবসাইটে যাচাই করুন।'
                      : 'Live sync has not succeeded yet — verify critical dates on official portals.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshData()}
            className="h-9 px-3.5 shrink-0 rounded-xl border border-[var(--warn)]/40 bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-center"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Retry Sync'}</span>
          </button>
        </div>
      )}

      {/* Universities Directory with High-Visibility Highlighted Search Bar */}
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

          <div className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label={t.gridView}
              aria-pressed={viewMode === 'grid'}
              className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'grid'
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
              <span>{t.gridView}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label={t.listView}
              aria-pressed={viewMode === 'list'}
              className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <List className="h-3.5 w-3.5 shrink-0" />
              <span>{t.listView}</span>
            </button>
          </div>
        </div>

        {/* Highlighted Search Bar + Filters */}
        <div className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:p-5 space-y-4 shadow-[var(--shadow-card)]">
          {/* Unmistakable High-Contrast Search Input in both Light and Dark mode */}
          <div data-tour="search-bar" className="space-y-1.5 min-w-0">
            <label
              htmlFor="university-search-input"
              className="block text-xs font-extrabold uppercase tracking-wider text-[var(--pri)]"
            >
              {language === 'bn'
                ? 'বিশ্ববিদ্যালয়, ইউনিট বা তারিখ খুঁজুন'
                : 'Search Universities, Units & Exam Dates'}
            </label>
            <div
              className="relative flex items-center min-w-0 rounded-2xl border-2 border-[var(--pri)]/70 bg-white dark:bg-[var(--bg)] shadow-[0_8px_28px_-10px_color-mix(in_oklch,var(--pri)_45%,transparent)] focus-within:border-[var(--pri)] focus-within:ring-4 focus-within:ring-[var(--pri)]/20 transition-all"
            >
              <span className="ml-2 sm:ml-2.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--pri)] text-[var(--pri-fg)]">
                <Search className="h-4 w-4" />
              </span>
              <input
                id="university-search-input"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                aria-label={t.searchPlaceholder}
                className="flex-1 min-w-0 h-12 sm:h-13 bg-transparent px-3 pr-2 text-sm sm:text-base font-medium text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t.clearSearch}
                  className="mr-2 h-9 w-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Filter Chips Row */}
          <div data-tour="filters" className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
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
                    className={`h-9 px-3 sm:px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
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

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="University type filter">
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
                className="h-9 w-full sm:w-auto max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-bold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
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
            className={`animate-settle grid gap-2.5 sm:gap-4 ${
              viewMode === 'grid'
                ? 'grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3'
                : 'grid-cols-1'
            }`}
          >
            {displayedExams.map((exam, idx) => (
              <UniversityCard
                key={exam.id}
                exam={exam}
                viewMode={viewMode}
                onOpenDetails={(selected) => setSelectedExam(selected)}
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

      <ReviewsSection />

      {selectedExam && (
        <Suspense fallback={null}>
          <UniversityDetailModal exam={selectedExam} onClose={() => setSelectedExam(null)} />
        </Suspense>
      )}
    </div>
  );
}
