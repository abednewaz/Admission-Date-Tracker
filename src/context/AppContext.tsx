import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { computeGapWarnings, normalizeExams } from '../lib/admission';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { getTranslations, type Translations } from '../lib/i18n';
import {
  checkLocalExamNotifications,
  getPushSubscriptionStatus,
  reconcilePushPreferences,
  syncPushPreferences,
} from '../lib/push';
import {
  getSavedAppearance,
  getSavedLanguage,
  getSavedMarked,
  hasPreviousVersionUsage,
  readStorage,
  saveMarked,
  STORAGE_KEYS,
  writeStorage,
} from '../lib/storage';
import {
  buildInstitutionDirectory,
  getInstitutionPath,
  RESERVED_ROUTES,
  resolveInstitutionBySlug,
  sanitizeSlugSegment,
  type InstitutionHub,
} from '../lib/institutions';
import type {
  AdmissionTypeFilter,
  AppearanceMode,
  AppRoute,
  DataSyncStatus,
  ExamRecord,
  ExamSectionFilter,
  Language,
  LiveAdmissionPayload,
  MonitoringStatusSummary,
  NoticeRecord,
  StaticAppRoute,
  SystemStatus,
  ViewMode,
} from '../types';

const VALID_STATIC_ROUTES = new Set<StaticAppRoute>([
  '/',
  '/calendar',
  '/notices',
  '/tools',
  '/about',
  '/contact',
  '/disclaimer',
  '/privacy',
]);

function extractSlugFromPath(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/' || VALID_STATIC_ROUTES.has(clean as StaticAppRoute)) return null;
  const seg = clean.slice(1);
  if (!seg || seg.includes('/') || seg.includes('.')) return null;
  if (RESERVED_ROUTES.has(seg.toLowerCase())) return null;
  return sanitizeSlugSegment(seg) || null;
}

function parseRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (VALID_STATIC_ROUTES.has(clean as StaticAppRoute)) return clean as StaticAppRoute;
  const slug = extractSlugFromPath(clean);
  if (slug) return getInstitutionPath(slug) as AppRoute;
  return '/';
}

function readFiltersFromUrl(search: string = typeof window !== 'undefined' ? window.location.search : '') {
  const sp = new URLSearchParams(search);
  const rawStatus = sp.get('status');
  const status: ExamSectionFilter =
    rawStatus === 'all' || rawStatus === 'finished' || rawStatus === 'upcoming' ? rawStatus : 'upcoming';
  const rawType = sp.get('type');
  const type: AdmissionTypeFilter =
    rawType === 'Public' || rawType === 'Private' || rawType === 'all' ? rawType : 'all';
  const rawView = sp.get('view');
  const view: ViewMode = rawView === 'list' ? 'list' : 'grid';

  return {
    q: sp.get('q') || '',
    status,
    type,
    category: sp.get('category') || 'all',
    view,
    share: sp.get('share') || null,
  };
}

export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, 'https://www.admissiontracker.site');
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

interface CachedSnapshotRecord {
  fetchedAt: string | null;
  payload: LiveAdmissionPayload;
}

const EMPTY_PAYLOAD: LiveAdmissionPayload = {
  exams: [],
  notices: [],
  medicalColleges: { public: [], private: [] },
  systemStatus: {},
};

function loadCachedSnapshot(): CachedSnapshotRecord | null {
  try {
    const raw = readStorage(STORAGE_KEYS.cachedSnapshotMeta);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSnapshotRecord> | null;
    if (
      !parsed ||
      (typeof parsed.fetchedAt !== 'string' && parsed.fetchedAt !== null && parsed.fetchedAt !== undefined) ||
      !parsed.payload ||
      !Array.isArray(parsed.payload.exams) ||
      parsed.payload.exams.length === 0
    ) {
      return null;
    }
    return {
      fetchedAt: typeof parsed.fetchedAt === 'string' && parsed.fetchedAt ? parsed.fetchedAt : null,
      payload: parsed.payload,
    };
  } catch {
    return null;
  }
}

