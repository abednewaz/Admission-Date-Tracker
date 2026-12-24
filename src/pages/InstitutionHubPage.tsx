import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Building2,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  MapPin,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { ApplicationStatusBadge } from '../components/ApplicationStatusBadge';
import { UniversityLogo } from '../components/UniversityLogo';
import { safeHttpUrl, useApp } from '../context/AppContext';
import {
  fieldValue,
  formatExamDate,
  getCountdownStatus,
  getDetailedApplicationStatus,
  getLiveCountdown,
  getScheduleStatusInfo,
  requirementNeedsOfficialCheck,
} from '../lib/admission';
import { listAllInstitutionHubs } from '../lib/institutions';
import { shareInstitution } from '../lib/share';
import type { ExamRecord, RequirementGroupDetail, RequirementGroupKey } from '../types';

const GROUP_OPTIONS: { key: RequirementGroupKey; labelEn: string; labelBn: string }[] = [
  { key: 'science', labelEn: 'Science', labelBn: 'বিজ্ঞান' },
  { key: 'business', labelEn: 'Business Studies', labelBn: 'ব্যবসায় শিক্ষা' },
  { key: 'humanities', labelEn: 'Humanities', labelBn: 'মানবিক' },
  { key: 'madrasa', labelEn: 'Madrasah (Alim)', labelBn: 'মাদ্রাসা (আলিম)' },
  { key: 'technical', labelEn: 'Technical / Vocational', labelBn: 'কারিগরি' },
  { key: 'oLevelALevel', labelEn: 'O / A Level', labelBn: 'ও / এ লেভেল' },
  { key: 'others', labelEn: 'Other / Equivalent', labelBn: 'অন্যান্য / সমমান' },
];

function unitAnchorId(exam: ExamRecord): string {
  return `unit-${String(exam.id || exam.unit)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')}`;
}

