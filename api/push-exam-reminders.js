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
  pruneStaleSentKeys,
  redactEndpointHost,
  runWithConcurrency,
  sendWebPushWithRetry,
} from './_push.js';

export const maxDuration = 60;

const WORKFLOW_PATH = '.github/workflows/exam-reminders.yml';

function json(res, status, body) {
  res.status(status).json(body);
}

export function examDateTime(exam) {
  const date = String(exam?.examDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const time = String(exam?.examTime || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (
    !date ||
    !time ||
    ['Not published yet', 'Better check Yourself'].includes(exam.examDate) ||
    ['Not published yet', 'Better check Yourself'].includes(exam.examTime)
  ) {
    return null;
  }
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
  return start <= String(court.through || '0000-00-00') && end >= String(court.effectiveFrom || '9999-99-99');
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
  const auth = await authorizeAutomationRequest(req, {
    allowedWorkflowPaths: [WORKFLOW_PATH],
    allowedEvents: ['schedule', 'workflow_dispatch'],
    allowSecret: true,
  });
  if (!auth.ok) return json(res, 401, { error: 'Unauthorized' });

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
  const testEndpoint = typeof body?.testEndpoint === 'string' ? body.testEndpoint.trim() : '';
  if (testEndpoint && !isSafeHttpsUrl(testEndpoint)) {
    return json(res, 400, { error: 'Invalid testEndpoint URL' });
  }

  const telemetry = createRunTelemetry('exam-countdown-reminders', { dryRun });

  try {
    let exams = Array.isArray(body?.exams) ? body.exams : null;
    let systemStatus = body?.systemStatus || null;
    if (!exams) {
      const snapshotText = await readFile(new URL('../public/data/snapshot.json', import.meta.url), 'utf8');
      const snapshot = JSON.parse(snapshotText);
      exams = Array.isArray(snapshot.exams) ? snapshot.exams : [];
      systemStatus = systemStatus || snapshot.systemStatus || {};
    }
    if (!exams.length) return json(res, 500, { error: 'Admission snapshot is empty' });

    webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);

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

    const thresholds = [
      { suffix: '1h', ms: 60 * 60 * 1000, label: 'about 1 hour' },
      { suffix: '24h', ms: 24 * 60 * 60 * 1000, label: '24 hours' },
      { suffix: '2d', ms: 2 * 24 * 60 * 60 * 1000, label: '2 days' },
      { suffix: '7d', ms: 7 * 24 * 60 * 60 * 1000, label: '7 days' },
    ];
    const now = Date.now();
    const previews = [];

    await runWithConcurrency(targets, 8, async (row) => {
      const stored = row.subscription || {};
      const marked = Array.isArray(stored.markedUniversities)
        ? [...new Set(stored.markedUniversities.filter((name) => typeof name === 'string'))]
        : [];
      const pushSubscription = {
        endpoint: stored.endpoint || row.endpoint,
        keys: stored.keys,
      };
      if (
        !marked.length ||
        !isSafeHttpsUrl(pushSubscription.endpoint) ||
        !pushSubscription.keys?.p256dh ||
        !pushSubscription.keys?.auth
      ) {
        telemetry.skipped++;
        return;
      }

      const rawSentMap =
        stored.sentExamNotifications && typeof stored.sentExamNotifications === 'object'
          ? stored.sentExamNotifications
          : {};
      const { pruned, next: sentMap } = pruneStaleSentKeys(rawSentMap, now);
      const newlySentKeys = {};
      let changed = pruned;
      let expired = false;

      for (const exam of exams) {
        const examStatus = String(exam?.examDateStatus || '').toLowerCase();
        if (
          !marked.includes(exam.universityName) ||
          suspended(exam, systemStatus) ||
          examStatus === 'cancelled' ||
          examStatus === 'canceled' ||
          examStatus === 'postponed'
        ) {
          continue;
        }
        const moment = examDateTime(exam);
        if (!moment) continue;
        const diff = moment.getTime() - now;
        if (diff <= 0) continue;

        const threshold = thresholds.find((item) => diff <= item.ms);
        if (!threshold) continue;
        const key = `${String(exam.id || exam.universityName)}-${threshold.suffix}`;
        if (sentMap[key]) {
          telemetry.duplicatesSkipped++;
          continue;
        }

        const notification = {
          title: 'Upcoming admission exam',
          body: `${exam.universityName}: ${exam.unit || 'Admission exam'} starts in ${threshold.label} (${dhakaDateTime(moment)}).`,
          url: '/calendar',
          tag: `exam-${key}`,
        };

        telemetry.notificationsAttempted++;
        if (dryRun) {
          telemetry.notificationsDelivered++;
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

        const delivery = await sendWebPushWithRetry(pushSubscription, JSON.stringify(notification), {
          ttl: 86400,
          attempts: 2,
        });

        if (delivery.ok) {
          const sentIso = new Date().toISOString();
          sentMap[key] = sentIso;
          newlySentKeys[key] = sentIso;
          changed = true;
          telemetry.notificationsDelivered++;
        } else if (delivery.expired) {
          const deleted = await deleteSubscriptionById(env, row.id);
          if (deleted) {
            telemetry.removed++;
            expired = true;
          } else {
            telemetry.failed++;
            telemetry.recordError(`Could not remove expired exam subscription ${row.id}`);
          }
          break;
        } else {
          telemetry.failed++;
          telemetry.recordError(
            `Exam delivery failed (${delivery.status || 'network'}) for ${redactEndpointHost(pushSubscription.endpoint)}`
          );
        }
      }

      if (!dryRun && changed && !expired) {
        const persistResult = await mergeSubscriptionState(env, row.id, stored, (latest) => {
          const { next: latestExamMap } = pruneStaleSentKeys(
            latest?.sentExamNotifications && typeof latest.sentExamNotifications === 'object'
              ? latest.sentExamNotifications
              : {},
            now
          );
          return {
            ...latest,
            sentExamNotifications: {
              ...latestExamMap,
              ...newlySentKeys,
            },
          };
        });
        if (!persistResult.ok) {
          telemetry.failed++;
          telemetry.persistenceFailed++;
          telemetry.recordError(
            persistResult.conflict
              ? `Concurrent update conflict persisting exam notification state for ${row.id}`
              : `Could not persist exam notification state for ${row.id}`
          );
        }
      }
    });

    telemetry.finalize();
    const ok = telemetry.failed === 0;
    return json(res, ok ? 200 : 502, {
      ok,
      dryRun,
      subscribers: targets.length,
      sent: telemetry.notificationsDelivered,
      removed: telemetry.removed,
      skipped: telemetry.skipped,
      duplicatesSkipped: telemetry.duplicatesSkipped,
      failed: telemetry.failed,
      ...(dryRun ? { previews } : {}),
      telemetry,
    });
  } catch (error) {
    console.error('Exam reminder push failed', error);
    telemetry.recordError(error?.message || 'Exam reminder push failed');
    telemetry.finalize('failed');
    return json(res, 500, { error: 'Exam reminder push failed', telemetry });
  }
}
