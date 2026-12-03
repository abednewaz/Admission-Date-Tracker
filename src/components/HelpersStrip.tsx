import { Bell, BellRing, Compass, Download, Sparkles } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function HelpersStrip() {
  const { push, pwa, startTour, openUpdateNotice, language, t } = useApp();

  const isGranted = push.subscribed;

  return (
    <section
      aria-label="Website alerts, install, and tutorial"
      className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)]/85 px-3.5 sm:px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
    >
      <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-[var(--muted)] min-w-0">
        <Compass className="h-4 w-4 text-[var(--pri)] shrink-0 mt-0.5 sm:mt-0" />
        <span className="min-w-0 break-words">
          {language === 'bn'
            ? 'পরীক্ষার রিমাইন্ডার পেতে নোটিফিকেশন চালু করুন, অ্যাপ ইনস্টল করুন অথবা গাইড দেখুন।'
            : 'Turn on exam alerts, install for quick mobile access, or take the site tutorial.'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={push.busy}
          onClick={() => void push.triggerEnable()}
          className={`h-9 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
            isGranted
              ? 'border-[var(--good)]/45 bg-[var(--good-soft)] text-[var(--good)]'
              : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--pri)] text-[var(--text)]'
          }`}
        >
          {isGranted ? (
            <BellRing className="h-3.5 w-3.5" />
          ) : (
            <Bell className="h-3.5 w-3.5 text-[var(--pri)]" />
          )}
          <span>
            {push.busy
              ? '…'
              : isGranted
                ? t.notifEnabled
                : t.enableNotif}
          </span>
        </button>

        {!pwa.isInstalled && (
          <button
            type="button"
            onClick={() => void pwa.install()}
            className="h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--pri)] text-xs font-bold text-[var(--text)] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>{t.installAction}</span>
          </button>
        )}

        <button
          type="button"
          onClick={openUpdateNotice}
          className="h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)] text-xs font-bold text-[var(--text)] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>{language === 'bn' ? 'নতুন কী?' : "What's New"}</span>
        </button>

        <button
          type="button"
          onClick={startTour}
          className="h-9 px-3.5 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] text-xs font-bold transition-colors cursor-pointer"
        >
          {language === 'bn' ? 'টিউটোরিয়াল দেখুন' : 'Start Tutorial'}
        </button>
      </div>
    </section>
  );
}
