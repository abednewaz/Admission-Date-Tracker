import { useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Award, Building2, FileCheck2, GraduationCap, RefreshCw, ShieldCheck } from 'lucide-react';
import { safeHttpUrl, useApp } from '../context/AppContext';
import { requirementNeedsOfficialCheck } from '../lib/admission';
import {
  estimatePcmRank,
  getPcmCutoffs,
  getPcmVerdict,
  PCM_FLOOR,
  roundRank10,
} from '../lib/ranking';
import type { RequirementGroupKey } from '../types';

type ToolTab = 'board' | 'ranking' | 'requirements';

const BOARD_NAMES = [
  'Dhaka',
  'Rajshahi',
  'Chattogram',
  'Comilla',
  'Barisal',
  'Sylhet',
  'Jessore',
  'Dinajpur',
  'Mymensingh',
  'Madrasah',
  'Technical',
];

const CURRENT_TOOL_YEAR = Math.max(2026, new Date().getFullYear());
const TOOL_YEAR_OPTIONS = Array.from(
  { length: CURRENT_TOOL_YEAR - 2005 + 1 },
  (_, idx) => String(CURRENT_TOOL_YEAR - idx)
);

const REQ_GROUPS: { key: RequirementGroupKey; labelEn: string; labelBn: string }[] = [
  { key: 'science', labelEn: 'Science', labelBn: 'বিজ্ঞান' },
  { key: 'business', labelEn: 'Business Studies', labelBn: 'ব্যবসায় শিক্ষা' },
  { key: 'humanities', labelEn: 'Humanities', labelBn: 'মানবিক' },
  { key: 'madrasa', labelEn: 'Madrasah (Alim)', labelBn: 'মাদ্রাসা (আলিম)' },
  { key: 'technical', labelEn: 'Technical / Vocational', labelBn: 'কারিগরি' },
  { key: 'oLevelALevel', labelEn: 'O / A Level', labelBn: 'ও / এ লেভেল' },
  { key: 'others', labelEn: 'Other / Equivalent', labelBn: 'অন্যান্য / সমমান' },
];

interface BoardResultData {
  name?: string;
  roll?: string;
  reg?: string;
  board?: string;
  group?: string;
  institute?: string;
  result?: string;
  gpa?: string;
  grades?: { code: string; subject: string; marks: string; grade: string }[];
}

