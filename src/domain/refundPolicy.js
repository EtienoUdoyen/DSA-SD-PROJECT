import { DomainError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function calculateRefund({ amountCents, startsAt, now }) {
  const startMs = new Date(startsAt).getTime();
  const nowMs = new Date(now).getTime();

  if (Number.isNaN(startMs) || Number.isNaN(nowMs)) {
    throw new DomainError('VALIDATION', 'Invalid event start or current timestamp');
  }

  const msBeforeStart = startMs - nowMs;
  if (msBeforeStart <= 0) {
    throw new DomainError('EVENT_STARTED', 'Cannot cancel a booking after the event has started');
  }

  if (msBeforeStart >= 7 * DAY_MS) {
    return amountCents;
  }
  if (msBeforeStart >= 2 * DAY_MS) {
    return Math.floor(amountCents * 0.5);
  }
  return 0;
}
