import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import snapshotData from '../data/snapshot.json';
import { computeGapWarnings, normalizeExams } from '../lib/admission';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { getTranslations, type Translations } from '../lib/i18n';
import { checkLocalExamNotifications, syncPushPreferences } from '../lib/push';
import {
  getSavedAppearance,
  getSavedColorTheme,
  getSavedLanguage,
  getSavedMarked,
  hasPreviousVersionUsage,
  readStorage,
  saveMarked,
  STORAGE_KEYS,
  writeStorage,
} from '../lib/storage';
import type {
  AdmissionTypeFilter,
  AppearanceMode,
  AppRoute,
  ColorTheme,
  ExamRecord,
  ExamSectionFilter,
  Language,
  LiveAdmissionPayload,
  NoticeRecord,
  SystemStatus,
  ViewMode,
} from '../types';

const VALID_ROUTES = new Set<AppRoute>([
  '/',
  '/calendar',
  '/notices',
  '/tools',
  '/about',
  '/contact',
  '/disclaimer',
  '/privacy',
]);

function parseRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return VALID_ROUTES.has(clean as AppRoute) ? (clean as AppRoute) : '/';
}

function readFiltersFromUrl() {
  if (typeof window === 'undefined') {
    return {
      q: '',
      status: 'upcoming' as ExamSectionFilter,
      type: 'all' as AdmissionTypeFilter,
      category: 'all',
      view: 'grid' as ViewMode,
      share: null as string | null,
    };
  }
  const sp = new URLSearchParams(window.location.search);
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

interface AppContextValue {
  route: AppRoute;
  navigate: (to: AppRoute, options?: { replace?: boolean }) => void;
  exams: ExamRecord[];
  notices: NoticeRecord[];
  medicalColleges: { public: string[]; private: string[] };
  systemStatus: SystemStatus;
  gapWarnings: Map<string, string>;
  dataSource: 'github' | 'snapshot';
  isRefreshingData: boolean;
  appearance: AppearanceMode;
  setAppearance: (mode: AppearanceMode) => void;
  toggleAppearance: () => void;
  colorTheme: ColorTheme;
  setColorTheme: (theme: ColorTheme) => void;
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

const initialSnapshot = snapshotData as unknown as LiveAdmissionPayload;

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseRoute(window.location.pathname) : '/'
  );
  const [payload, setPayload] = useState<LiveAdmissionPayload>(initialSnapshot);
  const [isRefreshingData, setIsRefreshingData] = useState<boolean>(true);

  const [appearance, setAppearanceState] = useState<AppearanceMode>(() => getSavedAppearance());
  const [colorTheme, setColorThemeState] = useState<ColorTheme>(() => getSavedColorTheme());
  const [language, setLanguageState] = useState<Language>(() => getSavedLanguage());
  const [marked, setMarked] = useState<string[]>(() => getSavedMarked());
  const pwa = usePWAInstall();
  const push = usePushNotifications(marked);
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
    root.setAttribute('data-theme', colorTheme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', appearance === 'dark' ? '#0d1220' : '#f7f8fc');
    }
  }, [appearance, colorTheme]);

  useEffect(() => {
    document.documentElement.lang = language === 'bn' ? 'bn' : 'en';
  }, [language]);

  useEffect(() => {
    const onSwReady = () => setSwUpdateReady(true);
    window.addEventListener('adt:sw-update-ready', onSwReady);

    const onSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'ADT_SW_UPDATED') {
        setSwUpdateReady(true);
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

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/data/snapshot.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LiveAdmissionPayload | null) => {
        if (!active || !data || !Array.isArray(data.exams) || data.exams.length === 0) return;
        setPayload(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsRefreshingData(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
          share: sharedExamId,
        },
        Boolean(options?.replace)
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [query, statusFilter, typeFilter, categoryFilter, viewMode, sharedExamId, syncUrlParams]
  );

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

  const setColorTheme = useCallback((theme: ColorTheme) => {
    setColorThemeState(theme);
    writeStorage(STORAGE_KEYS.colorTheme, theme);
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

  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      void syncPushPreferences(marked);
    }
  }, [marked]);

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

  useEffect(() => {
    const titles: Record<AppRoute, string> = {
      '/': 'Admission Tracker — Bangladesh University Admission Dates & Schedules',
      '/calendar': 'My Admission Calendar — Admission Tracker',
      '/notices': 'Admission Notice Board — Admission Tracker',
      '/tools': 'Student Tools — Board Result & PCM Rank Estimator | Admission Tracker',
      '/about': 'About — Admission Tracker',
      '/contact': 'Contact — Admission Tracker',
      '/disclaimer': 'Disclaimer — Admission Tracker',
      '/privacy': 'Privacy Policy — Admission Tracker',
    };
    document.title = titles[route] || titles['/'];
  }, [route]);

  const t = useMemo(() => getTranslations(language), [language]);

  const value: AppContextValue = {
    route,
    navigate,
    exams,
    notices: payload.notices || [],
    medicalColleges: payload.medicalColleges || { public: [], private: [] },
    systemStatus: payload.systemStatus || {},
    gapWarnings,
    dataSource: payload.source === 'github' ? 'github' : 'snapshot',
    isRefreshingData,
    appearance,
    setAppearance,
    toggleAppearance,
    colorTheme,
    setColorTheme,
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
