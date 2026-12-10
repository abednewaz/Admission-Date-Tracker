import { useCallback, useEffect, useRef, useState } from 'react';
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushSubscriptionStatus,
  isPushSupported,
  syncPushPreferences,
} from '../lib/push';
import type { Language } from '../types';

export interface PushStatusMessage {
  tone: 'ok' | 'err';
  text: string;
}

export function usePushNotifications(marked: string[], language: Language = 'en') {
  const [permission, setPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [subscribed, setSubscribed] = useState(false);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [supported] = useState(() => isPushSupported());
  const [helpOpen, setHelpOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<PushStatusMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showStatus = useCallback((tone: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setStatusMessage({ tone, text });
    toastTimerRef.current = window.setTimeout(() => setStatusMessage(null), 4200);
  }, []);

  const refreshStatus = useCallback(async () => {
    const status = await getPushSubscriptionStatus();
    setPermission(status.permission);
    setSubscribed(status.subscribed);
    setEndpoint(status.endpoint);
  }, []);

  useEffect(() => {
    void refreshStatus();
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [refreshStatus]);

  const isBn = language === 'bn';

  const triggerEnable = useCallback(async () => {
    if (!supported || permission === 'denied') {
      setHelpOpen(true);
      return;
    }
    if (subscribed) {
      setManageOpen(true);
      return;
    }

    setBusy(true);
    const result = await enablePushNotifications(marked, language);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermission(Notification.permission);
    }
    setBusy(false);

    if (result.status === 'granted') {
      setSubscribed(true);
      setEndpoint(result.endpoint || null);
      showStatus(
        'ok',
        isBn
          ? 'পরীক্ষা ও নোটিশ অ্যালার্ট সফলভাবে চালু হয়েছে!'
          : 'Exam & notice notifications activated!'
      );
      return;
    }

    setSubscribed(false);
    if (result.status === 'denied') {
      setPermission('denied');
      setHelpOpen(true);
      return;
    }

    showStatus(
      'err',
      result.error ||
        (isBn
          ? 'নোটিফিকেশন সক্রিয় করা যায়নি। আবার চেষ্টা করুন।'
          : 'Could not register notifications with the server. Please try again.')
    );
  }, [supported, permission, subscribed, marked, language, isBn, showStatus]);

  const syncNow = useCallback(async () => {
    setBusy(true);
    const res = await syncPushPreferences(marked, { force: true, language });
    setBusy(false);
    if (res.ok) {
      setSubscribed(true);
      setEndpoint(res.endpoint || null);
      showStatus(
        'ok',
        isBn
          ? `${marked.length}টি মার্ক করা বিশ্ববিদ্যালয়ের অ্যালার্ট সিঙ্ক হয়েছে।`
          : `Synced notifications for ${marked.length} marked universities.`
      );
    } else {
      const currentStatus = await getPushSubscriptionStatus();
      setSubscribed(currentStatus.subscribed);
      setEndpoint(currentStatus.endpoint);
      showStatus(
        'err',
        res.error ||
          (isBn
            ? 'অ্যালার্ট সিঙ্ক করা যায়নি। সংযোগ পরীক্ষা করুন।'
            : 'Could not sync notification preferences.')
      );
    }
  }, [marked, language, isBn, showStatus]);

  const unsubscribe = useCallback(async () => {
    setBusy(true);
    const res = await disablePushNotifications();
    setBusy(false);
    if (res.ok) {
      setSubscribed(false);
      setEndpoint(null);
      setManageOpen(false);
      showStatus(
        'ok',
        isBn ? 'পুশ নোটিফিকেশন বন্ধ করা হয়েছে।' : 'Notifications unsubscribed on this device.'
      );
    } else {
      showStatus(
        'err',
        res.error ||
          (isBn
            ? 'আনসাবস্ক্রাইব করা যায়নি। পরে আবার চেষ্টা করুন।'
            : 'Failed to unsubscribe from server. Please try again.')
      );
    }
  }, [isBn, showStatus]);

  return {
    supported,
    permission,
    subscribed,
    endpoint,
    busy,
    helpOpen,
    setHelpOpen,
    manageOpen,
    setManageOpen,
    statusMessage,
    triggerEnable,
    syncNow,
    unsubscribe,
    refreshStatus,
  };
}
