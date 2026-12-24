import { ArrowLeft, FileText } from 'lucide-react';
import { safeHttpUrl, useApp } from '../context/AppContext';
import { fieldValue, getApplicationStatus } from '../lib/admission';
import type { ExamRecord } from '../types';
import { UniversityLogo } from '../components/UniversityLogo';

export function hubSlug(exam: Pick<ExamRecord, 'universityShortName'>): string {
  return exam.universityShortName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function Link({ url, children }: { url?: string | null; children: React.ReactNode }) {
  const href = safeHttpUrl(url);
  if (!href) return null;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-[var(--pri)] font-semibold hover:underline">{children}</a>;
}

export function InstitutionHub({ slug }: { slug: string }) {
  const { exams, isRefreshingData, nowMs, language } = useApp();
  const records = exams.filter(e => hubSlug(e) === slug);
  const first = records[0];
  const today = new Date(nowMs + 6 * 3600000).toISOString().slice(0, 10);
  const bn = language === 'bn';
  const unknown = bn ? 'প্রকাশিত হয়নি' : 'Not announced';
  if (!first) return <div className="space-y-4 py-8"><a href="/" className="text-[var(--pri)]">← Home</a><h1 className="text-xl font-bold">{isRefreshingData ? 'Loading…' : 'Institution not found'}</h1></div>;
  const section = 'rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6 space-y-4';
  return <div className="mx-auto max-w-4xl space-y-5">
    <a href="/" className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--pri)]"><ArrowLeft size={16}/>{bn ? 'সব প্রতিষ্ঠান' : 'All institutions'}</a>
    <header className={section}>
      <div className="flex items-center gap-4"><UniversityLogo exam={first} size="lg"/><div><p className="text-xs font-bold uppercase text-[var(--muted)]">Admission information</p><h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">{first.universityName}</h1></div></div>
      <p className="text-sm text-[var(--muted)]">{records.length} {bn ? 'ভর্তি রেকর্ড' : 'admission records'}</p>
    </header>
    {records.map(e => {
      const app = getApplicationStatus(e, today, language);
      const rows: [string, string | null | undefined][] = [
        ['Application opens', e.applicationOpenDate], ['Application deadline', fieldValue(e, 'applicationDeadline')],
        ['Exam date', fieldValue(e, 'examDate')], ['Exam time', e.examTime], ['Shift', e.examShift],
        ['Venue', e.examLocation], ['Application fee', e.applicationFee], ['Admit card', e.admitCardDate]
      ];
      return <section key={e.id} className={section}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold text-[var(--text)]">{e.unit || e.cycle || 'Admission'}</h2>
          <span className={`rounded-lg px-3 py-1 text-sm font-bold ${app.tone === 'ongoing' ? 'bg-[var(--good-soft)] text-[var(--good)]' : app.tone === 'closed' ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>{app.label}</span></div>
        {e.courtSuspended && <p className="font-bold text-[var(--warn)]">{e.courtStatusLabel || 'Admission test suspended'}</p>}
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">{rows.map(([label, value]) => <div key={label} className="rounded-xl bg-[var(--bg)] p-3"><dt className="text-xs font-semibold text-[var(--muted)]">{label}</dt><dd className="text-sm font-semibold text-[var(--text)] break-words">{value && value !== 'Not published yet' ? value : unknown}</dd></div>)}</dl>
        <div className="space-y-2"><h3 className="font-bold text-[var(--text)]">Eligibility and requirements</h3>
          <p className="text-sm whitespace-pre-line text-[var(--text)]">{e.requirements || e.gpaRequirements?.summary || unknown}</p>
          {e.subjectEligibility && <p className="text-sm text-[var(--muted)]">{e.subjectEligibility}</p>}
          {e.requirementsByGroup && Object.entries(e.requirementsByGroup).map(([key, val]) => <p key={key} className="text-sm text-[var(--text)]"><strong>{key}: </strong>{typeof val === 'string' ? val : val?.text}</p>)}
          {e.specialConditions && <p className="text-sm text-[var(--muted)]">{e.specialConditions}</p>}
        </div>
        {e.notes && <p className="text-sm text-[var(--muted)]">{e.notes}</p>}
        <div className="flex flex-wrap gap-4"><Link url={e.officialUrl}>Official portal ↗</Link><Link url={e.circularPdfUrl}><FileText size={16}/> Circular PDF ↗</Link><Link url={e.requirementsSource}>Requirements source ↗</Link></div>
        {e.lastVerifiedAt && <p className="text-xs text-[var(--muted)]">Last verified: {e.lastVerifiedAt}</p>}
      </section>;
    })}
    <section className={section}><h2 className="text-lg font-bold text-[var(--text)]">About this institution</h2><p className="text-sm text-[var(--muted)]">History and ranking information has not yet been verified.</p><Link url={first.officialUrl}>Official website ↗</Link></section>
  </div>;
}
