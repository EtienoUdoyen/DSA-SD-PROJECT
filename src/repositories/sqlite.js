import { openDatabase } from '../db/connection.js';
import { DomainError } from '../domain/errors.js';

function withoutNulls(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null));
}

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
    holdUntil: row.hold_until,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    refundCents: row.refund_cents,
    refundId: row.refund_id,
      checkedInAt: row.checked_in_at,
  });

const toWaitlistEntry = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    tierId: row.tier_id,
    eventId: row.event_id,
    userId: row.user_id,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    offeredAt: row.offered_at,
    offerExpiresAt: row.offer_expires_at,
  });

const toUser = (row) =>
  row && {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    createdAt: row.created_at,
  };

export function createSqliteRepository({ path, db = openDatabase(path) } = {}) {
  const sql = {
    ensureUser: db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)'),

    insertUser: db.prepare(
      `INSERT INTO users (id, name, email, password_hash, role)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(email) DO NOTHING`,
    ),
    findUserByEmail: db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE'),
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

    insertTier: db.prepare(
      `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    findTier: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    updateTier: db.prepare(
      'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ?, sold = ? WHERE id = ?',
    ),
    listTiersForEvent: db.prepare('SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY rowid'),

    reserveSeats: db.prepare(
      'UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity',
    ),
    releaseSeats: db.prepare('UPDATE ticket_tiers SET sold = sold - ? WHERE id = ? AND sold >= ?'),

    insertBooking: db.prepare(
      `INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents,
                             status, charge_id, created_at, hold_until, paid_at, cancelled_at,
                             refund_cents, refund_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findBookingByReference: db.prepare('SELECT * FROM bookings WHERE reference = ?'),
    listBookingsByUser: db.prepare(
      'SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC',
    ),
    listPendingBookings: db.prepare("SELECT * FROM bookings WHERE status = 'pending'"),
    updateBooking: db.prepare(
      `UPDATE bookings
       SET status = ?, charge_id = ?, hold_until = ?, paid_at = ?, cancelled_at = ?, refund_cents = ?, refund_id = ?
       WHERE reference = ?`,
    ),
    checkInBooking: db.prepare(
      `UPDATE bookings
       SET status = 'checked_in', checked_in_at = ?
       WHERE reference = ? AND status = 'paid'`,
    ),
    transitionBooking: db.prepare(
      `UPDATE bookings
       SET status = ?, charge_id = ?, paid_at = ?, cancelled_at = ?, refund_cents = ?, refund_id = ?
       WHERE reference = ? AND status = ?`,
    ),

    insertWaitlistEntry: db.prepare(
      `INSERT INTO waitlist_entries (id, tier_id, event_id, user_id, quantity, status, created_at, offered_at, offer_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findWaitlistEntryById: db.prepare('SELECT * FROM waitlist_entries WHERE id = ?'),
    findActiveWaitlistEntry: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE tier_id = ? AND user_id = ? AND status IN ('waiting', 'offered')
       LIMIT 1`,
    ),
    listWaitlistByUser: db.prepare(
      'SELECT * FROM waitlist_entries WHERE user_id = ? ORDER BY created_at DESC',
    ),
    findNextWaitingEntry: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE tier_id = ? AND status = 'waiting'
       ORDER BY created_at ASC, rowid ASC
       LIMIT 1`,
    ),
    listExpiredOffers: db.prepare(
      `SELECT * FROM waitlist_entries
       WHERE status = 'offered' AND offer_expires_at <= ?`,
    ),
    transitionWaitlistEntry: db.prepare(
      `UPDATE waitlist_entries
       SET status = ?, offered_at = ?, offer_expires_at = ?
       WHERE id = ? AND status = ?`,
    ),
  };

  const findEvent = (id) => toEvent(sql.findEvent.get(id));
  const findTier = (id) => toTier(sql.findTier.get(id));
  const findBooking = (reference) => toBooking(sql.findBookingByReference.get(reference));

  return {
    async insertUser(user) {
      const result = sql.insertUser.run(
        user.id,
        user.name,
        user.email,
        user.passwordHash,
        user.role,
      );
      if (result.changes !== 1) {
        throw new DomainError('EMAIL_TAKEN', 'This email address is already registered');
      }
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

    async reserveSeats(tierId, quantity) {
      return sql.reserveSeats.run(quantity, tierId, quantity).changes === 1;
    },
    async releaseSeats(tierId, quantity) {
      return sql.releaseSeats.run(quantity, tierId, quantity).changes === 1;
    },

    async insertBooking(booking) {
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
        booking.holdUntil ?? null,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.refundCents ?? null,
        booking.refundId ?? null,
      );
      return findBooking(booking.reference);
    },
    async findBookingByReference(reference) {
      return findBooking(reference);
    },
    async listBookingsByUser(userId) {
      return sql.listBookingsByUser.all(userId).map(toBooking);
    },
    async listPendingBookings() {
      return sql.listPendingBookings.all().map(toBooking);
    },
    async updateBooking(booking) {
      sql.updateBooking.run(
        booking.status,
        booking.chargeId ?? null,
        booking.holdUntil ?? null,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.refundCents ?? null,
        booking.refundId ?? null,
        booking.reference,
      );
      return findBooking(booking.reference);
    },
    async checkInBooking(reference, checkedInAt) {
      const result = sql.checkInBooking.run(checkedInAt, reference);
      return result.changes === 1 ? findBooking(reference) : undefined;
    },
    async transitionBooking(reference, expectedStatus, updates) {
      const current = findBooking(reference);
      if (!current || current.status !== expectedStatus) return undefined;
      const merged = { ...current, ...updates };
      const result = sql.transitionBooking.run(
        merged.status,
        merged.chargeId ?? null,
        merged.paidAt ?? null,
        merged.cancelledAt ?? null,
        merged.refundCents ?? null,
        merged.refundId ?? null,
        reference,
        expectedStatus,
      );
      return result.changes === 1 ? findBooking(reference) : undefined;
    },

    async insertWaitlistEntry(entry) {
      sql.ensureUser.run(entry.userId);
      sql.insertWaitlistEntry.run(
        entry.id,
        entry.tierId,
        entry.eventId,
        entry.userId,
        entry.quantity,
        entry.status,
        entry.createdAt,
        entry.offeredAt ?? null,
        entry.offerExpiresAt ?? null,
      );
      return toWaitlistEntry(sql.findWaitlistEntryById.get(entry.id));
    },
    async findWaitlistEntryById(id) {
      return toWaitlistEntry(sql.findWaitlistEntryById.get(id));
    },
    async findActiveWaitlistEntry(tierId, userId) {
      return toWaitlistEntry(sql.findActiveWaitlistEntry.get(tierId, userId));
    },
    async listWaitlistByUser(userId) {
      return sql.listWaitlistByUser.all(userId).map(toWaitlistEntry);
    },
    async findNextWaitingEntry(tierId) {
      return toWaitlistEntry(sql.findNextWaitingEntry.get(tierId));
    },
    async listExpiredOffers(nowIso) {
      return sql.listExpiredOffers.all(nowIso).map(toWaitlistEntry);
    },
    async transitionWaitlistEntry(id, expectedStatus, updates) {
      const current = toWaitlistEntry(sql.findWaitlistEntryById.get(id));
      if (!current || current.status !== expectedStatus) return undefined;
      const merged = { ...current, ...updates };
      const result = sql.transitionWaitlistEntry.run(
        merged.status,
        merged.offeredAt ?? null,
        merged.offerExpiresAt ?? null,
        id,
        expectedStatus,
      );
      return result.changes === 1 ? toWaitlistEntry(sql.findWaitlistEntryById.get(id)) : undefined;
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
