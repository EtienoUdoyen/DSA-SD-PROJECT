import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTicketingServer } from '../src/server.js';
import { createClock } from '../src/lib/clock.js';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { signToken } from '../src/lib/token.js';
import { createMaintenanceJob } from '../src/jobs/maintenance.js';
import { createSeatService } from '../src/services/seatService.js';
import { createWaitlistService } from '../src/services/waitlistService.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';

const DAY = 24 * 60 * 60 * 1000;
const SECRET = 'build-eight-test-secret';
const repositories = { memory: createMemoryRepository, sqlite: createSqliteRepository };

describe('refund policy', () => {
  const startsAt = new Date('2027-01-20T12:00:00.000Z');

  it('uses the exact seven-day and two-day boundaries, with the boundary in the better tier', () => {
    assert.equal(
      calculateRefund({ amountCents: 101, startsAt, now: new Date(startsAt.getTime() - 7 * DAY) }),
      101,
    );
    assert.equal(
      calculateRefund({ amountCents: 101, startsAt, now: new Date(startsAt.getTime() - (7 * DAY - 60 * 60 * 1000)) }),
      50,
    );
    assert.equal(
      calculateRefund({ amountCents: 101, startsAt, now: new Date(startsAt.getTime() - 2 * DAY) }),
      50,
    );
    assert.equal(
      calculateRefund({ amountCents: 101, startsAt, now: new Date(startsAt.getTime() - (2 * DAY - 60 * 60 * 1000)) }),
      0,
    );
  });

  it('rejects invalid cents and events that have started', () => {
    assert.throws(() => calculateRefund({ amountCents: 10.5, startsAt, now: new Date() }), { code: 'VALIDATION' });
    assert.throws(
      () => calculateRefund({ amountCents: 100, startsAt, now: startsAt }),
      { code: 'EVENT_STARTED' },
    );
  });
});

async function setUp(repository, { holdTimeMs = 10_000, offerTimeMs = 60_000, gateway } = {}) {
  let currentTime = new Date('2027-01-01T12:00:00.000Z');
  const clock = createClock(() => currentTime);
  const events = createEventService({ repository });
  const waitlistService = createWaitlistService({ repository, clock, offerTimeMs });
  const seatService = createSeatService({ waitlistService });
  const paymentGateway = gateway ?? createMockPaymentGateway();
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    clock,
    holdTimeMs,
    waitlistService,
    seatService,
  });
  const event = await events.createEvent('organizer', {
    title: 'Build Eight Test',
    city: 'Lagos',
    startsAt: new Date(currentTime.getTime() + 10 * DAY).toISOString(),
  });
  const tier = await events.addTier('organizer', event.id, {
    name: 'General',
    priceCents: 101,
    capacity: 1,
  });
  await events.publishEvent('organizer', event.id);
  const maintenance = createMaintenanceJob({
    repository,
    bookingService,
    waitlistService,
    clock,
    holdTimeMs,
  });
  return {
    event,
    tier,
    events,
    bookingService,
    waitlistService,
    maintenance,
    paymentGateway,
    repository,
    clock,
    setTime(value) {
      currentTime = new Date(value);
    },
  };
}

