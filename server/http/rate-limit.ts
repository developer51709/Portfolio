/**
 * A crude per-IP limit, enough to keep a public form from being hammered.
 *
 * It is in memory and per process: the site runs as one long-lived Node
 * process, so that is where the count belongs. `true` means "over the limit".
 */
import type { RouteContext } from './response.ts';

interface Hit {
  count: number;
  resetAt: number;
}

export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, Hit>();

  return (context: RouteContext): boolean => {
    const ip =
      context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const now = Date.now();
    const entry = hits.get(ip);
    if (!entry || entry.resetAt < now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  };
}
