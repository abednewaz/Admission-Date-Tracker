import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, X } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface TourStep {
  selector: string;
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    selector: '[data-tour="nav"]',
    titleEn: 'Website Sections',
    titleBn: 'ওয়েবসাইটের মূল বিভাগ',
    bodyEn:
      'Switch between Exams, My Calendar (your saved exam dates), the official Notices board, and Student Tools.',
    bodyBn:
      'পরীক্ষার তালিকা, আপনার সংরক্ষিত ক্যালেন্ডার, অফিশিয়াল নোটিশ বোর্ড এবং শিক্ষার্থী টুলসের মধ্যে সহজেই যাতায়াত করুন।',
  },
  {
    selector: '[data-tour="controls"]',
    titleEn: 'Language, Mode & Colour Themes',
    titleBn: 'ভাষা, ডার্ক/লাইট ও রঙের থিম',
    bodyEn:
      'Toggle English/Bangla, switch between Dark and Light modes, pick Ocean, Sunset, or Emerald themes, or replay this guide anytime.',
    bodyBn:
      'ইংরেজি/বাংলা পরিবর্তন করুন, ডার্ক বা লাইট মোড বেছে নিন, থিমের রঙ পরিবর্তন করুন অথবা যেকোনো সময় এই টিউটোরিয়াল দেখুন।',
  },
  {
    selector: '[data-tour="hero-timer"]',
    titleEn: 'Personal Exam Countdown Timer',
    titleBn: 'ব্যক্তিগত পরীক্ষার কাউন্টডাউন টাইমার',
    bodyEn:
      'This timer activates only when you mark a university. Bookmark your target universities to see a live countdown for your nearest marked exam here.',
    bodyBn:
      'আপনি কোনো বিশ্ববিদ্যালয় মার্ক করলেই কেবল এই টাইমারটি চালু হয়। পছন্দের বিশ্ববিদ্যালয় বুকমার্ক করলে নিকটতম পরীক্ষার লাইভ কাউন্টডাউন এখানে দেখাবে।',
  },
  {
    selector: '[data-tour="search-bar"]',
    titleEn: 'Highlighted University Search',
    titleBn: 'দ্রুত অনুসন্ধান বার',
    bodyEn:
      'Type any university name, short code (like DU, BUET, GST), unit, or exam date (like 16 Jan) to find it immediately.',
    bodyBn:
      'যেকোনো বিশ্ববিদ্যালয়ের নাম, সংক্ষিপ্ত কোড (DU, BUET, GST), ইউনিট বা তারিখ লিখে মুহূর্তেই খুঁজে বের করুন।',
  },
  {
    selector: '[data-tour="filters"]',
    titleEn: 'Status, Type & Track Filters',
    titleBn: 'ফিল্টার ও ভিউ অপশন',
    bodyEn:
      'Filter exams by Upcoming, All, or Finished, narrow down to Public or Private universities, pick a study track, or switch between Grid and List views.',
    bodyBn:
      'আসন্ন/সব/সমাপ্ত, পাবলিক/প্রাইভেট, বিভাগ অনুযায়ী ফিল্টার করুন অথবা গ্রিড ও লিস্ট ভিউ পরিবর্তন করুন।',
  },
  {
    selector: '[data-tour="exam-card"]',
    titleEn: 'University Card, Requirements & Bookmark',
    titleBn: 'বিশ্ববিদ্যালয় কার্ড, যোগ্যতা ও বুকমার্ক',
    bodyEn:
      'Click any card to expand full dates, time, venue, group eligibility requirements, and shareable links. Click the bookmark icon to mark it for your personal timer and calendar.',
    bodyBn:
      'যেকোনো কার্ডে ক্লিক করলে পূর্ণ তারিখ, সময়, স্থান, বিভাগভিত্তিক যোগ্যতা ও শেয়ার লিংক খুলবে। বুকমার্ক আইকনে ক্লিক করে ক্যালেন্ডার ও টাইমারে যোগ করুন।',
  },
  {
    selector: '[data-tour="tools-btn"]',
    titleEn: 'Notices & Student Tools',
    titleBn: 'নোটিশ ও শিক্ষার্থী টুলস',
    bodyEn:
      'Open Notices for the latest verified circulars, or Tools to check Education Board results, estimate PCM rank, and browse 112 medical colleges.',
    bodyBn:
      'সাম্প্রতিক ভর্তি বিজ্ঞপ্তির জন্য নোটিশ এবং বোর্ড রেজাল্ট, PCM র‍্যাংক অনুমান ও ১১২টি মেডিকেল কলেজের তালিকার জন্য টুলস ব্যবহার করুন।',
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function WebsiteTour() {
  const { tourOpen, closeTour, language } = useApp();
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);

  const activeSteps = useMemo(() => {
    if (!tourOpen || typeof document === 'undefined') return [];
    return TOUR_STEPS.filter((s) => Boolean(document.querySelector(s.selector)));
  }, [tourOpen]);

  const currentStep = activeSteps[stepIndex] || null;

  useEffect(() => {
    if (!tourOpen) {
      setStepIndex(0);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeTour();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [tourOpen, closeTour]);

  useEffect(() => {
    if (!tourOpen || !currentStep) {
      setTargetRect(null);
      return;
    }

    const el = document.querySelector(currentStep.selector) as HTMLElement | null;
    if (!el) {
      setTargetRect(null);
      return;
    }

    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });

    const measure = () => {
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
      });
    };

    const t1 = window.setTimeout(measure, 180);
    const t2 = window.setTimeout(measure, 420);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [tourOpen, currentStep]);

  if (!tourOpen || !currentStep) return null;

  const isLast = stepIndex >= activeSteps.length - 1;
  const isBn = language === 'bn';

  // Position tooltip neatly above or below highlighted target when viewport allows
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const placeBelow = targetRect ? targetRect.top + targetRect.height + 240 < viewportH : true;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isBn ? 'ওয়েবসাইট টিউটোরিয়াল' : 'Website Tutorial'}
      className="fixed inset-0 z-50 pointer-events-none"
    >
      {/* Subtle non-jarring backdrop */}
      <div
        className="fixed inset-0 bg-black/45 pointer-events-auto transition-opacity"
        onClick={closeTour}
      />

      {/* Glowing Spotlight Ring around Target Element */}
      {targetRect && (
        <div
          aria-hidden="true"
          className="fixed rounded-2xl border-2 border-[var(--pri)] ring-4 ring-[var(--pri)]/30 bg-transparent pointer-events-none transition-all duration-300"
          style={{
            top: Math.max(4, targetRect.top - 6),
            left: Math.max(4, targetRect.left - 6),
            width: targetRect.width + 12,
            height: targetRect.height + 12,
            boxShadow: '0 0 0 9999px rgba(8, 12, 24, 0.42)',
          }}
        />
      )}

      {/* Tutorial Card */}
      <div
        className="fixed z-50 pointer-events-auto animate-modal w-[calc(100%-24px)] max-w-md rounded-2xl border border-[var(--pri)]/60 bg-[var(--surface)] p-5 shadow-2xl"
        style={
          targetRect && typeof window !== 'undefined' && window.innerWidth >= 640
            ? {
                left: Math.min(
                  Math.max(16, targetRect.left),
                  window.innerWidth - 416
                ),
                top: placeBelow
                  ? Math.min(targetRect.top + targetRect.height + 16, viewportH - 230)
                  : Math.max(16, targetRect.top - 220),
              }
            : {
                left: '50%',
                bottom: 16,
                transform: 'translateX(-50%)',
              }
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--pri)]">
            <Compass className="h-4 w-4" />
            <span>
              {isBn
                ? `ধাপ ${stepIndex + 1} / ${activeSteps.length}`
                : `Step ${stepIndex + 1} of ${activeSteps.length}`}
            </span>
          </div>
          <button
            type="button"
            onClick={closeTour}
            aria-label={isBn ? 'টিউটোরিয়াল বন্ধ করুন' : 'Skip tutorial'}
            className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h3 className="mt-2 text-base font-extrabold text-[var(--text)]">
          {isBn ? currentStep.titleBn : currentStep.titleEn}
        </h3>
        <p className="mt-1.5 text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
          {isBn ? currentStep.bodyBn : currentStep.bodyEn}
        </p>

        <div className="mt-4 flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
          <button
            type="button"
            onClick={closeTour}
            className="text-xs font-bold text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
          >
            {isBn ? 'বাদ দিন' : 'Skip'}
          </button>

          <div className="flex items-center gap-2">
            {stepIndex > 0 && (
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
                  setStepIndex((i) => Math.min(activeSteps.length - 1, i + 1));
                }
              }}
              className="h-9 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs font-bold hover:opacity-90 cursor-pointer flex items-center gap-1"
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
