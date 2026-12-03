import { lazy, Suspense, useEffect, useMemo } from 'react';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { AppProvider, useApp } from './context/AppContext';
import { HomePage } from './pages/HomePage';

const CalendarPage = lazy(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const NoticesPage = lazy(() =>
  import('./pages/NoticesPage').then((m) => ({ default: m.NoticesPage }))
);
const ToolsPage = lazy(() =>
  import('./pages/ToolsPage').then((m) => ({ default: m.ToolsPage }))
);
const StaticPages = lazy(() =>
  import('./pages/StaticPages').then((m) => ({ default: m.StaticPages }))
);
const UniversityDetailModal = lazy(() =>
  import('./components/UniversityDetailModal').then((m) => ({ default: m.UniversityDetailModal }))
);
const UpdateNoticeModal = lazy(() =>
  import('./components/UpdateNoticeModal').then((m) => ({ default: m.UpdateNoticeModal }))
);
const WebsiteTour = lazy(() =>
  import('./components/WebsiteTour').then((m) => ({ default: m.WebsiteTour }))
);

const PAGE_SEO: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'Bangladesh University Admission Tracker 2026–27 | Exam Dates & Notices',
    description:
      'Track 2026–27 Bangladesh undergraduate admission dates, application deadlines, exam schedules, eligibility requirements and official university notices.',
  },
  '/calendar': {
    title: 'University Admission Calendar 2026–27 | Admission Tracker',
    description:
      'View your bookmarked Bangladesh university admission tests on a calendar, with exam dates and countdowns.',
  },
  '/notices': {
    title: 'Latest University Admission Notices 2026–27 | Admission Tracker',
    description:
      'Browse Bangladesh undergraduate admission circulars, schedule changes and official university notices for 2026–27.',
  },
  '/tools': {
    title: 'Student Admission Tools | Board Result & Eligibility | Admission Tracker',
    description:
      'Use student tools for SSC and HSC result lookup, PCM marks-based ranking estimates and university admission requirements.',
  },
  '/about': {
    title: 'About Admission Tracker | Bangladesh University Admissions',
    description:
      'Learn how Admission Tracker organizes Bangladesh university admission schedules, eligibility information and notices.',
  },
  '/contact': {
    title: 'Contact Admission Tracker',
    description:
      'Contact the Admission Tracker team about admission information, corrections and website support.',
  },
  '/privacy': {
    title: 'Privacy Policy | Admission Tracker',
    description:
      'Read the Admission Tracker privacy policy and learn how browser preferences and push notification subscriptions are handled.',
  },
  '/disclaimer': {
    title: 'Disclaimer | Admission Tracker',
    description:
      'Read important accuracy, verification and independence information about Admission Tracker.',
  },
};

function setMeta(name: string, content: string, property = false) {
  const selector = property ? `meta[property="${name}"]` : `meta[name="${name}"]`;
  let element = document.head.querySelector<HTMLMetaElement>(selector);
  if (!element) {
    element = document.createElement('meta');
    if (property) element.setAttribute('property', name);
    else element.name = name;
    document.head.appendChild(element);
  }
  element.content = content;
}

function PageFallback() {
  return (
    <div className="space-y-4 py-4" aria-busy="true" aria-label="Loading section">
      <div className="h-8 w-56 rounded-xl bg-[var(--surface-2)] animate-pulse" />
      <div className="h-44 rounded-3xl bg-[var(--surface-2)] animate-pulse" />
    </div>
  );
}

function AppShell() {
  const { route, exams, sharedExamId, setSharedExamId, language, tourOpen, updateNoticeOpen, swUpdateReady } =
    useApp();

  useEffect(() => {
    const seo = PAGE_SEO[route] || PAGE_SEO['/'];
    const canonical = `https://www.admissiontracker.site${route === '/' ? '/' : route}`;
    document.title = seo.title;
    setMeta('description', seo.description);
    setMeta('og:title', seo.title, true);
    setMeta('og:description', seo.description, true);
    setMeta('og:url', canonical, true);
    setMeta('twitter:title', seo.title);
    setMeta('twitter:description', seo.description);
    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonical;
  }, [route]);

  const sharedExam = useMemo(() => {
    if (!sharedExamId) return null;
    return exams.find((e) => e.id === sharedExamId) || null;
  }, [exams, sharedExamId]);

  return (
    <div className="min-h-screen flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[90] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[var(--pri)] focus:text-[var(--pri-fg)] focus:text-xs focus:font-bold focus:shadow-lg"
      >
        {language === 'bn' ? 'মূল বিষয়বস্তুতে যান' : 'Skip to main content'}
      </a>

      <Navbar />

      <main id="main-content" className="flex-1 mx-auto w-full max-w-6xl px-3 sm:px-6 py-4 sm:py-8 min-w-0">
        <Suspense fallback={<PageFallback />}>
          {route === '/' && <HomePage />}
          {route === '/calendar' && <CalendarPage />}
          {route === '/notices' && <NoticesPage />}
          {route === '/tools' && <ToolsPage />}
          {(route === '/about' ||
            route === '/contact' ||
            route === '/disclaimer' ||
            route === '/privacy') && <StaticPages />}
        </Suspense>
      </main>

      <Footer />
      <PWAInstallBanner />

      {(updateNoticeOpen || swUpdateReady) && (
        <Suspense fallback={null}>
          <UpdateNoticeModal />
        </Suspense>
      )}
      {tourOpen && (
        <Suspense fallback={null}>
          <WebsiteTour />
        </Suspense>
      )}
      {sharedExam && (
        <Suspense fallback={null}>
          <UniversityDetailModal exam={sharedExam} onClose={() => setSharedExamId(null)} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
