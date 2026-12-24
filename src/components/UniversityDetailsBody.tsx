import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  FileText,
  MapPin,
  Share2,
} from 'lucide-react';
import { safeHttpUrl, useApp } from '../context/AppContext';
import {
  fieldValue,
  formatExamDate,
  getApplicationStatus,
  getCountdownStatus,
  getLiveCountdown,
  getScheduleStatusInfo,
  requirementNeedsOfficialCheck,
} from '../lib/admission';
import { getInstitutionPath, getInstitutionSlugForExam } from '../lib/institutions';
import { shareExam } from '../lib/share';
import type { ExamRecord, RequirementGroupDetail, RequirementGroupKey } from '../types';
import { ApplicationStatusBadge } from './ApplicationStatusBadge';

const GROUP_OPTIONS: { key: RequirementGroupKey; labelEn: string; labelBn: string }[] = [
  { key: 'science', labelEn: 'Science', labelBn: 'বিজ্ঞান' },
  { key: 'business', labelEn: 'Business Studies', labelBn: 'ব্যবসায় শিক্ষা' },
  { key: 'humanities', labelEn: 'Humanities', labelBn: 'মানবিক' },
  { key: 'madrasa', labelEn: 'Madrasah (Alim)', labelBn: 'মাদ্রাসা (আলিম)' },
  { key: 'technical', labelEn: 'Technical / Vocational', labelBn: 'কারিগরি' },
  { key: 'oLevelALevel', labelEn: 'O / A Level', labelBn: 'ও / এ লেভেল' },
  { key: 'others', labelEn: 'Other / Equivalent', labelBn: 'অন্যান্য / সমমান' },
];

interface UniversityDetailsBodyProps {
  exam: ExamRecord;
}

