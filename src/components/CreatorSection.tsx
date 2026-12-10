import { useState } from 'react';
import { ExternalLink, Mail } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function CreatorSection() {
  const { language, navigate } = useApp();
  const isBn = language === 'bn';
  const [imgError, setImgError] = useState(false);

  return (
    <section
      aria-labelledby="creator-section-heading"
      className="theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)]/90 p-5 sm:p-8 shadow-[var(--shadow-card)]"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start gap-4 sm:gap-5 min-w-0">
            <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-2xl overflow-hidden border border-[var(--border)] bg-[var(--surface-2)] shrink-0 flex items-center justify-center">
              {!imgError ? (
                <img
                  src="/Abed_Newaz_Profile.png"
                  alt="Abed Newaz"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover object-top"
                />
              ) : (
                <span className="font-mono text-lg font-extrabold text-[var(--pri)]">AN</span>
              )}
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-[var(--pri)]">
                <span>{isBn ? 'নির্মাতা ও রক্ষণাবেক্ষণকারী' : 'Built & Maintained By'}</span>
                <span aria-hidden="true" className="text-[var(--muted)]">·</span>
                <span className="text-[var(--muted)]">
                  {isBn ? 'স্বাধীন শিক্ষার্থী উদ্যোগ' : 'Independent Student Initiative'}
                </span>
              </div>

              <h2
                id="creator-section-heading"
                className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text)]"
              >
                Abed Newaz
              </h2>

              <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed max-w-2xl">
                {isBn
                  ? 'Admission Tracker-এর নকশা, উন্নয়ন ও তথ্য যাচাই কার্যক্রম Abed Newaz স্বাধীনভাবে পরিচালনা করছেন—যাতে বাংলাদেশের ভর্তি পরীক্ষার্থীরা পরীক্ষার তারিখ, যোগ্যতা ও অফিশিয়াল বিজ্ঞপ্তি এক জায়গায় সহজে পান। এটি কোনো বিশ্ববিদ্যালয় বা সরকারি বোর্ডের অফিশিয়াল ওয়েবসাইট নয়।'
                  : 'Admission Tracker is independently designed, engineered, and maintained by Abed Newaz so Bangladesh undergraduate candidates can track verified exam dates, circulars, and deadlines in one reliable place. It is not affiliated with any university or exam authority.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap md:flex-col lg:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <a
              href="https://www.linkedin.com/in/abed-newaz-4784a5369/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-press h-10 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <span>{isBn ? 'লিঙ্কডইন প্রোফাইল' : 'LinkedIn'}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            </a>

            <a
              href="mailto:the.abednewaz@gmail.com?subject=Admission%20Tracker"
              className="btn-press h-10 px-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs sm:text-sm font-bold text-[var(--text)] hover:border-[var(--pri)] hover:text-[var(--pri)] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <Mail className="h-3.5 w-3.5 shrink-0 text-[var(--pri)]" />
              <span>{isBn ? 'ইমেইল করুন' : 'Email Creator'}</span>
            </a>

            <button
              type="button"
              onClick={() => navigate('/contact')}
              className="btn-press h-10 px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs sm:text-sm font-bold text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isBn ? 'সংশোধন জানান' : 'Report Update'}
            </button>
          </div>
        </div>
    </section>
  );
}
