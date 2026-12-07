import { DomainError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function calculateRefund({ amountCents, startsAt, now }) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new DomainError('VALIDATION', 'amountCents must be a whole non-negative number');
  }

  const startTime = new Date(startsAt).getTime();
  const nowTime = new Date(now).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(nowTime)) {
    throw new DomainError('VALIDATION', 'startsAt and now must be valid dates');
  }
  if (nowTime >= startTime) {
    throw new DomainError('EVENT_STARTED', 'The event has already started');
  }

  const timeUntilStart = startTime - nowTime;
  if (timeUntilStart >= 7 * DAY_MS) return amountCents;
  if (timeUntilStart >= 2 * DAY_MS) return Math.floor(amountCents / 2);
  return 0;
}
