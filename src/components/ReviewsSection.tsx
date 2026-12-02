import { useEffect, useState, type FormEvent } from 'react';
import { MessageSquarePlus, Star } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ReviewItem } from '../types';

export function ReviewsSection() {
  const { t } = useApp();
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
      setFeedback({ tone: 'err', text: 'Please select a star rating from 1 to 5.' });
      return;
    }
    const cleanReview = reviewText.trim();
    if (cleanReview.length < 3 || cleanReview.length > 500) {
      setFeedback({ tone: 'err', text: 'Review must be between 3 and 500 characters.' });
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
        setFeedback({ tone: 'err', text: data?.error || 'Could not submit review right now.' });
        return;
      }
      setReviews((prev) => [data, ...prev]);
      setRating(0);
      setName('');
      setReviewText('');
      setFeedback({ tone: 'ok', text: 'Thank you for sharing your feedback!' });
    } catch {
      setFeedback({ tone: 'err', text: 'Network error while submitting review.' });
    } finally {
      setSubmitting(false);
    }
  };

  const activeStars = hoverRating || rating;

  return (
    <section
      aria-labelledby="reviews-heading"
      className="theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7 shadow-[var(--shadow-card)]"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
        {/* Form */}
        <div className="lg:col-span-5">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-[var(--pri-soft)] text-[var(--pri)] flex items-center justify-center">
              <MessageSquarePlus className="h-4 w-4" />
            </span>
            <div>
              <h2 id="reviews-heading" className="text-lg font-extrabold text-[var(--text)]">
                {t.reviewsHeading}
              </h2>
              <p className="text-xs text-[var(--muted)]">{t.reviewsSub}</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  onClick={() => setRating(star)}
                  aria-label={`${star} star${star > 1 ? 's' : ''}`}
                  className="h-10 w-10 flex items-center justify-center rounded-xl hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
                >
                  <Star
                    className={`h-5 w-5 transition-colors ${
                      star <= activeStars
                        ? 'fill-[var(--warn)] text-[var(--warn)]'
                        : 'text-[var(--border)]'
                    }`}
                  />
                </button>
              ))}
              {rating > 0 && (
                <span className="ml-2 font-mono text-xs font-bold text-[var(--muted)]">{rating}/5</span>
              )}
            </div>

            <input
              type="text"
              value={name}
              maxLength={50}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.yourNamePlaceholder}
              className="w-full h-11 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)]"
            />

            <textarea
              value={reviewText}
              maxLength={500}
              rows={3}
              onChange={(e) => setReviewText(e.target.value)}
              placeholder={t.writeReviewPlaceholder}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--pri)] resize-none"
            />

            {feedback && (
              <p
                className={`text-xs font-semibold ${
                  feedback.tone === 'ok' ? 'text-[var(--good)]' : 'text-[var(--danger)]'
                }`}
              >
                {feedback.text}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="h-11 px-5 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Submitting…' : t.submitReview}
            </button>
          </form>
        </div>

        {/* Recent Reviews */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--muted)]">
              {t.recentReviews}
            </h3>
            {reviews.length > 0 && (
              <span className="font-mono text-xs text-[var(--muted)]">{reviews.length}</span>
            )}
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 rounded-2xl bg-[var(--surface-2)] animate-pulse" />
              ))}
            </div>
          ) : reviews.length === 0 ? (
            <div className="flex-1 flex items-center justify-center rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">
              {t.noReviewsYet}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
              {reviews.slice(0, 12).map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 flex flex-col justify-between gap-2"
                >
                  <p className="text-sm text-[var(--text)] leading-relaxed break-words">{item.review}</p>
                  <div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1">
                    <span className="font-semibold text-[var(--text)] truncate max-w-[140px]">
                      {item.name || 'Anonymous'}
                    </span>
                    <span className="flex items-center gap-0.5 text-[var(--warn)] font-mono font-bold">
                      <Star className="h-3.5 w-3.5 fill-[var(--warn)]" />
                      {item.rating}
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
