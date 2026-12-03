import { ExternalLink } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function Footer() {
  const { navigate, startTour, openUpdateNotice, language, t } = useApp();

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
    <footer className="border-t border-[var(--border)] bg-[var(--surface)]/80 theme-surface mt-14">
      <div className="mx-auto max-w-6xl px-3.5 sm:px-6 py-8 sm:py-10">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
          {/* Column 1: Universal Dark Logo Brand & Maintainer */}
          <div className="md:col-span-6 min-w-0 space-y-4">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl overflow-hidden border border-[var(--pri)]/40 shadow-sm">
                <img src="/icon-192.png?v=4" alt="Admission Tracker" className="h-full w-full object-cover" />
              </span>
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
              <li>
                <button
                  type="button"
                  onClick={startTour}
                  className="text-sm font-medium text-[var(--pri)] hover:underline cursor-pointer"
                >
                  {language === 'bn' ? 'ওয়েবসাইট টিউটোরিয়াল' : 'Website Tutorial'}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={openUpdateNotice}
                  className="text-sm font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  {language === 'bn' ? 'নতুন আপডেট (v2)' : "What's New (v2 Update)"}
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
