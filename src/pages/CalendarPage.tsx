import { lazy, Suspense, useMemo, useState } from 'react';
import {
  Bookmark,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import { UniversityLogo } from '../components/UniversityLogo';
import { safeHttpUrl, useApp } from '../context/AppContext';
import {
  compareExamRecords,
  fieldValue,
  formatExamDate,
  getLiveCountdown,
  getScheduleStatusInfo,
  nextExamForUniversity,
  parseDateUTC,
  todayBD,
} from '../lib/admission';
import type { ExamRecord } from '../types';

const UniversityDetailModal = lazy(() =>
  import('../components/UniversityDetailModal').then((m) => ({ default: m.UniversityDetailModal }))
);

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_BN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহ', 'শুক্র', 'শনি'];

export function CalendarPage() {
  const { exams, marked, toggleMarked, navigate, nowMs, language, t } = useApp();
  const [selectedExam, setSelectedExam] = useState<ExamRecord | null>(null);
  const isBn = language === 'bn';

  const todayStr = todayBD(new Date(nowMs));

  const markedExams = useMemo(() => {
    const list: ExamRecord[] = [];
    for (const uni of marked) {
      const matching = exams.filter((e) => e.universityName === uni);
      if (matching.length > 0) {
        list.push(...matching);
      }
    }
    return list.sort(compareExamRecords);
  }, [exams, marked]);

  const markedPrimaryByUni = useMemo(() => {
    return marked
      .map((uni) => {
        const next = nextExamForUniversity(exams, uni, nowMs);
        return next ? { uni, exam: next } : null;
      })
      .filter((x): x is { uni: string; exam: ExamRecord } => Boolean(x));
  }, [exams, marked, nowMs]);

  const markedByDate = useMemo(() => {
    const map = new Map<string, ExamRecord[]>();
    for (const e of markedExams) {
      if (!e.examDate) continue;
      const start = parseDateUTC(e.examDate);
      if (!start) continue;
      const range = String(e.examDate).match(/^\d{4}-\d{2}-\d{2}\s+to\s+(\d{4}-\d{2}-\d{2})$/i);
      const end = range ? parseDateUTC(range[1]) : start;
      if (!end || end < start) continue;
      for (let day = start.getTime(); day <= end.getTime(); day += 86400000) {
        const dateKey = new Date(day).toISOString().slice(0, 10);
        const list = map.get(dateKey) || [];
        list.push(e);
        map.set(dateKey, list);
      }
    }
    return map;
  }, [markedExams]);

  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => {
    const upcomingMarked = markedExams.find((e) => e.examDate && e.examDate >= todayStr);
    const seed = upcomingMarked?.examDate || todayStr;
    const [y, m] = seed.split('-').map(Number);
    return { year: y || 2026, month: (m || 1) - 1 };
  });

  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const monthMeta = useMemo(() => {
    const first = new Date(Date.UTC(viewMonth.year, viewMonth.month, 1));
    const startWeekday = first.getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewMonth.year, viewMonth.month + 1, 0)).getUTCDate();
    const label = first.toLocaleDateString(isBn ? 'bn-BD' : 'en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });

    const cells: { day: number | null; dateStr: string | null }[] = [];
    for (let i = 0; i < startWeekday; i++) {
      cells.push({ day: null, dateStr: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(viewMonth.month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ day: d, dateStr: `${viewMonth.year}-${mm}-${dd}` });
    }
    return { label, cells };
  }, [viewMonth, isBn]);

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const dt = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() };
    });
  };

  const selectedDayExams = useMemo(() => {
    if (!selectedDay) return [];
    return markedByDate.get(selectedDay) || [];
  }, [markedByDate, selectedDay]);

  const weekdays = isBn ? WEEKDAYS_BN : WEEKDAYS_EN;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text)]">
            {t.calendarHeading}
          </h1>
          <p className="text-sm text-[var(--muted)] mt-1">{t.calendarSub}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            const [y, m] = todayStr.split('-').map(Number);
            setViewMonth({ year: y, month: m - 1 });
            setSelectedDay(todayStr);
          }}
          className="btn-press self-start sm:self-auto h-10 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] cursor-pointer"
        >
          {isBn ? 'আজ' : 'Today'} ({formatExamDate(todayStr)})
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Month View Calendar */}
        <section
          aria-label={isBn ? 'মাসভিত্তিক ক্যালেন্ডার' : 'Month calendar'}
          className="lg:col-span-5 min-w-0 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 shadow-[var(--shadow-card)]"
        >
          <div className="flex items-center justify-between mb-4">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label={isBn ? 'পূর্ববর্তী মাস' : 'Previous month'}
              className="btn-press h-10 w-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)] cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h2 className="text-base font-extrabold text-[var(--text)]">{monthMeta.label}</h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label={isBn ? 'পরবর্তী মাস' : 'Next month'}
              className="btn-press h-10 w-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)] cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase tracking-wider text-[var(--muted)] mb-2">
            {weekdays.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {monthMeta.cells.map((cell, idx) => {
              if (!cell.day || !cell.dateStr) {
                return <div key={`empty-${idx}`} className="h-10 sm:h-11" />;
              }
              const examsOnDay = markedByDate.get(cell.dateStr) || [];
              const hasExam = examsOnDay.length > 0;
              const isToday = cell.dateStr === todayStr;
              const isSelected = cell.dateStr === selectedDay;

              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => setSelectedDay(cell.dateStr)}
                  aria-label={
                    isBn
                      ? `${formatExamDate(cell.dateStr)}${hasExam ? `, ${examsOnDay.length}টি পরীক্ষা` : ''}`
                      : `${formatExamDate(cell.dateStr)}${hasExam ? `, ${examsOnDay.length} marked exam(s)` : ''}`
                  }
                  className={`btn-press relative h-10 sm:h-11 rounded-xl flex flex-col items-center justify-center font-mono text-xs sm:text-sm font-bold cursor-pointer tabular-nums ${
                    isSelected
                      ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                      : hasExam
                        ? 'bg-[var(--pri-soft)] text-[var(--pri)] border border-[var(--pri)]/45'
                        : isToday
                          ? 'border border-[var(--accent)] text-[var(--accent)]'
                          : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span>{cell.day}</span>
                  {hasExam && (
                    <span
                      className={`mt-0.5 h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-[var(--pri-fg)]' : 'bg-[var(--pri)]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {selectedDay && (
            <div className="mt-4 pt-4 border-t border-[var(--border)] space-y-2 animate-settle">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                {formatExamDate(selectedDay)}
              </div>
              {selectedDayExams.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  {isBn ? 'এই তারিখে কোনো সংরক্ষিত পরীক্ষা নেই।' : 'No bookmarked exams on this day.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedDayExams.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => setSelectedExam(e)}
                      className="interactive-card w-full text-left rounded-xl border border-[var(--border)] bg-[var(--bg)]/85 p-3 hover:border-[var(--pri)] cursor-pointer"
                    >
                      <div className="text-sm font-bold text-[var(--text)]">
                        {e.universityShortName} — {e.unit}
                      </div>
                      <div className="text-xs text-[var(--muted)] mt-0.5">
                        {fieldValue(e, 'examTime')} · {fieldValue(e, 'examLocation')}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Marked Universities List */}
        <section
          aria-label={t.markedHeading}
          className="lg:col-span-7 min-w-0 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-[var(--text)] flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-[var(--pri)]" />
              <span>{t.markedHeading}</span>
            </h2>
            <span className="font-mono text-xs font-bold text-[var(--muted)] tabular-nums">
              {markedPrimaryByUni.length}
            </span>
          </div>

          {markedPrimaryByUni.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/60 p-8 text-center space-y-4">
              <CalendarDays className="h-8 w-8 mx-auto text-[var(--muted)]" />
              <p className="text-sm text-[var(--muted)] max-w-md mx-auto leading-relaxed">
                {t.markedEmpty}
              </p>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="btn-press h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 cursor-pointer"
              >
                {t.browseExams}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {markedPrimaryByUni.map(({ uni, exam }) => {
                const live = getLiveCountdown(exam, nowMs);
                const sched = getScheduleStatusInfo(exam, language);
                const href = safeHttpUrl(exam.officialUrl);
                return (
                  <article
                    key={uni}
                    className="interactive-card rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedExam(exam)}
                      className="flex items-start gap-3.5 text-left min-w-0 flex-1 cursor-pointer group focus-visible:outline-2 focus-visible:outline-[var(--pri)] rounded-xl"
                    >
                      <UniversityLogo exam={exam} size="md" />
                      <div className="min-w-0">
                        <div className="text-sm sm:text-base font-extrabold text-[var(--text)] group-hover:text-[var(--pri)] transition-colors break-words">
                          {exam.universityName}
                          {sched.badgeLabel && sched.kind !== 'confirmed' && (
                            <span
                              className={`ml-1.5 text-xs font-bold ${
                                sched.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'
                              }`}
                            >
                              · {sched.badgeLabel}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--muted)] mt-0.5 break-words">{exam.unit}</div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className="font-semibold text-[var(--text)]">
                            {fieldValue(exam, 'examDate')}
                          </span>
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              sched.suppressCountdown && sched.kind !== 'unknown'
                                ? sched.tone === 'danger'
                                  ? 'text-[var(--danger)]'
                                  : 'text-[var(--warn)]'
                                : 'text-[var(--pri)]'
                            }`}
                          >
                            {sched.suppressCountdown && sched.kind !== 'unknown' ? sched.summaryText : live.text}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {href && (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${exam.universityShortName} ${t.officialSite}`}
                          className="btn-press h-10 w-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)]"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleMarked(uni)}
                        aria-label={`${t.unmark} ${uni}`}
                        className="btn-press h-10 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs font-bold text-[var(--muted)] hover:text-[var(--danger)] hover:border-[var(--danger)]/50 cursor-pointer flex items-center gap-1.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{t.unmark}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {selectedExam && (
        <Suspense fallback={null}>
          <UniversityDetailModal exam={selectedExam} onClose={() => setSelectedExam(null)} />
        </Suspense>
      )}
    </div>
  );
}
