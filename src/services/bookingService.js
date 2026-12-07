import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { resolveClock } from '../lib/clock.js';
import { signTicketToken } from '../lib/ticketToken.js';
import { requireActor } from './eventService.js';
import { createSeatService } from './seatService.js';

export const DEFAULT_HOLD_MS = 10 * 60 * 1000;



export function createBookingService({
  repository,
  paymentGateway,
  seatService = createSeatService({ repository }),
  clock,
  now,
  holdMs = DEFAULT_HOLD_MS,
}) {
  const activeClock = resolveClock({ clock, now });

  function toPublicBooking(booking) {
    const { id, userId, chargeId, refundId, ...visible } = booking;
    if (visible.status === 'paid') {
      visible.ticketToken = signTicketToken(visible.reference, activeClock.now());
    }
    return visible;
  }

  async function getOwnBooking(actorId, reference) {
    const booking = await repository.findBookingByReference(
      String(reference).toUpperCase(),
    );

    if (!booking || booking.userId !== actorId) {
      throw new DomainError('NOT_FOUND', 'Booking not found');
    }

    return booking;
  }

  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  function isBookingExpired(booking, currentMs) {
    if (booking.status !== 'pending') return false;
    const deadlineMs = booking.holdUntil
      ? new Date(booking.holdUntil).getTime()
      : new Date(booking.createdAt).getTime() + holdMs;
    return deadlineMs <= currentMs;
  }

  async function expireSingleBooking(booking) {
    const cancelled = await repository.transitionBooking(booking.reference, 'pending', {
      status: 'cancelled',
      cancelledAt: activeClock.now().toISOString(),
    });
    if (!cancelled) return false;

    await seatService.release(booking.tierId, booking.quantity);
    return true;
  }

  async function createBookingFromHeldSeats({ userId, tierId, quantity }) {
    const tier = await repository.findTier(tierId);
    if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
    const event = await repository.findEvent(tier.eventId);
    if (!event || event.status !== 'published') {
      throw new DomainError('INVALID_STATE', 'This event is not open for booking');
    }

    const createdAt = activeClock.now();
    const booking = {
      id: newId(),
      reference: await uniqueReference(),
      userId,
      eventId: event.id,
      tierId,
      quantity,
      amountCents: tier.priceCents * quantity,
      status: 'pending',
      createdAt: createdAt.toISOString(),
      holdUntil: new Date(createdAt.getTime() + holdMs).toISOString(),
    };

    try {
      return toPublicBooking(await repository.insertBooking(booking));
    } catch (error) {
      await seatService.release(tierId, quantity);
      throw error;
    }
  }

  return {
    createBookingFromHeldSeats,

    async book(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const { tierId, quantity } = input;
      requireText(tierId, 'tierId');
      requireQuantity(quantity);

      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for booking');
      }

      if (!(await seatService.reserve(tierId, quantity))) {
        throw soldOutError((await repository.findTier(tierId)) ?? tier);
      }

      return createBookingFromHeldSeats({ userId, tierId, quantity });
    },

    async getBooking(actorId, reference) {
      return toPublicBooking(await getOwnBooking(requireActor(actorId), reference));
    },

    async listBookings(actorId) {
      return (await repository.listBookingsByUser(requireActor(actorId))).map(toPublicBooking);
    },

    async pay(actorId, reference, input) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      assertTransition(booking.status, 'paid');

      if (isBookingExpired(booking, activeClock.now().getTime())) {
        await expireSingleBooking(booking);
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
      }

      const paymentToken = requireText(input?.paymentToken, 'paymentToken');

      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        paymentToken,
        idempotencyKey: booking.reference,
      });
      if (charge.status !== 'succeeded') {
        throw new DomainError('PAYMENT_DECLINED', 'The card was declined. Try another card.');
      }

      const paid = {
        ...booking,
        status: 'paid',
        chargeId: charge.chargeId,
        paidAt: activeClock.now().toISOString(),
      };
      return toPublicBooking(await repository.updateBooking(paid));
    },

    async cancel(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);

      if (booking.status === 'pending') {
        assertTransition('pending', 'cancelled');
        const cancelled = await repository.transitionBooking(booking.reference, 'pending', {
          status: 'cancelled',
          cancelledAt: activeClock.now().toISOString(),
        });
        if (!cancelled) {
          throw new DomainError('INVALID_TRANSITION', 'Booking cannot be cancelled');
        }
        await seatService.release(booking.tierId, booking.quantity);
        return toPublicBooking(cancelled);
      }

      if (booking.status === 'paid') {
        assertTransition('paid', 'refunded');
        const event = await repository.findEvent(booking.eventId);
        const refundCents = calculateRefund({
          amountCents: booking.amountCents,
          startsAt: event.startsAt,
          now: activeClock.now(),
        });

        const refunded = await repository.transitionBooking(booking.reference, 'paid', {
          status: 'refunded',
          cancelledAt: activeClock.now().toISOString(),
          refundCents,
        });
        if (!refunded) {
          throw new DomainError('INVALID_TRANSITION', 'Booking has already been cancelled or refunded');
        }

        const refund = await paymentGateway.refund({
          chargeId: booking.chargeId,
          amountCents: refundCents,
          idempotencyKey: booking.reference,
        });

        const updated = refund?.refundId
          ? await repository.updateBooking({ ...refunded, refundId: refund.refundId })
          : refunded;

        await seatService.release(booking.tierId, booking.quantity);
        return toPublicBooking(updated);
      }

      assertTransition(booking.status, 'cancelled');
    },

    async expirePendingBookings() {
      const currentMs = activeClock.now().getTime();
      const pending = await repository.listPendingBookings();
      let expiredCount = 0;
      for (const booking of pending) {
        if (isBookingExpired(booking, currentMs) && (await expireSingleBooking(booking))) {
          expiredCount += 1;
        }
      }
      return expiredCount;
    },
  };
}
