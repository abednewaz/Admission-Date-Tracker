import { useState } from 'react';
import { Bell, BellOff, Download, Sparkles, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { enablePushNotifications, isPushSupported } from '../lib/push';
import { readStorage, STORAGE_KEYS, writeStorage } from '../lib/storage';

export function HelpersStrip() {
  const { marked, t } = useApp();
  const { canInstall, hasNativePrompt, isIOS, promptInstall, dismissInstall } = usePWAInstall();

  const [guideDismissed, setGuideDismissed] = useState<boolean>(() => {
    return (
      readStorage(STORAGE_KEYS.manualSeen) === '1' &&
      readStorage(STORAGE_KEYS.updateNoticeSeen) === '1'
    );
  });

  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [notifBusy, setNotifBusy] = useState(false);

  const dismissHelper = () => {
    setGuideDismissed(true);
    writeStorage(STORAGE_KEYS.manualSeen, '1');
    writeStorage(STORAGE_KEYS.updateNoticeSeen, '1');
  };

  const handleEnableNotifications = async () => {
    setNotifBusy(true);
    const result = await enablePushNotifications(marked);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(Notification.permission);
    } else if (result === 'granted') {
      setNotifPermission('granted');
    } else if (result === 'denied') {
      setNotifPermission('denied');
    }
    setNotifBusy(false);
  };

  const showPushCard = isPushSupported() && notifPermission !== 'granted';
  const showInstallCard = canInstall;

  if (guideDismissed && !showInstallCard && !showPushCard) {
    return null;
  }

  return (
    <section aria-label="Quick helpers" className="grid grid-cols-1 lg:grid-cols-12 gap-3">
      {/* Combined non-intrusive Guide & Update Card */}
      {!guideDismissed && (
        <div
          className={`theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 flex items-start justify-between gap-3 ${
            showInstallCard || showPushCard ? 'lg:col-span-6' : 'lg:col-span-12'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <span className="h-9 w-9 shrink-0 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--text)]">{t.helperTitle}</h2>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5 leading-relaxed">
                {t.helperBody}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissHelper}
            className="shrink-0 h-9 px-3 rounded-xl bg-[var(--surface-2)] hover:bg-[var(--pri-soft)] text-xs font-bold text-[var(--text)] hover:text-[var(--pri)] transition-colors cursor-pointer"
          >
            {t.dismiss}
          </button>
        </div>
      )}

      {/* PWA Install Prompt */}
      {showInstallCard && (
        <div
          className={`theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 flex items-center justify-between gap-3 ${
            guideDismissed && !showPushCard ? 'lg:col-span-12' : guideDismissed ? 'lg:col-span-6' : 'lg:col-span-3'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <span className="h-9 w-9 shrink-0 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
              <Download className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--text)]">{t.installTitle}</h3>
              <p className="text-xs text-[var(--muted)] mt-0.5 line-clamp-2">
                {isIOS && !hasNativePrompt ? t.installIOS : t.installBody}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasNativePrompt && (
              <button
                type="button"
                onClick={() => void promptInstall()}
                className="h-9 px-3 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer"
              >
                {t.installAction}
              </button>
            )}
            <button
              type="button"
              onClick={dismissInstall}
              aria-label={t.dismiss}
              className="h-9 w-9 flex items-center justify-center rounded-xl text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Push Notification Prompt */}
      {showPushCard && (
        <div
          className={`theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 flex items-center justify-between gap-3 ${
            guideDismissed && !showInstallCard
              ? 'lg:col-span-12'
              : guideDismissed || !showInstallCard
                ? 'lg:col-span-6'
                : 'lg:col-span-3'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <span className="h-9 w-9 shrink-0 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center">
              {notifPermission === 'denied' ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--text)]">{t.notifTitle}</h3>
              <p className="text-xs text-[var(--muted)] mt-0.5 line-clamp-2">{t.notifBody}</p>
            </div>
          </div>
          {notifPermission === 'denied' ? (
            <span className="shrink-0 text-xs font-semibold text-[var(--warn)]">{t.notifBlocked}</span>
          ) : (
            <button
              type="button"
              disabled={notifBusy}
              onClick={() => void handleEnableNotifications()}
              className="shrink-0 h-9 px-3 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] hover:bg-[var(--pri)] hover:text-[var(--pri-fg)] text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
            >
              <span>{notifBusy ? '…' : t.enableNotif}</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
