import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function Footer() {
  const { navigate, startTour, openUpdateNotice, language, t } = useApp();

  const links: { path: AppRoute; label: string }[] = [
    { path: '/about', label: t.footerAbout },
    { path: '/privacy', label: t.footerPrivacy },
    { path: '/disclaimer', label: t.footerDisclaimer },
    { path: '/contact', label: t.footerContact },
  ];

  return (
    <footer className="border-t border-[var(--border)] bg-[var(--surface)]/75 theme-surface">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface-2)] shrink-0 shadow-xs transition-transform duration-200 hover:scale-105">
              <img src="/icon-192.png?v=8" alt="" className="h-full w-full object-cover" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-extrabold text-[var(--text)]">{t.brand}</div>
              <p className="text-xs sm:text-sm text-[var(--muted)] mt-0.5 max-w-md">{t.footerVerifyNote}</p>
            </div>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold">
            {links.map((item) => (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.path);
                }}
                className="text-[var(--muted)] hover:text-[var(--text)] transition-colors"
              >
                {item.label}
              </a>
            ))}
            <button
              type="button"
              onClick={startTour}
              className="text-[var(--pri)] hover:text-[var(--accent)] transition-colors cursor-pointer"
            >
              {language === 'bn' ? 'টিউটোরিয়াল' : 'Website Tutorial'}
            </button>
            <button
              type="button"
              onClick={openUpdateNotice}
              className="text-[var(--accent)] hover:underline cursor-pointer"
            >
              {language === 'bn' ? 'নতুন আপডেট (v2)' : "What's New (v2 Update)"}
            </button>
          </nav>
        </div>

        <div className="pt-6 border-t border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs sm:text-sm font-semibold text-[var(--muted)]">{t.copyright}</div>

          <div className="text-xs font-mono text-[var(--muted)]">
            admissiontracker.site
          </div>
        </div>
      </div>
    </footer>
  );
}
