import type { AppearanceMode, ColorTheme, Language } from '../types';

export const STORAGE_KEYS = {
  themeMode: 'adt_theme_v1',
  colorTheme: 'adt_color_theme_v1',
  markedUniversities: 'adt_marked_universities_v1',
  manualSeen: 'adt_manual_seen_v1',
  websiteTourSeen: 'adt_website_tour_seen_v2',
  v2UpdateNoticeSeen: 'adt_v2_update_notice_seen_v1',
  updateNoticeSeen: 'adt_app_update_notice_v1_20261128',
  installDismissed: 'adt_install_dismissed_v3',
  language: 'adt_language_v3',
  returningUser: 'adt_returning_user_v1',
  vapidVersion: 'adt_vapid_key_version',
  sentNotifications: 'adt_sent_notifications_v1',
  pushSyncedEndpoint: 'adt_push_synced_endpoint_v1',
  pushUnsubscribed: 'adt_push_unsubscribed_v1',
  cachedSnapshotMeta: 'adt_cached_snapshot_meta_v1',
} as const;

export function hasPreviousVersionUsage(): boolean {
  if (typeof window === 'undefined') return false;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  if (isStandalone) return true;

  const legacyKeys = [
    STORAGE_KEYS.markedUniversities,
    STORAGE_KEYS.manualSeen,
    STORAGE_KEYS.returningUser,
    STORAGE_KEYS.themeMode,
    STORAGE_KEYS.language,
    STORAGE_KEYS.vapidVersion,
    STORAGE_KEYS.installDismissed,
    STORAGE_KEYS.updateNoticeSeen,
  ];
  return legacyKeys.some((k) => readStorage(k) !== null);
}

export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function getSavedAppearance(): AppearanceMode {
  return readStorage(STORAGE_KEYS.themeMode) === 'light' ? 'light' : 'dark';
}

export function getSavedColorTheme(): ColorTheme {
  const val = readStorage(STORAGE_KEYS.colorTheme);
  if (val === 'ocean' || val === 'sunset' || val === 'emerald') {
    return val;
  }
  return 'ocean';
}

export function getSavedLanguage(): Language {
  return readStorage(STORAGE_KEYS.language) === 'bn' ? 'bn' : 'en';
}

export function getSavedMarked(): string[] {
  try {
    const raw = readStorage(STORAGE_KEYS.markedUniversities);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveMarked(list: string[]): void {
  writeStorage(STORAGE_KEYS.markedUniversities, JSON.stringify(list));
}