export function UniversityDetailsBody({ exam }: UniversityDetailsBodyProps) {
  const { isMarked, toggleMarked, navigateToInstitution, gapWarnings, medicalColleges, nowMs, language, t } = useApp();
  const hubSlug = getInstitutionSlugForExam(exam);
  const hubPath = getInstitutionPath(hubSlug);

  const [selectedGroup, setSelectedGroup] = useState<RequirementGroupKey | ''>('');
  const [medSearch, setMedSearch] = useState('');
  const [medSector, setMedSector] = useState<'public' | 'private'>('public');
  const [copied, setCopied] = useState(false);

  const isBn = language === 'bn';
  const marked = isMarked(exam.universityName);
  const appStatus = getApplicationStatus(exam, undefined, language);
  const cd = getCountdownStatus(exam.examDate, undefined, language);
  const live = getLiveCountdown(exam, nowMs);
  const sched = getScheduleStatusInfo(exam, language);
  const gapWarning = gapWarnings.get(exam.id);
  const officialHref = safeHttpUrl(exam.officialUrl);
  const reqSourceHref = safeHttpUrl(exam.requirementsSource);
  const circularPdfHref = safeHttpUrl(exam.circularPdfUrl);

  const hasManualOverrides = Boolean(
    exam.manualOverrides && Object.values(exam.manualOverrides).some(Boolean)
  );

  const extendedRows = useMemo(() => {
    const items: { label: string; value: string }[] = [];
    if (exam.admitCardDate && exam.admitCardDate !== 'Not published yet') {
      items.push({ label: t.admitCardDate, value: formatExamDate(exam.admitCardDate) });
    }
    if (exam.examShift) items.push({ label: t.examShift, value: exam.examShift });
    if (exam.applicationFee) items.push({ label: t.applicationFee, value: exam.applicationFee });
    if (exam.subjectEligibility) items.push({ label: t.subjectEligibility, value: exam.subjectEligibility });
    if (exam.marksDistribution) items.push({ label: t.marksDistribution, value: exam.marksDistribution });
    if (exam.syllabus) items.push({ label: t.syllabus, value: exam.syllabus });
    if (exam.applicationInstructions) items.push({ label: t.applicationInstructions, value: exam.applicationInstructions });
    if (exam.requiredDocuments) items.push({ label: t.requiredDocuments, value: exam.requiredDocuments });
    if (exam.specialConditions) items.push({ label: t.specialConditions, value: exam.specialConditions });
    return items;
  }, [exam, t]);

  const localizeFallback = (raw: string) => {
    if (!isBn) return raw;
    if (raw === 'Not published yet') return 'এখনো প্রকাশিত হয়নি';
    if (raw === 'Better check Yourself') return 'অফিশিয়াল সাইটে যাচাই করুন';
    return raw;
  };

  const handleShare = async () => {
    const outcome = await shareExam(exam);
    if (outcome === 'copied') {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const selectedRequirement = selectedGroup ? exam.requirementsByGroup?.[selectedGroup] : undefined;
  const reqFallbackText =
    exam.requirementsByGroup && Object.keys(exam.requirementsByGroup).length > 0
      ? ''
      : exam.requirements || '';
  const needsOfficial = selectedGroup
    ? requirementNeedsOfficialCheck(exam, selectedRequirement || reqFallbackText)
    : false;
  const reqObj: RequirementGroupDetail | null =
    typeof selectedRequirement === 'object' && selectedRequirement !== null
      ? selectedRequirement
      : null;
  const reqText =
    typeof selectedRequirement === 'string'
      ? selectedRequirement
      : reqObj?.text || reqFallbackText;
  const reqEligible = reqObj ? reqObj.eligible : null;

  const medPool = useMemo(() => {
    const source = exam.medicalColleges || medicalColleges;
    const list = medSector === 'public' ? source.public : source.private;
    const q = medSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.toLowerCase().includes(q));
  }, [exam.medicalColleges, medicalColleges, medSector, medSearch]);

  return (
    <div className="space-y-4 pt-3 border-t border-[var(--border)]">
      {/* Alerts: Date Changed / Court Suspended / Close Gap */}
      {(exam.dateChanged || exam.courtSuspended || gapWarning) && (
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
                    {exam.scheduledExamTime ? ` · ${exam.scheduledExamTime}` : ''}
                  </span>
                )}
              </div>
            </div>
          )}

          {exam.dateChanged && exam.previousExamDate && (
            <div className="rounded-xl bg-[var(--warn-soft)] px-3.5 py-2 text-xs text-[var(--warn)] flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {isBn
                  ? `${t.dateChanged}: ${formatExamDate(exam.previousExamDate)} থেকে পরিবর্তিত হয়ে ${localizeFallback(fieldValue(exam, 'examDate'))}`
                  : `${t.dateChanged}: moved from ${formatExamDate(exam.previousExamDate)} to ${fieldValue(exam, 'examDate')}`}
              </span>
            </div>
          )}

          {gapWarning && (
            <div className="rounded-xl bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--accent)] flex items-center gap-2 font-semibold">
              <CalendarClock className="h-4 w-4 shrink-0" />
              <span>{gapWarning}</span>
            </div>
          )}
        </div>
      )}

      {/* Structured Key Details Grid */}
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl bg-[var(--bg)]/70 border border-[var(--border)] p-3.5">
        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
            <span>{t.examDate}</span>
            {sched.badgeLabel && (
              <span
                className={`font-extrabold ${
                  sched.tone === 'danger'
                    ? 'text-[var(--danger)]'
                    : sched.tone === 'warn'
                      ? 'text-[var(--warn)]'
                      : 'text-[var(--good)]'
                }`}
              >
                · {sched.badgeLabel}
              </span>
            )}
          </dt>
          <dd className="mt-1 text-sm font-bold text-[var(--text)] flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5 text-[var(--pri)] shrink-0" />
            <span>{localizeFallback(fieldValue(exam, 'examDate'))}</span>
          </dd>
          {sched.suppressCountdown && sched.kind !== 'unknown' ? (
            <dd className={`mt-0.5 text-xs font-semibold ${sched.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}`}>
              {sched.summaryText}
            </dd>
          ) : marked && live.state === 'active' ? (
            <dd className="mt-0.5 font-mono text-xs font-semibold text-[var(--accent)] tabular-nums">
              {live.text}
            </dd>
          ) : (
            <dd className="mt-0.5 text-xs font-semibold text-[var(--muted)]">
              {cd.l}
            </dd>
          )}
        </div>

        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
            {t.examTime}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-[var(--text)] flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[var(--pri)] shrink-0" />
            <span>{localizeFallback(fieldValue(exam, 'examTime'))}</span>
          </dd>
        </div>

        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
            {t.location}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-[var(--text)] flex items-start gap-1.5">
            <MapPin className="h-3.5 w-3.5 text-[var(--pri)] shrink-0 mt-0.5" />
            <span className="break-words">{localizeFallback(fieldValue(exam, 'examLocation'))}</span>
          </dd>
        </div>

        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
            {t.deadline}
          </dt>
          <dd className="mt-1 text-sm font-semibold text-[var(--text)]">
            {localizeFallback(fieldValue(exam, 'applicationDeadline'))}
          </dd>
          <dd className="mt-1.5">
            <span className="sr-only">{appStatus.label}</span>
            <ApplicationStatusBadge exam={exam} nowMs={nowMs} language={language} showDetail />
          </dd>
        </div>
      </dl>

      {/* Group Eligibility Checker */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/55 p-3.5 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              {t.checkRequirements}
            </h4>
            <p className="text-xs text-[var(--muted)] mt-0.5">{t.selectGroup}</p>
          </div>
          <select
            aria-label={t.selectGroup}
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value as RequirementGroupKey | '')}
            className="h-10 w-full sm:w-auto max-w-full min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs sm:text-sm font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
          >
            <option value="">{t.selectGroup}…</option>
            {GROUP_OPTIONS.map((g) => (
              <option key={g.key} value={g.key}>
                {isBn ? g.labelBn : g.labelEn}
              </option>
            ))}
          </select>
        </div>

        {selectedGroup && (
          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs sm:text-sm space-y-2">
            {reqEligible === true && (
              <p className="font-bold text-[var(--good)]">
                {isBn
                  ? 'যোগ্য বিভাগ — নিচে বিস্তারিত GPA ও বিষয়ভিত্তিক শর্ত যাচাই করুন'
                  : 'Eligible group — verify exact GPA & subjects below'}
              </p>
            )}
            {reqEligible === false && (
              <p className="font-bold text-[var(--danger)]">
                {isBn
                  ? 'এই ইউনিটের সব প্রোগ্রামের জন্য প্রযোজ্য নাও হতে পারে'
                  : 'May not be eligible for all programs in this unit'}
              </p>
            )}

            {needsOfficial || !reqText ? (
              <p className="text-[var(--muted)] leading-relaxed">
                {isBn
                  ? 'এই বিভাগের পূর্ণাঙ্গ যোগ্যতা এখানে যাচাইকৃত নয়। '
                  : 'Detailed eligibility for this group is not verified in full here. '}
                {officialHref && (
                  <a
                    href={officialHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold text-[var(--pri)] hover:underline"
                  >
                    {isBn ? 'অফিশিয়াল ভর্তি বিজ্ঞপ্তি দেখুন →' : 'Check the official admission circular →'}
                  </a>
                )}
              </p>
            ) : (
              <div className="space-y-1.5">
                <p className="text-[var(--text)] leading-relaxed break-words">{reqText}</p>
                {reqObj && (reqObj.sscMin || reqObj.hscMin || reqObj.combinedMin || reqObj.requiredSubjects?.length || reqObj.minimumGrades) && (
                  <p className="text-[11px] text-[var(--muted)]">
                    {[
                      reqObj.sscMin ? `SSC min ${reqObj.sscMin.toFixed(2)}` : null,
                      reqObj.hscMin ? `HSC min ${reqObj.hscMin.toFixed(2)}` : null,
                      reqObj.combinedMin ? `Combined min ${reqObj.combinedMin.toFixed(2)}` : null,
                      reqObj.requiredSubjects?.length ? `Subjects: ${reqObj.requiredSubjects.join(', ')}` : null,
                      reqObj.minimumGrades ? `${reqObj.minimumGrades}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
            )}

            <p className="text-[11px] text-[var(--muted)] pt-1 border-t border-[var(--border)]">
              {t.officialFinalNote}
              {reqSourceHref && (
                <>
                  {' '}
                  <a
                    href={reqSourceHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--pri)] hover:underline font-semibold"
                  >
                    {isBn ? 'মূল সূত্র ↗' : 'Source ↗'}
                  </a>
                </>
              )}
              {hasManualOverrides && (
                <span className="ml-2 font-semibold text-[var(--good)]">
                  · {isBn ? 'ম্যানুয়াল সংশোধন সুরক্ষিত' : 'Manual verification protected'}
                </span>
              )}
            </p>
          </div>
        )}
      </div>

      {/* Extended Circular Details (when extracted from official PDF/notice) */}
      {extendedRows.length > 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/70 p-3.5 sm:p-4 space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-[var(--pri)]" />
            <span>{t.circularDetails}</span>
          </h4>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {extendedRows.map((item) => (
              <div key={item.label} className="space-y-0.5">
                <dt className="font-bold text-[var(--muted)]">{item.label}</dt>
                <dd className="text-[var(--text)] leading-relaxed break-words">{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* DGME Central Medical Colleges Directory when medicalCentral */}
      {exam.medicalCentral && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/40 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              {isBn
                ? `অংশগ্রহণকারী মেডিকেল কলেজ (${(exam.medicalColleges?.public.length || medicalColleges.public.length) + (exam.medicalColleges?.private.length || medicalColleges.private.length)})`
                : `Participating Medical Colleges (${(exam.medicalColleges?.public.length || medicalColleges.public.length) + (exam.medicalColleges?.private.length || medicalColleges.private.length)})`}
            </h4>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMedSector('public')}
                className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  medSector === 'public'
                    ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                    : 'bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)]'
                }`}
              >
                {t.publicType} ({(exam.medicalColleges || medicalColleges).public.length})
              </button>
              <button
                type="button"
                onClick={() => setMedSector('private')}
                className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  medSector === 'private'
                    ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                    : 'bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)]'
                }`}
              >
                {t.privateType} ({(exam.medicalColleges || medicalColleges).private.length})
              </button>
            </div>
          </div>

          <input
            type="search"
            value={medSearch}
            onChange={(e) => setMedSearch(e.target.value)}
            aria-label={isBn ? 'মেডিকেল কলেজ খুঁজুন' : 'Filter medical colleges'}
            placeholder={isBn ? 'নাম বা জেলা দিয়ে মেডিকেল কলেজ খুঁজুন…' : 'Filter medical colleges by name or district…'}
            className="w-full h-9 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)]"
          />

          <ul className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-[var(--muted)]">
            {medPool.map((college) => (
              <li
                key={college}
                className="min-w-0 break-words rounded-lg bg-[var(--surface)] border border-[var(--border)] px-2.5 py-1.5 text-[var(--text)]"
              >
                {college}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Action Buttons Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => toggleMarked(exam.universityName)}
            className={`h-10 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
              marked
                ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                : 'border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] hover:border-[var(--pri)]'
            }`}
          >
            {marked ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
            <span>{marked ? t.marked : t.markUniversity}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleShare()}
            className="h-10 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs sm:text-sm font-semibold text-[var(--text)] hover:border-[var(--pri)] transition-colors cursor-pointer flex items-center gap-1.5"
          >
            {copied ? <Check className="h-4 w-4 text-[var(--good)]" /> : <Share2 className="h-4 w-4" />}
            <span>{copied ? t.linkCopied : t.share}</span>
          </button>

          <a
            href={hubPath}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              navigateToInstitution(hubSlug);
            }}
            className="h-10 px-3.5 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] text-xs sm:text-sm font-bold flex items-center transition-colors"
          >
            {t.seeMoreHub}
          </a>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {circularPdfHref && (
            <a
              href={circularPdfHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--pri)] text-xs sm:text-sm font-bold text-[var(--text)] flex items-center gap-1.5 transition-colors"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--pri)]" />
              <span>{t.openCircularPdf}</span>
            </a>
          )}

          {officialHref && (
            <a
              href={officialHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors"
            >
              <span>{t.officialSite}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
