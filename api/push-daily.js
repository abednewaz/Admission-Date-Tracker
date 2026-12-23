import webpush from 'web-push';
import { readFile } from 'node:fs/promises';
import { isSafeHttpsUrl, parseJsonBody } from './_rateLimit.js';
import {
  authorizeAutomationRequest,
  createRunTelemetry,
  deleteSubscriptionById,
  getPushEnv,
  hasRequiredPushEnv,
  loadAllSubscriptions,
  mergeSubscriptionState,
  redactEndpointHost,
  runWithConcurrency,
  sendWebPushWithRetry,
} from './_push.js';

export const maxDuration = 60;

const GITHUB_WORKFLOW_PATH = '.github/workflows/daily-admission-reminders.yml';

function json(res, status, body) {
  res.status(status).json(body);
}

export function dateOnlyInDhaka(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const [y, m, d] = String(value).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function daysBetween(from, to) {
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

function isCourtSuspended(e, systemStatus) {
  const s = systemStatus && systemStatus.courtAdmissionSuspension;
  if (!s || !s.active || !e.examDate) return false;
  if (String(e.admissionType || '').includes('Private')) return false;
  const range = String(e.examDate).match(/^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?/i);
  if (!range) return false;
  const start = range[1];
  const end = range[2] || start;
  return start <= String(s.through || '0000-00-00') && end >= String(s.effectiveFrom || '9999-99-99');
}

function examStartDate(value) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})(?:\s+to\s+\d{4}-\d{2}-\d{2})?/i);
  return match ? parseDate(match[1]) : null;
}

function isInactiveExamStatus(e) {
  const status = String(e?.examDateStatus || '').toLowerCase();
  return status === 'cancelled' || status === 'canceled' || status === 'postponed';
}

function chooseNextExam(exams, universityName, today, systemStatus) {
  const rows = exams
    .filter(
      (e) =>
        e &&
        e.universityName === universityName &&
        e.examDate &&
        e.examDate !== 'Not published yet' &&
        e.examDate !== 'Better check Yourself' &&
        !isInactiveExamStatus(e) &&
        !isCourtSuspended(e, systemStatus)
    )
    .map((e) => ({ e, date: examStartDate(e.examDate) }))
    .filter((x) => x.date && x.date.getTime() >= today.getTime())
    .sort((a, b) => a.date - b.date);

  return rows[0] || null;
}

