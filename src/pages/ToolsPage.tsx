import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Award,
  Building2,
  FileCheck2,
  GraduationCap,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { safeHttpUrl, useApp } from '../context/AppContext';
import { requirementNeedsOfficialCheck } from '../lib/admission';
import {
  estimatePcmRank,
  getPcmCutoffs,
  getPcmVerdict,
  PCM_CAP,
  PCM_FLOOR,
  roundRank10,
} from '../lib/ranking';
import type { RequirementGroupKey } from '../types';

type ToolTab = 'board' | 'ranking' | 'requirements';

const EDUCATION_BOARDS = [
  { value: 'dhaka', labelEn: 'Dhaka', labelBn: 'ঢাকা' },
  { value: 'rajshahi', labelEn: 'Rajshahi', labelBn: 'রাজশাহী' },
  { value: 'chittagong', labelEn: 'Chittagong', labelBn: 'চট্টগ্রাম' },
  { value: 'comilla', labelEn: 'Comilla', labelBn: 'কুমিল্লা' },
  { value: 'barisal', labelEn: 'Barisal', labelBn: 'বরিশাল' },
  { value: 'sylhet', labelEn: 'Sylhet', labelBn: 'সিলেট' },
  { value: 'jessore', labelEn: 'Jessore', labelBn: 'যশোর' },
  { value: 'dinajpur', labelEn: 'Dinajpur', labelBn: 'দিনাজপুর' },
  { value: 'mymensingh', labelEn: 'Mymensingh', labelBn: 'ময়মনসিংহ' },
  { value: 'madrasah', labelEn: 'Madrasah', labelBn: 'মাদ্রাসা' },
  { value: 'tec', labelEn: 'Technical', labelBn: 'কারিগরি' },
];

const CURRENT_TOOL_YEAR = Math.max(2026, new Date().getFullYear());
const YEARS = Array.from({ length: 18 }, (_, i) => String(CURRENT_TOOL_YEAR - i));

interface BoardResultData {
  roll: string;
  reg: string;
  name: string;
  fatherName: string;
  motherName: string;
  board: string;
  group: string;
  examType: string;
  dob: string;
  institute: string;
  result: string;
  gpa: string;
  grades: { code: string; subject: string; grade: string; marks: string }[];
}

const REQ_GROUPS: { key: RequirementGroupKey; labelEn: string; labelBn: string }[] = [
  { key: 'science', labelEn: 'Science', labelBn: 'বিজ্ঞান' },
  { key: 'business', labelEn: 'Business Studies', labelBn: 'ব্যবসায় শিক্ষা' },
  { key: 'humanities', labelEn: 'Humanities', labelBn: 'মানবিক' },
  { key: 'madrasa', labelEn: 'Madrasah (Alim)', labelBn: 'মাদ্রাসা (আলিম)' },
  { key: 'technical', labelEn: 'Technical / Vocational', labelBn: 'কারিগরি' },
  { key: 'oLevelALevel', labelEn: 'O / A Level', labelBn: 'ও / এ লেভেল' },
  { key: 'others', labelEn: 'Other / Equivalent', labelBn: 'অন্যান্য / সমমান' },
];

const TAB_ORDER: ToolTab[] = ['board', 'ranking', 'requirements'];

