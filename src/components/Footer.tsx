import { ExternalLink } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function Footer() {
  const { navigate, appearance, t } = useApp();

  const exploreLinks: { path: AppRoute; label: string }[] = [
    { path: '/', label: t.navExams },
    { path: '/calendar', label: t.navCalendar },
    { path: '/notices', label: t.navNotices },
    { path: '/tools', label: t.navTools },
  ];

  const infoLinks: { path: AppRoute; label: string }[] = [
    { path: '/about', label: t.footerAbout },
    { path: '/privacy', label: t.footerPrivacy },
    { path: '/disclaimer', label: t.footerDisclaimer },
    { path: '/contact', label: t.footerContact },
  ];

  return (
    <footer className="border-t border-[var(--border)] bg-[var(--surface)]/80 theme-surface mt-14 pb-20 md:pb-10">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          {/* Column 1: Brand & Maintainer */}
          <div className="md:col-span-6 space-y-4">
            <div className="flex items-center gap-3">
              <img
                src={appearance === 'dark' ? '/icon.svg' : '/icon-light.svg'}
                alt="Admission Tracker"
                className="h-8 w-8 object-contain"
              />
              <div>
                <div className="text-base font-extrabold text-[var(--text)]">{t.brand}</div>
                <div className="text-xs text-[var(--muted)]">admissiontracker.site</div>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-[var(--muted)] max-w-md leading-relaxed">
              {t.footerVerifyNote}
            </p>

            <div className="flex items-center gap-3 pt-1">
              <img
                src="/Abed_Newaz_Profile.png"
                alt="Abed Newaz"
                className="h-10 w-10 rounded-full object-cover border border-[var(--border)] shrink-0"
              />
              <div>
                <p className="text-xs sm:text-sm font-bold text-[var(--text)]">{t.copyright}</p>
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
          </div>

          {/* Column 2: Explore */}
          <div className="md:col-span-3 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              Explore
            </h3>
            <ul className="space-y-2">
              {exploreLinks.map((item) => (
                <li key={item.path}>
                  <a
                    href={item.path}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(item.path);
                    }}
                    className="text-sm font-medium text-[var(--muted)] hover:text-[var(--pri)] transition-colors"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 3: Information */}
          <div className="md:col-span-3 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              Information
            </h3>
            <ul className="space-y-2">
              {infoLinks.map((item) => (
                <li key={item.path}>
                  <a
                    href={item.path}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(item.path);
                    }}
                    className="text-sm font-medium text-[var(--muted)] hover:text-[var(--pri)] transition-colors"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
