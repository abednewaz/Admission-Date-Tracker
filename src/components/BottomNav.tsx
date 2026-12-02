import { Bell, CalendarDays, GraduationCap, Wrench } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function BottomNav() {
  const { route, navigate, marked, t } = useApp();

  const tabs: { path: AppRoute; label: string; icon: typeof GraduationCap; badge?: number }[] = [
    { path: '/', label: t.navExams, icon: GraduationCap },
    { path: '/calendar', label: t.navCalendar, icon: CalendarDays, badge: marked.length > 0 ? marked.length : undefined },
    { path: '/notices', label: t.navNotices, icon: Bell },
    { path: '/tools', label: t.navTools, icon: Wrench },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-xl pb-safe theme-surface"
    >
      <div className="grid grid-cols-4 h-14 max-w-lg mx-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = route === tab.path;
          return (
            <button
              key={tab.path}
              type="button"
              onClick={() => navigate(tab.path)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors cursor-pointer min-h-[44px] ${
                active ? 'text-[var(--pri)]' : 'text-[var(--muted)]'
              }`}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="h-5 w-5" />
                {tab.badge !== undefined && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--pri)] text-[var(--pri-fg)] text-[10px] font-mono font-bold flex items-center justify-center leading-none">
                    {tab.badge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-[72px]">{tab.label}</span>
              {active && (
                <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-[var(--pri)]" />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
