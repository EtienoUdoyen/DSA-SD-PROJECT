// Build 5: the same repository as memory.js, stored in SQLite.
// It only reads and writes. Every rule lives in the services (and the
// constraints in src/db/schema.sql).
//
// Every query uses ? placeholders, so a value can never be read as SQL.
// The statements are prepared once, when the repository is created.

import { openDatabase } from '../db/connection.js';

// Rows use snake_case columns; the rest of the app uses camelCase objects.
// Empty optional columns (NULL) are left out, the same as in memory.js.
function withoutNulls(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null));
}

const toUser = (row) =>
  row && {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
  };

const toEvent = (row) =>
  row && {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    city: row.city,
    venue: row.venue,
    startsAt: row.starts_at,
    status: row.status,
  };

const toTier = (row) =>
  row && {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    sold: row.sold,
  };

const toBooking = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    amountCents: row.amount_cents,
    status: row.status,
    chargeId: row.charge_id,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    expiredAt: row.expired_at,
  });

const toWaitlistEntry = (row) =>
  row && {
    id: row.id,
    userId: row.user_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    offerId: row.offer_id,
    offeredAt: row.offered_at,
    expiresAt: row.expires_at,
  };

export function createSqliteRepository({ path, db = openDatabase(path) } = {}) {
  const sql = {
    ensureUser: db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)'),
    insertUser: db.prepare(
      'INSERT INTO users (id, name, email, role, password_hash) VALUES (?, ?, ?, ?, ?)',
    ),
    findUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    findUserById: db.prepare('SELECT * FROM users WHERE id = ?'),

    insertEvent: db.prepare(
      `INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    findEvent: db.prepare('SELECT * FROM events WHERE id = ?'),
    updateEvent: db.prepare(
      `UPDATE events SET title = ?, city = ?, venue = ?, starts_at = ?, status = ?
       WHERE id = ?`,
    ),
    listEvents: db.prepare('SELECT * FROM events ORDER BY rowid'),
    listEventsByOrganizer: db.prepare('SELECT * FROM events WHERE organizer_id = ? ORDER BY rowid'),

    insertTier: db.prepare(
      `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    findTier: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    updateTier: db.prepare(
      'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ?, sold = ? WHERE id = ?',
    ),
    listTiersForEvent: db.prepare('SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY rowid'),

    // THE OVERSELLING FIX. Checking for room and taking the seats happen in one
    // statement, so SQLite does both or neither. If two requests race for the
    // last seat, the second one finds `sold + ? <= capacity` is false and
    // changes no row.
    reserveSeats: db.prepare(
      'UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity',
    ),
    releaseSeats: db.prepare('UPDATE ticket_tiers SET sold = sold - ? WHERE id = ? AND sold >= ?'),

    insertBooking: db.prepare(
      `INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents,
                             status, charge_id, created_at, paid_at, cancelled_at, expired_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findBookingByReference: db.prepare('SELECT * FROM bookings WHERE reference = ?'),
    listBookingsForUser: db.prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC, rowid DESC'),
    updateBooking: db.prepare(
      `UPDATE bookings SET status = ?, charge_id = ?, paid_at = ?, cancelled_at = ?, expired_at = ?
       WHERE reference = ?`,
    ),
    compareAndSetBookingStatus: db.prepare(
      `UPDATE bookings SET status = ?, charge_id = ?, paid_at = ?, cancelled_at = ?, expired_at = ?
       WHERE reference = ? AND status = ?`,
    ),
    listExpiredPendingBookings: db.prepare(
      "SELECT * FROM bookings WHERE status = 'pending' AND created_at <= ? ORDER BY created_at, rowid",
    ),
    insertWaitlistEntry: db.prepare(
      `INSERT INTO waitlist_entries
       (id, user_id, tier_id, quantity, status, created_at, offer_id, offered_at, expires_at)
       VALUES (?, ?, ?, ?, 'queued', ?, NULL, NULL, NULL)`,
    ),
    findWaitlistTier: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    findActiveWaitlistEntry: db.prepare(
      "SELECT id FROM waitlist_entries WHERE tier_id = ? AND user_id = ? AND status IN ('queued', 'offered') LIMIT 1",
    ),
    countQueuedWaitlistEntries: db.prepare(
      "SELECT COUNT(*) AS count FROM waitlist_entries WHERE tier_id = ? AND status = 'queued'",
    ),
    firstQueuedWaitlistEntry: db.prepare(
      "SELECT * FROM waitlist_entries WHERE tier_id = ? AND status = 'queued' ORDER BY rowid LIMIT 1",
    ),
    updateWaitlistOffer: db.prepare(
      `UPDATE waitlist_entries
       SET status = 'offered', offer_id = ?, offered_at = ?, expires_at = ?
       WHERE id = ? AND status = 'queued'`,
    ),
    findWaitlistOffer: db.prepare(
      "SELECT * FROM waitlist_entries WHERE offer_id = ?",
    ),
    listWaitlistOffersForUser: db.prepare(
      "SELECT * FROM waitlist_entries WHERE user_id = ? AND status = 'offered' ORDER BY offered_at, rowid",
    ),
    listExpiredWaitlistOffers: db.prepare(
      "SELECT * FROM waitlist_entries WHERE status = 'offered' AND expires_at <= ? ORDER BY expires_at, rowid",
    ),
    expireWaitlistOffer: db.prepare(
      "UPDATE waitlist_entries SET status = 'expired' WHERE offer_id = ? AND status = 'offered' AND expires_at <= ?",
    ),
    acceptWaitlistOffer: db.prepare(
      "UPDATE waitlist_entries SET status = 'accepted' WHERE offer_id = ? AND user_id = ? AND status = 'offered' AND expires_at > ?",
    ),
  };

  const findEvent = (id) => toEvent(sql.findEvent.get(id));
  const findTier = (id) => toTier(sql.findTier.get(id));
  const findBooking = (reference) => toBooking(sql.findBookingByReference.get(reference));

  function withTransaction(callback) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function insertBookingRecord(booking) {
    sql.ensureUser.run(booking.userId);
    sql.insertBooking.run(
      booking.id,
      booking.reference,
      booking.userId,
      booking.eventId,
      booking.tierId,
      booking.quantity,
      booking.amountCents,
      booking.status,
      booking.chargeId ?? null,
      booking.createdAt,
      booking.paidAt ?? null,
      booking.cancelledAt ?? null,
      booking.expiredAt ?? null,
    );
    return findBooking(booking.reference);
  }

  function offerFirstQueuedEntry(tierId, { offerId, offeredAt, expiresAt }) {
    const tier = toTier(sql.findWaitlistTier.get(tierId));
    if (!tier) return undefined;
    const entry = toWaitlistEntry(sql.firstQueuedWaitlistEntry.get(tierId));
    if (!entry || tier.capacity - tier.sold < entry.quantity) return undefined;
    const reserved = sql.reserveSeats.run(entry.quantity, tierId, entry.quantity);
    if (reserved.changes !== 1) return undefined;
    const changed = sql.updateWaitlistOffer.run(offerId, offeredAt, expiresAt, entry.id);
    if (changed.changes !== 1) throw new Error('Waitlist entry changed while creating an offer');
    return toWaitlistEntry(db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').get(entry.id));
  }

  return {
    async insertUser(user) {
      sql.insertUser.run(user.id, user.name, user.email, user.role, user.passwordHash);
      return toUser(sql.findUserById.get(user.id));
    },
    async findUserByEmail(email) {
      return toUser(sql.findUserByEmail.get(email));
    },
    async findUserById(id) {
      return toUser(sql.findUserById.get(id));
    },

    async insertEvent(event) {
      sql.ensureUser.run(event.organizerId);
      sql.insertEvent.run(
        event.id,
        event.organizerId,
        event.title,
        event.city,
        event.venue,
        event.startsAt,
        event.status,
      );
      return findEvent(event.id);
    },
    async findEvent(id) {
      return findEvent(id);
    },
    async updateEvent(event) {
      sql.updateEvent.run(event.title, event.city, event.venue, event.startsAt, event.status, event.id);
      return findEvent(event.id);
    },
    async listEvents() {
      return sql.listEvents.all().map(toEvent);
    },
    async listEventsByOrganizer(organizerId) {
      return sql.listEventsByOrganizer.all(organizerId).map(toEvent);
    },

    async insertTier(tier) {
      sql.insertTier.run(tier.id, tier.eventId, tier.name, tier.priceCents, tier.capacity, tier.sold);
      return findTier(tier.id);
    },
    async findTier(id) {
      return findTier(id);
    },
    async updateTier(tier) {
      sql.updateTier.run(tier.name, tier.priceCents, tier.capacity, tier.sold, tier.id);
      return findTier(tier.id);
    },
    async listTiersForEvent(eventId) {
      return sql.listTiersForEvent.all(eventId).map(toTier);
    },

    // true if the seats were taken, false if there was not enough room.
    async reserveSeats(tierId, quantity) {
      return sql.reserveSeats.run(quantity, tierId, quantity).changes === 1;
    },
    // true if the seats were given back.
    async releaseSeats(tierId, quantity) {
      return sql.releaseSeats.run(quantity, tierId, quantity).changes === 1;
    },

    async insertBooking(booking) {
      return insertBookingRecord(booking);
    },
    async findBookingByReference(reference) {
      return findBooking(reference);
    },
    async listBookingsForUser(userId) {
      return sql.listBookingsForUser.all(userId).map(toBooking);
    },
    async updateBooking(booking) {
      sql.updateBooking.run(
        booking.status,
        booking.chargeId ?? null,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.expiredAt ?? null,
        booking.reference,
      );
      return findBooking(booking.reference);
    },
    async compareAndSetBookingStatus(booking, expectedStatus) {
      const result = sql.compareAndSetBookingStatus.run(
        booking.status,
        booking.chargeId ?? null,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.expiredAt ?? null,
        booking.reference,
        expectedStatus,
      );
      return result.changes === 1;
    },
    async listExpiredPendingBookings(cutoff) {
      return sql.listExpiredPendingBookings.all(cutoff).map(toBooking);
    },
    async joinWaitlistEntry(entry) {
      return withTransaction(() => {
        const tier = toTier(sql.findWaitlistTier.get(entry.tierId));
        if (!tier) return { status: 'not_found' };
        if (tier.sold < tier.capacity) return { status: 'not_sold_out' };
        if (sql.findActiveWaitlistEntry.get(entry.tierId, entry.userId)) {
          return { status: 'already_on_waitlist' };
        }
        sql.ensureUser.run(entry.userId);
        sql.insertWaitlistEntry.run(entry.id, entry.userId, entry.tierId, entry.quantity, entry.createdAt);
        return { status: 'joined', position: sql.countQueuedWaitlistEntries.get(entry.tierId).count };
      });
    },
    async offerNextWaitlistEntry(tierId, offer) {
      return withTransaction(() => offerFirstQueuedEntry(tierId, offer));
    },
    async releaseSeatsAndOfferWaitlist(tierId, quantity, offer) {
      return withTransaction(() => {
        const released = sql.releaseSeats.run(quantity, tierId, quantity).changes === 1;
        if (!released) return { released: false, offer: undefined };
        return { released: true, offer: offerFirstQueuedEntry(tierId, offer) };
      });
    },
    async findWaitlistOffer(offerId) {
      const entry = toWaitlistEntry(sql.findWaitlistOffer.get(offerId));
      return entry && { ...entry, id: entry.offerId };
    },
    async listWaitlistOffersForUser(userId) {
      return sql.listWaitlistOffersForUser.all(userId).map((row) => {
        const entry = toWaitlistEntry(row);
        return { ...entry, id: entry.offerId };
      });
    },
    async listExpiredWaitlistOffers(now) {
      return sql.listExpiredWaitlistOffers.all(now).map((row) => {
        const entry = toWaitlistEntry(row);
        return { ...entry, id: entry.offerId };
      });
    },
    async expireWaitlistOfferAndOfferNext(offerId, now, nextOffer) {
      return withTransaction(() => {
        const entry = toWaitlistEntry(sql.findWaitlistOffer.get(offerId));
        if (!entry || entry.status !== 'offered' || entry.expiresAt > now) {
          return { expired: false, offer: undefined };
        }
        if (sql.expireWaitlistOffer.run(offerId, now).changes !== 1) {
          return { expired: false, offer: undefined };
        }
        if (sql.releaseSeats.run(entry.quantity, entry.tierId, entry.quantity).changes !== 1) {
          throw new Error('Could not release expired waitlist offer seats');
        }
        return {
          expired: true,
          offer: offerFirstQueuedEntry(entry.tierId, nextOffer),
        };
      });
    },
    async acceptWaitlistOffer(offerId, userId, booking, now) {
      return withTransaction(() => {
        const entry = toWaitlistEntry(sql.findWaitlistOffer.get(offerId));
        if (!entry || entry.userId !== userId || entry.expiresAt <= now) return undefined;
        if (sql.acceptWaitlistOffer.run(offerId, userId, now).changes !== 1) return undefined;
        return insertBookingRecord(booking);
      });
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
