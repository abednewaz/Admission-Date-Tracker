import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  FileSearch,
  RefreshCw,
} from 'lucide-react';
import { safeHttpUrl, useApp } from '../context/AppContext';
import type { MonitoringStatusSummary } from '../types';

export function MonitoringStatusSection() {
  const { monitoringSummary, language, t } = useApp();
  const [liveStatus, setLiveStatus] = useState<MonitoringStatusSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [showRegistry, setShowRegistry] = useState(false);
  const isBn = language === 'bn';

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/monitoring-status', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as MonitoringStatusSummary;
          if (active && data && typeof data === 'object') {
            setLiveStatus(data);
          }
        }
      } catch {
        // Fallback smoothly to snapshot monitoringSummary from AppContext
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, []);

  const summary = liveStatus || monitoringSummary;

  const formattedLastScan = useMemo(() => {
    const raw = summary?.lastSuccessfulScanAt;
    if (!raw) {
      return isBn ? 'প্রথম দৈনিক স্ক্যানের অপেক্ষায়' : 'Pending first daily scan';
    }
    try {
      const dt = new Date(raw);
      if (Number.isNaN(dt.getTime())) return raw;
      return dt.toLocaleString(isBn ? 'bn-BD' : 'en-GB', {
        timeZone: 'Asia/Dhaka',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return raw;
    }
  }, [summary?.lastSuccessfulScanAt, isBn]);

  if (!summary) return null;

  const metrics = [
    { label: t.totalMonitored, value: summary.totalMonitoredUniversities },
    { label: t.scannedOk, value: summary.successfullyScannedUniversities },
    { label: t.failedScans, value: summary.failedScans },
    { label: t.newCirculars, value: summary.newlyDetectedCirculars },
    { label: t.autoPublished, value: summary.autoPublishedBoxes },
    { label: t.updatedCirculars, value: summary.updatedCirculars },
  ];

  const universities = summary.universities || [];

  return (
    <section
      aria-label={t.monitoringHeading}
      className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-[var(--text)] flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--pri)]" />
            <span>{t.monitoringHeading}</span>
          </h2>
          <p className="text-xs text-[var(--muted)]">{t.monitoringSub}</p>
        </div>

        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)]">
          {loading ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--pri)]" />
          ) : (
            <Clock className="h-3.5 w-3.5 text-[var(--pri)]" />
          )}
          <span>
            {t.lastScanTime}: <strong className="text-[var(--text)]">{formattedLastScan}</strong>
          </span>
        </div>
      </div>

      {/* 6 Numeric Metrics Grid + Last Scan + Recent Errors = Complete 8-metric Monitoring Visibility */}
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 flex flex-col justify-between"
          >
            <dt className="text-[11px] font-semibold text-[var(--muted)] leading-snug">{m.label}</dt>
            <dd className="mt-1 font-mono text-lg font-extrabold text-[var(--text)] tabular-nums">
              {m.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <FileSearch className="h-3.5 w-3.5 text-[var(--pri)]" />
          <span>
            {isBn
              ? `ভর্তি পরীক্ষাবিহীন বিশ্ববিদ্যালয় বাদ দেওয়া হয়েছে: ${summary.excludedNonTestUniversities}`
              : `Non-test universities excluded: ${summary.excludedNonTestUniversities}`}
          </span>
        </span>

        {universities.length > 0 && (
          <button
            type="button"
            onClick={() => setShowRegistry((v) => !v)}
            aria-expanded={showRegistry}
            className="btn-press inline-flex items-center gap-1 font-bold text-[var(--pri)] hover:underline cursor-pointer"
          >
            <span>
              {isBn
                ? `মনিটরকৃত তালিকা (${universities.length})`
                : `Monitored Registry (${universities.length})`}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showRegistry ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {/* Multi-Unit Completeness Alerts (e.g. missing regular units or IBA-JU) */}
      {(summary.incompleteMultiUnitUniversities?.length || 0) > 0 && (
        <div className="rounded-xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] p-3 space-y-1.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--warn)] flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5" />
            <span>
              {isBn
                ? 'বহু-ইউনিট সম্পূর্ণতা সতর্কতা'
                : 'Multi-Unit Completeness Check'}
            </span>
          </h3>
          <ul className="space-y-1 text-xs text-[var(--text)]">
            {summary.incompleteMultiUnitUniversities!.map((item) => (
              <li key={item.slug}>
                <strong className="text-[var(--warn)]">
                  {item.shortName} ({item.verifiedCount}/{item.expectedCount}):
                </strong>{' '}
                <span className="text-[var(--muted)]">
                  {isBn
                    ? `অপ্রকাশিত বা অনুপস্থিত: ${item.missingLabels.join(', ')}`
                    : `Missing canonical unit box(es): ${item.missingLabels.join(', ')}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recent Processing Errors */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/50 p-3 space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1.5">
          {summary.recentErrors.length > 0 ? (
            <AlertCircle className="h-3.5 w-3.5 text-[var(--warn)]" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--good)]" />
          )}
          <span>{t.recentErrorsHeading}</span>
        </h3>

        {summary.recentErrors.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            {isBn ? 'সাম্প্রতিক স্ক্যানে কোনো ত্রুটি পাওয়া যায়নি।' : 'No recent processing errors reported.'}
          </p>
        ) : (
          <ul className="space-y-1.5 text-xs">
            {summary.recentErrors.slice(0, 6).map((err, i) => (
              <li
                key={`${err.shortName}-${i}`}
                className="flex flex-wrap items-baseline justify-between gap-2 text-[var(--text)]"
              >
                <span>
                  <strong className="text-[var(--warn)]">{err.shortName || err.university}:</strong>{' '}
                  <span className="text-[var(--muted)]">{err.error}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Collapsible Monitored University Registry */}
      {showRegistry && universities.length > 0 && (
        <div className="max-h-72 overflow-y-auto rounded-xl border border-[var(--border)] divide-y divide-[var(--border)] bg-[var(--bg)]/40">
          {universities.map((u) => {
            const portalHref = safeHttpUrl(u.admissionPortalUrl);
            const isOk = u.lastStatus === 'ok' || u.lastStatus === 'discovered';
            const isFail = u.lastStatus === 'failed';
            const uc = u.unitCompleteness;
            return (
              <div key={u.slug} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-[var(--text)] truncate">
                    {u.name} <span className="text-[var(--muted)] font-normal">({u.institutionType})</span>
                    {uc && uc.expectedCount > 0 && (
                      <span
                        className={`ml-1.5 font-mono text-[11px] ${
                          uc.complete ? 'text-[var(--good)]' : 'text-[var(--warn)]'
                        }`}
                      >
                        · {uc.verifiedCount}/{uc.expectedCount} {isBn ? 'ইউনিট' : 'units'}
                      </span>
                    )}
                  </p>
                  {u.lastError && (
                    <p className="text-[11px] text-[var(--warn)] truncate">{u.lastError}</p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-bold ${
                      isOk
                        ? 'text-[var(--good)]'
                        : isFail
                          ? 'text-[var(--danger)]'
                          : 'text-[var(--muted)]'
                    }`}
                  >
                    {u.lastStatus}
                  </span>
                  {portalHref && (
                    <a
                      href={portalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${u.shortName} portal`}
                      className="text-[var(--pri)] hover:underline inline-flex items-center"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
