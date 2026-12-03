import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface TourStep {
  id: string;
  selectors: string[];
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'nav',
    selectors: ['[data-tour="nav"]', '[data-tour="mobile-menu"]'],
    titleEn: '1. Website Sections',
    titleBn: '১. ওয়েবসাইটের মূল বিভাগ',
    bodyEn:
      'Use the navigation menu to move between Exams, My Calendar (your bookmarked dates), the official Notices board, and Student Tools.',
    bodyBn:
      'মেনু থেকে পরীক্ষার তালিকা, আপনার সংরক্ষিত ক্যালেন্ডার, অফিশিয়াল নোটিশ বোর্ড এবং শিক্ষার্থী টুলসের মধ্যে সহজেই যাতায়াত করুন।',
  },
  {
    id: 'controls',
    selectors: ['[data-tour="controls"]'],
    titleEn: '2. Alerts, Language & Themes',
    titleBn: '২. নোটিফিকেশন, ভাষা ও থিম',
    bodyEn:
      'Tap the bell to turn on exam alerts, switch between English and বাংলা, toggle Dark or Light mode, pick Ocean/Sunset/Emerald themes, or reopen this tutorial anytime.',
    bodyBn:
      'পরীক্ষার অ্যালার্ট চালু করতে ঘণ্টি আইকনে চাপুন, ইংরেজি/বাংলা ও ডার্ক/লাইট পরিবর্তন করুন, রঙের থিম বেছে নিন অথবা যেকোনো সময় এই টিউটোরিয়াল দেখুন।',
  },
  {
    id: 'hero-timer',
    selectors: ['[data-tour="hero-timer"]'],
    titleEn: '3. Personal Marked-Only Countdown',
    titleBn: '৩. ব্যক্তিগত পরীক্ষার কাউন্টডাউন টাইমার',
    bodyEn:
      'The live countdown timer appears here only after you mark a university. Bookmark any target university below to track your nearest upcoming exam live.',
    bodyBn:
      'আপনি কোনো বিশ্ববিদ্যালয় মার্ক করলেই কেবল লাইভ কাউন্টডাউন টাইমার চালু হবে। নিচের তালিকা থেকে পছন্দের বিশ্ববিদ্যালয় বুকমার্ক করলে নিকটতম পরীক্ষার সময় এখানে দেখাবে।',
  },
  {
    id: 'search-bar',
    selectors: ['[data-tour="search-bar"]'],
    titleEn: '4. Highlighted University Search',
    titleBn: '৪. দ্রুত অনুসন্ধান বার',
    bodyEn:
      'Search instantly by university name, short code (DU, BUET, GST, RU), unit, or exam date (such as 16 Jan).',
    bodyBn:
      'যেকোনো বিশ্ববিদ্যালয়ের নাম, সংক্ষিপ্ত কোড (DU, BUET, GST, RU), ইউনিট বা তারিখ লিখে মুহূর্তেই খুঁজে বের করুন।',
  },
  {
    id: 'filters',
    selectors: ['[data-tour="filters"]'],
    titleEn: '5. Filters & View Modes',
    titleBn: '৫. ফিল্টার ও ভিউ অপশন',
    bodyEn:
      'Filter exams by Upcoming, All, or Finished, narrow by Public or Private university, choose an admission category, and switch between Grid and List layouts.',
    bodyBn:
      'আসন্ন, সব বা সমাপ্ত পরীক্ষা ফিল্টার করুন, পাবলিক বা প্রাইভেট বেছে নিন, ক্যাটাগরি নির্বাচন করুন এবং গ্রিড বা লিস্ট ভিউ পরিবর্তন করুন।',
  },
  {
    id: 'exam-card',
    selectors: ['[data-tour="exam-card"]'],
    titleEn: '6. Expand, Share & Bookmark',
    titleBn: '৬. বিস্তারিত তথ্য, শেয়ার ও বুকমার্ক',
    bodyEn:
      'Tap any university card to view full dates, time, venue, and eligibility rules. Use Share to send a direct link, or tap the bookmark icon to add it to your timer and calendar.',
    bodyBn:
      'যেকোনো কার্ডে ট্যাপ করলে তারিখ, সময়, কেন্দ্র ও যোগ্যতার নিয়ম দেখতে পাবেন। শেয়ার বাটনে সরাসরি লিংক পাঠান অথবা বুকমার্ক করে আপনার টাইমার ও ক্যালেন্ডারে যোগ করুন।',
  },
  {
    id: 'tools-btn',
    selectors: ['[data-tour="tools-btn"]'],
    titleEn: '7. Notices & Student Tools',
    titleBn: '৭. নোটিশ বোর্ড ও শিক্ষার্থী টুলস',
    bodyEn:
      'Check the latest verified university circulars on Notices, or open Tools for official Education Board results, the PCM rank estimator, and the medical colleges directory.',
    bodyBn:
      'সাম্প্রতিক ভর্তি বিজ্ঞপ্তির জন্য নোটিশ বোর্ড এবং SSC/HSC বোর্ড রেজাল্ট, PCM র‍্যাংক অনুমান ও মেডিকেল কলেজের তালিকার জন্য টুলস ব্যবহার করুন।',
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleTarget(selectors: string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const sel of selectors) {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return el;
    }
  }
  return null;
}