function formatDate(dt) {
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function classifyMarkedPreferences(stored) {
  const raw = stored?.markedUniversities;
  if (!Array.isArray(raw)) {
    return { status: 'unknown', marked: [] };
  }
  const marked = [...new Set(raw.filter((x) => typeof x === 'string' && x.trim().length > 0))];
  if (marked.length > 0) {
    return { status: 'marked', marked };
  }
  if (typeof stored?.preferencesSyncedAt === 'string' && stored.preferencesSyncedAt.length > 0) {
    return { status: 'confirmed_empty', marked: [] };
  }
  return { status: 'unconfirmed_empty', marked: [] };
}

function buildDailyNotifications(prefState, exams, today, systemStatus) {
  if (prefState.status === 'unknown' || prefState.status === 'unconfirmed_empty') {
    return [
      {
        title: 'Admission Tracker',
        body: 'Open Admission Tracker to sync your tracked universities for daily exam countdowns.',
        tag: 'daily-sync-preferences',
      },
    ];
  }

  if (prefState.status === 'confirmed_empty') {
    return [
      {
        title: 'Admission Tracker',
        body: 'You haven’t marked any universities yet. Mark one to track it every day.',
        tag: 'daily-mark-reminder',
      },
    ];
  }

  const notifications = [];
  for (const universityName of prefState.marked) {
    const next = chooseNextExam(exams, universityName, today, systemStatus);
    if (!next) continue;

    const days = daysBetween(today, next.date);
    let bodyText;
    if (days === 0) {
      bodyText = `${universityName}: Your next admission exam is today (${next.e.unit || 'exam'}).`;
    } else if (days === 1) {
      bodyText = `${universityName}: Your next admission exam is tomorrow (${next.e.unit || 'exam'}).`;
    } else {
      bodyText = `${universityName}: Your next admission exam is in ${days} days (${next.e.unit || 'exam'}, ${formatDate(next.date)}).`;
    }

    notifications.push({
      title: 'Admission Tracker',
      body: bodyText,
      tag: `daily-exam-${String(next.e.id || universityName).slice(0, 100)}`,
    });
  }

  if (!notifications.length) {
    notifications.push({
      title: 'Admission Tracker',
      body: 'Your marked universities do not have a published upcoming exam date yet.',
      tag: 'daily-no-published-exam',
    });
  }
  return notifications;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  const auth = await authorizeAutomationRequest(req, {
    allowedWorkflowPaths: [GITHUB_WORKFLOW_PATH],
    allowedEvents: ['schedule', 'workflow_dispatch'],
    allowSecret: true,
  });
  if (!auth.ok) {
    return json(res, 401, { error: 'Unauthorized' });
  }

  const env = getPushEnv();
  if (!hasRequiredPushEnv(env)) {
    return json(res, 500, { error: 'Push environment variables are missing' });
  }

  let body;
  try {
    body = parseJsonBody(req);
  } catch {
    return json(res, 400, { error: 'Invalid JSON request body' });
  }

  const dryRun = body?.dryRun === true;
  const force = body?.force === true;
  const testEndpoint = typeof body?.testEndpoint === 'string' ? body.testEndpoint.trim() : '';
  if (testEndpoint && !isSafeHttpsUrl(testEndpoint)) {
    return json(res, 400, { error: 'Invalid testEndpoint URL' });
  }

  const telemetry = createRunTelemetry('daily-admission-reminders', { dryRun });
  telemetry.unknownPreferences = 0;

  try {
    let exams = Array.isArray(body?.exams) ? body.exams : null;
    let systemStatus = body?.systemStatus || {};

    if (exams === null) {
      const snapshotText = await readFile(new URL('../public/data/snapshot.json', import.meta.url), 'utf8');
      const snapshot = JSON.parse(snapshotText);
      exams = Array.isArray(snapshot.exams) ? snapshot.exams : [];
      if (!body?.systemStatus) systemStatus = snapshot.systemStatus || {};
    }

    if (!exams.length) return json(res, 400, { error: 'Exam data is required' });

    webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);

    const todayStr = dateOnlyInDhaka();
    const today = parseDate(todayStr);

    let subscriptions;
    try {
      subscriptions = await loadAllSubscriptions(env);
    } catch (loadErr) {
      telemetry.recordError(loadErr?.message || 'Could not load subscriptions');
      telemetry.finalize('failed');
      return json(res, 502, { error: 'Could not load subscriptions', telemetry });
    }

    const targets = testEndpoint
      ? subscriptions.filter((row) => String(row.subscription?.endpoint || row.endpoint || '') === testEndpoint)
      : subscriptions;
    telemetry.recordsChecked = targets.length;

    const previews = [];

    await runWithConcurrency(targets, 8, async (row) => {
      const stored = row.subscription || {};
      const pushSubscription = {
        endpoint: stored.endpoint || row.endpoint,
        keys: stored.keys,
      };

      if (!isSafeHttpsUrl(pushSubscription.endpoint) || !pushSubscription.keys?.p256dh || !pushSubscription.keys?.auth) {
        telemetry.skipped++;
        return;
      }

      if (!force && stored.sentDailyDate === todayStr) {
        telemetry.duplicatesSkipped++;
        telemetry.skipped++;
        return;
      }

      const prefState = classifyMarkedPreferences(stored);
      if (prefState.status === 'unknown' || prefState.status === 'unconfirmed_empty') {
        telemetry.unknownPreferences++;
      }

      const alreadySentTodayTags = new Set(
        stored.sentDailyPartial?.date === todayStr && Array.isArray(stored.sentDailyPartial.tags)
          ? stored.sentDailyPartial.tags
          : []
      );

      const notifications = buildDailyNotifications(prefState, exams, today, systemStatus);
      let rowFailed = false;
      const deliveredTags = [];

      for (const notification of notifications) {
        if (!force && alreadySentTodayTags.has(notification.tag)) {
          telemetry.duplicatesSkipped++;
          continue;
        }

        telemetry.notificationsAttempted++;
        if (dryRun) {
          telemetry.notificationsDelivered++;
          deliveredTags.push(notification.tag);
          if (previews.length < 5) {
            previews.push({
              host: redactEndpointHost(pushSubscription.endpoint),
              tag: notification.tag,
              title: notification.title,
              body: notification.body,
            });
          }
          continue;
        }

        const delivery = await sendWebPushWithRetry(
          pushSubscription,
          JSON.stringify({
            title: notification.title,
            body: notification.body,
            url: '/',
            tag: notification.tag,
          }),
          { ttl: 86400, attempts: 2 }
        );

        if (delivery.ok) {
          telemetry.notificationsDelivered++;
          deliveredTags.push(notification.tag);
        } else if (delivery.expired) {
          const deleted = await deleteSubscriptionById(env, row.id);
          if (deleted) {
            telemetry.removed++;
          } else {
            telemetry.failed++;
            rowFailed = true;
            telemetry.recordError(`Could not remove expired subscription ${row.id}`);
          }
          return;
        } else {
          telemetry.failed++;
          rowFailed = true;
          telemetry.recordError(
            `Delivery failed (${delivery.status || 'network'}) for ${redactEndpointHost(pushSubscription.endpoint)}`
          );
        }
      }

      if (!dryRun && deliveredTags.length > 0) {
        const mergedTags = [...new Set([...alreadySentTodayTags, ...deliveredTags])];
        const persistResult = await mergeSubscriptionState(env, row.id, stored, (latest) => {
          const next = { ...latest };
          if (!rowFailed) {
            next.sentDailyDate = todayStr;
            next.sentDailyPartial = undefined;
          } else {
            next.sentDailyPartial = { date: todayStr, tags: mergedTags };
          }
          return next;
        });
        if (!persistResult.ok) {
          telemetry.failed++;
          telemetry.persistenceFailed++;
          telemetry.recordError(
            persistResult.conflict
              ? `Concurrent update conflict persisting sentDailyDate for ${row.id}`
              : `Could not persist sentDailyDate for ${row.id}`
          );
        }
      }
    });

    telemetry.finalize();
    const ok = telemetry.failed === 0;
    return json(res, ok ? 200 : 502, {
      ok,
      date: todayStr,
      dryRun,
      subscribers: targets.length,
      sent: telemetry.notificationsDelivered,
      removed: telemetry.removed,
      skipped: telemetry.skipped,
      duplicatesSkipped: telemetry.duplicatesSkipped,
      unknownPreferences: telemetry.unknownPreferences,
      failed: telemetry.failed,
      ...(dryRun ? { previews } : {}),
      telemetry,
    });
  } catch (error) {
    console.error('Daily push failed', error);
    telemetry.recordError(error?.message || 'Daily push failed');
    telemetry.finalize('failed');
    return json(res, 500, { error: 'Daily push failed', telemetry });
  }
}
