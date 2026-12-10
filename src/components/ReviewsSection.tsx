import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MessageSquarePlus, Star } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ReviewItem } from '../types';

export function ReviewsSection() {
  const { language, t } = useApp();
  const isBn = language === 'bn';
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [name, setName] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/reviews')
      .then((res) => (res.ok ? res.json() : []))
      .then((data: ReviewItem[]) => {
        if (active && Array.isArray(data)) setReviews(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (rating < 1 || rating > 5) {
      setFeedback({
        tone: 'err',
        text: isBn ? 'অনুগ্রহ করে ১ থেকে ৫ স্টার রেটিং নির্বাচন করুন।' : 'Please select a star rating from 1 to 5.',
      });
      return;
    }
    const cleanReview = reviewText.trim();
    if (cleanReview.length < 3 || cleanReview.length > 500) {
      setFeedback({
        tone: 'err',
        text: isBn
          ? 'রিভিউ ৩ থেকে ৫০০ অক্ষরের মধ্যে হতে হবে।'
          : 'Review must be between 3 and 500 characters.',
      });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          name: name.trim() || 'Anonymous',
          review: cleanReview,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          tone: 'err',
          text:
            data?.error ||
            (isBn ? 'এখন রিভিউ জমা দেওয়া যায়নি। পরে চেষ্টা করুন।' : 'Could not submit review right now.'),
        });
        return;
      }
      setReviews((prev) => [data, ...prev]);
      setRating(0);
      setName('');
      setReviewText('');
      setFeedback({
        tone: 'ok',
        text: isBn ? 'আপনার মতামত শেয়ার করার জন্য ধন্যবাদ!' : 'Thank you for sharing your feedback!',
      });
    } catch {
      setFeedback({
        tone: 'err',
        text: isBn ? 'রিভিউ পাঠানোর সময় নেটওয়ার্ক ত্রুটি হয়েছে।' : 'Network error while submitting review.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleStarKeyDown = (e: KeyboardEvent<HTMLButtonElement>, star: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(5, star + 1);
      setRating(next);
      document.getElementById(`review-star-${next}`)?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const prev = Math.max(1, star - 1);
      setRating(prev);
      document.getElementById(`review-star-${prev}`)?.focus();
    }
  };

  const activeStars = hoverRating || rating;

  return (
    <section
      aria-labelledby="reviews-heading"
      className="theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)]/90 p-5 sm:p-8 shadow-[var(--shadow-card)]"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-5 min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center shrink-0">
              <MessageSquarePlus className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 id="reviews-heading" className="text-xl font-extrabold text-[var(--text)]">
                {t.reviewsHeading}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--muted)]">{t.reviewsSub}</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            <div className="flex items-center gap-1" role="radiogroup" aria-label={isBn ? 'স্টার রেটিং' : 'Rating'}>
              {[1, 2, 3, 4, 5].map((star) => {
                const checked = rating === star;
                const tabbable = rating === 0 ? star === 1 : checked;
                return (
                  <button
                    key={star}
                    id={`review-star-${star}`}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={tabbable ? 0 : -1}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => setRating(star)}
                    onKeyDown={(e) => handleStarKeyDown(e, star)}
                    aria-label={isBn ? `${star} স্টার` : `${star} star${star > 1 ? 's' : ''}`}
                    className="btn-press h-10 w-10 flex items-center justify-center rounded-xl hover:bg-[var(--surface-2)] cursor-pointer"
                  >
                    <Star
                      className={`h-5 w-5 transition-all duration-150 ${
                        star <= activeStars
                          ? 'fill-[var(--warn)] text-[var(--warn)] scale-105'
                          : 'text-[var(--border)]'
                      }`}
                    />
                  </button>
                );
              })}
              {rating > 0 && (
                <span className="ml-2 font-mono text-xs font-bold text-[var(--muted)] tabular-nums">
                  {rating}/5
                </span>
              )}
            </div>

            <div>
              <label htmlFor="review-author-name" className="sr-only">
                {t.yourNamePlaceholder}
              </label>
              <input
                id="review-author-name"
                type="text"
                value={name}
                maxLength={50}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.yourNamePlaceholder}
                className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)] transition-colors focus:outline-none focus:border-[var(--pri)]"
              />
            </div>

            <div>
              <label htmlFor="review-body-text" className="sr-only">
                {t.writeReviewPlaceholder}
              </label>
              <textarea
                id="review-body-text"
                value={reviewText}
                maxLength={500}
                rows={3}
                onChange={(e) => setReviewText(e.target.value)}
                placeholder={t.writeReviewPlaceholder}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)] transition-colors focus:outline-none focus:border-[var(--pri)] resize-none"
              />
            </div>

            {feedback && (
              <p
                role={feedback.tone === 'err' ? 'alert' : 'status'}
                className={`text-xs font-semibold animate-settle ${
                  feedback.tone === 'ok' ? 'text-[var(--good)]' : 'text-[var(--danger)]'
                }`}
              >
                {feedback.text}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="btn-press h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-92 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {submitting ? (isBn ? 'জমা হচ্ছে…' : 'Submitting…') : t.submitReview}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 min-w-0 flex flex-col">
          <div className="flex items-center justify-between mb-3.5">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-[var(--muted)]">
              {t.recentReviews}
            </h3>
            {reviews.length > 0 && (
              <span className="font-mono text-xs text-[var(--muted)] tabular-nums">{reviews.length}</span>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 rounded-2xl bg-[var(--surface-2)] animate-pulse" />
              ))}
            </div>
          ) : reviews.length === 0 ? (
            <div className="flex-1 flex items-center justify-center rounded-2xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--muted)]">
              {t.noReviewsYet}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
              {reviews.slice(0, 12).map((item) => (
                <article
                  key={item.id}
                  className="interactive-card min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--bg)]/75 p-4 flex flex-col justify-between gap-2.5"
                >
                  <p className="text-sm text-[var(--text)] leading-relaxed break-words">{item.review}</p>
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted)] pt-2 border-t border-[var(--border)]/60 min-w-0">
                    <span className="font-semibold text-[var(--text)] truncate min-w-0">
                      {item.name || (isBn ? 'নাম প্রকাশে অনিচ্ছুক' : 'Anonymous')}
                    </span>
                    <span className="flex items-center gap-1 text-[var(--warn)] font-mono font-bold tabular-nums shrink-0">
                      <Star className="h-3.5 w-3.5 fill-[var(--warn)]" />
                      {item.rating}.0
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
