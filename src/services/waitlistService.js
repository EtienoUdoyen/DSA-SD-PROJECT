import { DomainError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { requireQuantity, requireText } from '../domain/validation.js';
import { resolveClock } from '../lib/clock.js';
import { requireActor } from './eventService.js';

export const DEFAULT_OFFER_MS = 10 * 60 * 1000;

export function createWaitlistService({
  repository,
  bookingService,
  clock,
  now,
  offerMs = DEFAULT_OFFER_MS,
}) {
  const activeClock = resolveClock({ clock, now });

  async function offerNext(tierId) {
    const offered = [];
    while (true) {
      const next = await repository.findNextWaitingEntry(tierId);
      if (!next) break;

      const reserved = await repository.reserveSeats(tierId, next.quantity);
      if (!reserved) break;

      const current = activeClock.now();
      const offerExpiresAt = new Date(current.getTime() + offerMs).toISOString();
      const updated = await repository.transitionWaitlistEntry(next.id, 'waiting', {
        status: 'offered',
        offeredAt: current.toISOString(),
        offerExpiresAt,
      });

      if (!updated) {
        await repository.releaseSeats(tierId, next.quantity);
        continue;
      }

      offered.push(updated);
    }
    return offered;
  }

  async function expireSingleOffer(entry) {
    const expired = await repository.transitionWaitlistEntry(entry.id, 'offered', {
      status: 'expired',
    });
    if (!expired) return false;

    await repository.releaseSeats(entry.tierId, entry.quantity);
    await offerNext(entry.tierId);
    return true;
  }

  return {
    async join(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }

      const tierId = requireText(input.tierId, 'tierId');
      const quantity = input.quantity === undefined ? 1 : input.quantity;
      requireQuantity(quantity);

      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');

      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for waitlist');
      }

      const seatsLeft = tier.capacity - tier.sold;
      if (seatsLeft >= quantity) {
        throw new DomainError('NOT_SOLD_OUT', 'Seats are still available for this tier');
      }

      const existing = await repository.findActiveWaitlistEntry(tierId, userId);
      if (existing) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
      }

      const entry = {
        id: newId(),
        tierId,
        eventId: event.id,
        userId,
        quantity,
        status: 'waiting',
        createdAt: activeClock.now().toISOString(),
      };

      return repository.insertWaitlistEntry(entry);
    },

    async listForUser(actorId) {
      const userId = requireActor(actorId);
      return repository.listWaitlistByUser(userId);
    },

    offerNext,

    async expireOffers() {
      const nowIso = activeClock.now().toISOString();
      const expiredEntries = await repository.listExpiredOffers(nowIso);
      let count = 0;
      for (const entry of expiredEntries) {
        if (await expireSingleOffer(entry)) {
          count += 1;
        }
      }
      return count;
    },

    async accept(actorId, entryId) {
      const userId = requireActor(actorId);
      const entry = await repository.findWaitlistEntryById(entryId);
      if (!entry || entry.userId !== userId) {
        throw new DomainError('NOT_FOUND', 'Waitlist entry not found');
      }

      const currentMs = activeClock.now().getTime();
      if (entry.status === 'expired') {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }

      if (entry.status === 'offered' && new Date(entry.offerExpiresAt).getTime() <= currentMs) {
        await expireSingleOffer(entry);
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }

      if (entry.status !== 'offered') {
        throw new DomainError('INVALID_STATE', 'This waitlist entry does not have an active offer');
      }

      const accepted = await repository.transitionWaitlistEntry(entry.id, 'offered', {
        status: 'accepted',
      });
      if (!accepted) {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer is no longer available');
      }

      const booking = await bookingService.createBookingFromHeldSeats({
        userId,
        tierId: entry.tierId,
        quantity: entry.quantity,
      });

      return { entry: accepted, booking };
    },
  };
}
