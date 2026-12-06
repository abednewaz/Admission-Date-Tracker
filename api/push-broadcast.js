import webpush from 'web-push';
import { isSafeHttpsUrl, parseJsonBody } from './_rateLimit.js';
import {
  authorizeAutomationRequest,
  buildBroadcastKey,
  claimBroadcastIdempotencyKey,
  confirmBroadcastIdempotencyKey,
  createRunTelemetry,
  deleteSubscriptionById,
  getPushEnv,
  hasRequiredPushEnv,
  loadAllSubscriptions,
  mergeSubscriptionState,
  pruneStaleSentKeys,
  redactEndpointHost,
  releaseBroadcastIdempotencyKey,
  runWithConcurrency,
  sendWebPushWithRetry,
} from './_push.js';

export const maxDuration = 60;

const GITHUB_WORKFLOW_PATHS = [
  '.github/workflows/notice-check.yml',
  '.github/workflows/admission-date-check.yml',
  '.github/workflows/admin-broadcast.yml',
];

function json(res, status, body) {
  res.status(status).json(body);
}

const POSTGRAD_NOTICE = /post\s*graduate|postgraduate|phd|\bm\.?\s*(?:phil|pharm|ed|sc|engg?|arch|com|ss)\b|\bmss\b|\bmba\b|\bemba\b|\bms\b|\bma\b|\bmds\b|masters?|master of (?:science|education|pharmacy|arts|social science)|মাস্টার\s+অব|মাস্টার্স|এম\.?\s*এড|এম\.?\s*এসসি|এম\.?\s*এস|এম\.?\s*ফিল|এম\.?\s*ফার্ম|এমফিল|এম\.ফিল|এমডিএস|এম\.?\s*এ(?:\s|$)|এম\.?\s*ডিএস|পিএইচডি|স্নাতকোত্তর/i;
const FOREIGN_NOTICE = /foreign students?|international students?|foreign applicants?|international applicants?/i;
const ADMISSION_NOTICE = /admission|ভর্তি|ভর্তির|ভর্তি পরীক্ষা/i;
const NON_ADMISSION_NOTICE = /scholarship|tender|procurement|recruitment|project proposal|প্রকল্প\s+প্রস্তাব|প্রস্তাব\s+আহ্বান|ইউজিসি|দরপত্র|টেন্ডার|নিয়োগ|নিয়োগ/i;

export function isUndergraduateNotice(notice) {
  const title = String(notice?.title || '');
  const summary = String(notice?.summary || '');
  if (!ADMISSION_NOTICE.test(title)) return false;
  if (NON_ADMISSION_NOTICE.test(title)) return false;
  if (POSTGRAD_NOTICE.test(`${title} ${summary}`)) return false;
  if (FOREIGN_NOTICE.test(`${title} ${summary}`)) return false;
  return true;
}

function resolveClickUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return '/notices';
  if (value.startsWith('/') || value.startsWith('./')) {
    return value === './' ? '/' : value;
  }
  return isSafeHttpsUrl(value) ? value : '/notices';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  const auth = await authorizeAutomationRequest(req, {
    allowedWorkflowPaths: GITHUB_WORKFLOW_PATHS,
    allowedEvents: ['schedule', 'workflow_dispatch', 'push'],
    allowSecret: true,
  });
  if (!auth.ok) return json(res, 401, { error: 'Unauthorized' });

  const env = getPushEnv();
  if (!hasRequiredPushEnv(env)) {
    return json(res, 500, { error: 'Push environment variables are missing' });
  }

  let notice;
  try {
    notice = parseJsonBody(req);
  } catch {
    return json(res, 400, { error: 'Invalid JSON request body' });
  }

  const dryRun = notice?.dryRun === true;
  const force = notice?.force === true;
  const isAdminBroadcast = notice?.type === 'admin';
  const testEndpoint = typeof notice?.testEndpoint === 'string' ? notice.testEndpoint.trim() : '';
  if (testEndpoint && !isSafeHttpsUrl(testEndpoint)) {
    return json(res, 400, { error: 'Invalid testEndpoint URL' });
  }

  const telemetry = createRunTelemetry(isAdminBroadcast ? 'admin-broadcast' : 'notice-broadcast', { dryRun });
  let claimedKey = null;
  let lockToken = null;

  try {
    if (!notice?.title || typeof notice.title !== 'string' || !notice.title.trim()) {
      return json(res, 400, { error: 'Notice title is required' });
    }

    if (!isAdminBroadcast && !isUndergraduateNotice(notice)) {
      telemetry.skipped++;
      telemetry.finalize('skipped');
      return json(res, 200, {
        ok: true,
        skipped: true,
        reason: 'Not an undergraduate admission notice',
        telemetry,
      });
    }

    const broadcastKey = buildBroadcastKey(notice);
    let idempotency = {
      store: dryRun || force ? 'bypassed' : 'memory',
      durableBatchLock: false,
      perSubscriberDurable: !dryRun && !force,
      degraded: false,
      reason: dryRun ? 'dry_run' : force ? 'forced' : null,
    };

    if (!dryRun && !force) {
      const claim = await claimBroadcastIdempotencyKey(broadcastKey);
      idempotency = {
        store: claim.store,
        durableBatchLock: claim.durable,
        perSubscriberDurable: true,
        degraded: claim.degraded,
        ...(claim.reason ? { reason: claim.reason } : {}),
      };
      telemetry.idempotency = idempotency;

      if (!claim.claimed) {
        telemetry.duplicatesSkipped++;
        telemetry.finalize('skipped');
        return json(res, 200, {
          ok: true,
          skipped: true,
          duplicate: true,
          reason: 'Broadcast notice was already processed',
          broadcastKey,
          idempotency,
          telemetry,
        });
      }
      claimedKey = broadcastKey;
      lockToken = claim.lockToken;
    } else {
      telemetry.idempotency = idempotency;
    }

    const appOnly = notice.appOnly === true;
    const clickUrl = resolveClickUrl(notice.url);
    const payloadTitle = isAdminBroadcast
      ? String(notice.title).trim().slice(0, 140)
      : 'New Admission Notice';
    const payloadBody = isAdminBroadcast
      ? String(notice.body || notice.summary || notice.title).trim().slice(0, 400)
      : `${notice.university ? `${notice.university}: ` : ''}${notice.title}`.slice(0, 400);
    const payloadJson = JSON.stringify({
      title: payloadTitle,
      body: payloadBody,
      url: clickUrl,
      tag: `${isAdminBroadcast ? 'admin' : 'notice'}-${broadcastKey.slice(0, 32)}`,
    });

    webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);

    let subscriptions;
    try {
      subscriptions = await loadAllSubscriptions(env);
    } catch (loadErr) {
      if (claimedKey && lockToken) {
        await releaseBroadcastIdempotencyKey(claimedKey, lockToken);
        claimedKey = null;
      }
      telemetry.recordError(loadErr?.message || 'Could not load subscriptions');
      telemetry.finalize('failed');
      return json(res, 502, { error: 'Could not load subscriptions', idempotency, telemetry });
    }

    const targets = testEndpoint
      ? subscriptions.filter((row) => String(row.subscription?.endpoint || row.endpoint || '') === testEndpoint)
      : subscriptions;
    telemetry.recordsChecked = targets.length;
    const nowMs = Date.now();
    const sentAtIso = new Date(nowMs).toISOString();

    await runWithConcurrency(targets, 8, async (row) => {
      const stored = row.subscription || {};
      if (appOnly && stored.isAppInstalled !== true) {
        telemetry.skipped++;
        return;
      }
      const pushSubscription = { endpoint: stored.endpoint || row.endpoint, keys: stored.keys };
      if (!isSafeHttpsUrl(pushSubscription.endpoint) || !pushSubscription.keys?.p256dh || !pushSubscription.keys?.auth) {
        telemetry.skipped++;
        return;
      }

      const { next: sentBroadcasts } = pruneStaleSentKeys(
        stored.sentBroadcasts && typeof stored.sentBroadcasts === 'object' ? stored.sentBroadcasts : {},
        nowMs
      );
      if (!force && sentBroadcasts[broadcastKey]) {
        telemetry.duplicatesSkipped++;
        telemetry.skipped++;
        return;
      }

      telemetry.notificationsAttempted++;
      if (dryRun) {
        telemetry.notificationsDelivered++;
        return;
      }

      const delivery = await sendWebPushWithRetry(pushSubscription, payloadJson, { ttl: 86400, attempts: 2 });
      if (delivery.ok) {
        telemetry.notificationsDelivered++;
        const persistResult = await mergeSubscriptionState(env, row.id, stored, (latest) => {
          const { next: latestBroadcasts } = pruneStaleSentKeys(
            latest?.sentBroadcasts && typeof latest.sentBroadcasts === 'object' ? latest.sentBroadcasts : {},
            nowMs
          );
          return {
            ...latest,
            sentBroadcasts: {
              ...latestBroadcasts,
              [broadcastKey]: sentAtIso,
            },
          };
        });
        if (!persistResult.ok) {
          telemetry.failed++;
          telemetry.persistenceFailed++;
          telemetry.recordError(
            persistResult.conflict
              ? `Concurrent update conflict persisting broadcast dedup state for ${row.id}`
              : `Could not persist broadcast dedup state for ${row.id}`
          );
        }
      } else if (delivery.expired) {
        const deleted = await deleteSubscriptionById(env, row.id);
        if (deleted) telemetry.removed++;
        else {
          telemetry.failed++;
          telemetry.recordError(`Could not remove expired push subscription ${row.id}`);
        }
      } else {
        telemetry.failed++;
        telemetry.recordError(
          `Broadcast failed (${delivery.status || 'network'}) for ${redactEndpointHost(pushSubscription.endpoint)}`
        );
      }
    });

    if (claimedKey && lockToken) {
      if (telemetry.failed > 0) {
        await releaseBroadcastIdempotencyKey(claimedKey, lockToken);
      } else {
        await confirmBroadcastIdempotencyKey(claimedKey, lockToken);
      }
      claimedKey = null;
    }

    if (!dryRun && !force && targets.length > 0 && telemetry.notificationsAttempted === 0 && telemetry.duplicatesSkipped > 0) {
      telemetry.finalize('skipped');
      return json(res, 200, {
        ok: true,
        skipped: true,
        duplicate: true,
        reason: 'All target subscribers already received this broadcast',
        broadcastKey,
        idempotency,
        sent: 0,
        removed: telemetry.removed,
        skippedCount: telemetry.skipped,
        duplicatesSkipped: telemetry.duplicatesSkipped,
        failed: telemetry.failed,
        persistenceFailed: telemetry.persistenceFailed,
        telemetry,
      });
    }

    telemetry.finalize();
    const ok = telemetry.failed === 0;
    return json(res, ok ? 200 : 502, {
      ok,
      dryRun,
      broadcastKey,
      idempotency,
      sent: telemetry.notificationsDelivered,
      removed: telemetry.removed,
      skipped: telemetry.skipped,
      duplicatesSkipped: telemetry.duplicatesSkipped,
      failed: telemetry.failed,
      persistenceFailed: telemetry.persistenceFailed,
      telemetry,
    });
  } catch (error) {
    if (claimedKey && lockToken) {
      await releaseBroadcastIdempotencyKey(claimedKey, lockToken).catch(() => {});
    }
    console.error('Broadcast failed', error);
    telemetry.recordError(error?.message || 'Broadcast failed');
    telemetry.finalize('failed');
    return json(res, 500, { error: 'Broadcast failed', telemetry });
  }
}
