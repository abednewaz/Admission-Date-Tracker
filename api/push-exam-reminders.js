import webpush from 'web-push';
import { readFile } from 'node:fs/promises';
import { isSafeHttpsUrl } from './_rateLimit.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET ||
  process.env.SUPABASE_SECRET_KEY_2;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const ISSUER = 'https://token.actions.githubusercontent.com';
const AUDIENCE = 'https://admissiontracker.site';
const REPOSITORY = 'abednewaz/Admission-Date-Tracker';
const WORKFLOW_PATH = '.github/workflows/exam-reminders.yml';
const josePromise = import('jose');
const jwksPromise = josePromise.then(({ createRemoteJWKSet }) =>
  createRemoteJWKSet(new URL(ISSUER + '/.well-known/jwks'))
);

function json(res, status, body) {
  res.status(status).json(body);
}

async function authorized(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || token === req.headers.authorization) return false;
  try {
    const { jwtVerify } = await josePromise;
    const { payload } = await jwtVerify(token, await jwksPromise, {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    const workflowRef = String(payload.workflow_ref || payload.job_workflow_ref || '');
    return (
      payload.repository === REPOSITORY &&
      payload.ref === 'refs/heads/main' &&
      ['schedule', 'workflow_dispatch'].includes(payload.event_name) &&
      workflowRef.endsWith(WORKFLOW_PATH + '@refs/heads/main')
    );
  } catch {
    return false;
  }
}

export function examDateTime(exam) {
  const date = String(exam.examDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const time = String(exam.examTime || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!date || !time || ['Not published yet', 'Better check Yourself'].includes(exam.examDate) ||
      ['Not published yet', 'Better check Yourself'].includes(exam.examTime)) return null;
  let hour = Number(time[1]);
  const minute = Number(time[2]);
  const period = String(time[3] || '').toUpperCase();
  if (period === 'PM' && hour < 12) hour += 12;
  if (period === 'AM' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]), hour - 6, minute));
}

function suspended(exam, status) {
  const court = status?.courtAdmissionSuspension;
  if (!court?.active || !exam.examDate || String(exam.admissionType || '').includes('Private')) return false;
  const range = String(exam.examDate).match(/^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?/i);
  if (!range) return false;
  const start = range[1];
  const end = range[2] || start;
  return start <= String(court.through || '0000-00-00') &&
    end >= String(court.effectiveFrom || '9999-99-99');
}

function dhakaDateTime(date) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  if (!(await authorized(req))) return json(res, 401, { error: 'Unauthorized' });
  if (!SUPABASE_URL || !SUPABASE_KEY || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return json(res, 500, { error: 'Push environment variables are missing' });
  }

  try {
    const snapshotText = await readFile(new URL('../public/data/snapshot.json', import.meta.url), 'utf8');
    const snapshot = JSON.parse(snapshotText);
    const exams = Array.isArray(snapshot.exams) ? snapshot.exams : [];
    if (!exams.length) return json(res, 500, { error: 'Admission snapshot is empty' });

    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:the.abednewaz@gmail.com',
      VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY
    );

    const base = SUPABASE_URL.replace(/\/$/, '');
    const listResponse = await fetch(base + '/rest/v1/push_subscriptions?select=id,endpoint,subscription', {
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    });
    if (!listResponse.ok) return json(res, 502, { error: 'Could not load subscriptions' });
    const subscriptions = await listResponse.json();

    const thresholds = [
      { suffix: '1h', ms: 60 * 60 * 1000, label: 'about 1 hour' },
      { suffix: '24h', ms: 24 * 60 * 60 * 1000, label: '24 hours' },
      { suffix: '2d', ms: 2 * 24 * 60 * 60 * 1000, label: '2 days' },
      { suffix: '7d', ms: 7 * 24 * 60 * 60 * 1000, label: '7 days' },
    ];
    const now = Date.now();
    let sent = 0;
    let removed = 0;
    let skipped = 0;
    let failed = 0;

    for (const row of subscriptions) {
      const stored = row.subscription || {};
      const marked = Array.isArray(stored.markedUniversities)
        ? [...new Set(stored.markedUniversities.filter((name) => typeof name === 'string'))]
        : [];
      const pushSubscription = {
        endpoint: stored.endpoint || row.endpoint,
        keys: stored.keys,
      };
      if (!marked.length || !isSafeHttpsUrl(pushSubscription.endpoint) || !pushSubscription.keys?.p256dh || !pushSubscription.keys?.auth) {
        skipped++;
        continue;
      }

      const sentMap = stored.sentExamNotifications && typeof stored.sentExamNotifications === 'object'
        ? { ...stored.sentExamNotifications }
        : {};
      let changed = false;
      let expired = false;

      for (const exam of exams) {
        if (!marked.includes(exam.universityName) || suspended(exam, snapshot.systemStatus)) continue;
        const moment = examDateTime(exam);
        if (!moment) continue;
        const diff = moment.getTime() - now;
        if (diff <= 0) continue;

        const threshold = thresholds.find((item) => diff <= item.ms);
        if (!threshold) continue;
        const key = String(exam.id || exam.universityName) + '-' + threshold.suffix;
        if (sentMap[key]) continue;

        const notification = {
          title: 'Upcoming admission exam',
          body: exam.universityName + ': ' + (exam.unit || 'Admission exam') +
            ' starts in ' + threshold.label + ' (' + dhakaDateTime(moment) + ').',
          url: '/calendar',
          tag: 'exam-' + key,
        };

        try {
          await webpush.sendNotification(pushSubscription, JSON.stringify(notification), { TTL: 86400 });
          sentMap[key] = new Date().toISOString();
          changed = true;
          sent++;
        } catch (error) {
          const status = error?.statusCode;
          if (status === 404 || status === 410) {
            const deleteResponse = await fetch(base + '/rest/v1/push_subscriptions?id=eq.' + encodeURIComponent(row.id), {
              method: 'DELETE',
              headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
            });
            if (deleteResponse.ok) {
              removed++;
              expired = true;
            } else {
              failed++;
              console.error('Could not remove rejected exam push subscription', deleteResponse.status);
            }
            break;
          } else {
            failed++;
            console.error('Exam reminder delivery failed', status, error?.message || error);
          }
        }
      }

      if (changed && !expired) {
        const updated = { ...stored, sentExamNotifications: sentMap };
        const updateResponse = await fetch(base + '/rest/v1/push_subscriptions?id=eq.' + encodeURIComponent(row.id), {
          method: 'PATCH',
          headers: {
            apikey: SUPABASE_KEY,
            Authorization: 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({ subscription: updated }),
        });
        if (!updateResponse.ok) {
          console.error('Could not persist exam notification state for subscription', row.id);
        }
      }
    }

    return json(res, failed > 0 ? 502 : 200, { ok: failed === 0, subscribers: subscriptions.length, sent, removed, skipped, failed });
  } catch (error) {
    console.error('Exam reminder push failed', error);
    return json(res, 500, { error: 'Exam reminder push failed' });
  }
}
