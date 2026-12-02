import { useEffect, useMemo, useState } from 'react';
import { Bell, ExternalLink, Search, Sparkles, X } from 'lucide-react';
import { safeHttpUrl, useApp } from '../context/AppContext';
import { formatExamDate } from '../lib/admission';
import type { NoticeRecord } from '../types';

export function NoticesPage() {
  const { notices, t } = useApp();
  const [search, setSearch] = useState('');
  const [importantOnly, setImportantOnly] = useState(false);
  const [activeNotice, setActiveNotice] = useState<NoticeRecord | null>(null);

  useEffect(() => {
    if (!activeNotice) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveNotice(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeNotice]);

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
      <div className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--muted)]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.noticesSearchPlaceholder}
            aria-label={t.noticesSearchPlaceholder}
            className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-9 text-sm text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label={t.clearSearch}
              className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setImportantOnly((v) => !v)}
          aria-pressed={importantOnly}
          className={`h-11 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 ${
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
        <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)]/50 p-10 text-center text-sm font-semibold text-[var(--muted)]">
          {t.noNoticesFound}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {filteredNotices.map((notice, idx) => {
            const isPriority = Boolean(notice.important || notice.notify);
            return (
              <article
                key={`${notice.university}-${notice.date}-${idx}`}
                className="theme-surface rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--pri)]/60 p-4 shadow-[var(--shadow-card)] flex flex-col justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => setActiveNotice(notice)}
                  className="text-left focus:outline-none group cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[var(--pri)] truncate">
                      {notice.university}
                      {isPriority ? ' · Important' : ''}
                    </span>
                    <span className="font-mono text-[var(--muted)] shrink-0">
                      {notice.date ? formatExamDate(notice.date) : 'Date not provided'}
                    </span>
                  </div>

                  <h2 className="mt-1.5 text-sm sm:text-base font-extrabold text-[var(--text)] group-hover:text-[var(--pri)] transition-colors leading-snug">
                    {notice.title}
                  </h2>

                  {notice.summary && (
                    <p className="mt-1.5 text-xs sm:text-sm text-[var(--muted)] line-clamp-3 leading-relaxed">
                      {notice.summary}
                    </p>
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-xs">
                  <span className="text-[var(--muted)] truncate">{notice.source || 'Official Notice'}</span>
                  <button
                    type="button"
                    onClick={() => setActiveNotice(notice)}
                    className="font-bold text-[var(--pri)] hover:underline cursor-pointer shrink-0"
                  >
                    Read details →
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Notice Detail Modal */}
      {activeNotice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="notice-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setActiveNotice(null)}
        >
          <div
            className="animate-modal w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--pri)]">
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span>{activeNotice.university}</span>
                  <span className="font-mono text-[var(--muted)]">
                    · {activeNotice.date ? formatExamDate(activeNotice.date) : 'Date not provided'}
                  </span>
                </div>
                <h2
                  id="notice-modal-title"
                  className="mt-1 text-lg sm:text-xl font-extrabold text-[var(--text)] leading-snug"
                >
                  {activeNotice.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setActiveNotice(null)}
                aria-label={t.close}
                className="h-10 w-10 shrink-0 flex items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text)] hover:text-[var(--pri)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {activeNotice.summary && (
              <p className="text-sm text-[var(--text)] leading-relaxed whitespace-pre-line">
                {activeNotice.summary}
              </p>
            )}

            <div className="rounded-2xl bg-[var(--bg)] border border-[var(--border)] p-3.5 text-xs text-[var(--muted)] space-y-1">
              {activeNotice.source && (
                <div>
                  <span className="font-bold text-[var(--text)]">Source: </span>
                  <span>{activeNotice.source}</span>
                </div>
              )}
              <div>{t.officialFinalNote}</div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {(safeHttpUrl(activeNotice.sourceUrl) || safeHttpUrl(activeNotice.url)) && (
                <a
                  href={safeHttpUrl(activeNotice.sourceUrl) || safeHttpUrl(activeNotice.url) || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold flex items-center gap-2 hover:opacity-90 transition-opacity"
                >
                  <span>{t.openSource}</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}
              {safeHttpUrl(activeNotice.noticeBoardUrl) && (
                <a
                  href={safeHttpUrl(activeNotice.noticeBoardUrl) || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] flex items-center gap-2"
                >
                  <span>Notice Board</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
