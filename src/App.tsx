import { useEffect, useMemo } from 'react';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { UniversityDetailModal } from './components/UniversityDetailModal';
import { UpdateNoticeModal } from './components/UpdateNoticeModal';
import { WebsiteTour } from './components/WebsiteTour';
import { AppProvider, useApp } from './context/AppContext';
import { CalendarPage } from './pages/CalendarPage';
import { HomePage } from './pages/HomePage';
import { NoticesPage } from './pages/NoticesPage';
import { StaticPages } from './pages/StaticPages';
import { ToolsPage } from './pages/ToolsPage';

const PAGE_SEO: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'Bangladesh University Admission Tracker 2026–27 | Exam Dates & Notices',
    description: 'Track 2026–27 Bangladesh undergraduate admission dates, application deadlines, exam schedules, eligibility requirements and official university notices.',
  },
  '/calendar': {
    title: 'University Admission Calendar 2026–27 | Admission Tracker',
    description: 'View your bookmarked Bangladesh university admission tests on a calendar, with exam dates and countdowns.',
  },
  '/notices': {
    title: 'Latest University Admission Notices 2026–27 | Admission Tracker',
    description: 'Browse Bangladesh undergraduate admission circulars, schedule changes and official university notices for 2026–27.',
  },
  '/tools': {
    title: 'Student Admission Tools | Board Result & Eligibility | Admission Tracker',
    description: 'Use student tools for SSC and HSC result lookup, PCM marks-based ranking estimates and university admission requirements.',
  },
  '/about': {
    title: 'About Admission Tracker | Bangladesh University Admissions',
    description: 'Learn how Admission Tracker organizes Bangladesh university admission schedules, eligibility information and notices.',
  },
  '/contact': {
    title: 'Contact Admission Tracker',
    description: 'Contact the Admission Tracker team about admission information, corrections and website support.',
  },
  '/privacy': {
    title: 'Privacy Policy | Admission Tracker',
    description: 'Read the Admission Tracker privacy policy and learn how browser preferences and push notification subscriptions are handled.',
  },
  '/disclaimer': {
    title: 'Disclaimer | Admission Tracker',
    description: 'Read important accuracy, verification and independence information about Admission Tracker.',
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

function AppShell() {
  const { route, exams, sharedExamId, setSharedExamId } = useApp();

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
      <Navbar />

      <main className="flex-1 mx-auto w-full max-w-6xl px-3.5 sm:px-6 py-5 sm:py-8">
        {route === '/' && <HomePage />}
        {route === '/calendar' && <CalendarPage />}
        {route === '/notices' && <NoticesPage />}
        {route === '/tools' && <ToolsPage />}
        {(route === '/about' ||
          route === '/contact' ||
          route === '/disclaimer' ||
          route === '/privacy') && <StaticPages />}
      </main>

      <Footer />
      <PWAInstallBanner />
      <UpdateNoticeModal />
      <WebsiteTour />

      <UniversityDetailModal exam={sharedExam} onClose={() => setSharedExamId(null)} />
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
