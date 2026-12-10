export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
  resetAt: number;
  store?: 'upstash' | 'memory';
}

export interface RateLimitOptions {
  scope: string;
  limit: number;
  windowMs: number;
}

export function isProductionRuntime(): boolean;

export function applyRateLimit(
  req: { headers?: Record<string, string | string[] | undefined>; ip?: string; socket?: { remoteAddress?: string } },
  res: { setHeader(name: string, value: string): void },
  options: RateLimitOptions
): Promise<RateLimitResult>;

export function isSafeHttpsUrl(rawUrl: unknown, allowedHosts?: string[] | null): boolean;

export function parseJsonBody(req: { body?: unknown }): Record<string, unknown>;
