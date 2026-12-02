import { useState } from 'react';
import { Bell, Compass } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { enablePushNotifications, isPushSupported } from '../lib/push';

export function HelpersStrip() {
  const { marked, startTour, language, t } = useApp();

  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [notifBusy, setNotifBusy] = useState(false);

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

  return (
    <section
      aria-label="Website alerts and tutorial"
      className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)]/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2 text-xs sm:text-sm text-[var(--muted)]">
        <Compass className="h-4 w-4 text-[var(--pri)] shrink-0" />
        <span>
          {language === 'bn'
            ? 'নতুন ব্যবহারকারী? প্রতিটি অপশন সহজে বুঝতে গাইড দেখুন।'
            : 'New here? Take a quick walkthrough of every option on the website.'}
        </span>
      </div>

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
