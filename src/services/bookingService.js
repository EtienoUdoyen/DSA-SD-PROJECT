import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { BOOKING_HOLD_MS } from '../config.js';
import { createClock } from '../lib/clock.js';
import { createSeatService } from './seatService.js';
import { createWaitlistService } from './waitlistService.js';
import { requireActor } from './eventService.js';
import { signTicketToken } from '../lib/ticketToken.js';

function toPublicBooking(booking, holdTimeMs, ticketSecret, authSecret) {
  const { id, userId, chargeId, ...visible } = booking;
  return {
    ...visible,
    holdUntil: booking.holdUntil ?? new Date(new Date(booking.createdAt).getTime() + holdTimeMs).toISOString(),
    ...(booking.status === 'paid'
      ? {
          ticketToken: signTicketToken(
            booking.reference,
            new Date(booking.paidAt ?? booking.createdAt),
            ticketSecret,
            authSecret,
          ),
        }
      : {}),
  };
}

export function createBookingService({
  repository,
  paymentGateway,
  clock = createClock(),
  holdTimeMs = BOOKING_HOLD_MS,
  waitlistService,
  seatService,
  ticketSecret = process.env.TICKET_SECRET,
  authSecret,
}) {
  const waitlist = waitlistService ?? createWaitlistService({ repository, clock });
  const seats = seatService ?? createSeatService({ waitlistService: waitlist });

  async function getOwnBooking(actorId, reference) {
    const booking = await repository.findBookingByReference(String(reference).toUpperCase());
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

  async function createBookingRecord({ userId, event, tierId, quantity, amountCents, status = 'pending' }) {
    const now = clock.now();
    const booking = {
      id: newId(),
      reference: await uniqueReference(),
      userId,
      eventId: event.id,
      tierId,
      quantity,
      amountCents,
      status,
      createdAt: now.toISOString(),
      holdUntil: new Date(now.getTime() + holdTimeMs).toISOString(),
    };
    return repository.insertBooking(booking);
  }

  function refundFor(booking, event) {
    return calculateRefund({
      amountCents: booking.amountCents,
      startsAt: event.startsAt,
      now: clock.now(),
    });
  }

  async function expirePending(reference) {
    const booking = await repository.findBookingByReference(String(reference).toUpperCase());
    if (!booking || booking.status !== 'pending') return false;
    const now = clock.now();
    if (now.getTime() < new Date(booking.createdAt).getTime() + holdTimeMs) return false;
    const expiredAt = now.toISOString();
    const cancelled = { ...booking, status: 'cancelled', cancelledAt: expiredAt, expiredAt };
    if (!(await repository.compareAndSetBookingStatus(cancelled, 'pending'))) return false;
    await seats.releaseSeats(booking.tierId, booking.quantity);
    return true;
  }

  return {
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

      if (!(await repository.reserveSeats(tierId, quantity))) {
        throw soldOutError((await repository.findTier(tierId)) ?? tier);
      }

      try {
        const booking = await createBookingRecord({
          userId,
          event,
          tierId,
          quantity,
          amountCents: tier.priceCents * quantity,
        });
        return toPublicBooking(booking, holdTimeMs, ticketSecret, authSecret);
      } catch (error) {
        await repository.releaseSeats(tierId, quantity);
        throw error;
      }
    },

    async listMine(actorId) {
      const bookings = await repository.listBookingsForUser(requireActor(actorId));
      return Promise.all(
        bookings.map(async (booking) => {
          const [event, tier] = await Promise.all([
            repository.findEvent(booking.eventId),
            repository.findTier(booking.tierId),
          ]);
          return {
            ...toPublicBooking(booking, holdTimeMs, ticketSecret, authSecret),
            event: event && { title: event.title, city: event.city, venue: event.venue, startsAt: event.startsAt },
            tierName: tier?.name,
          };
        }),
      );
    },

    async getBooking(actorId, reference) {
      return toPublicBooking(await getOwnBooking(requireActor(actorId), reference), holdTimeMs, ticketSecret, authSecret);
    },

    async listBookings(actorId) {
      return (await repository.listBookingsForUser(requireActor(actorId))).map((booking) =>
        toPublicBooking(booking, holdTimeMs, ticketSecret, authSecret),
      );
    },

    async pay(actorId, reference, input) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      if (booking.expiredAt) throw new DomainError('BOOKING_EXPIRED', 'This booking has expired');
      if (
        booking.status === 'pending' &&
        clock.now().getTime() >= new Date(booking.createdAt).getTime() + holdTimeMs
      ) {
        await expirePending(booking.reference);
        throw new DomainError('BOOKING_EXPIRED', 'This booking has expired');
      }
      assertTransition(booking.status, 'paid');

      const paymentToken = requireText(input?.paymentToken, 'paymentToken');

      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        paymentToken,
        idempotencyKey: booking.reference,
      });
      if (charge.status !== 'succeeded') {
        throw new DomainError('PAYMENT_DECLINED', 'The card was declined. Try another card.');
      }

      const paid = { ...booking, status: 'paid', chargeId: charge.chargeId, paidAt: clock.now().toISOString() };
      return toPublicBooking(await repository.updateBooking(paid), holdTimeMs, ticketSecret, authSecret);
    },

    async previewCancellation(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      if (booking.status === 'pending') {
        assertTransition(booking.status, 'cancelled');
        return { reference: booking.reference, refundAmountCents: 0 };
      }
      assertTransition(booking.status, 'refunded');
      const event = await repository.findEvent(booking.eventId);
      if (!event) throw new DomainError('NOT_FOUND', 'Event not found');
      return { reference: booking.reference, refundAmountCents: refundFor(booking, event) };
    },

    async cancel(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      const cancelledAt = clock.now().toISOString();
      if (booking.status === 'pending') {
        assertTransition(booking.status, 'cancelled');
        const cancelled = { ...booking, status: 'cancelled', cancelledAt };
        if (!(await repository.compareAndSetBookingStatus(cancelled, 'pending'))) {
          throw new DomainError('INVALID_TRANSITION', 'This booking has already changed');
        }
        await seats.releaseSeats(booking.tierId, booking.quantity);
        return toPublicBooking(cancelled, holdTimeMs, ticketSecret, authSecret);
      }

      assertTransition(booking.status, 'refunded');
      const event = await repository.findEvent(booking.eventId);
      if (!event) throw new DomainError('NOT_FOUND', 'Event not found');
      const refundAmountCents = refundFor(booking, event);
      const refund = await paymentGateway.refund({
        chargeId: booking.chargeId,
        amountCents: refundAmountCents,
        idempotencyKey: `refund:${booking.reference}`,
      });
      if (refund.status !== 'succeeded') {
        throw new DomainError('REFUND_FAILED', 'The refund could not be completed');
      }

      const refunded = { ...booking, status: 'refunded', cancelledAt };
      if (!(await repository.compareAndSetBookingStatus(refunded, 'paid'))) {
        throw new DomainError('INVALID_TRANSITION', 'This booking has already changed');
      }
      await seats.releaseSeats(booking.tierId, booking.quantity);
      return { ...toPublicBooking(refunded, holdTimeMs, ticketSecret, authSecret), refundAmountCents };
    },

    expire: expirePending,

    async acceptWaitlistOffer(actorId, offerId) {
      const userId = requireActor(actorId);
      let offer = await repository.findWaitlistOffer(offerId);
      if (!offer || offer.userId !== userId) throw new DomainError('NOT_FOUND', 'Waitlist offer not found');
      if (offer.status === 'expired') throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      if (offer.status !== 'offered') throw new DomainError('INVALID_STATE', 'This waitlist offer is no longer available');

      const now = clock.now();
      if (new Date(offer.expiresAt).getTime() <= now.getTime()) {
        await waitlist.expireOffer(offerId);
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }

      const tier = await repository.findTier(offer.tierId);
      const event = tier && (await repository.findEvent(tier.eventId));
      if (!tier || !event) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const booking = {
        id: newId(),
        reference: await uniqueReference(),
        userId,
        eventId: event.id,
        tierId: tier.id,
        quantity: offer.quantity,
        amountCents: tier.priceCents * offer.quantity,
        status: 'pending',
        createdAt: now.toISOString(),
        holdUntil: new Date(now.getTime() + holdTimeMs).toISOString(),
      };
      const accepted = await repository.acceptWaitlistOffer(offerId, userId, booking, now.toISOString());
      if (!accepted) {
        offer = await repository.findWaitlistOffer(offerId);
        if (!offer || new Date(offer.expiresAt).getTime() <= clock.now().getTime()) {
          await waitlist.expireOffer(offerId);
          throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
        }
        throw new DomainError('INVALID_STATE', 'This waitlist offer is no longer available');
      }
      await waitlist.offerNext(offer.tierId);
      return toPublicBooking(accepted, holdTimeMs, ticketSecret, authSecret);
    },
  };
}
