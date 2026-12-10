import { Bell, BellRing, Compass, Download, Sparkles } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function HelpersStrip() {
  const { pwa, push, startTour, openUpdateNotice, language, t } = useApp();
  const isBn = language === 'bn';

  return (
    <div className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)]/85 px-3.5 sm:px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shadow-xs">
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <Compass className="h-4 w-4 text-[var(--pri)] shrink-0 mt-0.5 sm:mt-0" />
        <p className="text-xs sm:text-sm text-[var(--muted)] leading-snug">
          <span className="font-bold text-[var(--text)]">
            {isBn ? 'দ্রুত নির্দেশিকা: ' : 'Quick Tip: '}
          </span>
          {t.helperBody}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          disabled={push.busy}
          onClick={() => void push.triggerEnable()}
          className={`btn-press h-8 px-2.5 sm:px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap ${
            push.subscribed
              ? 'border-[var(--good)]/50 bg-[var(--good-soft)] text-[var(--good)]'
              : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--pri)] text-[var(--text)]'
          }`}
        >
          {push.subscribed ? (
            <BellRing className="h-3.5 w-3.5" />
          ) : (
            <Bell className="h-3.5 w-3.5 text-[var(--pri)]" />
          )}
          <span>
            {push.busy ? '…' : push.subscribed ? t.notifEnabled : t.enableNotif}
          </span>
        </button>

        {!pwa.isInstalled && (
          <button
            type="button"
            onClick={() => void pwa.install()}
            className="btn-press h-8 px-2.5 sm:px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--pri)] text-xs font-bold text-[var(--text)] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>{t.installAction}</span>
          </button>
        )}

        <button
          type="button"
          onClick={openUpdateNotice}
          className="btn-press h-8 px-2.5 sm:px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)] text-xs font-bold text-[var(--text)] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>{isBn ? 'নতুন কী?' : "What's New"}</span>
        </button>

        <button
          type="button"
          onClick={startTour}
          className="btn-press h-8 px-2.5 sm:px-3 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Compass className="h-3.5 w-3.5" />
          <span>{isBn ? 'টিউটোরিয়াল' : 'Start Tutorial'}</span>
        </button>
      </div>
    </div>
  );
}
