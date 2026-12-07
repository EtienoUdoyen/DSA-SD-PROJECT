process.env.TICKET_SECRET ||= 'test-ticket-hmac-secret-at-least-32-chars';
process.env.JWT_SECRET ||= 'test-secret-key-at-least-32-characters-long';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { createFakeClock } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe('Build 8 refundPolicy', () => {
  const startsAt = '2026-06-20T18:00:00.000Z';
  const startMs = new Date(startsAt).getTime();

  it('gives 100% at exactly 7 days or more before start', () => {
    assert.equal(calculateRefund({ amountCents: 10000, startsAt, now: new Date(startMs - 7 * DAY_MS) }), 10000);
    assert.equal(calculateRefund({ amountCents: 10000, startsAt, now: new Date(startMs - 10 * DAY_MS) }), 10000);
  });

  it('gives 50% (floored) from 6 days 23 hours down to exactly 2 days before start', () => {
    assert.equal(calculateRefund({ amountCents: 10001, startsAt, now: new Date(startMs - (6 * DAY_MS + 23 * HOUR_MS)) }), 5000);
    assert.equal(calculateRefund({ amountCents: 10000, startsAt, now: new Date(startMs - 2 * DAY_MS) }), 5000);
  });

  it('gives 0% under 2 days before start', () => {
    assert.equal(calculateRefund({ amountCents: 10000, startsAt, now: new Date(startMs - (1 * DAY_MS + 23 * HOUR_MS)) }), 0);
  });

  it('throws EVENT_STARTED at or after event start', () => {
    assert.throws(() => calculateRefund({ amountCents: 10000, startsAt, now: new Date(startMs) }), (err) => err.code === 'EVENT_STARTED');
  });
});

