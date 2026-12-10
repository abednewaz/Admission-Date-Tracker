import { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  Download,
  HelpCircle,
  Menu,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function Navbar() {
  const {
    route,
    navigate,
    appearance,
    toggleAppearance,
    language,
    toggleLanguage,
    marked,
    startTour,
    push,
    pwa,
    t,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('keydown', onEsc);
    };
  }, [mobileMenuOpen]);

  const navItems: { path: AppRoute; label: string; count?: number; lgOnly?: boolean }[] = [
    { path: '/', label: t.navExams },
    { path: '/calendar', label: t.navCalendar, count: marked.length > 0 ? marked.length : undefined },
    { path: '/notices', label: t.navNotices },
    { path: '/tools', label: t.navTools },
    { path: '/about', label: t.footerAbout, lgOnly: true },
  ];

  const notifGranted = push.subscribed;

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]/85 backdrop-blur-xl theme-surface">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:px-6">
        {/* Left: Refined Logo + Brand Name */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setMobileMenuOpen(false);
            navigate('/');
          }}
          className="flex flex-1 md:flex-initial items-center gap-2 min-[380px]:gap-2.5 text-left group focus-visible:outline-2 focus-visible:outline-[var(--pri)] rounded-xl min-w-0"
        >
          <div className="h-8 w-8 min-[380px]:h-10 min-[380px]:w-10 shrink-0 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
            <img src="/icon-192.png?v=8" alt="" className="h-full w-full object-cover" />
          </div>
          <div className="leading-tight min-w-0">
            <div className="text-xs min-[380px]:text-sm sm:text-base font-extrabold tracking-tight text-[var(--text)] group-hover:text-[var(--pri)] transition-colors truncate">
              {t.brand}
            </div>
            <div className="hidden sm:block text-[11px] font-medium text-[var(--muted)]">
              {language === 'bn' ? 'বাংলাদেশ ভর্তি সময়সূচি' : 'Bangladesh Admission Guide'}
            </div>
          </div>
        </a>

        {/* Center: Primary Navigation Links (visible on tablet/desktop without overflow) */}
        <nav
          data-tour="nav"
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          {navItems.map((item) => {
            const active = route === item.path;
            return (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.path);
                }}
                aria-current={active ? 'page' : undefined}
                className={`${item.lgOnly ? 'hidden lg:flex' : 'flex'} btn-press px-2.5 lg:px-3.5 py-2 rounded-xl text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 items-center gap-1.5 ${
                  active
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-[var(--pri)] text-[var(--pri-fg)] leading-none tabular-nums">
                    {item.count}
                  </span>
                )}
              </a>
            );
          })}
        </nav>

        {/* Right: Quick Controls */}
        <div
          data-tour="controls"
          className="flex items-center gap-1.5 lg:gap-2 whitespace-nowrap shrink-0"
        >
          <button
            type="button"
            disabled={push.busy}
            onClick={() => void push.triggerEnable()}
            aria-label={notifGranted ? t.notifEnabled : t.enableNotif}
            title={notifGranted ? t.notifEnabled : t.enableNotif}
            className={`btn-press relative h-9 w-9 flex items-center justify-center rounded-xl border cursor-pointer disabled:opacity-60 ${
              notifGranted
                ? 'border-[var(--good)]/55 bg-[var(--good-soft)] text-[var(--good)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)]'
            }`}
          >
            {notifGranted ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={startTour}
            aria-label={language === 'bn' ? 'টিউটোরিয়াল দেখুন' : 'Site tutorial'}
            title={language === 'bn' ? 'টিউটোরিয়াল' : 'Site tutorial'}
            className="btn-press hidden sm:flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--pri)] hover:border-[var(--pri)] cursor-pointer"
          >
            <HelpCircle className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label="Switch language"
            className="btn-press h-9 min-w-[40px] sm:min-w-[46px] px-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] cursor-pointer"
          >
            {language === 'en' ? 'বাংলা' : 'EN'}
          </button>

          <button
            type="button"
            onClick={toggleAppearance}
            aria-label={appearance === 'dark' ? t.lightMode : t.darkMode}
            title={appearance === 'dark' ? t.lightMode : t.darkMode}
            className="btn-press h-9 w-9 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] cursor-pointer"
          >
            {appearance === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            data-tour="mobile-menu"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={language === 'bn' ? 'মেনু খুলুন বা বন্ধ করুন' : 'Toggle website menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-menu"
            className="btn-press md:hidden h-9 w-9 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)] cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label={language === 'bn' ? 'মোবাইল নেভিগেশন' : 'Mobile website navigation'}
          className="md:hidden max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-[var(--border)] bg-[var(--surface)] px-3.5 py-3.5 space-y-1 animate-settle"
        >
          {[
            { path: '/' as AppRoute, label: t.navExams },
            {
              path: '/calendar' as AppRoute,
              label: t.navCalendar,
              count: marked.length > 0 ? marked.length : undefined,
            },
            { path: '/notices' as AppRoute, label: t.navNotices },
            { path: '/tools' as AppRoute, label: t.navTools },
            { path: '/about' as AppRoute, label: t.footerAbout },
            { path: '/contact' as AppRoute, label: t.footerContact },
          ].map((item) => {
            const active = route === item.path;
            return (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  setMobileMenuOpen(false);
                  navigate(item.path);
                }}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-[var(--pri)] text-[var(--pri-fg)] tabular-nums">
                    {item.count}
                  </span>
                )}
              </a>
            );
          })}

          <div className="pt-2.5 mt-2 border-t border-[var(--border)] space-y-1">
            <button
              type="button"
              disabled={push.busy}
              onClick={() => {
                setMobileMenuOpen(false);
                void push.triggerEnable();
              }}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                {notifGranted ? (
                  <BellRing className="h-4 w-4 text-[var(--good)]" />
                ) : (
                  <Bell className="h-4 w-4 text-[var(--pri)]" />
                )}
                <span>{notifGranted ? t.notifEnabled : t.enableNotif}</span>
              </span>
            </button>

            {!pwa.isInstalled && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void pwa.install();
                }}
                className="w-full flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>{t.installAction}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                startTour();
              }}
              className="w-full flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[var(--pri)] hover:bg-[var(--pri-soft)] transition-colors cursor-pointer"
            >
              <HelpCircle className="h-4 w-4" />
              <span>{language === 'bn' ? 'ওয়েবসাইট টিউটোরিয়াল' : 'Interactive Website Tutorial'}</span>
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