for (const [name, makeRepository] of Object.entries(repositories)) {
  describe(`Build 8 services (${name})`, () => {
    it('refunds once under concurrent cancellation and releases seats once', async () => {
      const gateway = createMockPaymentGateway({ delayMs: 5 });
      const app = await setUp(makeRepository(), { gateway });
      const booking = await app.bookingService.book('ada', { tierId: app.tier.id, quantity: 1 });
      await app.bookingService.pay('ada', booking.reference, { paymentToken: 'tok_success' });

      const outcomes = await Promise.allSettled([
        app.bookingService.cancel('ada', booking.reference),
        app.bookingService.cancel('ada', booking.reference),
      ]);
      assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
      assert.equal(outcomes.filter(({ status }) => status === 'rejected').length, 1);
      assert.equal((await app.repository.findTier(app.tier.id)).sold, 0);
      assert.equal(gateway.refundCount, 1);
      await assert.rejects(() => app.bookingService.cancel('ada', booking.reference), { code: 'INVALID_TRANSITION' });
      assert.equal((await app.repository.findTier(app.tier.id)).sold, 0);
      app.repository.close();
    });

    it('offers to the first waiter, holds the seat, then passes an expired offer to the next', async () => {
      const app = await setUp(makeRepository());
      await assert.rejects(
        () => app.waitlistService.join('early', { tierId: app.tier.id, quantity: 1 }),
        { code: 'NOT_SOLD_OUT' },
      );
      const booking = await app.bookingService.book('seller', { tierId: app.tier.id, quantity: 1 });
      await app.waitlistService.join('ada', { tierId: app.tier.id, quantity: 1 });
      await app.waitlistService.join('bayo', { tierId: app.tier.id, quantity: 1 });
      await app.waitlistService.join('chidi', { tierId: app.tier.id, quantity: 1 });
      await assert.rejects(
        () => app.waitlistService.join('ada', { tierId: app.tier.id, quantity: 1 }),
        { code: 'ALREADY_ON_WAITLIST' },
      );

      await app.bookingService.cancel('seller', booking.reference);
      const [adaOffer] = await app.waitlistService.listOffers('ada');
      assert.ok(adaOffer);
      assert.equal((await app.waitlistService.listOffers('bayo')).length, 0);
      assert.equal((await app.repository.findTier(app.tier.id)).sold, 1, 'offered seats remain held');

      app.setTime(adaOffer.expiresAt);
      const result = await app.maintenance.run();
      assert.equal(result.expiredOffers, 1);
      const [bayoOffer] = await app.waitlistService.listOffers('bayo');
      assert.ok(bayoOffer);
      assert.equal((await app.repository.findTier(app.tier.id)).sold, 1, 'the seat stays held during transfer');
      await assert.rejects(
        () => app.bookingService.acceptWaitlistOffer('ada', adaOffer.id),
        { code: 'OFFER_EXPIRED' },
      );

      const accepted = await app.bookingService.acceptWaitlistOffer('bayo', bayoOffer.id);
      assert.equal(accepted.status, 'pending');
      assert.equal(accepted.quantity, 1);
      assert.equal((await app.repository.findTier(app.tier.id)).sold, 1);
      app.repository.close();
    });

    it('expires an unpaid hold, releases once, offers the seat, and rejects payment as expired', async () => {
      const app = await setUp(makeRepository(), { holdTimeMs: 5_000 });
      const booking = await app.bookingService.book('ada', { tierId: app.tier.id, quantity: 1 });
      await app.waitlistService.join('bayo', { tierId: app.tier.id, quantity: 1 });

      app.setTime(new Date(new Date(booking.createdAt).getTime() + 4_999));
      assert.deepEqual(await app.maintenance.run(), { cancelledBookings: 0, expiredOffers: 0 });
      app.setTime(new Date(new Date(booking.createdAt).getTime() + 5_000));
      assert.deepEqual(await app.maintenance.run(), { cancelledBookings: 1, expiredOffers: 0 });
      assert.equal((await app.repository.findBookingByReference(booking.reference)).status, 'cancelled');
      assert.equal((await app.repository.findTier(app.tier.id)).sold, 1, 'the waitlist offer holds the released seat');
      const [offer] = await app.waitlistService.listOffers('bayo');
      assert.ok(offer);
      await assert.rejects(
        () => app.bookingService.pay('ada', booking.reference, { paymentToken: 'tok_success' }),
        { code: 'BOOKING_EXPIRED' },
      );
      assert.deepEqual(await app.maintenance.run(), { cancelledBookings: 0, expiredOffers: 0 });
      app.repository.close();
    });
  });
}

describe('Build 8 waitlist API', () => {
  const repository = createMemoryRepository();
  const clock = createClock();
  const server = createTicketingServer({ repository, clock, authSecret: SECRET });
  const tokens = {
    organizer: signToken({ sub: 'api-organizer', role: 'organizer' }, SECRET),
    attendee: signToken({ sub: 'api-attendee', role: 'attendee' }, SECRET),
  };
  let baseUrl;

  after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    repository.close();
  });

  it('joins a sold-out tier, returns its offer, and accepts it through HTTP', async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    async function call(method, path, token, body) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }

    const eventResult = await call('POST', '/api/events', tokens.organizer, {
      title: 'Waitlist API',
      city: 'Lagos',
      startsAt: '2028-01-01T00:00:00Z',
    });
    const tierResult = await call('POST', `/api/events/${eventResult.body.id}/tiers`, tokens.organizer, {
      name: 'General',
      priceCents: 100,
      capacity: 1,
    });
    await call('POST', `/api/events/${eventResult.body.id}/publish`, tokens.organizer);
    const bookingResult = await call('POST', '/api/bookings', tokens.attendee, {
      tierId: tierResult.body.id,
      quantity: 1,
    });
    const joined = await call('POST', '/api/waitlist', tokens.attendee, {
      tierId: tierResult.body.id,
      quantity: 1,
    });
    assert.equal(joined.status, 201);
    assert.equal(joined.body.position, 1);
    assert.equal(
      (await call('POST', '/api/waitlist', tokens.attendee)).body.error.code,
      'VALIDATION',
    );
    assert.equal(
      (await call('POST', '/api/waitlist', tokens.attendee, { tierId: tierResult.body.id, quantity: 1 })).body.error.code,
      'ALREADY_ON_WAITLIST',
    );
    const refundQuote = await call(
      'GET',
      `/api/bookings/${bookingResult.body.reference}/refund-quote`,
      tokens.attendee,
    );
    assert.equal(refundQuote.body.refundAmountCents, 0);

    await call('POST', `/api/bookings/${bookingResult.body.reference}/cancel`, tokens.attendee);
    const offers = await call('GET', '/api/waitlist/offers', tokens.attendee);
    assert.equal(offers.body.offers.length, 1);
    const accepted = await call(
      'POST',
      `/api/waitlist/offers/${offers.body.offers[0].id}/accept`,
      tokens.attendee,
    );
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.status, 'pending');
  });
});