export function WebsiteTour() {
  const { tourOpen, closeTour, language } = useApp();
  const [activeSteps, setActiveSteps] = useState<TourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() =>
    typeof window !== 'undefined'
      ? { w: window.innerWidth, h: window.innerHeight }
      : { w: 1024, h: 800 }
  );
  const [cardHeight, setCardHeight] = useState(260);
  const cardRef = useRef<HTMLDivElement>(null);

  const discoverSteps = useCallback(() => {
    const visible = TOUR_STEPS.filter((step) => Boolean(findVisibleTarget(step.selectors)));
    setActiveSteps(visible.length > 0 ? visible : TOUR_STEPS);
    if (typeof window !== 'undefined') {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    }
  }, []);

  // Discover visible targets AFTER mount/commit so initial first-visit tour always renders
  useEffect(() => {
    if (!tourOpen) {
      setStepIndex(0);
      setTargetRect(null);
      return;
    }

    discoverSteps();
    const raf = window.requestAnimationFrame(discoverSteps);
    const t = window.setTimeout(discoverSteps, 180);
    window.addEventListener('resize', discoverSteps);
    window.addEventListener('orientationchange', discoverSteps);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
      window.removeEventListener('resize', discoverSteps);
      window.removeEventListener('orientationchange', discoverSteps);
    };
  }, [tourOpen, discoverSteps]);

  const safeIndex = Math.min(stepIndex, Math.max(0, activeSteps.length - 1));
  const currentStep = activeSteps[safeIndex] || null;
  const totalSteps = activeSteps.length;

  useDialogA11y(tourOpen, cardRef, closeTour);

  useEffect(() => {
    if (!tourOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        if (safeIndex >= totalSteps - 1) {
          closeTour();
        } else {
          setStepIndex(safeIndex + 1);
        }
      } else if (e.key === 'ArrowLeft') {
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [tourOpen, safeIndex, totalSteps, closeTour]);

  useEffect(() => {
    if (!tourOpen || !currentStep) {
      setTargetRect(null);
      return;
    }

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = findVisibleTarget(currentStep.selectors);
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
      });
    };

    const el = findVisibleTarget(currentStep.selectors);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }

    measure();
    const raf = window.requestAnimationFrame(measure);
    const t1 = window.setTimeout(measure, 160);
    const t2 = window.setTimeout(measure, 380);
    const t3 = window.setTimeout(measure, 650);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [tourOpen, currentStep]);

  useLayoutEffect(() => {
    if (!tourOpen || !cardRef.current) return;
    const updateSize = () => {
      if (cardRef.current) {
        const h = cardRef.current.getBoundingClientRect().height;
        if (h > 0) setCardHeight(h);
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(cardRef.current);
    return () => ro.disconnect();
  }, [tourOpen, safeIndex, language, viewport.w, viewport.h]);

  if (!tourOpen || !currentStep) return null;

  const isLast = safeIndex >= totalSteps - 1;
  const isBn = language === 'bn';

  const margin = viewport.w < 420 ? 10 : 16;
  const cardWidth = Math.max(240, Math.min(400, viewport.w - margin * 2));
  const maxAllowedH = Math.max(180, viewport.h - margin * 2);
  const effectiveH = Math.min(cardHeight, maxAllowedH);

  let left: number;
  let top: number;

  const maxTop = Math.max(margin, viewport.h - effectiveH - margin);
  const maxLeft = Math.max(margin, viewport.w - cardWidth - margin);

  if (targetRect && viewport.w >= 640 && viewport.h >= 500) {
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height + 14) - margin;
    const spaceAbove = targetRect.top - 14 - margin;
    if (spaceBelow >= effectiveH) {
      top = Math.min(maxTop, Math.max(margin, targetRect.top + targetRect.height + 14));
    } else if (spaceAbove >= effectiveH) {
      top = Math.min(maxTop, Math.max(margin, targetRect.top - effectiveH - 14));
    } else {
      top = maxTop;
    }
    left = Math.min(maxLeft, Math.max(margin, targetRect.left));
  } else if (targetRect) {
    // Mobile portrait or short landscape: horizontally centered using exact px (no CSS transform conflicts)
    left = Math.min(maxLeft, Math.max(margin, Math.round((viewport.w - cardWidth) / 2)));
    const targetCenterY = targetRect.top + targetRect.height / 2;
    const targetInLowerHalf = targetCenterY > viewport.h / 2;
    top = targetInLowerHalf ? margin : maxTop;
  } else {
    left = Math.min(maxLeft, Math.max(margin, Math.round((viewport.w - cardWidth) / 2)));
    top = Math.min(maxTop, Math.max(margin, Math.round((viewport.h - effectiveH) / 2)));
  }

  // Clamp spotlight ring cleanly inside viewport
  const ringLeft = targetRect ? Math.max(4, targetRect.left - 6) : 0;
  const ringTop = targetRect ? Math.max(4, targetRect.top - 6) : 0;
  const ringRight = targetRect ? Math.min(viewport.w - 4, targetRect.left + targetRect.width + 6) : 0;
  const ringBottom = targetRect ? Math.min(viewport.h - 4, targetRect.top + targetRect.height + 6) : 0;
  const ringWidth = targetRect ? Math.max(0, ringRight - ringLeft) : 0;
  const ringHeight = targetRect ? Math.max(0, ringBottom - ringTop) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isBn ? 'ওয়েবসাইট টিউটোরিয়াল' : 'Website Tutorial'}
      className="fixed inset-0 z-[70] pointer-events-none"
    >
      {/* Click-outside scrim */}
      <div
        className={`fixed inset-0 pointer-events-auto transition-opacity ${
          targetRect ? 'bg-transparent' : 'bg-black/60'
        }`}
        onClick={closeTour}
      />

      {/* Glowing Spotlight Cutout Ring around Target Element */}
      {targetRect && ringWidth > 0 && ringHeight > 0 && (
        <div
          aria-hidden="true"
          className="fixed rounded-2xl border-2 border-[var(--pri)] ring-4 ring-[var(--pri)]/35 bg-transparent pointer-events-none transition-all duration-300"
          style={{
            top: ringTop,
            left: ringLeft,
            width: ringWidth,
            height: ringHeight,
            boxShadow: '0 0 0 9999px rgba(6, 10, 22, 0.62)',
          }}
        />
      )}

      {/* Tutorial Card: flex-col with internal scrolling so header & navigation buttons are never clipped */}
      <div
        ref={cardRef}
        tabIndex={-1}
        className="fixed z-[70] pointer-events-auto animate-modal flex flex-col overflow-hidden rounded-2xl border-2 border-[var(--pri)]/75 bg-[var(--surface)] shadow-2xl focus:outline-none"
        style={{
          left,
          top,
          width: cardWidth,
          maxHeight: `calc(100dvh - ${margin * 2}px)`,
        }}
      >
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-5 pt-4 pb-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--pri)] min-w-0">
            <Compass className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {isBn
                ? `ধাপ ${safeIndex + 1} / ${totalSteps}`
                : `Step ${safeIndex + 1} of ${totalSteps}`}
            </span>
          </div>
          <button
            type="button"
            onClick={closeTour}
            aria-label={isBn ? 'টিউটোরিয়াল বন্ধ করুন' : 'Close tutorial'}
            className="h-8 w-8 shrink-0 flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-1.5 space-y-2">
          <h3 className="text-sm sm:text-base font-extrabold text-[var(--text)] leading-snug">
            {isBn ? currentStep.titleBn : currentStep.titleEn}
          </h3>
          <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
            {isBn ? currentStep.bodyBn : currentStep.bodyEn}
          </p>

          {/* Interactive Step Progress Dots */}
          <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
            {activeSteps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStepIndex(idx)}
                aria-label={
                  isBn
                    ? `ধাপ ${idx + 1}: ${s.titleBn}`
                    : `Go to step ${idx + 1}: ${s.titleEn}`
                }
                aria-current={idx === safeIndex ? 'step' : undefined}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  idx === safeIndex
                    ? 'w-5 bg-[var(--pri)]'
                    : idx < safeIndex
                      ? 'w-2.5 bg-[var(--pri)]/50 hover:bg-[var(--pri)]/75'
                      : 'w-2.5 bg-[var(--border)] hover:bg-[var(--muted)]'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-[var(--border)] bg-[var(--surface)]">
          <button
            type="button"
            onClick={closeTour}
            className="text-xs font-bold text-[var(--muted)] hover:text-[var(--text)] py-1.5 px-1 cursor-pointer"
          >
            {isBn ? 'বাদ দিন' : 'Skip Tour'}
          </button>

          <div className="flex items-center gap-2">
            {safeIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs font-bold text-[var(--text)] hover:border-[var(--pri)] cursor-pointer flex items-center gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{isBn ? 'পেছনে' : 'Back'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  closeTour();
                } else {
                  setStepIndex((i) => Math.min(totalSteps - 1, i + 1));
                }
              }}
              className="h-9 px-3.5 sm:px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs font-bold hover:opacity-90 cursor-pointer flex items-center gap-1"
            >
              <span>
                {isLast ? (isBn ? 'শেষ করুন' : 'Finish') : isBn ? 'পরবর্তী' : 'Next'}
              </span>
              {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