function formatIsoTimestamp(iso: string | null | undefined, isBn: boolean): string | null {
  if (!iso) return null;
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleDateString(isBn ? 'bn-BD' : 'en-GB', {
      timeZone: 'Asia/Dhaka',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function isKnownText(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = String(value).trim();
  if (!trimmed) return false;
  if (trimmed === 'Not published yet' || trimmed === 'Better check Yourself') return false;
  return true;
}

function UnitArticleSection({
  exam,
  nowMs,
  isBn,
  t,
}: {
  exam: ExamRecord;
  nowMs: number;
  isBn: boolean;
  t: ReturnType<typeof useApp>['t'];
}) {
  const [selectedGroup, setSelectedGroup] = useState<RequirementGroupKey | ''>('');
  const detailedApp = getDetailedApplicationStatus(exam, nowMs, isBn ? 'bn' : 'en');
  const cd = getCountdownStatus(exam.examDate, undefined, isBn ? 'bn' : 'en');
  const live = getLiveCountdown(exam, nowMs);
  const sched = getScheduleStatusInfo(exam, isBn ? 'bn' : 'en');
  const officialHref = safeHttpUrl(exam.officialUrl);
  const circularPdfHref = safeHttpUrl(exam.circularPdfUrl);
  const reqSourceHref = safeHttpUrl(exam.requirementsSource);

  const selectedRequirement = selectedGroup ? exam.requirementsByGroup?.[selectedGroup] : undefined;
  const reqFallbackText =
    exam.requirementsByGroup && Object.keys(exam.requirementsByGroup).length > 0
      ? ''
      : exam.requirements || '';
  const reqObj: RequirementGroupDetail | null =
    typeof selectedRequirement === 'object' && selectedRequirement !== null
      ? selectedRequirement
      : null;
  const reqText =
    typeof selectedRequirement === 'string'
      ? selectedRequirement
      : reqObj?.text || reqFallbackText;
  const needsOfficial = selectedGroup
    ? requirementNeedsOfficialCheck(exam, selectedRequirement || reqFallbackText)
    : false;

  const generalReqText = isKnownText(exam.requirements) && !requirementNeedsOfficialCheck(exam, exam.requirements)
    ? exam.requirements!
    : null;

  return (
    <section
      id={unitAnchorId(exam)}
      className="scroll-mt-24 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-5 shadow-[var(--shadow-card)]"
    >
      {/* Unit header + prominent application status */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div className="min-w-0 space-y-1">
          <h3 className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--text)] break-words">
            {exam.unit}
          </h3>
          <p className="text-xs text-[var(--muted)]">
            {exam.universityName}
            {exam.cycle ? ` · ${exam.cycle}` : ''}
          </p>
        </div>
        <ApplicationStatusBadge
          exam={exam}
          nowMs={nowMs}
          language={isBn ? 'bn' : 'en'}
          showDetail
          className="sm:text-right shrink-0"
        />
      </div>

      {/* Court / Date Change Warnings */}
      {(exam.courtSuspended || exam.dateChanged) && (
        <div className="space-y-2">
          {exam.courtSuspended && (
            <div className="rounded-xl bg-[var(--warn-soft)] px-3.5 py-2.5 text-xs text-[var(--warn)] flex items-start gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <span>
                  {exam.courtStatusLabel ||
                    (isBn ? 'ভর্তি পরীক্ষা স্থগিত — আদালতের আদেশ' : 'Admission test suspended — court order')}
                </span>
                {exam.scheduledExamDate && (
                  <span className="block font-normal text-[var(--text)] mt-0.5">
                    {isBn ? 'পূর্বনির্ধারিত তারিখ: ' : 'Previously scheduled: '}
                    {formatExamDate(exam.scheduledExamDate)}
                  </span>
                )}
              </div>
            </div>
          )}
          {exam.dateChanged && exam.previousExamDate && (
            <div className="rounded-xl bg-[var(--warn-soft)] px-3.5 py-2.5 text-xs text-[var(--warn)] flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {t.dateChanged}: {formatExamDate(exam.previousExamDate)} → {fieldValue(exam, 'examDate')}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Structured Schedule & Fees (Strictly separated: Application vs Exam) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-2.5">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[var(--pri)]" />
            <span>{isBn ? 'আবেদনের সময়সূচি ও ফি' : 'Application Timeline & Fee'}</span>
          </h4>
          <dl className="space-y-2 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{isBn ? 'আবেদন শুরু' : 'Opens'}</dt>
              <dd className="font-semibold text-[var(--text)] text-right">
                {isKnownText(exam.applicationOpenDate)
                  ? `${formatExamDate(exam.applicationOpenDate)}${detailedApp.explicitOpenTime ? ` · ${detailedApp.explicitOpenTime}` : ''}`
                  : t.notAnnounced}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{isBn ? 'আবেদনের শেষ সময়' : 'Closes'}</dt>
              <dd className="font-semibold text-[var(--text)] text-right">
                {isKnownText(exam.applicationDeadline)
                  ? `${formatExamDate(exam.applicationDeadline)}${detailedApp.explicitDeadlineTime ? ` · ${detailedApp.explicitDeadlineTime}` : ''}`
                  : t.notAnnounced}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{t.applicationFee}</dt>
              <dd className="font-semibold text-[var(--text)] text-right break-words">
                {isKnownText(exam.applicationFee) ? exam.applicationFee : t.notAnnounced}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{t.admitCardDate}</dt>
              <dd className="font-semibold text-[var(--text)] text-right">
                {isKnownText(exam.admitCardDate) ? formatExamDate(exam.admitCardDate) : t.notAnnounced}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-2.5">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>{t.examScheduleLabel}</span>
          </h4>
          <dl className="space-y-2 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{t.examDate}</dt>
              <dd className="font-semibold text-[var(--text)] text-right">
                {isKnownText(exam.examDate) ? formatExamDate(exam.examDate) : t.notAnnounced}
                {sched.badgeLabel && (
                  <span
                    className={`ml-1.5 text-xs font-bold ${
                      sched.tone === 'danger'
                        ? 'text-[var(--danger)]'
                        : sched.tone === 'warn'
                          ? 'text-[var(--warn)]'
                          : 'text-[var(--good)]'
                    }`}
                  >
                    ({sched.badgeLabel})
                  </span>
                )}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{isBn ? 'সময় / শিফট' : 'Time / Shift'}</dt>
              <dd className="font-semibold text-[var(--text)] text-right break-words">
                {isKnownText(exam.examTime) || isKnownText(exam.examShift)
                  ? [
                      isKnownText(exam.examTime) ? exam.examTime : null,
                      isKnownText(exam.examShift) ? exam.examShift : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : t.notAnnounced}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{t.location}</dt>
              <dd className="font-semibold text-[var(--text)] text-right break-words">
                {isKnownText(exam.examLocation) ? exam.examLocation : t.notAnnounced}
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-[var(--muted)]">{isBn ? 'পরীক্ষার অবস্থা' : 'Exam Countdown'}</dt>
              <dd className="font-mono text-xs font-bold text-[var(--pri)] text-right tabular-nums">
                {sched.suppressCountdown && sched.kind !== 'unknown'
                  ? sched.summaryText
                  : live.state === 'active'
                    ? live.text
                    : cd.l}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Eligibility & Interactive Group Selector */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="text-sm font-extrabold text-[var(--text)]">
            {isBn ? 'যোগ্যতা ও শর্তাবলি' : 'Eligibility & Requirements'}
          </h4>
          <select
            aria-label={`${t.selectGroup} — ${exam.unit}`}
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value as RequirementGroupKey | '')}
            className="h-9 w-full sm:w-auto max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
          >
            <option value="">{t.selectGroup}…</option>
            {GROUP_OPTIONS.map((g) => (
              <option key={g.key} value={g.key}>
                {isBn ? g.labelBn : g.labelEn}
              </option>
            ))}
          </select>
        </div>

        {selectedGroup ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/55 p-4 text-sm space-y-2">
            {reqObj?.eligible === true && (
              <p className="text-xs font-bold text-[var(--good)]">
                {isBn
                  ? 'যোগ্য বিভাগ — নিচের GPA ও বিষয়ভিত্তিক শর্ত যাচাই করুন'
                  : 'Eligible group — verify exact GPA & subject conditions below'}
              </p>
            )}
            {reqObj?.eligible === false && (
              <p className="text-xs font-bold text-[var(--danger)]">
                {isBn
                  ? 'এই ইউনিটের সব প্রোগ্রামের জন্য প্রযোজ্য নাও হতে পারে'
                  : 'May not be eligible for all programs in this unit'}
              </p>
            )}
            {needsOfficial || !reqText ? (
              <p className="text-[var(--muted)] leading-relaxed">
                {isBn
                  ? 'এই বিভাগের বিস্তারিত যোগ্যতা এখনো যাচাইকৃত নয়। অফিশিয়াল ভর্তি বিজ্ঞপ্তি দেখে নিন।'
                  : `${t.notVerified} — check the official admission circular for exact group rules.`}
              </p>
            ) : (
              <p className="text-[var(--text)] leading-relaxed break-words">{reqText}</p>
            )}
          </div>
        ) : generalReqText ? (
          <p className="text-sm text-[var(--text)]/90 leading-relaxed break-words">
            {generalReqText}
          </p>
        ) : (
          <p className="text-sm text-[var(--muted)] leading-relaxed">
            {exam.requirementsStatus === 'verified' ? t.notAnnounced : t.notVerified}
          </p>
        )}
      </div>

      {/* Extra verified details & notes */}
      {(exam.subjectEligibility ||
        exam.marksDistribution ||
        exam.syllabus ||
        exam.applicationInstructions ||
        exam.requiredDocuments ||
        exam.specialConditions ||
        isKnownText(exam.notes)) && (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm pt-2 border-t border-[var(--border)]/70">
          {exam.subjectEligibility && (
            <div className="space-y-0.5">
              <dt className="font-bold text-[var(--muted)]">{t.subjectEligibility}</dt>
              <dd className="text-[var(--text)] leading-relaxed break-words">{exam.subjectEligibility}</dd>
            </div>
          )}
          {exam.marksDistribution && (
            <div className="space-y-0.5">
              <dt className="font-bold text-[var(--muted)]">{t.marksDistribution}</dt>
              <dd className="text-[var(--text)] leading-relaxed break-words">{exam.marksDistribution}</dd>
            </div>
          )}
          {exam.syllabus && (
            <div className="space-y-0.5">
              <dt className="font-bold text-[var(--muted)]">{t.syllabus}</dt>
              <dd className="text-[var(--text)] leading-relaxed break-words">{exam.syllabus}</dd>
            </div>
          )}
          {exam.applicationInstructions && (
            <div className="space-y-0.5">
              <dt className="font-bold text-[var(--muted)]">{t.applicationInstructions}</dt>
              <dd className="text-[var(--text)] leading-relaxed break-words">{exam.applicationInstructions}</dd>
            </div>
          )}
          {exam.requiredDocuments && (
            <div className="space-y-0.5">
              <dt className="font-bold text-[var(--muted)]">{t.requiredDocuments}</dt>
              <dd className="text-[var(--text)] leading-relaxed break-words">{exam.requiredDocuments}</dd>
            </div>
          )}
          {exam.specialConditions && (
            <div className="space-y-0.5">
              <dt className="font-bold text-[var(--muted)]">{t.specialConditions}</dt>
              <dd className="text-[var(--text)] leading-relaxed break-words">{exam.specialConditions}</dd>
            </div>
          )}
          {isKnownText(exam.notes) && (
            <div className="space-y-0.5 sm:col-span-2">
              <dt className="font-bold text-[var(--muted)]">{isBn ? 'অতিরিক্ত তথ্য ও নোট' : 'Notes'}</dt>
              <dd className="text-[var(--text)]/90 leading-relaxed break-words">{exam.notes}</dd>
            </div>
          )}
        </dl>
      )}

      {/* Per-unit circular PDF & official portal links */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border)]/70">
        {circularPdfHref && (
          <a
            href={circularPdfHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--pri)] text-xs font-bold text-[var(--text)] transition-colors"
          >
            <FileText className="h-3.5 w-3.5 text-[var(--pri)] shrink-0" />
            <span>{t.openCircularPdf}</span>
          </a>
        )}
        {officialHref && (
          <a
            href={officialHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] text-xs font-bold transition-colors"
          >
            <span>{t.officialSite}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        )}
        {reqSourceHref && reqSourceHref !== circularPdfHref && reqSourceHref !== officialHref && (
          <a
            href={reqSourceHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--muted)] hover:text-[var(--pri)] hover:border-[var(--pri)] transition-colors"
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>{isBn ? 'যোগ্যতার সূত্র' : 'Eligibility source'}</span>
          </a>
        )}
      </div>
    </section>
  );
}

export function InstitutionHubPage() {
  const {
    activeInstitutionSlug,
    activeInstitutionHub: hub,
    institutionDirectory,
    medicalColleges,
    navigate,
    navigateToInstitution,
    isMarked,
    toggleMarked,
    nowMs,
    language,
    isRefreshingData,
    t,
  } = useApp();

  const isBn = language === 'bn';
  const [copiedHub, setCopiedHub] = useState(false);
  const [medSearch, setMedSearch] = useState('');
  const [medSector, setMedSector] = useState<'public' | 'private'>('public');

  const allHubs = useMemo(() => listAllInstitutionHubs(institutionDirectory), [institutionDirectory]);

  const primaryExam = useMemo(() => {
    if (!hub || hub.exams.length === 0) return null;
    // Prefer an open or closing_soon unit to summarize live status cleanly
    const scored = hub.exams.map((exam) => {
      const code = getDetailedApplicationStatus(exam, nowMs, language).code;
      const priority =
        code === 'closing_soon' ? 0 : code === 'open' ? 1 : code === 'upcoming' ? 2 : code === 'closed' ? 3 : 4;
      return { exam, priority };
    });
    scored.sort((a, b) => a.priority - b.priority);
    return scored[0]?.exam || hub.exams[0];
  }, [hub, nowMs, language]);

  const medPool = useMemo(() => {
    const source = primaryExam?.medicalColleges || medicalColleges;
    const list = medSector === 'public' ? source.public : source.private;
    const q = medSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.toLowerCase().includes(q));
  }, [primaryExam, medicalColleges, medSector, medSearch]);

  if (!hub) {
    if (isRefreshingData && allHubs.length === 0) {
      return (
        <div className="max-w-4xl mx-auto space-y-4 py-8" aria-busy="true">
          <div className="h-6 w-40 rounded-lg bg-[var(--surface-2)] animate-pulse" />
          <div className="h-44 rounded-3xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
        </div>
      );
    }

    return (
      <article className="max-w-4xl mx-auto space-y-6 py-4">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--pri)] hover:underline cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.backToExams}</span>
        </button>

        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 space-y-4">
          <h1 className="text-2xl font-extrabold text-[var(--text)]">
            {isBn ? 'প্রতিষ্ঠানের তথ্য পাওয়া যায়নি' : 'Institution Hub Not Found'}
          </h1>
          <p className="text-sm text-[var(--muted)] leading-relaxed">
            {isBn
              ? `"/${activeInstitutionSlug || ''}" নামে কোনো প্রতিষ্ঠানের তথ্য বর্তমান ডাটাবেজে পাওয়া যায়নি। নিচের তালিকা থেকে একটি প্রতিষ্ঠান নির্বাচন করুন।`
              : `No institution hub matches "/${activeInstitutionSlug || ''}" in the current directory. Browse an available institution below.`}
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {allHubs.map((item) => (
              <a
                key={item.slug}
                href={`/${item.slug}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigateToInstitution(item.slug);
                }}
                className="inline-flex items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] transition-colors"
              >
                {item.shortName}
              </a>
            ))}
          </div>
        </div>
      </article>
    );
  }

  const marked = isMarked(hub.exams[0]?.universityName || hub.name);
  const lastVerifiedFormatted = formatIsoTimestamp(hub.lastVerifiedAt, isBn);

  const handleShareHub = async () => {
    const outcome = await shareInstitution(hub);
    if (outcome === 'copied') {
      setCopiedHub(true);
      window.setTimeout(() => setCopiedHub(false), 2200);
    }
  };

  return (
    <article className="max-w-4xl mx-auto space-y-6 sm:space-y-8">
      {/* Breadcrumb / Back Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            navigate('/');
          }}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--pri)] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.backToExams}</span>
        </a>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleShareHub()}
            className="btn-press h-9 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedHub ? <Check className="h-3.5 w-3.5 text-[var(--good)]" /> : <Share2 className="h-3.5 w-3.5" />}
            <span>{copiedHub ? t.hubCopied : t.shareHub}</span>
          </button>
          <button
            type="button"
            onClick={() => toggleMarked(hub.exams[0]?.universityName || hub.name)}
            className={`btn-press h-9 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              marked
                ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)]'
            }`}
          >
            {marked ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
            <span>{marked ? t.marked : t.markUniversity}</span>
          </button>
        </div>
      </div>

      {/* Blog-Style Institution Hero Header */}
      <header className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-8 shadow-[var(--shadow-card)] space-y-5">
        <div className="flex items-start gap-4 min-w-0">
          {primaryExam && <UniversityLogo exam={primaryExam} size="lg" />}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[var(--muted)] uppercase tracking-wider">
              <span className="text-[var(--pri)]">{hub.shortName}</span>
              <span>·</span>
              <span>{hub.sector}</span>
              {hub.cycle && (
                <>
                  <span>·</span>
                  <span>{hub.cycle}</span>
                </>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text)] leading-tight break-words">
              {hub.name}
            </h1>
            <p className="text-sm text-[var(--muted)]">
              {hub.exams.length === 1
                ? isBn
                  ? '১টি ভর্তি পরীক্ষা / প্রোগ্রাম'
                  : '1 admission exam / program listed'
                : isBn
                  ? `${hub.exams.length}টি ইউনিট / প্রোগ্রাম তালিকাভুক্ত`
                  : `${hub.exams.length} units / programs listed`}
            </p>
          </div>
        </div>

        {/* Prominent Overall Application Status Bar */}
        {primaryExam && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/75 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                {t.applicationStatusLabel}
                {hub.exams.length > 1
                  ? isBn
                    ? ` (সারসংক্ষেপ · ${primaryExam.unit})`
                    : ` (Summary · ${primaryExam.unit})`
                  : ''}
              </div>
              <ApplicationStatusBadge
                exam={primaryExam}
                nowMs={nowMs}
                language={language}
                showDetail
              />
            </div>

            <div className="text-xs text-[var(--muted)] sm:text-right space-y-0.5 shrink-0">
              <div className="font-semibold text-[var(--text)]">
                {t.lastVerifiedLabel}:{' '}
                {lastVerifiedFormatted || t.notVerified}
              </div>
              <div>
                {isBn ? 'সময়সূচি বাংলাদেশ সময় (Asia/Dhaka)' : 'All deadlines shown in Asia/Dhaka time'}
              </div>
            </div>
          </div>
        )}

        {/* Quick Jump Links for Multi-Unit Institutions */}
        {hub.exams.length > 1 && (
          <nav aria-label="Jump to unit section" className="pt-1 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[var(--muted)] mr-1">
              {isBn ? 'ইউনিটে যান:' : 'Jump to:'}
            </span>
            {hub.exams.map((exam) => (
              <a
                key={exam.id}
                href={`#${unitAnchorId(exam)}`}
                className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] transition-colors"
              >
                {exam.unit.split('—')[0].trim()}
              </a>
            ))}
          </nav>
        )}
      </header>

      {/* Official Portals, Notice Boards & Circular PDF Links */}
      {(hub.officialPortals.length > 0 || hub.noticeBoardUrls.length > 0 || hub.circularLinks.length > 0) && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-4">
          <h2 className="text-base sm:text-lg font-extrabold text-[var(--text)] flex items-center gap-2">
            <Globe className="h-4 w-4 text-[var(--pri)]" />
            <span>{t.officialPortalsHeading}</span>
          </h2>

          <div className="flex flex-wrap gap-2">
            {hub.officialPortals.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] text-xs font-bold transition-colors break-all"
              >
                <span>{url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
            ))}
            {hub.noticeBoardUrls
              .filter((url) => !hub.officialPortals.includes(url))
              .map((url) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)] text-xs font-semibold transition-colors break-all"
                >
                  <span>{isBn ? 'নোটিশ বোর্ড' : 'Notice board'}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
              ))}
          </div>

          {hub.circularLinks.length > 0 && (
            <div className="pt-3 border-t border-[var(--border)]/70 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--muted)]">
                {t.circularsHeading}
              </h3>
              <ul className="space-y-2">
                {hub.circularLinks.map((link) => (
                  <li key={link.url}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 px-3.5 py-2.5 hover:border-[var(--pri)] transition-colors group"
                    >
                      {link.kind === 'pdf' ? (
                        <FileText className="h-4 w-4 text-[var(--danger)] shrink-0 mt-0.5" />
                      ) : (
                        <ExternalLink className="h-4 w-4 text-[var(--pri)] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="block text-xs sm:text-sm font-semibold text-[var(--text)] group-hover:text-[var(--pri)] break-words">
                          {link.label}
                        </span>
                        <span className="block text-[11px] text-[var(--muted)] truncate">
                          {link.kind === 'pdf' ? 'PDF Document · ' : ''}
                          {link.url}
                        </span>
                      </div>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Separate Unit / Program Admission Sections */}
      <div className="space-y-4">
        <h2 className="text-xl font-extrabold tracking-tight text-[var(--text)]">
          {t.unitsAndProgramsHeading}
        </h2>
        <div className="space-y-5">
          {hub.exams.map((exam) => (
            <UnitArticleSection
              key={exam.id}
              exam={exam}
              nowMs={nowMs}
              isBn={isBn}
              t={t}
            />
          ))}
        </div>
      </div>

      {/* DGME Participating Medical Colleges Directory */}
      {hub.isMedicalCentral && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-[var(--text)]">
                {isBn
                  ? `অংশগ্রহণকারী মেডিকেল কলেজ (${(primaryExam?.medicalColleges?.public.length || medicalColleges.public.length) + (primaryExam?.medicalColleges?.private.length || medicalColleges.private.length)})`
                  : `Participating Medical Colleges (${(primaryExam?.medicalColleges?.public.length || medicalColleges.public.length) + (primaryExam?.medicalColleges?.private.length || medicalColleges.private.length)})`}
              </h2>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                {isBn
                  ? 'সরকারি ও বেসরকারি মেডিকেল কলেজের তালিকা নাম বা জেলা দিয়ে খুঁজুন।'
                  : 'Search public and private medical colleges by name or district.'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMedSector('public')}
                className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  medSector === 'public'
                    ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                    : 'bg-[var(--bg)] text-[var(--muted)] border border-[var(--border)]'
                }`}
              >
                {t.publicType} ({(primaryExam?.medicalColleges || medicalColleges).public.length})
              </button>
              <button
                type="button"
                onClick={() => setMedSector('private')}
                className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  medSector === 'private'
                    ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                    : 'bg-[var(--bg)] text-[var(--muted)] border border-[var(--border)]'
                }`}
              >
                {t.privateType} ({(primaryExam?.medicalColleges || medicalColleges).private.length})
              </button>
            </div>
          </div>

          <input
            type="search"
            value={medSearch}
            onChange={(e) => setMedSearch(e.target.value)}
            aria-label={isBn ? 'মেডিকেল কলেজ খুঁজুন' : 'Search participating medical colleges'}
            placeholder={isBn ? 'নাম বা জেলা লিখে খুঁজুন…' : 'Search by college name or district…'}
            className="w-full h-10 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)]"
          />

          <ul className="max-h-96 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs sm:text-sm">
            {medPool.map((college) => (
              <li
                key={college}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 px-3 py-2 text-[var(--text)] break-words"
              >
                {college}
              </li>
            ))}
            {medPool.length === 0 && (
              <li className="col-span-full text-sm text-[var(--muted)] py-4 text-center">
                {isBn ? 'কোনো মেডিকেল কলেজ পাওয়া যায়নি।' : 'No medical colleges match your search.'}
              </li>
            )}
          </ul>
        </section>
      )}

      {/* Institution-Specific Undergraduate Notices */}
      {hub.notices.length > 0 && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-4">
          <h2 className="text-lg font-extrabold text-[var(--text)]">{t.institutionNoticesHeading}</h2>
          <ul className="space-y-3">
            {hub.notices.map((notice, idx) => {
              const link = safeHttpUrl(notice.url || notice.sourceUrl);
              return (
                <li
                  key={`${notice.date}-${notice.title}-${idx}`}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                    <span className="font-mono font-semibold">{formatExamDate(notice.date)}</span>
                    {notice.important && (
                      <span className="font-bold text-[var(--warn)]">
                        {isBn ? 'গুরুত্বপূর্ণ' : 'Important'}
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-[var(--text)] leading-snug break-words">
                    {notice.title}
                  </h3>
                  {notice.summary && (
                    <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed break-words">
                      {notice.summary}
                    </p>
                  )}
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-[var(--pri)] hover:underline pt-1"
                    >
                      <span>{t.openSource}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Institutional Background — clearly separated from time-sensitive admission data */}
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-8 space-y-4">
        <div className="space-y-1 border-b border-[var(--border)] pb-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
            {isBn ? 'সাধারণ প্রাতিষ্ঠানিক তথ্য' : 'Background Reference'}
          </p>
          <h2 className="text-xl font-extrabold text-[var(--text)] flex items-center gap-2">
            <Building2 className="h-5 w-5 text-[var(--pri)]" />
            <span>{t.aboutInstitution}</span>
          </h2>
        </div>

        <p className="text-sm sm:text-base text-[var(--text)]/90 leading-relaxed break-words">
          {hub.profile.history || t.notVerified}
        </p>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 text-sm">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 space-y-1">
            <dt className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              {t.establishedLabel}
            </dt>
            <dd className="font-bold text-[var(--text)]">
              {hub.profile.establishedYear ? hub.profile.establishedYear : t.notVerified}
            </dd>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 space-y-1">
            <dt className="text-xs font-bold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1">
              <MapPin className="h-3 w-3" />
              <span>{t.location}</span>
            </dt>
            <dd className="font-bold text-[var(--text)] break-words">
              {hub.profile.location || t.notVerified}
            </dd>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 space-y-1">
            <dt className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              {hub.profile.entityType === 'university'
                ? t.qsRankingHeading
                : isBn
                  ? 'প্রতিষ্ঠানের ধরন'
                  : 'Entity Type'}
            </dt>
            <dd className="font-bold text-[var(--text)] break-words">
              {hub.profile.entityType === 'university' ? (
                hub.profile.qsRanking ? (
                  <span className="space-y-0.5 block">
                    <span>
                      #{hub.profile.qsRanking.rank} ({hub.profile.qsRanking.year})
                    </span>
                    <a
                      href={hub.profile.qsRanking.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-[11px] font-semibold text-[var(--pri)] hover:underline"
                    >
                      {hub.profile.qsRanking.sourceName} ↗
                    </a>
                  </span>
                ) : (
                  <span className="text-[var(--muted)] font-semibold">
                    {isBn ? 'তালিকাভুক্ত / যাচাইকৃত নয়' : 'Not listed / Not verified'}
                  </span>
                )
              ) : (
                <span>
                  {hub.profile.entityType === 'cluster'
                    ? isBn
                      ? 'গুচ্ছ ভর্তি কর্তৃপক্ষ'
                      : 'Multi-university Admission Cluster'
                    : isBn
                      ? 'কেন্দ্রীয় সরকারি ভর্তি কর্তৃপক্ষ'
                      : 'Central Government Authority'}
                </span>
              )}
            </dd>
          </div>
        </dl>

        {hub.profile.authorityNote && (
          <p className="text-xs text-[var(--muted)] leading-relaxed">{hub.profile.authorityNote}</p>
        )}

        <p className="text-xs text-[var(--muted)] pt-2 border-t border-[var(--border)]/70">
          {t.officialFinalNote}
        </p>
      </section>
    </article>
  );
}
