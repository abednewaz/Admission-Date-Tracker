import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, Download, RefreshCw, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDialogA11y } from '../hooks/useDialogA11y';

export function PWAInstallBanner() {
  const { pwa, push, marked, tourOpen, updateNoticeOpen, language, t } = useApp();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const guideRef = useRef<HTMLDivElement>(null);
  const manageRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(pwa.guideOpen || push.helpOpen || push.manageOpen);
  useDialogA11y(pwa.guideOpen, guideRef, () => pwa.setGuideOpen(false));
  useDialogA11y(push.manageOpen, manageRef, () => push.setManageOpen(false));
  useDialogA11y(push.helpOpen, helpRef, () => push.setHelpOpen(false));

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const isBn = language === 'bn';

  // Floating App Install pop-up for mobile users or when native install prompt is available
  const showPopup =
    !pwa.isInstalled &&
    !pwa.dismissed &&
    !tourOpen &&
    !updateNoticeOpen &&
    !pwa.guideOpen &&
    !push.helpOpen &&
    !push.manageOpen &&
    (pwa.isInstallable || pwa.isIOS || pwa.isMobile);

  return (
    <>
      {/* Offline Indicator */}
      {!isOnline && (
        <div className="fixed top-18 inset-x-3 z-40 flex justify-center pointer-events-none">
          <div
            role="status"
            className="animate-modal pointer-events-auto max-w-md flex items-center gap-2 rounded-xl border border-[var(--warn)]/40 bg-[var(--surface)] px-3.5 py-2 text-xs font-bold text-[var(--warn)] shadow-lg"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>
              {isBn ? 'অফলাইন মোড — সংরক্ষিত তথ্য দেখানো হচ্ছে' : 'Offline Mode — Cached data active'}
            </span>
          </div>
        </div>
      )}

      {/* Confirmation or Error Toast for Notifications */}
      {push.statusMessage && (
        <div
          role={push.statusMessage.tone === 'err' ? 'alert' : 'status'}
          className={`fixed top-18 left-3 right-3 sm:left-auto sm:right-4 sm:max-w-sm z-[80] animate-modal flex items-center gap-2 rounded-xl border bg-[var(--surface)] px-4 py-2.5 text-xs font-bold shadow-xl ${
            push.statusMessage.tone === 'err'
              ? 'border-[var(--danger)]/50 text-[var(--danger)]'
              : 'border-[var(--good)]/40 text-[var(--good)]'
          }`}
        >
          <Bell className="h-4 w-4 shrink-0" />
          <span className="break-words">{push.statusMessage.text}</span>
        </div>
      )}

      {/* Mobile & PWA Install Pop-up Banner */}
      {showPopup && (
        <aside
          aria-label={t.installTitle}
          style={{ bottom: 'max(12px, env(safe-area-inset-bottom))' }}
          className="fixed left-3 right-3 sm:left-auto sm:right-5 sm:w-[390px] z-30 max-h-[calc(100dvh-5rem)] overflow-y-auto animate-modal rounded-2xl border border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-xl p-3.5 sm:p-4 shadow-2xl"
        >
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 sm:h-11 sm:w-11 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface-2)] shrink-0 shadow-xs">
              <img src="/icon-192.png?v=8" alt="" className="h-full w-full object-cover" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[var(--text)] leading-snug">
                  {t.installTitle}
                </h2>
                <button
                  type="button"
                  onClick={pwa.dismiss}
                  aria-label={t.close}
                  className="btn-press h-7 w-7 -mt-1 -mr-1 shrink-0 flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
                {pwa.isIOS ? t.installIOS : t.installBody}
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void pwa.install()}
                  className="btn-press h-9 px-3.5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer"
                >
                  {pwa.isIOS ? <Share className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                  <span>
                    {pwa.isIOS
                      ? isBn
                        ? 'হোম স্ক্রিনে যোগ করুন'
                        : 'Add to Home Screen'
                      : t.installAction}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={pwa.dismiss}
                  className="btn-press h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                >
                  {isBn ? 'পরে' : 'Not now'}
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Guided Install Modal (z-[60] so it stacks above primary z-50 modals) */}
      {pwa.guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          className="animate-backdrop fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => pwa.setGuideOpen(false)}
        >
          <div
            ref={guideRef}
            tabIndex={-1}
            className="animate-modal w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-[var(--border)]/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-10 w-10 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center shrink-0">
                  <Smartphone className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h2 id="install-guide-title" className="text-base sm:text-lg font-extrabold text-[var(--text)] truncate">
                    {t.installTitle}
                  </h2>
                  <p className="text-xs text-[var(--muted)] truncate">
                    {isBn ? 'মোবাইল ও ডেস্কটপের জন্য ইনস্টল নির্দেশিকা' : 'Quick install steps for your device'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => pwa.setGuideOpen(false)}
                aria-label={t.close}
                className="btn-press h-9 w-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-3 text-xs sm:text-sm text-[var(--muted)]">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-1">
                <div className="font-bold text-[var(--text)]">iPhone / iPad (Safari)</div>
                <p>
                  {isBn
                    ? '১. নিচের Safari টুলবার থেকে Share (↑) বাটনে ট্যাপ করুন। ২. "Add to Home Screen" নির্বাচন করুন।'
                    : '1. Tap the Share (↑) icon in Safari’s toolbar. 2. Scroll down and tap "Add to Home Screen".'}
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-1">
                <div className="font-bold text-[var(--text)]">Android (Chrome / Edge)</div>
                <p>
                  {isBn
                    ? '১. ব্রাউজারের ডান দিকের মেনু (⋮) ট্যাপ করুন। ২. "Install app" অথবা "Add to Home screen" চাপুন।'
                    : '1. Tap the browser menu (⋮) in the top-right corner. 2. Tap "Install app" or "Add to Home screen".'}
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-1">
                <div className="font-bold text-[var(--text)]">Desktop (Chrome / Edge)</div>
                <p>
                  {isBn
                    ? 'অ্যাড্রেস বারের ডান পাশে থাকা Install আইকনে ক্লিক করুন।'
                    : 'Click the Install icon on the right side of the browser address bar.'}
                </p>
              </div>
            </div>

            <div className="shrink-0 px-4 sm:px-6 py-3.5 border-t border-[var(--border)] bg-[var(--surface)]">
              <button
                type="button"
                onClick={() => pwa.setGuideOpen(false)}
                className="btn-press w-full h-10 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 cursor-pointer"
              >
                {t.dismiss}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notification Subscription Management & Unsubscribe Modal */}
      {push.manageOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="notif-manage-title"
          className="animate-backdrop fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => push.setManageOpen(false)}
        >
          <div
            ref={manageRef}
            tabIndex={-1}
            className="animate-modal w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-[var(--border)]/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-10 w-10 rounded-xl bg-[var(--good-soft)] text-[var(--good)] flex items-center justify-center shrink-0">
                  <Bell className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h2 id="notif-manage-title" className="text-base sm:text-lg font-extrabold text-[var(--text)] truncate">
                    {isBn ? 'নোটিফিকেশন সাবস্ক্রিপশন' : 'Notification Preferences'}
                  </h2>
                  <p className="text-xs text-[var(--muted)]">
                    {isBn ? 'সার্ভারের সাথে সক্রিয়ভাবে নিবন্ধিত' : 'Actively registered with push reminder service'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => push.setManageOpen(false)}
                aria-label={t.close}
                className="btn-press h-9 w-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-3 text-xs sm:text-sm">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--muted)]">
                    {isBn ? 'অ্যালার্ট অবস্থা' : 'Subscription status'}
                  </span>
                  <span className="font-bold text-[var(--good)]">
                    {isBn ? 'সক্রিয়' : 'Active'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--muted)]">
                    {isBn ? 'মার্ক করা বিশ্ববিদ্যালয়' : 'Marked universities synced'}
                  </span>
                  <span className="font-mono font-bold text-[var(--text)]">{marked.length}</span>
                </div>
                <p className="text-xs text-[var(--muted)] pt-1 leading-relaxed">
                  {isBn
                    ? 'আপনি জরুরি ভর্তি বিজ্ঞপ্তি এবং মার্ক করা বিশ্ববিদ্যালয়ের পরীক্ষার রিমাইন্ডার পাবেন।'
                    : 'You receive official admission notices and countdown reminders for your marked universities.'}
                </p>
              </div>
            </div>

            <div className="shrink-0 px-4 sm:px-6 py-3.5 border-t border-[var(--border)] bg-[var(--surface)] flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={push.busy}
                onClick={() => void push.syncNow()}
                className="btn-press flex-1 h-10 px-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs sm:text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${push.busy ? 'animate-spin' : ''}`} />
                <span>{isBn ? 'পুনরায় সিঙ্ক করুন' : 'Sync Now'}</span>
              </button>
              <button
                type="button"
                disabled={push.busy}
                onClick={() => void push.unsubscribe()}
                className="btn-press flex-1 h-10 px-4 rounded-xl bg-[var(--danger)] text-white text-xs sm:text-sm font-bold hover:opacity-90 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <BellOff className="h-4 w-4" />
                <span>{isBn ? 'আনসাবস্ক্রাইব করুন' : 'Unsubscribe'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notification Setup Help Modal (z-[60] so it stacks above primary z-50 modals) */}
      {push.helpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="notif-help-title"
          className="animate-backdrop fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => push.setHelpOpen(false)}
        >
          <div
            ref={helpRef}
            tabIndex={-1}
            className="animate-modal w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-3 border-b border-[var(--border)]/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-10 w-10 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center shrink-0">
                  <Bell className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h2 id="notif-help-title" className="text-base sm:text-lg font-extrabold text-[var(--text)] truncate">
                    {t.notifTitle}
                  </h2>
                  <p className="text-xs text-[var(--muted)] line-clamp-2">{t.notifBody}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => push.setHelpOpen(false)}
                aria-label={t.close}
                className="btn-press h-9 w-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 text-xs sm:text-sm text-[var(--muted)] leading-relaxed space-y-2">
                {push.permission === 'denied' ? (
                  <p>
                    {isBn
                      ? 'আপনার ব্রাউজারে নোটিফিকেশন ব্লক করা আছে। অ্যাড্রেস বারের লক/সেটিংস আইকনে ক্লিক করে Notifications → Allow নির্বাচন করুন।'
                      : 'Notifications are currently blocked in your browser settings. Tap the lock or settings icon in the address bar and set Notifications to Allow.'}
                  </p>
                ) : pwa.isIOS && !pwa.isInstalled ? (
                  <p>
                    {isBn
                      ? 'iPhone/iPad-এ পুশ নোটিফিকেশন পেতে প্রথমে Share (↑) → Add to Home Screen দিয়ে ইনস্টল করুন এবং হোম স্ক্রিন থেকে ওপেন করুন।'
                      : 'On iPhone/iPad, install Admission Tracker to your Home Screen first (Share ↑ → Add to Home Screen), then open it from the Home Screen to turn on alerts.'}
                  </p>
                ) : (
                  <p>
                    {isBn
                      ? 'এই ব্রাউজারটি এখন পুশ নোটিফিকেশন সমর্থন করছে না। Chrome, Edge বা Safari (হোম স্ক্রিন থেকে) ব্যবহার করুন।'
                      : 'Push notifications are not available in this browser view. Open the site directly in Chrome, Edge, or Safari (from Home Screen on iOS) to enable reminders.'}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0 px-4 sm:px-6 py-3.5 border-t border-[var(--border)] bg-[var(--surface)]">
              <button
                type="button"
                onClick={() => push.setHelpOpen(false)}
                className="btn-press w-full h-10 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 cursor-pointer"
              >
                {t.dismiss}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
