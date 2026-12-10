import { applyRateLimit, isProductionRuntime, parseJsonBody } from './_rateLimit.js';

const memoryReviews = globalThis.__adtMemoryReviews || (globalThis.__adtMemoryReviews = []);
const MAX_MEMORY_REVIEWS = 100;
let nextMemoryReviewId = 1;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET ||
    process.env.SUPABASE_SECRET_KEY_2 ||
    '';
  return { url, key };
}

function sanitizeText(value) {
  return String(value || '').replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
}

async function supabaseRequest(cfg, path, options = {}) {
  if (!cfg.url || !cfg.key) throw new Error('Supabase environment variables are missing.');
  const res = await fetch(cfg.url.replace(/\/$/, '') + '/rest/v1/' + path, {
    ...options,
    signal: options.signal || AbortSignal.timeout(8000),
    headers: {
      apikey: cfg.key,
      Authorization: 'Bearer ' + cfg.key,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const err = new Error((data && data.message) || text || 'Supabase request failed');
    err.status = res.status;
    throw err;
  }
  return data;
}

export default async function handler(req, res) {
  const cfg = getSupabaseConfig();
  const hasSupabase = Boolean(cfg.url && cfg.key);
  try {
    if (req.method === 'GET') {
      const limitResult = await applyRateLimit(req, res, {
        scope: 'reviews-get',
        limit: 60,
        windowMs: 60 * 1000,
      });
      if (!limitResult.allowed) {
        return res.status(429).json({ error: 'Too many requests. Please slow down.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      if (!hasSupabase) {
        if (isProductionRuntime()) {
          return res.status(503).json({ error: 'Reviews storage is temporarily unavailable.' });
        }
        return res.status(200).json(memoryReviews.slice(0, 30));
      }
      const data = await supabaseRequest(
        cfg,
        'experience_reviews?select=id,rating,review,name,created_at&order=created_at.desc&limit=30'
      );
      return res.status(200).json(data || []);
    }

    if (req.method === 'POST') {
      const limitResult = await applyRateLimit(req, res, {
        scope: 'reviews-post',
        limit: 5,
        windowMs: 10 * 60 * 1000,
      });
      if (!limitResult.allowed) {
        return res.status(429).json({ error: 'Too many reviews submitted. Please try again later.' });
      }

      let body;
      try {
        body = parseJsonBody(req);
      } catch {
        return res.status(400).json({ error: 'Invalid JSON request body.' });
      }

      const rating = Number(body.rating);
      const review = sanitizeText(body.review);
      const name = sanitizeText(body.name || 'Anonymous') || 'Anonymous';

      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        return res.status(400).json({ error: 'Please select a rating from 1 to 5.' });
      }
      if (review.length < 3 || review.length > 500) {
        return res.status(400).json({ error: 'Review must be between 3 and 500 characters.' });
      }
      if (name.length > 50) {
        return res.status(400).json({ error: 'Name must be 50 characters or fewer.' });
      }

      if (!hasSupabase) {
        if (isProductionRuntime()) {
          return res.status(503).json({ error: 'Reviews storage is temporarily unavailable.' });
        }
        const entry = {
          id: nextMemoryReviewId++,
          rating,
          review,
          name,
          created_at: new Date().toISOString(),
        };
        memoryReviews.unshift(entry);
        if (memoryReviews.length > MAX_MEMORY_REVIEWS) {
          memoryReviews.length = MAX_MEMORY_REVIEWS;
        }
        return res.status(201).json(entry);
      }

      const data = await supabaseRequest(cfg, 'experience_reviews', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ rating, review, name }),
      });
      return res.status(201).json(Array.isArray(data) ? data[0] : data);
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (error) {
    console.error('Reviews API error:', error);
    return res.status(500).json({ error: 'Could not process the review right now.' });
  }
}