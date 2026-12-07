// Build 4: a repository that keeps everything in memory.
// It only reads and writes. Every rule lives in the services.
// Build 5 adds src/repositories/sqlite.js with the same async methods. The
// server uses SQLite; this one stays for fast tests and comparison.
//
// Records are copied in and out, so a caller can never change stored data by
// editing an object it was handed. That is how a real database behaves too.

const copy = (record) => (record === undefined ? undefined : structuredClone(record));

export function createMemoryRepository() {
  const users = new Map(); // userId -> user
  const events = new Map(); // eventId -> event
  const tiers = new Map(); // tierId -> tier
  const bookings = new Map(); // reference -> booking  (O(1) lookup by reference)
  const waitlistEntries = new Map(); // waitlistEntryId -> entry, in join order

  const entryCopy = (entry) => copy(entry);
  const findOffer = (offerId) =>
    [...waitlistEntries.values()].find((entry) => entry.offerId === offerId && entry.status === 'offered');
  const findWaitlistOffer = (offerId) =>
    [...waitlistEntries.values()].find((entry) => entry.offerId === offerId);

  function offerFirstQueuedEntry(tierId, offer) {
    const tier = tiers.get(tierId);
    if (!tier) return undefined;
    const entry = [...waitlistEntries.values()].find(
      (candidate) => candidate.tierId === tierId && candidate.status === 'queued',
    );
    if (!entry || tier.capacity - tier.sold < entry.quantity) return undefined;
    tier.sold += entry.quantity;
    Object.assign(entry, {
      status: 'offered',
      offerId: offer.offerId,
      offeredAt: offer.offeredAt,
      expiresAt: offer.expiresAt,
    });
    return entryCopy(entry);
  }

  return {
    async insertUser(user) {
      if ([...users.values()].some((existing) => existing.email === user.email)) {
        throw new Error('UNIQUE constraint failed: users.email');
      }
      users.set(user.id, copy(user));
      return copy(user);
    },
    async findUserByEmail(email) {
      return copy([...users.values()].find((user) => user.email === email));
    },
    async findUserById(id) {
      return copy(users.get(id));
    },

    async insertEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async findEvent(id) {
      return copy(events.get(id));
    },
    async updateEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async listEvents() {
      return [...events.values()].map(copy);
    },
    async listEventsByOrganizer(organizerId) {
      return [...events.values()].filter((event) => event.organizerId === organizerId).map(copy);
    },

    async insertTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async findTier(id) {
      return copy(tiers.get(id));
    },
    async updateTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async listTiersForEvent(eventId) {
      return [...tiers.values()].filter((tier) => tier.eventId === eventId).map(copy);
    },

    async reserveSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold + quantity > tier.capacity) return false;
      tier.sold += quantity;
      return true;
    },
    async releaseSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold < quantity) return false;
      tier.sold -= quantity;
      return true;
    },

    async insertBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
    async findBookingByReference(reference) {
      return copy(bookings.get(reference));
    },
    async listBookingsForUser(userId) {
      // Newest first, the same order as sqlite.js.
      return [...bookings.values()].filter((booking) => booking.userId === userId).reverse().map(copy);
    },
    async updateBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
    async compareAndSetBookingStatus(booking, expectedStatus) {
      const current = bookings.get(booking.reference);
      if (!current || current.status !== expectedStatus) return false;
      bookings.set(booking.reference, copy(booking));
      return true;
    },
    async listExpiredPendingBookings(cutoff) {
      return [...bookings.values()]
        .filter((booking) => booking.status === 'pending' && booking.createdAt <= cutoff)
        .map(copy);
    },
    async joinWaitlistEntry(entry) {
      const tier = tiers.get(entry.tierId);
      if (!tier) return { status: 'not_found' };
      if (tier.sold < tier.capacity) return { status: 'not_sold_out' };
      if (
        [...waitlistEntries.values()].some(
          (existing) =>
            existing.tierId === entry.tierId &&
            existing.userId === entry.userId &&
            ['queued', 'offered'].includes(existing.status),
        )
      ) {
        return { status: 'already_on_waitlist' };
      }
      waitlistEntries.set(entry.id, { ...entry, status: 'queued' });
      const position = [...waitlistEntries.values()].filter(
        (existing) => existing.tierId === entry.tierId && existing.status === 'queued',
      ).length;
      return { status: 'joined', position };
    },
    async offerNextWaitlistEntry(tierId, offer) {
      return offerFirstQueuedEntry(tierId, offer);
    },
    async releaseSeatsAndOfferWaitlist(tierId, quantity, offer) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold < quantity) return { released: false, offer: undefined };
      tier.sold -= quantity;
      return { released: true, offer: offerFirstQueuedEntry(tierId, offer) };
    },
    async findWaitlistOffer(offerId) {
      const entry = findWaitlistOffer(offerId);
      return entry && { ...entryCopy(entry), id: entry.offerId };
    },
    async listWaitlistOffersForUser(userId) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.userId === userId && entry.status === 'offered')
        .map((entry) => ({ ...entryCopy(entry), id: entry.offerId }));
    },
    async listExpiredWaitlistOffers(now) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.status === 'offered' && entry.expiresAt <= now)
        .map((entry) => ({ ...entryCopy(entry), id: entry.offerId }));
    },
    async expireWaitlistOfferAndOfferNext(offerId, now, nextOffer) {
      const entry = findOffer(offerId);
      if (!entry || entry.expiresAt > now) return { expired: false, offer: undefined };
      const tier = tiers.get(entry.tierId);
      if (!tier || tier.sold < entry.quantity) throw new Error('Could not release expired waitlist offer seats');
      entry.status = 'expired';
      tier.sold -= entry.quantity;
      return {
        expired: true,
        offer: offerFirstQueuedEntry(entry.tierId, nextOffer),
      };
    },
    async acceptWaitlistOffer(offerId, userId, booking, now) {
      const entry = findOffer(offerId);
      if (!entry || entry.userId !== userId || entry.expiresAt <= now) return undefined;
      entry.status = 'accepted';
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
    async checkInBooking(reference, checkedInAt) {
      const current = bookings.get(reference);
      if (!current || current.status !== 'paid') return undefined;
      const updated = { ...current, status: 'checked_in', checkedInAt };
      bookings.set(reference, copy(updated));
      return copy(updated);
    },
    async transitionBooking(reference, expectedStatus, updates) {
      const current = bookings.get(reference);
      if (!current || current.status !== expectedStatus) return undefined;
      const updated = { ...current, ...updates };
      bookings.set(reference, copy(updated));
      return copy(updated);
    },

    async insertWaitlistEntry(entry) {
      waitlist.set(entry.id, copy(entry));
      return copy(entry);
    },
    async findWaitlistEntryById(id) {
      return copy(waitlist.get(id));
    },
    async findActiveWaitlistEntry(tierId, userId) {
      return copy(
        [...waitlist.values()].find(
          (e) => e.tierId === tierId && e.userId === userId && (e.status === 'waiting' || e.status === 'offered'),
        ),
      );
    },
    async listWaitlistByUser(userId) {
      return [...waitlist.values()]
        .filter((e) => e.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(copy);
    },
    async findNextWaitingEntry(tierId) {
      return copy(
        [...waitlist.values()]
          .filter((e) => e.tierId === tierId && e.status === 'waiting')
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0],
      );
    },
    async listExpiredOffers(nowIso) {
      return [...waitlist.values()]
        .filter((e) => e.status === 'offered' && e.offerExpiresAt <= nowIso)
        .map(copy);
    },
    async transitionWaitlistEntry(id, expectedStatus, updates) {
      const current = waitlist.get(id);
      if (!current || current.status !== expectedStatus) return undefined;
      const updated = { ...current, ...updates };
      waitlist.set(id, copy(updated));
      return copy(updated);
    },

    close() {},
  };
}
