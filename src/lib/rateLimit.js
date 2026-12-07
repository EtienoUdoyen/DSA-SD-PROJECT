import { DomainError } from '../domain/errors.js';
import { resolveClock } from './clock.js';

export function getClientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return request.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter({ maxAttempts = 10, windowMs = 60_000, clock, now } = {}) {
  const activeClock = resolveClock({ clock, now });
  const hits = new Map();

  return {
    check(key) {
      const currentMs = activeClock.now().getTime();
      const windowStart = currentMs - windowMs;
      const timestamps = (hits.get(key) ?? []).filter((ts) => ts > windowStart);

      if (timestamps.length >= maxAttempts) {
        hits.set(key, timestamps);
        throw new DomainError('RATE_LIMITED', 'Too many attempts. Please try again later.');
      }

      timestamps.push(currentMs);
      hits.set(key, timestamps);
    },
  };
}
