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
import { safeHttpUrl, useApp } from '../context/AppContext';
import {
  compareExamRecords,
  EXAM_CATEGORIES,
  fieldValue,
  filterExams,
  findNearestUpcomingExam,
  getCountdownStatus,
  getLiveCountdown,
  getScheduleStatusInfo,
  todayBD,
} from '../lib/admission';
import type { AdmissionTypeFilter, ExamRecord, ExamSectionFilter } from '../types';

const UniversityDetailModal = lazy(() =>
  import('../components/UniversityDetailModal').then((m) => ({ default: m.UniversityDetailModal }))
);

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

  const isBn = language === 'bn';

  const formattedLastUpdate = useMemo(() => {
    if (!lastSuccessfulUpdate) return null;
    try {
      const dt = new Date(lastSuccessfulUpdate);
      if (Number.isNaN(dt.getTime())) return null;
      return dt.toLocaleString(isBn ? 'bn-BD' : 'en-GB', {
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
  }, [lastSuccessfulUpdate, isBn]);

  const todayStr = todayBD(new Date(nowMs));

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
  const markedSched = useMemo(
    () => (markedNextExam ? getScheduleStatusInfo(markedNextExam, language) : null),
    [markedNextExam, language]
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
    <div className="space-y-7 sm:space-y-10">
      {/* Hero Banner with Custom Artwork & Marked-Only Countdown Timer */}
      <section
        aria-label="Admission Tracker overview"
        className="theme-surface relative overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
      >
        <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
          <img
            src={appearance === 'dark' ? '/assets/banner-dark.webp' : '/assets/banner-light.webp'}
            alt=""
            className="hero-bg-motion h-full w-full object-cover object-center opacity-35 dark:opacity-45"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                appearance === 'dark'
                  ? 'linear-gradient(105deg, var(--bg) 15%, transparent 75%)'
                  : 'linear-gradient(105deg, var(--surface) 18%, transparent 72%)',
            }}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[var(--surface)] via-transparent to-transparent" />
        </div>

        <div className="relative z-10 p-5 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
          <div className="lg:col-span-7 min-w-0 space-y-5">
            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-widest text-[var(--pri)]">
                {isBn ? 'বাংলাদেশ স্নাতক ভর্তি · ২০২৬–২৭' : 'Bangladesh Undergraduate Admissions · 2026–27'}
              </p>
              <h1 className="text-2xl sm:text-4xl lg:text-[2.6rem] font-extrabold tracking-tight text-[var(--text)] leading-[1.14]">
                {isBn
                  ? 'সব বিশ্ববিদ্যালয়ের পরীক্ষার তারিখ, যোগ্যতা ও নোটিশ এক জায়গায়।'
                  : 'Every University Exam Date, Requirement & Circular in One Place.'}
              </h1>
              <p className="text-sm sm:text-base text-[var(--muted)] max-w-xl leading-relaxed">
                {t.tagline}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={scrollToCatalog}
                className="btn-press h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold flex items-center gap-2 hover:opacity-90 cursor-pointer shadow-sm"
              >
                <span>{t.browseExams}</span>
                <ArrowDownRight className="h-4 w-4" />
              </button>

              <div data-tour="tools-btn" className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => navigate('/notices')}
                  className="btn-press h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 backdrop-blur-md text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] flex items-center gap-2 cursor-pointer"
                >
                  <Bell className="h-4 w-4 text-[var(--accent)]" />
                  <span>{t.navNotices}</span>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/tools')}
                  className="btn-press h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 backdrop-blur-md text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] flex items-center gap-2 cursor-pointer"
                >
                  <Wrench className="h-4 w-4 text-[var(--pri)]" />
                  <span>{t.navTools}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-7 gap-y-2 pt-2 border-t border-[var(--border)]/70">
              <div>
                <div className="font-mono text-xl sm:text-2xl font-extrabold text-[var(--text)] tabular-nums">
                  {stats.upcomingCount}
                </div>
                <div className="text-xs font-semibold text-[var(--muted)]">{t.upcomingExamsStat}</div>
              </div>
              <div>
                <div className="font-mono text-xl sm:text-2xl font-extrabold text-[var(--text)] tabular-nums">
                  {stats.universitiesCount}
                </div>
                <div className="text-xs font-semibold text-[var(--muted)]">{t.universitiesStat}</div>
              </div>
              <div>
                <div className="font-mono text-xl sm:text-2xl font-extrabold text-[var(--accent)] tabular-nums">
                  {stats.datedCount}
                </div>
                <div className="text-xs font-semibold text-[var(--muted)]">{t.withExamDateStat}</div>
              </div>
            </div>
          </div>

          {/* Right Column: Personal Marked-Only Live Countdown Panel */}
          <div className="lg:col-span-5 min-w-0" data-tour="hero-timer">
            {markedNextExam ? (
              <div className="interactive-card rounded-2xl border border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl p-5 shadow-xl space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                    <CalendarClock className="h-3.5 w-3.5" />
                    <span>
                      {isBn ? 'আপনার পরবর্তী সংরক্ষিত পরীক্ষা' : 'Your Next Marked Exam'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedExam(markedNextExam)}
                    className="text-xs font-bold text-[var(--pri)] hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                  >
                    <span>{isBn ? 'বিস্তারিত' : 'Details'}</span>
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

                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)] break-words flex items-center gap-1.5">
                      <span>{fieldValue(markedNextExam, 'examDate')}</span>
                      {markedSched?.badgeLabel && markedSched.kind !== 'confirmed' && (
                        <span className={markedSched.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}>
                          · {markedSched.badgeLabel}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--muted)] mt-0.5 break-words">
                      {markedNextExam.examTime && markedNextExam.examTime !== 'Not published yet'
                        ? markedNextExam.examTime
                        : isBn
                          ? 'সময় এখনো প্রকাশিত হয়নি'
                          : 'Time TBA'}
                    </div>
                  </div>
                  <div
                    className={`font-mono text-base sm:text-xl font-extrabold tabular-nums ${
                      markedSched?.suppressCountdown && markedSched.kind !== 'unknown'
                        ? markedSched.tone === 'danger'
                          ? 'text-[var(--danger)] text-xs sm:text-sm'
                          : 'text-[var(--warn)] text-xs sm:text-sm'
                        : 'text-[var(--pri)]'
                    }`}
                  >
                    {markedSched?.suppressCountdown && markedSched.kind !== 'unknown'
                      ? markedSched.summaryText
                      : markedCountdown.text}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/calendar')}
                    className="btn-press flex-1 min-w-[140px] h-10 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 hover:opacity-90 cursor-pointer"
                  >
                    <BookmarkCheck className="h-4 w-4 shrink-0" />
                    <span>{t.navCalendar} ({marked.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleMarked(markedNextExam.universityName)}
                    className="btn-press h-10 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    {t.unmark}
                  </button>
                </div>
              </div>
            ) : (
              <div className="interactive-card rounded-2xl border border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl p-5 sm:p-6 shadow-xl space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  <Bookmark className="h-4 w-4" />
                  <span>{isBn ? 'ব্যক্তিগত পরীক্ষার টাইমার' : 'Personal Exam Timer'}</span>
                </div>

                <div className="space-y-1.5">
                  <h2 className="text-lg font-extrabold text-[var(--text)] leading-snug">
                    {isBn
                      ? 'কাউন্টডাউন দেখতে একটি বিশ্ববিদ্যালয় মার্ক করুন'
                      : 'Mark a University to Start Your Countdown'}
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                    {isBn
                      ? 'এখনো কোনো বিশ্ববিদ্যালয় সংরক্ষিত নেই। নিচের তালিকা থেকে আপনার পছন্দের বিশ্ববিদ্যালয় বুকমার্ক করলে এখানে লাইভ টাইমার ও আপনার ব্যক্তিগত ভর্তি ক্যালেন্ডার চালু হবে।'
                      : 'No universities are marked yet. Bookmark any target university below to activate its live countdown timer and build your personal exam calendar.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={scrollToCatalog}
                  className="btn-press w-full h-10 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 hover:opacity-92 cursor-pointer"
                >
                  <Bookmark className="h-4 w-4" />
                  <span>
                    {isBn ? 'তালিকা থেকে মার্ক করুন' : 'Browse & Mark Universities'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Court Status Banner — rendered ONLY when active === true */}
        {court?.active === true && (
          <div className="relative z-10 mx-5 sm:mx-8 lg:mx-10 mb-6 rounded-2xl border border-[var(--warn)]/45 bg-[var(--warn-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--text)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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

      {/* Dismissible Helpers, Alerts, PWA Install & What's New Strip */}
      <HelpersStrip />

      {/* Explicit Stale / Cached / Bundled Fallback Data Notice */}
      {!isRefreshingData && dataStatus !== 'live' && (
        <div
          role="status"
          className="animate-settle rounded-2xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-4 py-3 text-xs sm:text-sm text-[var(--text)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 text-[var(--warn)] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-[var(--warn)]">
                {dataStatus === 'cached'
                  ? isBn
                    ? 'ক্যাশ করা তথ্য দেখানো হচ্ছে (সর্বশেষ লাইভ ফিড পাওয়া যায়নি)'
                    : 'Showing cached schedule data (latest live feed unavailable)'
                  : isBn
                    ? 'অফলাইন বান্ডেলড তথ্য দেখানো হচ্ছে'
                    : 'Showing offline bundled fallback data'}
              </p>
              <p className="text-xs text-[var(--muted)] break-words">
                {formattedLastUpdate
                  ? isBn
                    ? `সর্বশেষ সফল আপডেট: ${formattedLastUpdate} (বাংলাদেশ সময়)`
                    : `Last successful update: ${formattedLastUpdate} (BDT)`
                  : dataFetchError ||
                    (isBn
                      ? 'তথ্যগুলো বর্তমান কিনা তা নিশ্চিত নয় — অফিশিয়াল ওয়েবসাইটে যাচাই করুন।'
                      : 'Live sync has not succeeded yet — verify critical dates on official portals.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshData()}
            className="btn-press h-9 px-3.5 shrink-0 rounded-xl border border-[var(--warn)]/40 bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-center"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{isBn ? 'পুনরায় চেষ্টা করুন' : 'Retry Sync'}</span>
          </button>
        </div>
      )}

      {/* Search Spotlight, Filters & Admission Exam Directory */}
      <section id="exams-catalog" aria-labelledby="catalog-heading" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="catalog-heading" className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text)]">
              {isBn ? 'বিশ্ববিদ্যালয় ভর্তি পরীক্ষার তালিকা' : 'Admission Exam Directory'}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
              {isBn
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
              className={`btn-press h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap ${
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
              className={`btn-press h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap ${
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

        {/* Highlighted Search Spotlight + Filters */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/95 p-3.5 sm:p-5 shadow-[var(--shadow-card)] space-y-3.5">
          <div data-tour="search-bar" className="space-y-1.5 min-w-0">
            <label
              htmlFor="university-search-input"
              className="block text-xs font-extrabold uppercase tracking-wider text-[var(--pri)]"
            >
              {isBn
                ? 'বিশ্ববিদ্যালয়, ইউনিট বা তারিখ খুঁজুন'
                : 'Search Universities, Units & Exam Dates'}
            </label>
            <div
              className="relative flex items-center min-w-0 rounded-2xl border-2 border-[var(--pri)]/65 bg-white dark:bg-[var(--bg)] shadow-[0_10px_28px_-12px_color-mix(in_oklch,var(--pri)_45%,transparent)] focus-within:border-[var(--pri)] focus-within:ring-4 focus-within:ring-[var(--pri)]/20 transition-all"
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
                  className="btn-press mr-2 h-9 w-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div data-tour="filters" className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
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
                    className={`btn-press h-9 px-3.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap ${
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
                      className={`btn-press h-9 px-3 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/45'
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
                className="h-9 w-full sm:w-auto max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-bold text-[var(--text)] focus:outline-none focus:border-[var(--pri)] transition-colors"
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
          <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-10 text-center space-y-3 animate-settle">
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
                className="btn-press h-10 px-4 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] text-xs font-bold hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] cursor-pointer"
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
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setShowAllRows((v) => !v)}
              className="btn-press h-11 px-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] cursor-pointer shadow-xs"
            >
              {showAllRows
                ? t.showLess
                : `${t.seeMore} (${filteredExams.length - INITIAL_VISIBLE_LIMIT} ${isBn ? 'টি আরও' : 'more'})`}
            </button>
          </div>
        )}
      </section>

      {/* Reviews & Ratings */}
      <ReviewsSection />

      {selectedExam && (
        <Suspense fallback={null}>
          <UniversityDetailModal exam={selectedExam} onClose={() => setSelectedExam(null)} />
        </Suspense>
      )}
    </div>
  );
}
