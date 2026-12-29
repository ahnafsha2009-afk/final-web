import type { NextFunction, Request, Response } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message?: string;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, BucketEntry>();
  const windowMs = Math.max(1000, options.windowMs);
  const max = Math.max(1, options.max);
  const message = options.message || 'Too many requests. Please wait a moment and try again.';

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }
  }, Math.min(windowMs, 60_000));
  cleanup.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').trim();
    const key = `${options.keyPrefix}:${clientIp}`;

    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (buckets.size > 10_000) {
        // Bound map growth under abusive distributed floods
        buckets.clear();
      }
      entry = { count: 1, resetAt: now + windowMs };
      buckets.set(key, entry);
    } else {
      entry.count += 1;
    }

    const remaining = Math.max(0, max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: message,
        code: 'RATE_LIMITED',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}
