export function getPushEnv(): Record<string, string>;
export function hasRequiredPushEnv(env?: Record<string, string>): boolean;
export function redactEndpointHost(endpoint: string): string;
export function safeSecretMatch(provided: string, expected: string): boolean;
export function verifyGitHubOidcToken(token: string, options?: Record<string, unknown>): Promise<boolean>;
export function authorizeAutomationRequest(
  req: { headers?: Record<string, string | string[] | undefined> },
  options?: { allowedWorkflowPaths?: string[]; allowedEvents?: string[]; allowSecret?: boolean }
): Promise<{ ok: boolean; method: string | null }>;
export function fetchWithRetry(url: string, options?: RequestInit, retryOptions?: Record<string, unknown>): Promise<Response>;
export function loadAllSubscriptions(env?: Record<string, string>, options?: Record<string, unknown>): Promise<Array<{ id: string | number; endpoint?: string; subscription?: Record<string, unknown> }>>;
export function advanceUpdatedAt(prevUpdatedAt?: string | null): string;
export function deleteSubscriptionById(env: Record<string, string>, rowId: string | number): Promise<boolean>;
export function patchSubscriptionState(env: Record<string, string>, rowId: string | number, updatedSubscription: Record<string, unknown>): Promise<boolean>;
export function mergeSubscriptionState(
  env: Record<string, string>,
  rowId: string | number,
  fallbackStored: Record<string, unknown>,
  mutateFn: (latest: Record<string, unknown>, fallback: Record<string, unknown>) => Record<string, unknown>,
  options?: { maxAttempts?: number }
): Promise<{ ok: boolean; deleted: boolean; conflict: boolean; subscription?: Record<string, unknown> }>;
export function pruneStaleSentKeys(
  sentMap: Record<string, unknown> | null | undefined,
  nowMs?: number,
  maxAgeMs?: number
): { pruned: boolean; next: Record<string, unknown> };
export function sendWebPushWithRetry(pushSubscription: Record<string, unknown>, payloadJson: string, options?: Record<string, unknown>): Promise<{ ok: boolean; expired?: boolean; status?: number; error?: unknown }>;
export function runWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]>;
export function buildBroadcastKey(notice: Record<string, unknown>): string;
export function claimBroadcastIdempotencyKey(
  key: string,
  options?: { ttlMs?: number; inFlightTtlMs?: number }
): Promise<{
  claimed: boolean;
  store: 'upstash' | 'memory';
  durable: boolean;
  degraded: boolean;
  reason: string | null;
  lockToken: string | null;
}>;
export function confirmBroadcastIdempotencyKey(
  key: string,
  lockToken: string | null,
  options?: { ttlMs?: number }
): Promise<boolean>;
export function releaseBroadcastIdempotencyKey(
  key: string,
  lockToken: string | null
): Promise<boolean>;
export function createRunTelemetry(jobName: string, options?: { dryRun?: boolean; startedAt?: number }): Record<string, unknown>;
