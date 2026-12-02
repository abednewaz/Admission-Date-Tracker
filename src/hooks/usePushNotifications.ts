import { useCallback, useEffect, useState } from 'react';
import { enablePushNotifications, isPushSupported, syncPushPreferences } from '../lib/push';

export function usePushNotifications(marked: string[]) {
  const [permission, setPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [busy, setBusy] = useState(false);
  const [supported] = useState(() => isPushSupported());
  const [helpOpen, setHelpOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermission(Notification.permission);
    }
  }, []);

  const triggerEnable = useCallback(async () => {
    if (!supported) {
      setHelpOpen(true);
      return;
    }
    if (permission === 'denied') {
      setHelpOpen(true);
      return;
    }
    if (permission === 'granted') {
      setBusy(true);
      await syncPushPreferences(marked);
      setBusy(false);
      setStatusMessage('Notifications are active for your marked universities.');
      window.setTimeout(() => setStatusMessage(null), 3200);
      return;
    }

    setBusy(true);
    const result = await enablePushNotifications(marked);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermission(Notification.permission);
    } else if (result === 'granted') {
      setPermission('granted');
    } else if (result === 'denied') {
      setPermission('denied');
    }
    setBusy(false);

    if (result === 'granted') {
      setStatusMessage('Exam & notice notifications enabled!');
      window.setTimeout(() => setStatusMessage(null), 3200);
    } else {
      setHelpOpen(true);
    }
  }, [supported, permission, marked]);

  return {
    supported,
    permission,
    busy,
    helpOpen,
    setHelpOpen,
    statusMessage,
    triggerEnable,
  };
}
