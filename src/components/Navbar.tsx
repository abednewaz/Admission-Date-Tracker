import { useEffect, useRef, useState } from 'react';
import { Check, Moon, Palette, Sun } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute, ColorTheme } from '../types';

const THEME_SWATCHES: { id: ColorTheme; swatches: [string, string] }[] = [
  { id: 'aurora', swatches: ['oklch(0.68 0.22 288)', 'oklch(0.75 0.15 202)'] },
  { id: 'sunset', swatches: ['oklch(0.68 0.22 26)', 'oklch(0.78 0.17 66)'] },
  { id: 'emerald', swatches: ['oklch(0.70 0.17 160)', 'oklch(0.74 0.14 196)'] },
  { id: 'ocean', swatches: ['oklch(0.68 0.20 248)', 'oklch(0.76 0.15 204)'] },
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
    t,
  } = useApp();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPaletteOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPaletteOpen(false);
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

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl theme-surface">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Left: Website Brand */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group focus:outline-none"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xs group-hover:border-[var(--pri)] transition-colors">
            <img
              src={appearance === 'dark' ? '/icon.svg' : '/icon-light.svg'}
              alt="Admission Tracker"
              className="h-6 w-6 object-contain"
            />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-sm sm:text-base font-extrabold tracking-tight text-[var(--text)]">
              {t.brand}
            </span>
            <span className="hidden sm:block text-[11px] font-medium text-[var(--muted)] mt-0.5">
              admissiontracker.site
            </span>
          </span>
        </a>

        {/* Center: Primary Website Menu (Desktop) */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 whitespace-nowrap shrink-0">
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

        {/* Right: Language, Light/Dark, Colour Theme Picker */}
        <div className="flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0">
          <button
            type="button"
            onClick={toggleLanguage}
            aria-label="Switch language"
            className="h-9 min-w-[44px] px-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] transition-colors cursor-pointer"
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
        </div>
      </div>
    </header>
  );
}
