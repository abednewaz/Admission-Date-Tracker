import { useRef, useState } from 'react';
import { CheckCircle2, Compass, Download, RefreshCw, Sparkles, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { refreshMobileAppToLatest } from '../lib/swUpdate';

export function UpdateNoticeModal() {
  const {
    updateNoticeOpen,
    closeUpdateNotice,
    swUpdateReady,
    startTour,
    pwa,
    language,
  } = useApp();
  const [refreshing, setRefreshing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  const isBn = language === 'bn';

  useBodyScrollLock(updateNoticeOpen);
  useDialogA11y(updateNoticeOpen, dialogRef, closeUpdateNotice);

  const handleRefreshApp = async () => {
    setRefreshing(true);
    closeUpdateNotice();
    await refreshMobileAppToLatest();
  };

  return (
    <>
      {/* Live Service Worker Update Ready Banner for Existing Mobile PWA Users */}
      {swUpdateReady && !updateNoticeOpen && (
        <div className="fixed top-18 inset-x-3 z-40 flex justify-center pointer-events-none">
          <aside
            role="status"
            aria-live="polite"
            className="pointer-events-auto w-full max-w-lg animate-modal rounded-2xl border border-[var(--pri)]/45 bg-[var(--surface)]/95 backdrop-blur-xl px-3.5 sm:px-4 py-3 shadow-2xl flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="h-9 w-9 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface-2)] shrink-0">
                <img src="/icon-192.png?v=8" alt="" className="h-full w-full object-cover" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-extrabold text-[var(--text)] truncate">
                  {isBn ? 'অ্যাপের নতুন আপডেট প্রস্তুত!' : 'New Mobile App Update Ready'}
                </div>
                <div className="text-[11px] sm:text-xs text-[var(--muted)] truncate">
                  {isBn
                    ? 'সব নতুন ফিচার দেখতে একবার রিফ্রেশ করুন।'
                    : 'Tap Update Now to load the latest design & features.'}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefreshApp()}
              className="btn-press h-9 px-3.5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs font-bold shrink-0 inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{isBn ? 'আপডেট করুন' : 'Update Now'}</span>
            </button>
          </aside>
        </div>
      )}

      {/* Returning / Previous-Version User Upgrade Notice Modal */}
      {updateNoticeOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="v2-update-notice-title"
          className="animate-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4"
          onClick={closeUpdateNotice}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="animate-modal w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-[var(--border)]/60">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-11 w-11 sm:h-12 sm:w-12 rounded-2xl overflow-hidden border border-[var(--border)] bg-[var(--surface-2)] shrink-0 shadow-xs">
                  <img src="/icon-192.png?v=8" alt="" className="h-full w-full object-cover" />
                </div>
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--pri)]">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {isBn ? 'নতুন সংস্করণ আপডেট' : 'Major Website & App Upgrade'}
                    </span>
                  </div>
                  <h2
                    id="v2-update-notice-title"
                    className="text-base sm:text-xl font-extrabold text-[var(--text)] leading-snug break-words"
                  >
                    {isBn
                      ? 'Admission Tracker নতুন রূপে আপডেট হয়েছে!'
                      : 'Admission Tracker Has Been Upgraded!'}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={closeUpdateNotice}
                aria-label={isBn ? 'বন্ধ করুন' : 'Close notice'}
                className="btn-press h-9 w-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
              <div className="rounded-2xl border border-[var(--good)]/35 bg-[var(--good-soft)] px-3.5 sm:px-4 py-3 text-xs sm:text-sm text-[var(--text)] leading-relaxed">
                <span className="font-bold text-[var(--good)]">
                  {isBn
                    ? 'পূর্বের ব্যবহারকারী ও মোবাইল অ্যাপ ইউজারদের জন্য: '
                    : 'For previous version & mobile app users: '}
                </span>
                <span>
                  {isBn
                    ? 'আপনার সংরক্ষিত (Marked) বিশ্ববিদ্যালয় এবং সব সেটিংস অক্ষুণ্ণ রয়েছে। মোবাইলের হোম স্ক্রিন অ্যাপে সব নতুন পরিবর্তন না দেখালে নিচের "অ্যাপ রিফ্রেশ করুন" বাটনে চাপুন।'
                    : 'All your bookmarked universities and saved preferences are preserved. If your mobile Home Screen app still shows older cached pages, tap "Refresh Mobile App" below.'}
                </span>
              </div>

              <ul className="space-y-2 text-xs sm:text-sm text-[var(--muted)]">
                {[
                  isBn
                    ? 'নতুন লোগো এবং ডার্ক ও লাইট মোড।'
                    : 'Brand-new logo with Dark & Light modes.',
                  isBn
                    ? 'শুধুমাত্র আপনার মার্ক করা বিশ্ববিদ্যালয়ের জন্য ব্যক্তিগত লাইভ কাউন্টডাউন টাইমার।'
                    : 'Personal live countdown timer active strictly for universities you bookmark.',
                  isBn
                    ? 'সব বিশ্ববিদ্যালয়ের লোগো যুক্ত হয়েছে এবং আরও স্পষ্ট সার্চ বার ও প্রথমবারের টিউটোরিয়াল।'
                    : 'Complete logos for all 44 universities, highlighted search bar, and guided tutorial.',
                  isBn
                    ? 'অফিশিয়াল শিক্ষা বোর্ড রেজাল্ট, PCM র‍্যাংক অনুমান, নোটিশ বোর্ড ও ১১২টি মেডিকেল কলেজের তালিকা।'
                    : 'Official Education Board result lookup, PCM rank estimator, Notices & Medical directory.',
                ].map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[var(--pri)] shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="shrink-0 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 px-4 sm:px-6 py-3.5 border-t border-[var(--border)] bg-[var(--surface)]">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleRefreshApp()}
                className="btn-press h-10 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{isBn ? 'অ্যাপ রিফ্রেশ করুন' : 'Refresh Mobile App'}</span>
              </button>

              {!pwa.isInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    closeUpdateNotice();
                    void pwa.install();
                  }}
                  className="btn-press h-10 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs sm:text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="h-4 w-4 text-[var(--accent)]" />
                  <span>{isBn ? 'মোবাইল অ্যাপ ইনস্টল' : 'Install Updated App'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  closeUpdateNotice();
                  startTour();
                }}
                className="btn-press h-10 px-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs sm:text-sm font-bold text-[var(--pri)] hover:border-[var(--pri)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Compass className="h-4 w-4" />
                <span>{isBn ? 'টিউটোরিয়াল দেখুন' : 'Take Quick Tour'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