function persistCachedSnapshot(fetchedAt: string | null, data: LiveAdmissionPayload): void {
  const entry: CachedSnapshotRecord = { fetchedAt, payload: data };
  writeStorage(STORAGE_KEYS.cachedSnapshotMeta, JSON.stringify(entry));
}

interface AppContextValue {
  route: AppRoute;
  navigate: (to: AppRoute, options?: { replace?: boolean }) => void;
  navigateToInstitution: (slug: string, options?: { replace?: boolean }) => void;
  activeInstitutionSlug: string | null;
  activeInstitutionHub: InstitutionHub | null;
  institutionDirectory: Map<string, InstitutionHub>;
  exams: ExamRecord[];
  notices: NoticeRecord[];
  medicalColleges: { public: string[]; private: string[] };
  systemStatus: SystemStatus;
  monitoringSummary: MonitoringStatusSummary | null;
  gapWarnings: Map<string, string>;
  dataSource: 'github' | 'snapshot';
  dataStatus: DataSyncStatus;
  lastSuccessfulUpdate: string | null;
  dataFetchError: string | null;
  isRefreshingData: boolean;
  refreshData: () => Promise<void>;
  appearance: AppearanceMode;
  setAppearance: (mode: AppearanceMode) => void;
  toggleAppearance: () => void;
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  t: Translations;
  marked: string[];
  isMarked: (universityName: string) => boolean;
  toggleMarked: (universityName: string) => void;
  nowMs: number;
  query: string;
  setQuery: (q: string) => void;
  statusFilter: ExamSectionFilter;
  setStatusFilter: (s: ExamSectionFilter) => void;
  typeFilter: AdmissionTypeFilter;
  setTypeFilter: (t: AdmissionTypeFilter) => void;
  categoryFilter: string;
  setCategoryFilter: (c: string) => void;
  viewMode: ViewMode;
  setViewMode: (v: ViewMode) => void;
  sharedExamId: string | null;
  setSharedExamId: (id: string | null) => void;
  tourOpen: boolean;
  startTour: () => void;
  closeTour: () => void;
  updateNoticeOpen: boolean;
  openUpdateNotice: () => void;
  closeUpdateNotice: () => void;
  swUpdateReady: boolean;
  pwa: ReturnType<typeof usePWAInstall>;
  push: ReturnType<typeof usePushNotifications>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const initialCache = useMemo(() => loadCachedSnapshot(), []);

  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseRoute(window.location.pathname) : '/'
  );
  const [payload, setPayload] = useState<LiveAdmissionPayload>(
    () => initialCache?.payload || EMPTY_PAYLOAD
  );
  const [dataStatus, setDataStatus] = useState<DataSyncStatus>(() =>
    initialCache ? 'cached' : 'bundled-fallback'
  );
  const [lastSuccessfulUpdate, setLastSuccessfulUpdate] = useState<string | null>(
    () => initialCache?.fetchedAt || null
  );
  const [dataFetchError, setDataFetchError] = useState<string | null>(null);
  const [isRefreshingData, setIsRefreshingData] = useState<boolean>(true);

  const [appearance, setAppearanceState] = useState<AppearanceMode>(() => getSavedAppearance());
  const [language, setLanguageState] = useState<Language>(() => getSavedLanguage());
  const [marked, setMarked] = useState<string[]>(() => getSavedMarked());
  const pwa = usePWAInstall();
  const push = usePushNotifications(marked, language);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [updateNoticeOpen, setUpdateNoticeOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const hasShared = Boolean(new URLSearchParams(window.location.search).get('share'));
    return (
      !hasShared &&
      hasPreviousVersionUsage() &&
      readStorage(STORAGE_KEYS.v2UpdateNoticeSeen) !== '1'
    );
  });
  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const isHome = parseRoute(window.location.pathname) === '/';
    const hasShared = Boolean(new URLSearchParams(window.location.search).get('share'));
    const showingUpgradeFirst =
      hasPreviousVersionUsage() && readStorage(STORAGE_KEYS.v2UpdateNoticeSeen) !== '1';
    return (
      isHome &&
      !hasShared &&
      !showingUpgradeFirst &&
      readStorage(STORAGE_KEYS.websiteTourSeen) !== '1'
    );
  });

  const initialFilters = useMemo(() => readFiltersFromUrl(), []);
  const [query, setQueryState] = useState<string>(initialFilters.q);
  const [statusFilter, setStatusFilterState] = useState<ExamSectionFilter>(initialFilters.status);
  const [typeFilter, setTypeFilterState] = useState<AdmissionTypeFilter>(initialFilters.type);
  const [categoryFilter, setCategoryFilterState] = useState<string>(initialFilters.category);
  const [viewMode, setViewModeState] = useState<ViewMode>(initialFilters.view);
  const [sharedExamId, setSharedExamIdState] = useState<string | null>(initialFilters.share);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', appearance === 'dark');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', appearance === 'dark' ? '#0d1220' : '#f7f8fc');
    }
  }, [appearance]);

  useEffect(() => {
    document.documentElement.lang = language === 'bn' ? 'bn' : 'en';
  }, [language]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const refreshData = useCallback(async () => {
    setIsRefreshingData(true);
    try {
      let fetched: LiveAdmissionPayload | null = null;
      let isFreshLive = false;
      let resolvedTimestamp: string | null = null;

      const extractSnapshotTimestamp = (data: LiveAdmissionPayload, headers?: Headers | null): string | null => {
        if (typeof data.fetchedAt === 'string' && data.fetchedAt) return data.fetchedAt;
        const lastChecked = (
          data.systemStatus?.courtAdmissionSuspension as { lastChecked?: unknown } | undefined
        )?.lastChecked;
        if (typeof lastChecked === 'string' && lastChecked) return lastChecked;
        const headerMod = headers?.get('last-modified');
        return headerMod || null;
      };

      try {
        const apiRes = await fetch('/api/data', { cache: 'no-store' });
        if (apiRes.ok) {
          const apiData = (await apiRes.json()) as LiveAdmissionPayload | null;
          if (apiData && Array.isArray(apiData.exams) && apiData.exams.length > 0) {
            fetched = apiData;
            resolvedTimestamp = extractSnapshotTimestamp(apiData, apiRes.headers);
            isFreshLive = apiData.source === 'github';
          }
        } else if (apiRes.status === 404) {
          const snapRes = await fetch('/data/snapshot.json', { cache: 'no-store' });
          if (snapRes.ok) {
            const snapData = (await snapRes.json()) as LiveAdmissionPayload | null;
            if (snapData && Array.isArray(snapData.exams) && snapData.exams.length > 0) {
              fetched = snapData;
              resolvedTimestamp = extractSnapshotTimestamp(snapData, snapRes.headers);
              isFreshLive = false;
            }
          }
        }
      } catch {
        // Primary fetch failed; fall through to /data/snapshot.json attempt
      }

      if (!fetched) {
        try {
          const snapRes = await fetch('/data/snapshot.json', { cache: 'no-store' });
          if (snapRes.ok) {
            const snapData = (await snapRes.json()) as LiveAdmissionPayload | null;
            if (snapData && Array.isArray(snapData.exams) && snapData.exams.length > 0) {
              fetched = snapData;
              resolvedTimestamp = extractSnapshotTimestamp(snapData, snapRes.headers);
              isFreshLive = false;
            }
          }
        } catch {
          // Snapshot network fetch also failed
        }
      }

      if (fetched) {
        setPayload(fetched);
        const ts = resolvedTimestamp;
        persistCachedSnapshot(ts, fetched);
        setLastSuccessfulUpdate(ts);
        if (isFreshLive) {
          setDataStatus('live');
          setDataFetchError(null);
        } else {
          setDataStatus('cached');
          setDataFetchError('Live server sync unavailable; showing latest snapshot schedule.');
        }
        return;
      }

      // Network fetch failed completely: distinguish cached localStorage data vs offline bundle
      const cached = loadCachedSnapshot();
      if (cached) {
        setPayload(cached.payload);
        setDataStatus('cached');
        setLastSuccessfulUpdate(cached.fetchedAt);
        setDataFetchError('Could not fetch latest snapshot. Showing previously saved data.');
        return;
      }

      const fallbackModule = await import('../data/snapshot.json');
      const bundled = fallbackModule.default as unknown as LiveAdmissionPayload;
      setPayload(bundled);
      setDataStatus('bundled-fallback');
      setLastSuccessfulUpdate(null);
      setDataFetchError('Live server unreachable. Showing offline bundled fallback data.');
    } catch {
      const cached = loadCachedSnapshot();
      if (cached) {
        setPayload(cached.payload);
        setDataStatus('cached');
        setLastSuccessfulUpdate(cached.fetchedAt);
      } else {
        setDataStatus('bundled-fallback');
      }
      setDataFetchError('Could not refresh admission data. Please check your connection.');
    } finally {
      setIsRefreshingData(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const syncUrlParams = useCallback(
    (
      nextRoute: AppRoute,
      next: {
        q: string;
        status: ExamSectionFilter;
        type: AdmissionTypeFilter;
        category: string;
        view: ViewMode;
        share: string | null;
      },
      replace = true
    ) => {
      if (typeof window === 'undefined') return;
      const sp = new URLSearchParams();
      if (nextRoute === '/') {
        if (next.q.trim()) sp.set('q', next.q.trim());
        if (next.status !== 'upcoming') sp.set('status', next.status);
        if (next.type !== 'all') sp.set('type', next.type);
        if (next.category !== 'all') sp.set('category', next.category);
        if (next.view !== 'grid') sp.set('view', next.view);
      }
      if (next.share) sp.set('share', next.share);
      const qs = sp.toString();
      const target = qs ? `${nextRoute}?${qs}` : nextRoute;
      if (window.location.pathname + window.location.search !== target) {
        if (replace) {
          window.history.replaceState(null, '', target);
        } else {
          window.history.pushState(null, '', target);
        }
      }
    },
    []
  );

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
      const f = readFiltersFromUrl();
      setQueryState(f.q);
      setStatusFilterState(f.status);
      setTypeFilterState(f.type);
      setCategoryFilterState(f.category);
      setViewModeState(f.view);
      setSharedExamIdState(f.share);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback(
    (to: AppRoute, options?: { replace?: boolean }) => {
      setRoute(to);
      syncUrlParams(
        to,
        {
          q: query,
          status: statusFilter,
          type: typeFilter,
          category: categoryFilter,
          view: viewMode,
          share: to.startsWith('/') && !VALID_STATIC_ROUTES.has(to as StaticAppRoute) ? null : sharedExamId,
        },
        Boolean(options?.replace)
      );
      if (to.startsWith('/') && !VALID_STATIC_ROUTES.has(to as StaticAppRoute)) {
        setSharedExamIdState(null);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [query, statusFilter, typeFilter, categoryFilter, viewMode, sharedExamId, syncUrlParams]
  );

  const navigateToInstitution = useCallback(
    (slug: string, options?: { replace?: boolean }) => {
      const target = getInstitutionPath(slug) as AppRoute;
      navigate(target, options);
    },
    [navigate]
  );

  useEffect(() => {
    const onSwReady = () => setSwUpdateReady(true);
    window.addEventListener('adt:sw-update-ready', onSwReady);

    const onSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'ADT_SW_UPDATED') {
        setSwUpdateReady(true);
      } else if (event.data && event.data.type === 'ADT_NAVIGATE' && typeof event.data.url === 'string') {
        try {
          const parsed = new URL(event.data.url, window.location.origin);
          if (parsed.origin !== window.location.origin) return;
          const nextRoute = parseRoute(parsed.pathname);
          const f = readFiltersFromUrl(parsed.search);
          if (f.share) setSharedExamIdState(f.share);
          setRoute(nextRoute);
          window.history.replaceState(null, '', parsed.pathname + parsed.search + parsed.hash);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch {
          // Ignore malformed navigation message
        }
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      window.removeEventListener('adt:sw-update-ready', onSwReady);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  const startTour = useCallback(() => {
    if (route !== '/') {
      navigate('/');
      window.setTimeout(() => setTourOpen(true), 160);
    } else {
      setTourOpen(true);
    }
  }, [route, navigate]);

  const closeTour = useCallback(() => {
    setTourOpen(false);
    writeStorage(STORAGE_KEYS.websiteTourSeen, '1');
    writeStorage(STORAGE_KEYS.manualSeen, '1');
    writeStorage(STORAGE_KEYS.updateNoticeSeen, '1');
  }, []);

  const openUpdateNotice = useCallback(() => {
    setUpdateNoticeOpen(true);
  }, []);

  const closeUpdateNotice = useCallback(() => {
    setUpdateNoticeOpen(false);
    writeStorage(STORAGE_KEYS.v2UpdateNoticeSeen, '1');
  }, []);

  const setQuery = useCallback(
    (q: string) => {
      setQueryState(q);
      syncUrlParams(route, { q, status: statusFilter, type: typeFilter, category: categoryFilter, view: viewMode, share: sharedExamId });
    },
    [route, statusFilter, typeFilter, categoryFilter, viewMode, sharedExamId, syncUrlParams]
  );

  const setStatusFilter = useCallback(
    (status: ExamSectionFilter) => {
      setStatusFilterState(status);
      syncUrlParams(route, { q: query, status, type: typeFilter, category: categoryFilter, view: viewMode, share: sharedExamId });
    },
    [route, query, typeFilter, categoryFilter, viewMode, sharedExamId, syncUrlParams]
  );

  const setTypeFilter = useCallback(
    (type: AdmissionTypeFilter) => {
      setTypeFilterState(type);
      syncUrlParams(route, { q: query, status: statusFilter, type, category: categoryFilter, view: viewMode, share: sharedExamId });
    },
    [route, query, statusFilter, categoryFilter, viewMode, sharedExamId, syncUrlParams]
  );

  const setCategoryFilter = useCallback(
    (category: string) => {
      setCategoryFilterState(category);
      syncUrlParams(route, { q: query, status: statusFilter, type: typeFilter, category, view: viewMode, share: sharedExamId });
    },
    [route, query, statusFilter, typeFilter, viewMode, sharedExamId, syncUrlParams]
  );

  const setViewMode = useCallback(
    (view: ViewMode) => {
      setViewModeState(view);
      syncUrlParams(route, { q: query, status: statusFilter, type: typeFilter, category: categoryFilter, view, share: sharedExamId });
    },
    [route, query, statusFilter, typeFilter, categoryFilter, sharedExamId, syncUrlParams]
  );

  const setSharedExamId = useCallback(
    (share: string | null) => {
      setSharedExamIdState(share);
      syncUrlParams(route, { q: query, status: statusFilter, type: typeFilter, category: categoryFilter, view: viewMode, share });
    },
    [route, query, statusFilter, typeFilter, categoryFilter, viewMode, syncUrlParams]
  );

  const setAppearance = useCallback((mode: AppearanceMode) => {
    setAppearanceState(mode);
    writeStorage(STORAGE_KEYS.themeMode, mode);
  }, []);

  const toggleAppearance = useCallback(() => {
    setAppearanceState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      writeStorage(STORAGE_KEYS.themeMode, next);
      return next;
    });
  }, []);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    writeStorage(STORAGE_KEYS.language, lang);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((prev) => {
      const next = prev === 'en' ? 'bn' : 'en';
      writeStorage(STORAGE_KEYS.language, next);
      return next;
    });
  }, []);

  const exams = useMemo(() => normalizeExams(payload.exams || [], payload.systemStatus), [payload]);
  const gapWarnings = useMemo(() => computeGapWarnings(exams), [exams]);
  const institutionDirectory = useMemo(
    () => buildInstitutionDirectory(exams, payload.notices || []),
    [exams, payload.notices]
  );
  const activeInstitutionSlug = useMemo(() => extractSlugFromPath(route), [route]);
  const activeInstitutionHub = useMemo(
    () => (activeInstitutionSlug ? resolveInstitutionBySlug(institutionDirectory, activeInstitutionSlug) : null),
    [institutionDirectory, activeInstitutionSlug]
  );

  // Normalize alias URLs like /IBA-JU -> /JU or lowercase /du -> /DU seamlessly
  useEffect(() => {
    if (!activeInstitutionSlug || !activeInstitutionHub) return;
    const canonicalPath = getInstitutionPath(activeInstitutionHub.slug) as AppRoute;
    if (route !== canonicalPath && typeof window !== 'undefined') {
      setRoute(canonicalPath);
      window.history.replaceState(null, '', canonicalPath);
    }
  }, [activeInstitutionSlug, activeInstitutionHub, route]);

  const didReconcilePushRef = useRef(false);
  const skipNextDebouncedSyncRef = useRef(false);

  useEffect(() => {
    if (didReconcilePushRef.current) return;
    if (!push.supported || push.permission !== 'granted') return;
    if (readStorage(STORAGE_KEYS.pushUnsubscribed) === '1') return;
    didReconcilePushRef.current = true;

    void (async () => {
      const status = await getPushSubscriptionStatus();
      if (!status.subscribed || !status.needsReconcile) return;
      const result = await reconcilePushPreferences(marked, language);
      if (result.restoredMarked && result.restoredMarked.length > 0) {
        skipNextDebouncedSyncRef.current = true;
        saveMarked(result.restoredMarked);
        setMarked(result.restoredMarked);
      }
      if (result.restoredLanguage && result.restoredLanguage !== language) {
        skipNextDebouncedSyncRef.current = true;
        writeStorage(STORAGE_KEYS.language, result.restoredLanguage);
        setLanguageState(result.restoredLanguage);
      }
      await push.refreshStatus();
    })();
  }, [push.supported, push.permission, push.refreshStatus, marked, language]);

  useEffect(() => {
    if (!push.subscribed || readStorage(STORAGE_KEYS.pushUnsubscribed) === '1') return;
    if (skipNextDebouncedSyncRef.current) {
      skipNextDebouncedSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void syncPushPreferences(marked, { language }).then((res) => {
        if (res.ok) {
          void push.refreshStatus();
        }
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [marked, language, push.subscribed, push.refreshStatus]);

  useEffect(() => {
    if (marked.length === 0 || exams.length === 0) return;
    checkLocalExamNotifications(exams, marked);
    const id = window.setInterval(() => {
      checkLocalExamNotifications(exams, marked);
    }, 60 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [exams, marked]);

  const isMarked = useCallback(
    (universityName: string) => marked.includes(universityName),
    [marked]
  );

  const toggleMarked = useCallback(
    (universityName: string) => {
      setMarked((prev) => {
        const exists = prev.includes(universityName);
        const next = exists ? prev.filter((item) => item !== universityName) : [...prev, universityName];
        saveMarked(next);
        void checkLocalExamNotifications(exams, next);
        return next;
      });
    },
    [exams]
  );

  const t = useMemo(() => getTranslations(language), [language]);

  const value: AppContextValue = {
    route,
    navigate,
    navigateToInstitution,
    activeInstitutionSlug,
    activeInstitutionHub,
    institutionDirectory,
    exams,
    notices: payload.notices || [],
    medicalColleges: payload.medicalColleges || { public: [], private: [] },
    systemStatus: payload.systemStatus || {},
    monitoringSummary: payload.monitoringSummary || null,
    gapWarnings,
    dataSource: payload.source === 'github' ? 'github' : 'snapshot',
    dataStatus,
    lastSuccessfulUpdate,
    dataFetchError,
    isRefreshingData,
    refreshData,
    appearance,
    setAppearance,
    toggleAppearance,
    language,
    setLanguage,
    toggleLanguage,
    t,
    marked,
    isMarked,
    toggleMarked,
    nowMs,
    query,
    setQuery,
    statusFilter,
    setStatusFilter,
    typeFilter,
    setTypeFilter,
    categoryFilter,
    setCategoryFilter,
    viewMode,
    setViewMode,
    sharedExamId,
    setSharedExamId,
    tourOpen,
    startTour,
    closeTour,
    updateNoticeOpen,
    openUpdateNotice,
    closeUpdateNotice,
    swUpdateReady,
    pwa,
    push,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
