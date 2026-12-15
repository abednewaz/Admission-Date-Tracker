import { useMemo, useState } from 'react';
import { Bell, ChevronDown, ExternalLink, Search, Sparkles, X } from 'lucide-react';
import { MonitoringStatusSection } from '../components/MonitoringStatusSection';
import { safeHttpUrl, useApp } from '../context/AppContext';
import { formatExamDate } from '../lib/admission';

export function NoticesPage() {
  const { notices, language, t } = useApp();
  const [search, setSearch] = useState('');
  const [importantOnly, setImportantOnly] = useState(false);
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const isBn = language === 'bn';

  const filteredNotices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notices
      .filter((n) => {
        if (importantOnly && !n.important && !n.notify) return false;
        if (!q) return true;
        return `${n.university || ''} ${n.title || ''} ${n.summary || ''} ${n.date || ''}`
          .toLowerCase()
          .includes(q);
      })
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [notices, search, importantOnly]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text)]">
          {t.noticesHeading}
        </h1>
        <p className="text-sm text-[var(--muted)] mt-1">{t.noticesSub}</p>
      </div>

      {/* Search & Filter */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:p-4 shadow-[var(--shadow-card)] flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--muted)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.noticesSearchPlaceholder}
            aria-label={t.noticesSearchPlaceholder}
            className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-9 text-sm text-[var(--text)] placeholder:text-[var(--muted)] transition-colors focus:outline-none focus:border-[var(--pri)]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label={t.clearSearch}
              className="btn-press absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setImportantOnly((v) => !v)}
          aria-pressed={importantOnly}
          className={`btn-press h-11 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shrink-0 ${
            importantOnly
              ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
              : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--pri)]'
          }`}
        >
          <Sparkles className="h-4 w-4" />
          <span>{t.importantOnly}</span>
        </button>
      </div>

      {/* Notices Feed */}
      {filteredNotices.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-10 text-center text-sm font-semibold text-[var(--muted)] animate-settle">
          {t.noNoticesFound}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredNotices.map((notice, idx) => {
            const expanded = openIndex === idx;
            const sourceHref = safeHttpUrl(notice.url || notice.sourceUrl || notice.noticeBoardUrl);
            const isPriority = Boolean(notice.important || notice.notify);

            return (
              <article
                key={`${notice.university}-${notice.date}-${idx}`}
                className="interactive-card rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xs overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(expanded ? null : idx)}
                  aria-expanded={expanded}
                  className="w-full text-left p-4 sm:p-5 flex items-start justify-between gap-4 cursor-pointer hover:bg-[var(--surface-2)]/35 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-[var(--pri)]">{notice.university}</span>
                      <span className="font-mono text-[var(--muted)] tabular-nums">
                        · {notice.date ? formatExamDate(notice.date) : 'Date not provided'}
                      </span>
                      {isPriority && (
                        <span className="inline-flex items-center gap-1 font-bold text-[var(--accent)]">
                          · <Bell className="h-3 w-3" /> {isBn ? 'গুরুত্বপূর্ণ' : 'Important'}
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm sm:text-base font-extrabold text-[var(--text)] leading-snug">
                      {notice.title}
                    </h2>
                  </div>

                  <span
                    className={`h-8 w-8 shrink-0 flex items-center justify-center rounded-lg bg-[var(--surface-2)] text-[var(--muted)] transition-transform duration-200 ${
                      expanded ? 'rotate-180 text-[var(--pri)]' : ''
                    }`}
                  >
                    <ChevronDown className="h-4 w-4" />
                  </span>
                </button>

                <div className="expand-panel" data-open={expanded ? 'true' : 'false'}>
                  <div>
                    <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-[var(--border)] space-y-3">
                      {notice.summary && (
                        <p className="text-sm text-[var(--muted)] leading-relaxed">{notice.summary}</p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[var(--muted)]">
                          {notice.source || (isBn ? 'অফিশিয়াল বিজ্ঞপ্তি' : 'Official Circular')}
                        </span>
                        {sourceHref && (
                          <a
                            href={sourceHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-press h-9 px-3.5 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] font-bold inline-flex items-center gap-1.5 hover:bg-[var(--pri)] hover:text-[var(--pri-fg)]"
                          >
                            <span>{t.openSource}</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <MonitoringStatusSection />
    </div>
  );
}