export function ToolsPage() {
  const { exams, medicalColleges, language, t } = useApp();
  const isBn = language === 'bn';
  const [activeTab, setActiveTab] = useState<ToolTab>('board');

  // --- Board Result State ---
  const [examLevel, setExamLevel] = useState<'hsc' | 'ssc'>('hsc');
  const [year, setYear] = useState(String(CURRENT_TOOL_YEAR - 1));
  const [board, setBoard] = useState('Dhaka');
  const [roll, setRoll] = useState('');
  const [reg, setReg] = useState('');
  const [captchaSession, setCaptchaSession] = useState<string | null>(null);
  const [captchaImg, setCaptchaImg] = useState<string | null>(null);
  const [captchaCode, setCaptchaCode] = useState('');
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardErr, setBoardErr] = useState<string | null>(null);
  const [boardResult, setBoardResult] = useState<BoardResultData | null>(null);

  // --- PCM Ranking State ---
  const [physics, setPhysics] = useState('185');
  const [chemistry, setChemistry] = useState('182');
  const [math, setMath] = useState('188');

  // --- Requirements Explorer State ---
  const [selectedExamId, setSelectedExamId] = useState<string>(() => exams[0]?.id || '');
  const [selectedGroup, setSelectedGroup] = useState<RequirementGroupKey>('science');
  const [medSector, setMedSector] = useState<'public' | 'private'>('public');
  const [medQuery, setMedQuery] = useState('');

  const pcmCutoffs = useMemo(() => getPcmCutoffs(), []);
  const pcmScore = useMemo(() => {
    const p = Number(physics) || 0;
    const c = Number(chemistry) || 0;
    const m = Number(math) || 0;
    return Math.max(0, Math.min(600, p + c + m));
  }, [physics, chemistry, math]);

  const pcmEstimate = useMemo(() => estimatePcmRank(pcmScore), [pcmScore]);
  const pcmVerdict = useMemo(() => getPcmVerdict(pcmEstimate, language), [pcmEstimate, language]);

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

  const requestCaptcha = async () => {
    setBoardErr(null);
    setBoardResult(null);
    if (!roll.trim() || !reg.trim()) {
      setBoardErr(
        isBn ? 'অনুগ্রহ করে রোল ও রেজিস্ট্রেশন নম্বর লিখুন।' : 'Please enter both Roll and Registration numbers.'
      );
      return;
    }
    setBoardBusy(true);
    try {
      const res = await fetch('/api/board-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'captcha', exam: examLevel, year, board, roll: roll.trim(), reg: reg.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data?.session || !data?.image) {
        setBoardErr(data?.error || 'Could not load CAPTCHA from Education Board server.');
        return;
      }
      setCaptchaSession(data.session);
      setCaptchaImg(data.image);
      setCaptchaCode('');
    } catch {
      setBoardErr('Network error while connecting to official result proxy.');
    } finally {
      setBoardBusy(false);
    }
  };

  const handleBoardSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!captchaSession || !captchaImg) {
      await requestCaptcha();
      return;
    }
    if (!captchaCode.trim()) {
      setBoardErr(isBn ? 'নিরাপত্তা কোড লিখুন।' : 'Please enter the security code shown in the image.');
      return;
    }
    setBoardBusy(true);
    setBoardErr(null);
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
          captcha: captchaCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.result) {
        setBoardErr(data?.error || 'Could not fetch result. Refresh the CAPTCHA and try again.');
        setCaptchaSession(null);
        setCaptchaImg(null);
        return;
      }
      setBoardResult(data.result);
    } catch {
      setBoardErr('Network error while retrieving result.');
    } finally {
      setBoardBusy(false);
    }
  };

  const TAB_ORDER: ToolTab[] = ['board', 'ranking', 'requirements'];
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
        className="inline-flex flex-wrap gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5"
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
              className={`btn-press h-10 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)] shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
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
          className="animate-settle min-w-0 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7 shadow-[var(--shadow-card)] space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-[var(--text)]">
                {isBn ? 'অফিশিয়াল শিক্ষা বোর্ড ফলাফল' : 'Official Education Board Result'}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                {isBn
                  ? 'সরাসরি educationboardresults.gov.bd থেকে নম্বরপত্রসহ ফলাফল দেখুন।'
                  : 'Queries educationboardresults.gov.bd directly with live security CAPTCHA verification.'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--good)]">
              <ShieldCheck className="h-4 w-4" />
              <span>{isBn ? 'লাইভ সার্ভার যাচাইকৃত' : 'Official Live Lookup'}</span>
            </span>
          </div>

          <form onSubmit={handleBoardSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="br-exam" className="block text-xs font-bold text-[var(--muted)] mb-1">
                {isBn ? 'পরীক্ষা' : 'Examination'}
              </label>
              <select
                id="br-exam"
                value={examLevel}
                onChange={(e) => {
                  setExamLevel(e.target.value as 'hsc' | 'ssc');
                  setCaptchaSession(null);
                  setCaptchaImg(null);
                }}
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
              >
                <option value="hsc">HSC / Alim / Equivalent</option>
                <option value="ssc">SSC / Dakhil / Equivalent</option>
              </select>
            </div>

            <div>
              <label htmlFor="br-year" className="block text-xs font-bold text-[var(--muted)] mb-1">
                {isBn ? 'সাল' : 'Year'}
              </label>
              <select
                id="br-year"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
              >
                {TOOL_YEAR_OPTIONS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="br-board" className="block text-xs font-bold text-[var(--muted)] mb-1">
                {isBn ? 'বোর্ড' : 'Board'}
              </label>
              <select
                id="br-board"
                value={board}
                onChange={(e) => setBoard(e.target.value)}
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
              >
                {BOARD_NAMES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="br-roll" className="block text-xs font-bold text-[var(--muted)] mb-1">
                {isBn ? 'রোল নম্বর' : 'Roll Number'}
              </label>
              <input
                id="br-roll"
                type="text"
                inputMode="numeric"
                value={roll}
                onChange={(e) => setRoll(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm font-mono text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
              />
            </div>

            <div>
              <label htmlFor="br-reg" className="block text-xs font-bold text-[var(--muted)] mb-1">
                {isBn ? 'রেজিস্ট্রেশন নম্বর' : 'Registration No'}
              </label>
              <input
                id="br-reg"
                type="text"
                inputMode="numeric"
                value={reg}
                onChange={(e) => setReg(e.target.value.replace(/\D/g, ''))}
                placeholder="1910..."
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm font-mono text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
              />
            </div>

            {captchaImg && (
              <div className="sm:col-span-2 lg:col-span-5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 flex flex-wrap items-center gap-4">
                <img
                  src={captchaImg}
                  alt="Official Education Board security code"
                  className="h-12 rounded-lg border border-[var(--border)] bg-white p-1"
                />
                <div className="flex-1 min-w-[180px]">
                  <label htmlFor="br-captcha" className="block text-xs font-bold text-[var(--muted)] mb-1">
                    {isBn ? 'ছবির নিরাপত্তা কোডটি লিখুন' : 'Enter Security Code Shown'}
                  </label>
                  <input
                    id="br-captcha"
                    type="text"
                    value={captchaCode}
                    onChange={(e) => setCaptchaCode(e.target.value)}
                    placeholder="Security code / answer"
                    className="w-full h-10 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-mono text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void requestCaptcha()}
                  disabled={boardBusy}
                  className="btn-press h-10 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--muted)] hover:text-[var(--pri)] flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${boardBusy ? 'animate-spin' : ''}`} />
                  <span>{isBn ? 'নতুন কোড' : 'New Code'}</span>
                </button>
              </div>
            )}

            <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-3 pt-1">
              {boardErr ? (
                <p role="alert" className="text-xs font-semibold text-[var(--danger)]">
                  {boardErr}
                </p>
              ) : (
                <span />
              )}

              <button
                type="submit"
                disabled={boardBusy}
                className="btn-press h-11 px-6 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                {boardBusy
                  ? isBn
                    ? 'অপেক্ষা করুন…'
                    : 'Connecting…'
                  : captchaImg
                    ? isBn
                      ? 'ফলাফল দেখুন'
                      : 'Get Result'
                    : isBn
                      ? 'ক্যাপচা লোড করুন'
                      : 'Load Verification Code'}
              </button>
            </div>
          </form>

          {boardResult && (
            <div className="animate-settle rounded-2xl border border-[var(--good)]/40 bg-[var(--bg)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--text)]">{boardResult.name}</h3>
                  <p className="text-xs text-[var(--muted)]">
                    {boardResult.institute} · {boardResult.board} ({boardResult.group})
                  </p>
                </div>
                <div className="font-mono text-lg font-extrabold text-[var(--good)]">
                  GPA {boardResult.gpa || boardResult.result}
                </div>
              </div>

              {boardResult.grades && boardResult.grades.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {boardResult.grades.map((g, idx) => (
                    <div
                      key={`${g.code}-${idx}`}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="truncate font-semibold text-[var(--text)]">{g.subject}</span>
                      <span className="font-mono font-bold text-[var(--pri)] shrink-0">
                        {g.marks} · {g.grade}
                      </span>
                    </div>
                  ))}
                </div>
              )}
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
          className="animate-settle min-w-0 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7 shadow-[var(--shadow-card)] space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-[var(--text)]">
                {isBn ? 'BUET / প্রকৌশল ভর্তি PCM জাতীয় র‍্যাংক অনুমান' : 'Engineering PCM National Rank Estimator'}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5">
                {isBn
                  ? 'HSC পদার্থবিজ্ঞান, রসায়ন ও উচ্চতর গণিত (মোট ৬০০) নম্বরের ভিত্তিতে ১০টি বোর্ডে সম্ভাব্য জাতীয় অবস্থান হিসাব করুন।'
                  : 'Estimate your national standing across 10 boards based on HSC Physics, Chemistry & Higher Math marks (out of 600).'}
              </p>
            </div>
            <div className="font-mono text-xs text-[var(--muted)]">
              Top 10k cutoff: {pcmCutoffs.likely} (likely) · {pcmCutoffs.worst} (worst)
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { id: 'pcm-p', label: isBn ? 'পদার্থবিজ্ঞান (২০০)' : 'Physics (out of 200)', value: physics, set: setPhysics },
              { id: 'pcm-c', label: isBn ? 'রসায়ন (২০০)' : 'Chemistry (out of 200)', value: chemistry, set: setChemistry },
              { id: 'pcm-m', label: isBn ? 'উচ্চতর গণিত (২০০)' : 'Higher Math (out of 200)', value: math, set: setMath },
            ].map((field) => (
              <div key={field.id}>
                <label htmlFor={field.id} className="block text-xs font-bold text-[var(--muted)] mb-1">
                  {field.label}
                </label>
                <input
                  id={field.id}
                  type="number"
                  min={0}
                  max={200}
                  value={field.value}
                  onChange={(e) => field.set(e.target.value)}
                  className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm font-mono font-bold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                {isBn ? 'মোট PCM নম্বর' : 'Total PCM'}
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--text)] mt-1 tabular-nums">
                {pcmScore} / 600
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                {isBn ? 'সম্ভাব্য জাতীয় অবস্থান' : 'Likely National Rank'}
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--pri)] mt-1 tabular-nums">
                ~{roundRank10(pcmEstimate.likely).toLocaleString()}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                {isBn ? 'মূল্যায়ন' : 'Shortlist Verdict'}
              </div>
              <div
                className={`text-sm font-extrabold mt-1 ${
                  pcmVerdict.tone === 'good'
                    ? 'text-[var(--good)]'
                    : pcmVerdict.tone === 'warn'
                      ? 'text-[var(--warn)]'
                      : 'text-[var(--danger)]'
                }`}
              >
                {pcmVerdict.label}
              </div>
              <p className="text-xs text-[var(--muted)] mt-0.5">{pcmVerdict.text}</p>
            </div>
          </div>

          {pcmScore >= PCM_FLOOR && (
            <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--surface-2)] text-[var(--muted)] uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Board</th>
                    <th className="px-4 py-2.5 text-right">Estimated Above</th>
                    <th className="px-4 py-2.5 text-right">Estimated Board Rank</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {pcmEstimate.rows.map((row) => (
                    <tr key={row.name} className="bg-[var(--bg)]/50">
                      <td className="px-4 py-2 font-semibold text-[var(--text)]">{row.name}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-[var(--muted)]">
                        {Math.round(row.above).toLocaleString()}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-bold tabular-nums text-[var(--text)]">
                        #{Math.round(row.rank).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: GROUP REQUIREMENTS & MEDICAL COLLEGES */}
      {activeTab === 'requirements' && (
        <div
          id="tool-panel-requirements"
          role="tabpanel"
          aria-labelledby="tool-tab-requirements"
          className="animate-settle grid grid-cols-1 lg:grid-cols-12 gap-6"
        >
          <section className="lg:col-span-6 min-w-0 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex items-center gap-2.5">
              <GraduationCap className="h-5 w-5 text-[var(--pri)]" />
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
                  className="w-full max-w-full min-w-0 h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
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
                  className="w-full max-w-full min-w-0 h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)] focus:outline-none focus:border-[var(--pri)]"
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

                <div className="pt-2.5 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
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

          <section className="lg:col-span-6 min-w-0 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-4">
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
                  className={`btn-press h-9 px-3 rounded-xl text-xs font-bold cursor-pointer ${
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
                  className={`btn-press h-9 px-3 rounded-xl text-xs font-bold cursor-pointer ${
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
                  <span className="font-mono text-[11px] font-bold text-[var(--muted)] w-6 shrink-0 tabular-nums">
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
