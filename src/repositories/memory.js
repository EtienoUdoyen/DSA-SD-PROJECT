import { DomainError } from '../domain/errors.js';

const copy = (record) => (record === undefined ? undefined : structuredClone(record));

export function createMemoryRepository() {
  const events = new Map();
  const tiers = new Map();
  const bookings = new Map();
  const users = new Map();
  const waitlist = new Map();

  const copyUser = (user) => {
    if (!user) return undefined;
    const { passwordHash, ...publicFields } = user;
    return { ...publicFields, passwordHash };
  };

  return {
    async insertUser(user) {
      if ([...users.values()].some((saved) => saved.email === user.email)) {
        throw new DomainError('EMAIL_TAKEN', 'This email address is already registered');
      }
      users.set(user.id, copy(user));
      return copyUser(users.get(user.id));
    },
    async findUserByEmail(email) {
      return copyUser([...users.values()].find((user) => user.email === email));
    },
    async findUserById(id) {
      return copyUser(users.get(id));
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
    async listBookingsByUser(userId) {
      return [...bookings.values()]
        .filter((booking) => booking.userId === userId)
        .map(copy);
    },
    async listPendingBookings() {
      return [...bookings.values()]
        .filter((booking) => booking.status === 'pending')
        .map(copy);
    },
    async updateBooking(booking) {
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
