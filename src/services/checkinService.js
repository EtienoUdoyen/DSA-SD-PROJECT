import { DomainError } from '../domain/errors.js';
import { resolveClock } from '../lib/clock.js';
import { verifyTicketToken } from '../lib/ticketToken.js';
import { requireText } from '../domain/validation.js';

export function createCheckinService({
  repository,
  clock,
  now,
  ticketSecret = process.env.TICKET_SECRET,
  authSecret,
}) {
  const activeClock = resolveClock({ clock, now });

  return {
    async checkIn(input) {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }

      const token = requireText(input.token, 'token');
      const expectedEventId =
        input.eventId !== undefined && input.eventId !== ''
          ? requireText(input.eventId, 'eventId')
          : undefined;

      const claims = verifyTicketToken(token, ticketSecret, authSecret);
      if (!claims) {
        throw new DomainError('INVALID', 'Ticket QR code is invalid or forged');
      }

      if (expectedEventId) {
        const existing = await repository.findBookingByReference(claims.ref);
        if (!existing) {
          throw new DomainError('INVALID', 'Ticket booking does not exist');
        }
        if (existing.eventId !== expectedEventId) {
          throw new DomainError('WRONG_EVENT', 'This ticket belongs to a different event');
        }
      }

      const checkedInAt = activeClock.now().toISOString();
      const updated = await repository.checkInBooking(claims.ref, checkedInAt);

      if (!updated) {
        const current = await repository.findBookingByReference(claims.ref);
        if (!current) {
          throw new DomainError('INVALID', 'Ticket booking does not exist');
        }
        if (current.status === 'checked_in') {
          throw new DomainError(
            'ALREADY_CHECKED_IN',
            `Ticket was already checked in at ${current.checkedInAt}`,
          );
        }
        throw new DomainError(
          'INVALID_TRANSITION',
          `Ticket cannot be checked in while status is ${current.status}`,
        );
      }

      const event = await repository.findEvent(updated.eventId);
      const tier = await repository.findTier(updated.tierId);

      return {
        reference: updated.reference,
        eventId: updated.eventId,
        eventTitle: event?.title,
        tierName: tier?.name,
        quantity: updated.quantity,
        status: updated.status,
        checkedInAt: updated.checkedInAt,
      };
    },
  };
}
