import { useEffect, useState } from 'react';
import { Bell, Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function PWAInstallBanner() {
  const { pwa, push, tourOpen, language, t } = useApp();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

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

  useEffect(() => {
    if (!pwa.guideOpen && !push.helpOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pwa.setGuideOpen(false);
        push.setHelpOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pwa, push]);

  const isBn = language === 'bn';

  // Floating App Install pop-up for mobile users or when native install prompt is available (suppressed while tutorial is open or if already installed/dismissed)
  const showPopup =
    !pwa.isInstalled &&
    !pwa.dismissed &&
    !tourOpen &&
    (pwa.isInstallable || pwa.isIOS || pwa.isMobile);

  return (
    <>
      {/* Offline Indicator */}
      {!isOnline && (
        <div
          role="status"
          className="fixed top-18 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 rounded-xl border border-[var(--warn)]/40 bg-[var(--surface)] px-3.5 py-2 text-xs font-bold text-[var(--warn)] shadow-lg"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span>
            {isBn ? 'অফলাইন মোড — সংরক্ষিত তথ্য দেখানো হচ্ছে' : 'Offline Mode — Cached data active'}
          </span>
        </div>
      )}

      {/* Confirmation Toast for Notifications */}
      {push.statusMessage && (
        <div
          role="status"
          className="fixed top-18 right-4 z-50 animate-modal flex items-center gap-2 rounded-xl border border-[var(--good)]/40 bg-[var(--surface)] px-4 py-2.5 text-xs font-bold text-[var(--good)] shadow-xl"
        >
          <Bell className="h-4 w-4 shrink-0" />
          <span>{push.statusMessage}</span>
        </div>
      )}

      {/* Mobile & PWA Install Pop-up Banner */}
      {showPopup && (
        <aside
          aria-label={t.installTitle}
          style={{ bottom: 'max(12px, env(safe-area-inset-bottom))' }}
          className="fixed left-3 right-3 sm:left-auto sm:right-5 sm:w-[390px] z-40 animate-modal rounded-2xl border-2 border-[var(--pri)]/55 bg-[var(--surface)] p-4 shadow-2xl"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[#0d1220]">
              <img src="/icon.svg" alt="Admission Tracker" className="h-7 w-7 object-contain" />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[var(--text)] leading-snug">
                  {t.installTitle}
                </h2>
                <button
                  type="button"
                  onClick={pwa.dismiss}
                  aria-label={t.close}
                  className="h-7 w-7 -mt-1 -mr-1 shrink-0 flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] cursor-pointer"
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
                  className="h-9 px-3.5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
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
                  className="h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                >
                  {isBn ? 'পরে' : 'Not now'}
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Guided Install Modal (for iOS Safari & browsers without direct prompt event) */}
      {pwa.guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => pwa.setGuideOpen(false)}
        >
          <div
            className="animate-modal w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="h-10 w-10 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center shrink-0">
                  <Smartphone className="h-5 w-5" />
                </span>
                <div>
                  <h2 id="install-guide-title" className="text-base sm:text-lg font-extrabold text-[var(--text)]">
                    {t.installTitle}
                  </h2>
                  <p className="text-xs text-[var(--muted)]">
                    {isBn ? 'মোবাইল ও ডেস্কটপের জন্য ইনস্টল নির্দেশিকা' : 'Quick install steps for your device'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => pwa.setGuideOpen(false)}
                aria-label={t.close}
                className="h-9 w-9 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-[var(--muted)]">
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

            <button
              type="button"
              onClick={() => pwa.setGuideOpen(false)}
              className="w-full h-10 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 cursor-pointer"
            >
              {t.dismiss}
            </button>
          </div>
        </div>
      )}

      {/* Notification Setup Help Modal (when blocked or iOS browser tab) */}
      {push.helpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="notif-help-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => push.setHelpOpen(false)}
        >
          <div
            className="animate-modal w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="h-10 w-10 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center shrink-0">
                  <Bell className="h-5 w-5" />
                </span>
                <div>
                  <h2 id="notif-help-title" className="text-base sm:text-lg font-extrabold text-[var(--text)]">
                    {t.notifTitle}
                  </h2>
                  <p className="text-xs text-[var(--muted)]">{t.notifBody}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => push.setHelpOpen(false)}
                aria-label={t.close}
                className="h-9 w-9 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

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

            <button
              type="button"
              onClick={() => push.setHelpOpen(false)}
              className="w-full h-10 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 cursor-pointer"
            >
              {t.dismiss}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
