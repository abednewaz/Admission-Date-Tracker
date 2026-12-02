import { Mail } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function StaticPages() {
  const { route, navigate, t } = useApp();

  const pageNav: { path: AppRoute; label: string }[] = [
    { path: '/about', label: t.footerAbout },
    { path: '/privacy', label: t.footerPrivacy },
    { path: '/disclaimer', label: t.footerDisclaimer },
    { path: '/contact', label: t.footerContact },
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Sub-navigation across info pages */}
      <nav aria-label="Information pages" className="flex flex-wrap items-center gap-2">
        {pageNav.map((item) => {
          const active = route === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              aria-current={active ? 'page' : undefined}
              className={`h-9 px-3.5 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <article className="theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 shadow-[var(--shadow-card)] space-y-5 leading-relaxed">
        {route === '/about' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">
              About Admission Tracker
            </h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              Admission Tracker is built for students preparing for undergraduate admission in
              Bangladesh. It brings exam dates, application deadlines, requirements, notices, and
              student utilities together in one fast interface.
            </p>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Search universities and dates</h2>
              <p className="text-sm text-[var(--muted)]">
                Search by university name, short code, unit, or date such as “DU”, “BUET”, “GST”,
                or “16 Jan”. Filter by status, public/private type, or study track.
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Check admission requirements</h2>
              <p className="text-sm text-[var(--muted)]">
                Expand any university card to check eligibility by academic group. Whenever a rule
                has not been officially verified, Admission Tracker links directly to the university’s
                official portal rather than guessing.
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Calendar &amp; Notifications</h2>
              <p className="text-sm text-[var(--muted)]">
                Bookmark target universities to see their highlighted exam dates on My Calendar and
                receive reminders 7 days, 2 days, 24 hours, and 1 hour before exams.
              </p>
            </section>
          </>
        )}

        {route === '/privacy' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">Privacy Policy</h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              Admission Tracker is designed to provide university admission information without
              requiring you to create an account.
            </p>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Information we collect</h2>
              <p className="text-sm text-[var(--muted)]">
                The site does not ask you to submit your name, phone number, password, or personal
                academic profile to browse admission schedules. Board Result lookup inputs are sent
                only to retrieve your official marksheet on demand and are not stored.
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Local browser storage</h2>
              <p className="text-sm text-[var(--muted)]">
                Preferences such as bookmarked universities, colour theme, dark/light mode, and
                language are stored locally in your browser so your setup persists between visits.
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Notifications &amp; External links</h2>
              <p className="text-sm text-[var(--muted)]">
                Push notification subscriptions store only your browser push endpoint and marked
                universities. You can revoke permission anytime in your browser settings. External
                university sites follow their own privacy policies.
              </p>
            </section>
          </>
        )}

        {route === '/disclaimer' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">Disclaimer</h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              Admission Tracker is an independent student information service. It is not a
              university or admission authority and is not affiliated with any institution unless
              explicitly stated.
            </p>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Information accuracy</h2>
              <p className="text-sm text-[var(--muted)]">
                We track official university portals and circulars to publish schedules and notices.
                Dates and eligibility requirements can change at short notice, and automated checks
                can have technical limitations.
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">Always verify critical details</h2>
              <p className="text-sm text-[var(--muted)]">
                Before paying an application fee, submitting an application, or travelling to an
                exam centre, always confirm the latest official circular from the relevant university
                or admission authority.
              </p>
            </section>
          </>
        )}

        {route === '/contact' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">Contact</h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              Found an incorrect admission date, missing unit, or an official circular that should
              be updated? Send the university name, unit, and official source link so it can be
              verified promptly.
            </p>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                  Report an issue
                </div>
                <div className="text-sm font-bold text-[var(--text)] mt-0.5">
                  the.abednewaz@gmail.com
                </div>
              </div>
              <a
                href="mailto:the.abednewaz@gmail.com?subject=Admission%20Tracker%20%E2%80%93%20Report%20an%20Issue"
                className="h-11 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity shrink-0"
              >
                <Mail className="h-4 w-4" />
                <span>Send Email</span>
              </a>
            </div>
          </>
        )}
      </article>
    </div>
  );
}