export function ToolsPage() {
  const { exams, medicalColleges, language, t } = useApp();
  const isBn = language === 'bn';
  const [activeTab, setActiveTab] = useState<ToolTab>('board');

  // --- Board Result Checker State ---
  const [examLevel, setExamLevel] = useState<'hsc' | 'ssc'>('hsc');
  const [year, setYear] = useState(() => String(CURRENT_TOOL_YEAR));
  const [board, setBoard] = useState('dhaka');
  const [roll, setRoll] = useState('');
  const [reg, setReg] = useState('');
  const [captchaSession, setCaptchaSession] = useState<string | null>(null);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaSecondsLeft, setCaptchaSecondsLeft] = useState(0);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [boardResult, setBoardResult] = useState<BoardResultData | null>(null);
  const [boardSource, setBoardSource] = useState<string>('');

  useEffect(() => {
    if (captchaSecondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setCaptchaSecondsLeft((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [captchaSecondsLeft]);

  const requestCaptcha = async () => {
    setBoardError(null);
    setBoardResult(null);
    if (!/^\d{1,10}$/.test(roll.trim())) {
      setBoardError(isBn ? 'সঠিক রোল নম্বর লিখুন।' : 'Enter a valid roll number.');
      return;
    }
    if (!/^\d{1,15}$/.test(reg.trim())) {
      setBoardError(isBn ? 'সঠিক রেজিস্ট্রেশন নম্বর লিখুন।' : 'Enter a valid registration number.');
      return;
    }
    setBoardLoading(true);
    try {
      const res = await fetch('/api/board-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'captcha',
          exam: examLevel,
          year,
          board,
          roll: roll.trim(),
          reg: reg.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.image || !data?.session) {
        setBoardError(
          data?.error ||
            (isBn ? 'অফিশিয়াল ক্যাপচা ছবি লোড করা যায়নি।' : 'Could not load the official security image.')
        );
        setCaptchaSession(null);
        setCaptchaImage(null);
        return;
      }
      setCaptchaSession(data.session);
      setCaptchaImage(data.image);
      setCaptchaInput('');
      setCaptchaSecondsLeft(Number(data.expiresIn || 110));
    } catch {
      setBoardError(
        isBn
          ? 'বোর্ড রেজাল্ট সেবার সাথে সংযোগে সমস্যা হয়েছে।'
          : 'Network error while contacting the board result service.'
      );
    } finally {
      setBoardLoading(false);
    }
  };

  const submitBoardResult = async (e: FormEvent) => {
    e.preventDefault();
    if (!captchaSession || !captchaInput.trim()) {
      await requestCaptcha();
      return;
    }
    setBoardError(null);
    setBoardLoading(true);
    try {
      const res = await fetch('/api/board-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'result',
          exam: examLevel,
          year,
          board,
          roll: roll.trim(),
          reg: reg.trim(),
          session: captchaSession,
          captcha: captchaInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.result) {
        setBoardError(
          data?.error ||
            (isBn
              ? 'ফলাফল পাওয়া যায়নি। ক্যাপচা কোড যাচাই করে আবার চেষ্টা করুন।'
              : 'Could not fetch result. Verify the security code and retry.')
        );
        return;
      }
      setBoardResult(data.result);
      setBoardSource(data.source || 'Official Education Board Results');
      setCaptchaSession(null);
      setCaptchaImage(null);
      setCaptchaSecondsLeft(0);
    } catch {
      setBoardError(
        isBn ? 'ফলাফল আনার সময় নেটওয়ার্ক সমস্যা হয়েছে।' : 'Network error while fetching result.'
      );
    } finally {
      setBoardLoading(false);
    }
  };

  // --- PCM Ranking Estimator State ---
  const [pcmMark, setPcmMark] = useState(545);
  const [selectedBoardName, setSelectedBoardName] = useState('Dhaka');

  const safeMark = Math.min(600, Math.max(0, Number.isFinite(pcmMark) ? pcmMark : 0));
  const pcmEstimate = useMemo(() => estimatePcmRank(safeMark), [safeMark]);
  const pcmCutoffs = useMemo(() => getPcmCutoffs(), []);
  const pcmVerdict = useMemo(() => getPcmVerdict(pcmEstimate, language), [pcmEstimate, language]);

  // --- Requirements & Medical Directory State ---
  const [selectedExamId, setSelectedExamId] = useState<string>(() => exams[0]?.id || '');
  const [selectedGroup, setSelectedGroup] = useState<RequirementGroupKey>('science');
  const [medSector, setMedSector] = useState<'public' | 'private'>('public');
  const [medQuery, setMedQuery] = useState('');

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || exams[0] || null,
    [exams, selectedExamId]
  );

  const reqDetail = selectedExam?.requirementsByGroup?.[selectedGroup];
  const reqText =
    typeof reqDetail === 'string'
      ? reqDetail
      : reqDetail?.text || selectedExam?.requirements || '';
  const reqNeedsOfficial = !reqDetail || requirementNeedsOfficialCheck(selectedExam, reqDetail);

  const filteredColleges = useMemo(() => {
    const list = medSector === 'public' ? medicalColleges.public : medicalColleges.private;
    const q = medQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.toLowerCase().includes(q));
  }, [medicalColleges, medSector, medQuery]);

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, currentId: ToolTab) => {
    const idx = TAB_ORDER.indexOf(currentId);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = TAB_ORDER[(idx + 1) % TAB_ORDER.length];
      setActiveTab(next);
      document.getElementById(`tool-tab-${next}`)?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length];
      setActiveTab(prev);
      document.getElementById(`tool-tab-${prev}`)?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveTab(TAB_ORDER[0]);
      document.getElementById(`tool-tab-${TAB_ORDER[0]}`)?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = TAB_ORDER[TAB_ORDER.length - 1];
      setActiveTab(last);
      document.getElementById(`tool-tab-${last}`)?.focus();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text)]">
          {t.toolsHeading}
        </h1>
        <p className="text-sm text-[var(--muted)] mt-1">{t.toolsSub}</p>
      </div>

      {/* Tool Tabs */}
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label={isBn ? 'শিক্ষার্থী টুলস' : 'Student tools'}
      >
        {(
          [
            { id: 'board', label: t.tabBoardResult, icon: FileCheck2 },
            { id: 'ranking', label: t.tabRanking, icon: Award },
            { id: 'requirements', label: t.tabRequirements, icon: GraduationCap },
          ] as { id: ToolTab; label: string; icon: typeof FileCheck2 }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`tool-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`tool-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, tab.id)}
              className={`h-11 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: BOARD RESULT CHECK */}
      {activeTab === 'board' && (
        <section
          id="tool-panel-board"
          role="tabpanel"
          aria-labelledby="tool-tab-board"
          className="min-w-0 theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-7 shadow-[var(--shadow-card)] space-y-6"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-[var(--text)]">
                {isBn ? 'শিক্ষা বোর্ড ফলাফল যাচাই' : 'Education Board Result Check'}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                {isBn
                  ? 'সরাসরি educationboardresults.gov.bd থেকে আপনার অফিশিয়াল SSC/HSC মার্কশিট সংগ্রহ করে দেখায়।'
                  : 'Fetches your official SSC/HSC marksheet directly from educationboardresults.gov.bd.'}
              </p>
            </div>
            <ShieldCheck className="h-6 w-6 text-[var(--accent)] shrink-0" />
          </div>

          <form onSubmit={submitBoardResult} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label htmlFor="board-exam-select" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'পরীক্ষা' : 'Examination'}
                </label>
                <select
                  id="board-exam-select"
                  value={examLevel}
                  onChange={(e) => {
                    setExamLevel(e.target.value as 'hsc' | 'ssc');
                    setCaptchaSession(null);
                    setCaptchaImage(null);
                  }}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)]"
                >
                  <option value="hsc">{isBn ? 'HSC / আলিম / সমমান' : 'HSC / Alim / Equivalent'}</option>
                  <option value="ssc">{isBn ? 'SSC / দাখিল / সমমান' : 'SSC / Dakhil / Equivalent'}</option>
                </select>
              </div>

              <div>
                <label htmlFor="board-year-select" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'পাসের সাল' : 'Year'}
                </label>
                <select
                  id="board-year-select"
                  value={year}
                  onChange={(e) => {
                    setYear(e.target.value);
                    setCaptchaSession(null);
                    setCaptchaImage(null);
                  }}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)]"
                >
                  {YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="board-name-select" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'শিক্ষা বোর্ড' : 'Board'}
                </label>
                <select
                  id="board-name-select"
                  value={board}
                  onChange={(e) => {
                    setBoard(e.target.value);
                    setCaptchaSession(null);
                    setCaptchaImage(null);
                  }}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)]"
                >
                  {EDUCATION_BOARDS.map((b) => (
                    <option key={b.value} value={b.value}>
                      {isBn ? b.labelBn : b.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="board-roll-input" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'রোল নম্বর' : 'Roll No.'}
                </label>
                <input
                  id="board-roll-input"
                  type="text"
                  inputMode="numeric"
                  value={roll}
                  onChange={(e) => setRoll(e.target.value.replace(/\D/g, ''))}
                  placeholder={isBn ? 'যেমন: 123456' : 'e.g. 123456'}
                  maxLength={10}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono text-sm text-[var(--text)]"
                />
              </div>

              <div>
                <label htmlFor="board-reg-input" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'রেজিস্ট্রেশন নম্বর' : 'Registration No.'}
                </label>
                <input
                  id="board-reg-input"
                  type="text"
                  inputMode="numeric"
                  value={reg}
                  onChange={(e) => setReg(e.target.value.replace(/\D/g, ''))}
                  placeholder={isBn ? 'যেমন: 1910123456' : 'e.g. 1910123456'}
                  maxLength={15}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono text-sm text-[var(--text)]"
                />
              </div>
            </div>

            {captchaImage && captchaSession && (
              <div className="rounded-2xl border border-[var(--pri)]/40 bg-[var(--bg)] p-4 flex flex-col sm:flex-row sm:items-center gap-4">
                <div className="flex items-center gap-3">
                  <img
                    src={captchaImage}
                    alt={isBn ? 'অফিশিয়াল শিক্ষা বোর্ড নিরাপত্তা কোড' : 'Official education board security code'}
                    className="h-12 rounded-lg border border-[var(--border)] bg-white px-2"
                  />
                  <button
                    type="button"
                    onClick={() => void requestCaptcha()}
                    disabled={boardLoading}
                    aria-label={isBn ? 'নিরাপত্তা ছবি রিফ্রেশ করুন' : 'Refresh security image'}
                    className="h-10 w-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)] cursor-pointer"
                  >
                    <RefreshCw className={`h-4 w-4 ${boardLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <label htmlFor="board-captcha-input" className="sr-only">
                    {isBn ? 'নিরাপত্তা কোড' : 'Security code'}
                  </label>
                  <input
                    id="board-captcha-input"
                    type="text"
                    value={captchaInput}
                    onChange={(e) => setCaptchaInput(e.target.value)}
                    placeholder={isBn ? 'উপরের নিরাপত্তা কোডটি লিখুন' : 'Enter security code'}
                    className="h-11 w-full min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 font-mono text-sm text-[var(--text)]"
                  />
                  <span className="font-mono text-xs font-bold text-[var(--muted)] tabular-nums">
                    {captchaSecondsLeft > 0
                      ? isBn
                        ? `${captchaSecondsLeft} সেকেন্ড বাকি`
                        : `${captchaSecondsLeft}s left`
                      : isBn
                        ? 'সেশন মেয়াদোত্তীর্ণ'
                        : 'Session expired'}
                  </span>
                </div>
              </div>
            )}

            {boardError && (
              <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[var(--danger)]">
                {boardError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={boardLoading}
                className="h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
              >
                {boardLoading
                  ? isBn
                    ? 'সংযোগ হচ্ছে…'
                    : 'Connecting…'
                  : captchaSession
                    ? isBn
                      ? 'ফলাফল দেখুন'
                      : 'Get Result'
                    : isBn
                      ? 'নিরাপত্তা কোড আনুন'
                      : 'Load Security Code'}
              </button>

              {boardResult && (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] cursor-pointer flex items-center gap-2"
                >
                  <Printer className="h-4 w-4" />
                  <span>{isBn ? 'প্রিন্ট' : 'Print'}</span>
                </button>
              )}
            </div>
          </form>

          {boardResult && (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                <div>
                  <h3 className="text-lg font-extrabold text-[var(--text)]">
                    {boardResult.name || (isBn ? 'শিক্ষার্থীর ফলাফল' : 'Student Result')}
                  </h3>
                  <p className="text-xs text-[var(--muted)]">
                    {boardResult.institute} · {boardResult.board} ({boardResult.group})
                  </p>
                </div>
                <div className="text-right">
                  <div className="font-mono text-xl font-extrabold text-[var(--good)]">
                    GPA {boardResult.gpa || '—'}
                  </div>
                  <div className="text-xs font-semibold text-[var(--muted)]">
                    {boardResult.result}
                  </div>
                </div>
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <dt className="text-[var(--muted)]">{isBn ? 'রোল নম্বর' : 'Roll No.'}</dt>
                  <dd className="font-mono font-bold text-[var(--text)]">{boardResult.roll}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">{isBn ? 'রেজিস্ট্রেশন' : 'Registration'}</dt>
                  <dd className="font-mono font-bold text-[var(--text)]">{boardResult.reg}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">{isBn ? 'পিতার নাম' : "Father's Name"}</dt>
                  <dd className="font-semibold text-[var(--text)]">{boardResult.fatherName || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[var(--muted)]">{isBn ? 'মাতার নাম' : "Mother's Name"}</dt>
                  <dd className="font-semibold text-[var(--text)]">{boardResult.motherName || '—'}</dd>
                </div>
              </dl>

              {boardResult.grades.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[var(--muted)]">
                        <th className="py-2 pr-3 font-bold">{isBn ? 'কোড' : 'Code'}</th>
                        <th className="py-2 pr-3 font-bold">{isBn ? 'বিষয়' : 'Subject'}</th>
                        <th className="py-2 pr-3 font-bold">{isBn ? 'নম্বর' : 'Marks'}</th>
                        <th className="py-2 font-bold text-right">{isBn ? 'গ্রেড' : 'Grade'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {boardResult.grades.map((g, i) => (
                        <tr key={`${g.code}-${i}`} className="border-b border-[var(--border)]/60">
                          <td className="py-2 pr-3 font-mono text-[var(--muted)]">{g.code}</td>
                          <td className="py-2 pr-3 font-semibold text-[var(--text)]">{g.subject}</td>
                          <td className="py-2 pr-3 font-mono text-[var(--text)]">{g.marks || '—'}</td>
                          <td className="py-2 font-mono font-bold text-right text-[var(--pri)]">
                            {g.grade}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {boardSource && <p className="text-[11px] text-[var(--muted)]">{boardSource}</p>}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: PCM RANKING ESTIMATOR */}
      {activeTab === 'ranking' && (
        <section
          id="tool-panel-ranking"
          role="tabpanel"
          aria-labelledby="tool-tab-ranking"
          className="min-w-0 theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-7 shadow-[var(--shadow-card)] space-y-6"
        >
          <div>
            <h2 className="text-lg font-extrabold text-[var(--text)]">
              {isBn ? 'HSC PCM জাতীয় র‍্যাংক অনুমান' : 'HSC PCM National Ranking Estimator'}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
              {isBn
                ? `১০টি বোর্ডের ফলাফলের বিন্যাস অনুযায়ী পদার্থবিজ্ঞান + রসায়ন + উচ্চতর গণিতের (৬০০ নম্বরের মধ্যে) সম্মিলিত অবস্থানের ~${PCM_CAP.toLocaleString()} ইঞ্জিনিয়ারিং শর্টলিস্টের তুলনামূলক অনুমান।`
                : `Estimates your combined Physics + Chemistry + Higher Math (out of 600) position against the ~${PCM_CAP.toLocaleString()} engineering shortlist benchmark using 10-board distributions.`}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
            {/* Controls */}
            <div className="md:col-span-5 min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="pcm-mark-input" className="text-xs font-bold text-[var(--text)]">
                    {isBn ? 'মোট PCM নম্বর (০–৬০০)' : 'Total PCM Marks (0–600)'}
                  </label>
                  <span className="font-mono text-base font-extrabold text-[var(--pri)] tabular-nums">
                    {safeMark} / 600
                  </span>
                </div>
                <input
                  id="pcm-mark-input"
                  type="number"
                  min={0}
                  max={600}
                  value={pcmMark}
                  onChange={(e) => setPcmMark(Number(e.target.value))}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 font-mono text-base font-bold text-[var(--text)]"
                />
                <input
                  type="range"
                  min={PCM_FLOOR}
                  max={600}
                  value={Math.max(PCM_FLOOR, safeMark)}
                  onChange={(e) => setPcmMark(Number(e.target.value))}
                  aria-label={isBn ? 'PCM নম্বর স্লাইডার' : 'PCM marks slider'}
                  className="w-full mt-3 accent-[var(--pri)] cursor-pointer"
                />
                <div className="flex justify-between font-mono text-[11px] text-[var(--muted)] mt-1">
                  <span>{PCM_FLOOR}</span>
                  <span>550</span>
                  <span>600</span>
                </div>
              </div>

              <div>
                <label htmlFor="pcm-board-select" className="block text-xs font-bold text-[var(--text)] mb-1">
                  {isBn ? 'আপনার শিক্ষা বোর্ড চিহ্নিত করুন' : 'Highlight Your Board'}
                </label>
                <select
                  id="pcm-board-select"
                  value={selectedBoardName}
                  onChange={(e) => setSelectedBoardName(e.target.value)}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold text-[var(--text)]"
                >
                  {pcmEstimate.rows.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-2 border-t border-[var(--border)] text-xs text-[var(--muted)] space-y-1">
                <div>
                  {isBn ? 'সম্ভাব্য শীর্ষ ১০,০০০ কাটঅফ: ' : 'Likely top-10,000 cutoff: '}
                  <span className="font-mono font-bold text-[var(--text)]">
                    {pcmCutoffs.likely ?? '—'}
                  </span>
                </div>
                <div>
                  {isBn ? 'সর্বনিম্ন সতর্ক কাটঅফ: ' : 'Conservative worst-case cutoff: '}
                  <span className="font-mono font-bold text-[var(--text)]">
                    {pcmCutoffs.worst ?? '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Output */}
            <div className="md:col-span-7 min-w-0 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                    {isBn ? 'সম্ভাব্য জাতীয় অবস্থান' : 'Likely National Rank'}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-extrabold text-[var(--pri)] tabular-nums">
                    ~{roundRank10(pcmEstimate.likely).toLocaleString()}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                    {isBn ? 'সর্বনিম্ন সম্ভাব্য সীমা' : 'Worst-Case Bound'}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-extrabold text-[var(--text)] tabular-nums">
                    ~{roundRank10(pcmEstimate.worst).toLocaleString()}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                    {isBn ? `শীর্ষ শতাংশ (≥${PCM_FLOOR})` : `Top Percentile (≥${PCM_FLOOR})`}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-extrabold text-[var(--accent)] tabular-nums">
                    {pcmEstimate.topPercent.toFixed(1)}%
                  </div>
                </div>
              </div>

              <div
                className={`rounded-2xl px-4 py-3 text-sm ${
                  pcmVerdict.tone === 'good'
                    ? 'bg-[var(--good-soft)] text-[var(--good)]'
                    : pcmVerdict.tone === 'warn'
                      ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                      : 'bg-[var(--danger-soft)] text-[var(--danger)]'
                }`}
              >
                <div className="font-extrabold">{pcmVerdict.label}</div>
                <p className="text-xs sm:text-sm text-[var(--text)] mt-0.5">{pcmVerdict.text}</p>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--bg)]">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[var(--muted)]">
                      <th className="py-2.5 px-3.5 font-bold">{isBn ? 'বোর্ড' : 'Board'}</th>
                      <th className="py-2.5 px-3.5 font-bold text-right">
                        {isBn ? 'উপরে শিক্ষার্থী' : 'Students Above'}
                      </th>
                      <th className="py-2.5 px-3.5 font-bold text-right">
                        {isBn ? 'অনুমিত বোর্ড র‍্যাংক' : 'Est. Board Rank'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pcmEstimate.rows.map((row) => {
                      const highlighted = row.name === selectedBoardName;
                      return (
                        <tr
                          key={row.name}
                          className={`border-b border-[var(--border)]/60 ${
                            highlighted ? 'bg-[var(--pri-soft)]/60' : ''
                          }`}
                        >
                          <td className="py-2 px-3.5 font-bold text-[var(--text)]">{row.name}</td>
                          <td className="py-2 px-3.5 font-mono text-right text-[var(--muted)] tabular-nums">
                            {Math.round(row.above).toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 font-mono font-bold text-right text-[var(--pri)] tabular-nums">
                            #{Math.round(row.rank).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: GROUP REQUIREMENTS & MEDICAL COLLEGES */}
      {activeTab === 'requirements' && (
        <div
          id="tool-panel-requirements"
          role="tabpanel"
          aria-labelledby="tool-tab-requirements"
          className="grid grid-cols-1 lg:grid-cols-12 gap-6"
        >
          {/* Group Requirements Checker */}
          <section className="lg:col-span-6 min-w-0 theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex items-center gap-2.5">
              <GraduationCap className="h-5 w-5 text-[var(--pri)] shrink-0" />
              <h2 className="text-lg font-extrabold text-[var(--text)]">
                {isBn ? 'বিভাগভিত্তিক যোগ্যতা যাচাই' : 'Group Eligibility Checker'}
              </h2>
            </div>

            <div className="space-y-3 min-w-0">
              <div>
                <label htmlFor="req-uni-select" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'বিশ্ববিদ্যালয় / ইউনিট' : 'University / Unit'}
                </label>
                <select
                  id="req-uni-select"
                  value={selectedExam?.id || ''}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="w-full max-w-full min-w-0 h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)]"
                >
                  {exams.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.universityShortName} — {e.unit}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="req-group-select" className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {isBn ? 'আবেদনকারীর বিভাগ' : 'Applicant Group'}
                </label>
                <select
                  id="req-group-select"
                  value={selectedGroup}
                  onChange={(e) => setSelectedGroup(e.target.value as RequirementGroupKey)}
                  className="w-full max-w-full min-w-0 h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)]"
                >
                  {REQ_GROUPS.map((g) => (
                    <option key={g.key} value={g.key}>
                      {isBn ? g.labelBn : g.labelEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedExam && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-2.5 text-sm">
                {reqNeedsOfficial || !reqText ? (
                  <p className="text-[var(--muted)] leading-relaxed">
                    {isBn
                      ? 'এই বিভাগের পূর্ণাঙ্গ যোগ্যতার শর্ত সরাসরি সংশ্লিষ্ট বিশ্ববিদ্যালয়ের অফিশিয়াল ওয়েবসাইটে প্রকাশিত রয়েছে।'
                      : 'Full eligibility criteria for this academic group are published directly on the university portal.'}
                  </p>
                ) : (
                  <p className="text-[var(--text)] leading-relaxed break-words">{reqText}</p>
                )}

                <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--muted)]">{t.officialFinalNote}</span>
                  {safeHttpUrl(selectedExam.officialUrl) && (
                    <a
                      href={safeHttpUrl(selectedExam.officialUrl) || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-[var(--pri)] hover:underline"
                    >
                      {t.officialSite} →
                    </a>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Medical Colleges Directory */}
          <section className="lg:col-span-6 min-w-0 theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Building2 className="h-5 w-5 text-[var(--accent)]" />
                <h2 className="text-lg font-extrabold text-[var(--text)]">
                  {isBn ? 'DGME মেডিকেল কলেজ তালিকা' : 'DGME Medical Colleges'}
                </h2>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMedSector('public')}
                  aria-pressed={medSector === 'public'}
                  className={`h-9 px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                    medSector === 'public'
                      ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                      : 'bg-[var(--surface-2)] text-[var(--muted)]'
                  }`}
                >
                  {t.publicType} ({medicalColleges.public.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMedSector('private')}
                  aria-pressed={medSector === 'private'}
                  className={`h-9 px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                    medSector === 'private'
                      ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                      : 'bg-[var(--surface-2)] text-[var(--muted)]'
                  }`}
                >
                  {t.privateType} ({medicalColleges.private.length})
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="med-college-search" className="sr-only">
                {isBn ? 'মেডিকেল কলেজের নাম খুঁজুন' : 'Search medical college name'}
              </label>
              <input
                id="med-college-search"
                type="search"
                value={medQuery}
                onChange={(e) => setMedQuery(e.target.value)}
                placeholder={isBn ? 'মেডিকেল কলেজের নাম দিয়ে খুঁজুন…' : 'Search medical college name…'}
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)]"
              />
            </div>

            <ul className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
              {filteredColleges.map((name, idx) => (
                <li
                  key={name}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-xs sm:text-sm text-[var(--text)] flex items-center gap-2.5"
                >
                  <span className="font-mono text-[11px] font-bold text-[var(--muted)] w-6 shrink-0">
                    {idx + 1}.
                  </span>
                  <span>{name}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
