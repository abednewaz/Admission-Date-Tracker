import { ExternalLink } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function Footer() {
  const { navigate, t } = useApp();

  const links: { path: AppRoute; label: string }[] = [
    { path: '/about', label: t.footerAbout },
    { path: '/privacy', label: t.footerPrivacy },
    { path: '/disclaimer', label: t.footerDisclaimer },
    { path: '/contact', label: t.footerContact },
  ];

  return (
    <footer className="border-t border-[var(--border)] bg-[var(--surface)]/70 theme-surface mt-12 pb-20 md:pb-8">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          {/* Builder Credit */}
          <div className="flex items-center gap-3.5">
            <img
              src="/Abed_Newaz_Profile.png"
              alt="Abed Newaz"
              className="h-11 w-11 rounded-full object-cover border border-[var(--border)] shrink-0"
            />
            <div>
              <p className="text-sm font-bold text-[var(--text)]">{t.copyright}</p>
              <a
                href="https://www.linkedin.com/in/abed-newaz-4784a5369/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--pri)] hover:underline mt-0.5"
              >
                <span>LinkedIn · Abed Newaz</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          {/* Legal & Info Routes */}
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {links.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                className="text-sm font-semibold text-[var(--muted)] hover:text-[var(--pri)] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <p className="mt-5 pt-4 border-t border-[var(--border)] text-xs text-[var(--muted)] leading-relaxed">
          {t.footerVerifyNote}
        </p>
      </div>
    </footer>
  );
}
