import { NextFunction, Request, Response } from "express";

/**
 * Small in-memory limiter, one counter per key and time window. It is enough for
 * the single server instance this system runs on.
 */
export function rateLimit(options: {
  max: number;
  windowMs: number;
  key?: (req: Request) => string;
  /** Count only answers with status 401, for example wrong passwords. */
  onlyFailedLogins?: boolean;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 10_000) {
      for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
    }

    const key = options.key?.(req) ?? String(req.ip);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      hits.set(key, entry);
    }

    if (entry.count >= options.max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({ success: false, message: "Too many attempts. Please try again later." });
    }

    const counter = entry;
    if (options.onlyFailedLogins) {
      res.on("finish", () => {
        if (res.statusCode === 401) counter.count++;
      });
    } else {
      counter.count++;
    }
    next();
  };
}
