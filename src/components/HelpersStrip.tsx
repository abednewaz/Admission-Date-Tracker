import { useState } from 'react';
import { Bell, Download, Sparkles, X } from 'lucide-react';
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

  const showPush = isPushSupported() && notifPermission === 'default';
  const showInstall = canInstall;

  if (guideDismissed && !showInstall && !showPush) {
    return null;
  }

  return (
    <section
      aria-label="Site tips and alerts"
      className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)]/85 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
    >
      {/* Combined non-intrusive Guide & Update strip */}
      {!guideDismissed ? (
        <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
          <Sparkles className="h-4 w-4 text-[var(--pri)] shrink-0 mt-0.5 sm:mt-0" />
          <p className="text-xs sm:text-sm text-[var(--muted)] leading-snug">
            <strong className="font-bold text-[var(--text)]">{t.helperTitle}: </strong>
            {t.helperBody}
          </p>
        </div>
      ) : (
        <div className="text-xs sm:text-sm text-[var(--muted)]">
          {showPush ? t.notifBody : t.installBody}
        </div>
      )}

      {/* Quiet inline actions */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {showPush && (
          <button
            type="button"
            disabled={notifBusy}
            onClick={() => void handleEnableNotifications()}
            className="h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--pri)] text-xs font-bold text-[var(--text)] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Bell className="h-3.5 w-3.5 text-[var(--pri)]" />
            <span>{notifBusy ? '…' : t.enableNotif}</span>
          </button>
        )}

        {showInstall && (
          <div className="flex items-center gap-1">
            {hasNativePrompt ? (
              <button
                type="button"
                onClick={() => void promptInstall()}
                className="h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)] text-xs font-bold text-[var(--text)] flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>{t.installAction}</span>
              </button>
            ) : isIOS ? (
              <span className="text-xs text-[var(--muted)] px-2">{t.installIOS}</span>
            ) : null}
            <button
              type="button"
              onClick={dismissInstall}
              aria-label={t.dismiss}
              className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {!guideDismissed && (
          <button
            type="button"
            onClick={dismissHelper}
            className="h-9 px-3 rounded-xl bg-[var(--surface-2)] hover:bg-[var(--pri-soft)] text-xs font-bold text-[var(--text)] hover:text-[var(--pri)] transition-colors cursor-pointer"
          >
            {t.dismiss}
          </button>
        )}
      </div>
    </section>
  );
}
