import { useMemo } from 'react';
import { BottomNav } from './components/BottomNav';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { UniversityDetailModal } from './components/UniversityDetailModal';
import { AppProvider, useApp } from './context/AppContext';
import { CalendarPage } from './pages/CalendarPage';
import { HomePage } from './pages/HomePage';
import { NoticesPage } from './pages/NoticesPage';
import { StaticPages } from './pages/StaticPages';
import { ToolsPage } from './pages/ToolsPage';

function AppShell() {
  const { route, exams, sharedExamId, setSharedExamId } = useApp();

  const sharedExam = useMemo(() => {
    if (!sharedExamId) return null;
    return exams.find((e) => e.id === sharedExamId) || null;
  }, [exams, sharedExamId]);

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-6 sm:py-8">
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
      <BottomNav />

      {/* Shared university deep-link modal (?share=examId) */}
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
