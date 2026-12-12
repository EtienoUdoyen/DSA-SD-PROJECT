process.env.JWT_SECRET ||= 'test-jwt-secret-key-at-least-32-characters-long';
process.env.TICKET_SECRET ||= 'test-ticket-hmac-secret-at-least-32-chars';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeClock } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { signTicketToken, validateTicketSecret, verifyTicketToken } from '../src/lib/ticketToken.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

describe('Build 9 ticketToken HMAC signing', () => {
  it('signs only ref and iat with no personal data and verifies in constant time', () => {
    const token = signTicketToken('ab12cd34', new Date('2026-06-01T12:00:00.000Z'));
    const [encodedPayload] = token.split('.');
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));

    assert.deepEqual(Object.keys(decoded).sort(), ['iat', 'ref']);
    assert.equal(decoded.ref, 'AB12CD34');
    assert.equal(decoded.email, undefined);
    assert.equal(decoded.name, undefined);

    const verified = verifyTicketToken(token);
    assert.deepEqual(verified, { ref: 'AB12CD34', iat: decoded.iat });
  });

  it('rejects tampered payloads, altered signatures, and missing TICKET_SECRET', () => {
    const token = signTicketToken('AB12CD34', new Date('2026-06-01T12:00:00.000Z'));
    const [payload, sig] = token.split('.');

    const tamperedPayload = Buffer.from(JSON.stringify({ ref: 'ZZZZ9999', iat: 1 })).toString('base64url');
    assert.equal(verifyTicketToken(`${tamperedPayload}.${sig}`), null);

    const flippedSig = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
    assert.equal(verifyTicketToken(`${payload}.${flippedSig}`), null);

    const saved = process.env.TICKET_SECRET;
    delete process.env.TICKET_SECRET;
    try {
      assert.throws(() => signTicketToken('AB12CD34'), /TICKET_SECRET/);
    } finally {
      process.env.TICKET_SECRET = saved;
    }
  });

  it('refuses to reuse the login-token secret', () => {
    const sharedSecret = 'same-secret-for-both-token-types-should-fail';
    assert.throws(
      () => validateTicketSecret({ ticketSecret: sharedSecret, authSecret: sharedSecret }),
      /different from the login-token secret/,
    );
  });
});

