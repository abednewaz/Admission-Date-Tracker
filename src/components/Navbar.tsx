import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  Download,
  HelpCircle,
  Menu,
  Moon,
  Palette,
  Sun,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute, ColorTheme } from '../types';

const THEME_SWATCHES: { id: ColorTheme; swatches: [string, string] }[] = [
  { id: 'ocean', swatches: ['oklch(0.68 0.20 248)', 'oklch(0.76 0.15 204)'] },
  { id: 'sunset', swatches: ['oklch(0.68 0.22 26)', 'oklch(0.78 0.17 66)'] },
  { id: 'emerald', swatches: ['oklch(0.70 0.17 160)', 'oklch(0.74 0.14 196)'] },
];

export function Navbar() {
  const {
    route,
    navigate,
    appearance,
    toggleAppearance,
    colorTheme,
    setColorTheme,
    language,
    toggleLanguage,
    marked,
    startTour,
    push,
    pwa,
    t,
  } = useApp();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPaletteOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, []);

  const navItems: { path: AppRoute; label: string; count?: number; lgOnly?: boolean }[] = [
    { path: '/', label: t.navExams },
    { path: '/calendar', label: t.navCalendar, count: marked.length > 0 ? marked.length : undefined },
    { path: '/notices', label: t.navNotices },
    { path: '/tools', label: t.navTools },
    { path: '/about', label: t.footerAbout, lgOnly: true },
  ];

  const notifGranted = push.permission === 'granted';

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl theme-surface">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:px-6">
        {/* Left: Universal Dark-Mode Brand Logo */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setMobileMenuOpen(false);
            navigate('/');
          }}
          className="flex items-center gap-2 sm:gap-2.5 text-left whitespace-nowrap shrink-0 group focus:outline-none min-w-0"
        >
          <span className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl overflow-hidden border border-[var(--pri)]/40 shadow-sm group-hover:border-[var(--pri)] transition-colors">
            <img
              src="/icon-192.png?v=4"
              alt="Admission Tracker"
              className="h-full w-full object-cover"
            />
          </span>
          <span className="flex flex-col leading-none truncate">
            <span className="text-xs sm:text-base font-extrabold tracking-tight text-[var(--text)] truncate">
              {t.brand}
            </span>
            <span className="hidden sm:block text-[11px] font-medium text-[var(--muted)] mt-0.5">
              admissiontracker.site
            </span>
          </span>
        </a>

        {/* Center: Primary Website Menu (Desktop) */}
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
                className={`${item.lgOnly ? 'hidden lg:flex' : 'flex'} relative px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 items-center gap-1.5 ${
                  active
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-[var(--pri)] text-[var(--pri-fg)] leading-none">
                    {item.count}
                  </span>
                )}
              </a>
            );
          })}
        </nav>

        {/* Right: Notifications, Tutorial, Language, Light/Dark, Colour Theme Picker & Mobile Menu */}
        <div
          data-tour="controls"
          className="flex items-center gap-1 sm:gap-2 whitespace-nowrap shrink-0"
        >
          {/* Notification Bell Button — shown only until notifications are enabled */}
          {!notifGranted && (
          <button
            type="button"
            disabled={push.busy}
            onClick={() => void push.triggerEnable()}
            aria-label={notifGranted ? t.notifEnabled : t.enableNotif}
            title={notifGranted ? t.notifEnabled : t.enableNotif}
            className={`relative h-9 w-9 flex items-center justify-center rounded-xl border transition-colors cursor-pointer disabled:opacity-60 ${
              notifGranted
                ? 'border-[var(--good)]/50 bg-[var(--good-soft)] text-[var(--good)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)]'
            }`}
          >
            {notifGranted ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            {!notifGranted && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[var(--pri)]"
              />
            )}

          )}

          </button>

          <button
            type="button"
            onClick={startTour}
            aria-label={language === 'bn' ? 'টিউটোরিয়াল দেখুন' : 'Site tutorial'}
            title={language === 'bn' ? 'টিউটোরিয়াল' : 'Site tutorial'}
            className="hidden sm:flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--pri)] hover:border-[var(--pri)] transition-colors cursor-pointer"
          >
            <HelpCircle className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label="Switch language"
            className="h-9 min-w-[40px] sm:min-w-[44px] px-2 sm:px-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] transition-colors cursor-pointer"
          >
            {language === 'en' ? 'বাংলা' : 'EN'}
          </button>

          <button
            type="button"
            onClick={toggleAppearance}
            aria-label={appearance === 'dark' ? t.lightMode : t.darkMode}
            title={appearance === 'dark' ? t.lightMode : t.darkMode}
            className="h-9 w-9 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)] transition-colors cursor-pointer"
          >
            {appearance === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <div className="relative" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setPaletteOpen((v) => !v)}
              aria-label={t.themeLabel}
              aria-expanded={paletteOpen}
              title={t.themeLabel}
              className="h-9 w-9 sm:w-auto sm:px-3 flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--pri)] transition-colors cursor-pointer"
            >
              <Palette className="h-4 w-4 text-[var(--pri)]" />
              <span className="hidden lg:inline text-xs font-semibold">{t.themes[colorTheme]}</span>
            </button>

            {paletteOpen && (
              <div
                role="menu"
                aria-label={t.themeLabel}
                className="animate-modal absolute right-0 mt-2 w-48 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-xl z-50"
              >
                <div className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
                  {t.themeLabel}
                </div>
                {THEME_SWATCHES.map((item) => {
                  const selected = colorTheme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        setColorTheme(item.id);
                        setPaletteOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                          : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="flex -space-x-1">
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ background: item.swatches[0] }}
                          />
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ background: item.swatches[1] }}
                          />
                        </span>
                        <span>{t.themes[item.id]}</span>
                      </span>
                      {selected && <Check className="h-4 w-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Mobile Responsive Website Menu Button */}
          <button
            type="button"
            data-tour="mobile-menu"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle website menu"
            aria-expanded={mobileMenuOpen}
            className="md:hidden h-9 w-9 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] cursor-pointer"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Website Slide-down Navigation Menu */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile website navigation"
          className="md:hidden border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 space-y-1 animate-settle"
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
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold ${
                  active
                    ? 'bg-[var(--pri-soft)] text-[var(--pri)]'
                    : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-[var(--pri)] text-[var(--pri-fg)]">
                    {item.count}
                  </span>
                )}
              </a>
            );
          })}

          <div className="pt-2 mt-2 border-t border-[var(--border)] space-y-1">
            {!notifGranted && (
            <button
              type="button"
              disabled={push.busy}
              onClick={() => {
                setMobileMenuOpen(false);
                void push.triggerEnable();
              }}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                {notifGranted ? (
                  <BellRing className="h-4 w-4 text-[var(--good)]" />
                ) : (
                  <Bell className="h-4 w-4 text-[var(--pri)]" />
                )}
                <span>{notifGranted ? t.notifEnabled : t.enableNotif}</span>
              </span>

            )}

            </button>

            {!pwa.isInstalled && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void pwa.install();
                }}
                className="w-full flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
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
              className="w-full flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[var(--pri)] hover:bg-[var(--pri-soft)] cursor-pointer"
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
