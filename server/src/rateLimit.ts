import type { NextFunction, Request, Response } from "express";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const cleanupTimer = setInterval(() => {
  const current = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= current) {
      buckets.delete(key);
    }
  }
}, 60_000);
cleanupTimer.unref();

export const rateLimit = (
  name: string,
  max: number,
  windowMs: number,
  keyOf: (req: Request, res: Response) => string = (req) => req.ip ?? "unknown",
) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${name}:${keyOf(req, res)}`;
    const current = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= current) {
      buckets.set(key, { count: 1, resetAt: current + windowMs });
      next();
      return;
    }
    if (bucket.count >= max) {
      const retryAfter = Math.ceil((bucket.resetAt - current) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`,
      });
      return;
    }
    bucket.count += 1;
    next();
  };
};

interface LoginFailure {
  failures: number;
  lockedUntil: number;
}

const loginFailures = new Map<string, LoginFailure>();
export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_LOCK_MS = 60_000;

export const loginLockRemaining = (key: string): number => {
  const entry = loginFailures.get(key);
  if (!entry) {
    return 0;
  }
  const remaining = entry.lockedUntil - Date.now();
  if (entry.failures >= MAX_LOGIN_FAILURES && remaining > 0) {
    return remaining;
  }
  return 0;
};

export const recordLoginFailure = (key: string): void => {
  const entry = loginFailures.get(key);
  const expired = entry ? entry.lockedUntil > 0 && entry.lockedUntil <= Date.now() : false;
  const failures = !entry || expired ? 1 : entry.failures + 1;
  loginFailures.set(key, {
    failures,
    lockedUntil: failures >= MAX_LOGIN_FAILURES ? Date.now() + LOGIN_LOCK_MS : 0,
  });
};

export const clearLoginFailures = (key: string): void => {
  loginFailures.delete(key);
};