for (const [label, makeRepo] of [
  ['memory', () => createMemoryRepository()],
  ['sqlite', () => createSqliteRepository()],
]) {
  describe(`Build 9 check-in and security (${label})`, () => {
    async function setupApp({ rateLimit } = {}) {
      const clock = createFakeClock('2026-06-01T12:00:00.000Z');
      const repository = makeRepo();
      const paymentGateway = createMockPaymentGateway();
      const server = createTicketingServer({ repository, paymentGateway, clock, rateLimit });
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
        return { status: res.status, headers: res.headers, body: await res.json() };
      }

      async function signupUser(email, role) {
        const res = await api('POST', '/api/auth/signup', {
          body: { name: email.split('@')[0], email, password: 'Password123!', role },
        });
        assert.equal(res.status, 201);
        return res.body;
      }

      const organizer = await signupUser('org@example.com', 'organizer');
      const attendee = await signupUser('ada@example.com', 'attendee');
      const staff = await signupUser('staff@example.com', 'staff');

      async function createPaidTicket(title = 'Lagos Tech Fest') {
        const ev = await api('POST', '/api/events', {
          token: organizer.token,
          body: { title, city: 'Lagos', venue: 'Landmark', startsAt: '2026-06-20T18:00:00.000Z' },
        });
        const tier = await api('POST', `/api/events/${ev.body.id}/tiers`, {
          token: organizer.token,
          body: { name: 'Standard', priceCents: 5000, capacity: 5 },
        });
        await api('POST', `/api/events/${ev.body.id}/publish`, { token: organizer.token });

        const booking = await api('POST', '/api/bookings', {
          token: attendee.token,
          body: { tierId: tier.body.id, quantity: 1 },
        });
        const paid = await api('POST', `/api/bookings/${booking.body.reference}/pay`, {
          token: attendee.token,
          body: { paymentToken: 'tok_success' },
        });
        return { event: ev.body, booking: paid.body };
      }

      return {
        clock,
        api,
        baseUrl,
        organizer,
        attendee,
        staff,
        createPaidTicket,
        close: () => new Promise((resolve) => server.close(() => { repository.close(); resolve(); })),
      };
    }

    it('admits a valid paid QR code once, records timestamp, and rejects duplicate scan with timestamp', async (t) => {
      const ctx = await setupApp();
      t.after(() => ctx.close());

      const { event, booking } = await ctx.createPaidTicket();
      assert.ok(booking.ticketToken);

      const first = await ctx.api('POST', '/api/checkin', {
        token: ctx.staff.token,
        body: { token: booking.ticketToken, eventId: event.id },
      });
      assert.equal(first.status, 200);
      assert.equal(first.body.status, 'checked_in');
      assert.equal(first.body.checkedInAt, '2026-06-01T12:00:00.000Z');

      ctx.clock.advance(5 * 60 * 1000);

      const second = await ctx.api('POST', '/api/checkin', {
        token: ctx.staff.token,
        body: { token: booking.ticketToken, eventId: event.id },
      });
      assert.equal(second.status, 409);
      assert.equal(second.body.error.code, 'ALREADY_CHECKED_IN');
      assert.match(second.body.error.message, /2026-06-01T12:00:00\.000Z/);
    });

    it('admits exactly one when two staff scan the same code simultaneously', async (t) => {
      const ctx = await setupApp();
      t.after(() => ctx.close());

      const { booking } = await ctx.createPaidTicket();

      const [r1, r2] = await Promise.all([
        ctx.api('POST', '/api/checkin', { token: ctx.staff.token, body: { token: booking.ticketToken } }),
        ctx.api('POST', '/api/checkin', { token: ctx.staff.token, body: { token: booking.ticketToken } }),
      ]);

      assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
      const rejected = r1.status === 409 ? r1.body : r2.body;
      assert.equal(rejected.error.code, 'ALREADY_CHECKED_IN');
    });

    it('rejects forged tokens, wrong role, wrong event, and cancelled/refunded tickets', async (t) => {
      const ctx = await setupApp();
      t.after(() => ctx.close());

      const { booking } = await ctx.createPaidTicket('Event One');
      const { event: otherEvent, booking: refundedBooking } = await ctx.createPaidTicket('Event Two');

      const wrongRole = await ctx.api('POST', '/api/checkin', {
        token: ctx.attendee.token,
        body: { token: booking.ticketToken },
      });
      assert.equal(wrongRole.status, 403);
      assert.equal(wrongRole.body.error.code, 'FORBIDDEN');

      const forged = await ctx.api('POST', '/api/checkin', {
        token: ctx.staff.token,
        body: { token: 'eyJyZWYiOiJGQUtFMDEyMyIsImlhdCI6MTcwMDAwMDAwMH0.invalid_sig' },
      });
      assert.equal(forged.status, 400);
      assert.equal(forged.body.error.code, 'INVALID');

      const wrongEvent = await ctx.api('POST', '/api/checkin', {
        token: ctx.staff.token,
        body: { token: booking.ticketToken, eventId: otherEvent.id },
      });
      assert.equal(wrongEvent.status, 409);
      assert.equal(wrongEvent.body.error.code, 'WRONG_EVENT');

      await ctx.api('POST', `/api/bookings/${refundedBooking.reference}/cancel`, {
        token: ctx.attendee.token,
      });
      const cancelledScan = await ctx.api('POST', '/api/checkin', {
        token: ctx.staff.token,
        body: { token: refundedBooking.ticketToken },
      });
      assert.equal(cancelledScan.status, 409);
      assert.equal(cancelledScan.body.error.code, 'INVALID_TRANSITION');
    });

    it('sets CSP (no inline scripts), X-Content-Type-Options, Referrer-Policy, and rate limits login/check-in', async (t) => {
      const ctx = await setupApp({ rateLimit: { loginMax: 2, checkinMax: 2, windowMs: 60_000 } });
      t.after(() => ctx.close());

      const pageRes = await fetch(`${ctx.baseUrl}/checkin.html`);
      assert.equal(pageRes.status, 200);
      const csp = pageRes.headers.get('content-security-policy');
      assert.ok(csp && csp.includes("script-src 'self'"));
      assert.ok(!csp.includes('unsafe-inline'));
      assert.equal(pageRes.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(pageRes.headers.get('referrer-policy'));

      await ctx.api('POST', '/api/auth/login', { body: { email: 'ada@example.com', password: 'WrongPassword1!' } });
      await ctx.api('POST', '/api/auth/login', { body: { email: 'ada@example.com', password: 'WrongPassword1!' } });
      const thirdLogin = await ctx.api('POST', '/api/auth/login', {
        body: { email: 'ada@example.com', password: 'Password123!' },
      });
      assert.equal(thirdLogin.status, 429);
      assert.equal(thirdLogin.body.error.code, 'RATE_LIMITED');

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const invalidCheckin = await ctx.api('POST', '/api/checkin', {
          token: ctx.staff.token,
          body: {},
        });
        assert.equal(invalidCheckin.status, 400);
        assert.equal(invalidCheckin.body.error.code, 'VALIDATION');
      }
      const thirdCheckin = await ctx.api('POST', '/api/checkin', {
        token: ctx.staff.token,
        body: {},
      });
      assert.equal(thirdCheckin.status, 429);
      assert.equal(thirdCheckin.body.error.code, 'RATE_LIMITED');
    });
  });
}
