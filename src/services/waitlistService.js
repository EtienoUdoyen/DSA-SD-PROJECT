import { DomainError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { requireQuantity } from '../domain/validation.js';
import { requireActor } from './eventService.js';

export const WAITLIST_OFFER_MS = 10 * 60 * 1000;

export function createWaitlistService({ repository, clock, offerTimeMs = WAITLIST_OFFER_MS }) {
  async function offerNext(tierId) {
    const now = clock.now();
    return repository.offerNextWaitlistEntry(tierId, {
      offerId: newId(),
      offeredAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + offerTimeMs).toISOString(),
    });
  }

  async function expireOffer(offerId) {
    const now = clock.now();
    const result = await repository.expireWaitlistOfferAndOfferNext(offerId, now.toISOString(), {
      offerId: newId(),
      offeredAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + offerTimeMs).toISOString(),
    });
    return result.expired;
  }

  return {
    async join(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const { tierId, quantity } = input;
      requireQuantity(quantity);
      if (typeof tierId !== 'string' || tierId.trim() === '') {
        throw new DomainError('VALIDATION', 'tierId is required');
      }

      const tier = await repository.findTier(tierId.trim());
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for booking');
      }

      const result = await repository.joinWaitlistEntry({
        id: newId(),
        tierId: tierId.trim(),
        userId,
        quantity,
        createdAt: clock.now().toISOString(),
      });
      if (result.status === 'not_sold_out') {
        throw new DomainError('NOT_SOLD_OUT', 'Seats are available, so book them instead');
      }
      if (result.status === 'already_on_waitlist') {
        throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on this waitlist');
      }
      if (result.status === 'not_found') throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      return { position: result.position };
    },

    async listOffers(actorId) {
      return repository.listWaitlistOffersForUser(actorId);
    },

    async offerNext(tierId) {
      return offerNext(tierId);
    },

    async offerFreedSeats(tierId, quantity) {
      const now = clock.now();
      const result = await repository.releaseSeatsAndOfferWaitlist(tierId, quantity, {
        offerId: newId(),
        offeredAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + offerTimeMs).toISOString(),
      });
      if (!result.released) throw new Error('Could not release the booking seats');
      return result.offer;
    },

    async expireOffer(offerId) {
      return expireOffer(offerId);
    },

    async expireOffers() {
      const now = clock.now().toISOString();
      const expiredOffers = await repository.listExpiredWaitlistOffers(now);
      let expiredCount = 0;
      for (const offer of expiredOffers) {
        if (await expireOffer(offer.id)) expiredCount += 1;
      }
      return expiredCount;
    },
  };
}