for (const [label, makeRepo] of [['memory', () => createMemoryRepository()], ['sqlite', () => createSqliteRepository()]]) {
  describe(`Build 8 flows (${label})`, () => {
    async function setupApp({ holdMs = 10 * 60 * 1000, offerMs = 5 * 60 * 1000 } = {}) {
      const clock = createFakeClock('2026-06-01T12:00:00.000Z');
      const repository = makeRepo();
      const paymentGateway = createMockPaymentGateway();
      const server = createTicketingServer({ repository, paymentGateway, clock, holdMs, offerMs });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      const baseUrl = `http://127.0.0.1:${port}`;

      async function api(method, path, { token, body } = {}) {
        const headers = {};
        if (token) headers.authorization = `Bearer ${token}`;
        if (body !== undefined) headers['content-type'] = 'application/json';
        const res = await fetch(`${baseUrl}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, body: await res.json() };
      }

      async function signupUser(email, role) {
        const res = await api('POST', '/api/auth/signup', {
          body: { name: email.split('@')[0], email, password: 'Password123!', role },
        });
        assert.equal(res.status, 201);
        return res.body;
      }

      const organizer = await signupUser('org@example.com', 'organizer');
      const ada = await signupUser('ada@example.com', 'attendee');
      const bayo = await signupUser('bayo@example.com', 'attendee');
      const chidi = await signupUser('chidi@example.com', 'attendee');

      async function createPublishedTier({ startsAt = '2026-06-20T12:00:00.000Z', capacity = 1, priceCents = 4000 } = {}) {
        const ev = await api('POST', '/api/events', {
          token: organizer.token,
          body: { title: 'Concert', city: 'Lagos', venue: 'Arena', startsAt },
        });
        const tier = await api('POST', `/api/events/${ev.body.id}/tiers`, {
          token: organizer.token,
          body: { name: 'VIP', priceCents, capacity },
        });
        await api('POST', `/api/events/${ev.body.id}/publish`, { token: organizer.token });
        return { event: ev.body, tier: tier.body };
      }

      return {
        clock, repository, paymentGateway, server, api, ada, bayo, chidi, createPublishedTier,
        close: () => new Promise((resolve) => server.close(() => { repository.close(); resolve(); })),
      };
    }

    it('cancelling a paid booking refunds by policy and cancelling twice releases seats only once', async (t) => {
      const ctx = await setupApp();
      t.after(() => ctx.close());

      const { event, tier } = await ctx.createPublishedTier({ startsAt: '2026-06-04T12:00:00.000Z', capacity: 2, priceCents: 6000 });
      const booked = await ctx.api('POST', '/api/bookings', { token: ctx.ada.token, body: { tierId: tier.id, quantity: 1 } });
      await ctx.api('POST', `/api/bookings/${booked.body.reference}/pay`, { token: ctx.ada.token, body: { paymentToken: 'tok_success' } });

      const [r1, r2] = await Promise.all([
        ctx.api('POST', `/api/bookings/${booked.body.reference}/cancel`, { token: ctx.ada.token }),
        ctx.api('POST', `/api/bookings/${booked.body.reference}/cancel`, { token: ctx.ada.token }),
      ]);

      assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
      const succeeded = r1.status === 200 ? r1.body : r2.body;
      assert.equal(succeeded.status, 'refunded');
      assert.equal(succeeded.refundCents, 3000);
      assert.equal(ctx.paymentGateway.refundCount, 1);

      const evDetail = await ctx.api('GET', `/api/events/${event.id}`);
      assert.equal(evDetail.body.tiers[0].seatsLeft, 2);
    });

    it('expires unpaid pending bookings, frees seats once, and rejects late payment with BOOKING_EXPIRED', async (t) => {
      const ctx = await setupApp({ holdMs: 5 * 60 * 1000 });
      t.after(() => ctx.close());

      const { event, tier } = await ctx.createPublishedTier({ capacity: 2 });
      const pending = await ctx.api('POST', '/api/bookings', { token: ctx.ada.token, body: { tierId: tier.id, quantity: 1 } });
      const paid = await ctx.api('POST', '/api/bookings', { token: ctx.bayo.token, body: { tierId: tier.id, quantity: 1 } });
      await ctx.api('POST', `/api/bookings/${paid.body.reference}/pay`, { token: ctx.bayo.token, body: { paymentToken: 'tok_success' } });

      ctx.clock.advance(6 * 60 * 1000);

      const latePay = await ctx.api('POST', `/api/bookings/${pending.body.reference}/pay`, { token: ctx.ada.token, body: { paymentToken: 'tok_success' } });
      assert.equal(latePay.status, 409);
      assert.equal(latePay.body.error.code, 'BOOKING_EXPIRED');

      const jobResult = await ctx.server.maintenanceJob.run();
      assert.equal(jobResult.expiredBookings, 0);

      const paidCheck = await ctx.api('GET', `/api/bookings/${paid.body.reference}`, { token: ctx.bayo.token });
      assert.equal(paidCheck.body.status, 'paid');

      const evDetail = await ctx.api('GET', `/api/events/${event.id}`);
      assert.equal(evDetail.body.tiers[0].seatsLeft, 1);
    });

    it('enforces waitlist rules, FIFO order, real seat holds, and offer expiry passing to next person', async (t) => {
      const ctx = await setupApp({ holdMs: 10 * 60 * 1000, offerMs: 5 * 60 * 1000 });
      t.after(() => ctx.close());

      const { event, tier } = await ctx.createPublishedTier({ capacity: 1 });

      const earlyJoin = await ctx.api('POST', '/api/waitlist', { token: ctx.ada.token, body: { tierId: tier.id, quantity: 1 } });
      assert.equal(earlyJoin.status, 409);
      assert.equal(earlyJoin.body.error.code, 'NOT_SOLD_OUT');

      const holder = await ctx.api('POST', '/api/bookings', { token: ctx.ada.token, body: { tierId: tier.id, quantity: 1 } });
      await ctx.api('POST', `/api/bookings/${holder.body.reference}/pay`, { token: ctx.ada.token, body: { paymentToken: 'tok_success' } });

      const w1 = await ctx.api('POST', '/api/waitlist', { token: ctx.bayo.token, body: { tierId: tier.id, quantity: 1 } });
      assert.equal(w1.status, 201);

      const dup = await ctx.api('POST', '/api/waitlist', { token: ctx.bayo.token, body: { tierId: tier.id, quantity: 1 } });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.error.code, 'ALREADY_ON_WAITLIST');

      ctx.clock.advance(1000);
      const w2 = await ctx.api('POST', '/api/waitlist', { token: ctx.chidi.token, body: { tierId: tier.id, quantity: 1 } });
      assert.equal(w2.status, 201);

      await ctx.api('POST', `/api/bookings/${holder.body.reference}/cancel`, { token: ctx.ada.token });

      const evWhileHeld = await ctx.api('GET', `/api/events/${event.id}`);
      assert.equal(evWhileHeld.body.tiers[0].seatsLeft, 0);

      const steal = await ctx.api('POST', '/api/bookings', { token: ctx.ada.token, body: { tierId: tier.id, quantity: 1 } });
      assert.equal(steal.status, 409);
      assert.equal(steal.body.error.code, 'SOLD_OUT');

      ctx.clock.advance(6 * 60 * 1000);
      await ctx.server.maintenanceJob.run();

      const lateAccept = await ctx.api('POST', `/api/waitlist/${w1.body.id}/accept`, { token: ctx.bayo.token });
      assert.equal(lateAccept.status, 409);
      assert.equal(lateAccept.body.error.code, 'OFFER_EXPIRED');

      const accepted = await ctx.api('POST', `/api/waitlist/${w2.body.id}/accept`, { token: ctx.chidi.token });
      assert.equal(accepted.status, 201);
      assert.equal(accepted.body.booking.status, 'pending');
    });
  });
}
