import { requireUser, requireRole } from './guards.js';
import { openApiDocument } from './openapi.js';
import { registerAuthRoutes } from '../routes/auth.js';
import { getClientIp } from '../lib/rateLimit.js';

function toNumber(value) {
  return value === undefined || value === '' ? undefined : Number(value);
}

function searchCriteria(query) {
  return {
    q: query.q,
    city: query.city,
    from: query.from,
    to: query.to,
    maxPriceCents: toNumber(query.maxPriceCents),
    onlyAvailable:
      query.onlyAvailable === 'true' || query.onlyAvailable === '1',
  };
}

export function registerApiRoutes(
  router,
  { eventService, bookingService, authService, waitlistService, checkinService, loginLimiter, checkinLimiter },
) {
  router.get('/openapi.json', () => ({
    status: 200,
    body: openApiDocument,
  }));

  registerAuthRoutes(router, { authService, loginLimiter });

  router.post('/api/events', async ({ request, body }) => ({
    status: 201,
    body: await eventService.createEvent(
      requireRole(request, 'organizer').id,
      body,
    ),
  }));

  router.get('/api/events', async ({ query }) => ({
    status: 200,
    body: {
      events: await eventService.searchPublishedEvents(
        searchCriteria(query),
        query.sort || 'date',
      ),
    },
  }));

  router.get('/api/events/:id', async ({ request, params }) => {
    const actorId = request.headers.authorization
      ? requireUser(request).id
      : undefined;

    return {
      status: 200,
      body: await eventService.getEvent(actorId, params.id),
    };
  });

  router.post('/api/events/:id/tiers', async ({ request, params, body }) => ({
    status: 201,
    body: await eventService.addTier(
      requireRole(request, 'organizer').id,
      params.id,
      body,
    ),
  }));

  router.post('/api/events/:id/publish', async ({ request, params }) => ({
    status: 200,
    body: await eventService.publishEvent(
      requireRole(request, 'organizer').id,
      params.id,
    ),
  }));

  router.post('/api/events/:id/unpublish', async ({ request, params }) => ({
    status: 200,
    body: await eventService.unpublishEvent(
      requireRole(request, 'organizer').id,
      params.id,
    ),
  }));

  router.post('/api/bookings', async ({ request, body }) => ({
    status: 201,
    body: await bookingService.book(
      requireRole(request, 'attendee').id,
      body,
    ),
  }));

  router.get('/api/bookings', async ({ request }) => ({
    status: 200,
    body: {
      bookings: await bookingService.listBookings(
        requireRole(request, 'attendee').id,
      ),
    },
  }));

  router.get('/api/bookings/:reference', async ({ request, params }) => ({
    status: 200,
    body: await bookingService.getBooking(
      requireRole(request, 'attendee').id,
      params.reference,
    ),
  }));

  router.post('/api/bookings/:reference/pay', async ({ request, params, body }) => ({
    status: 200,
    body: await bookingService.pay(
      requireRole(request, 'attendee').id,
      params.reference,
      body,
    ),
  }));

  router.post('/api/bookings/:reference/cancel', async ({ request, params }) => ({
    status: 200,
    body: await bookingService.cancel(
      requireRole(request, 'attendee').id,
      params.reference,
    ),
  }));

  router.get('/api/waitlist', async ({ request }) => ({
    status: 200,
    body: {
      entries: await waitlistService.listForUser(
        requireRole(request, 'attendee').id,
      ),
    },
  }));

  router.post('/api/waitlist', async ({ request, body }) => ({
    status: 201,
    body: await waitlistService.join(
      requireRole(request, 'attendee').id,
      body,
    ),
  }));

  router.post('/api/waitlist/:id/accept', async ({ request, params }) => ({
    status: 201,
    body: await waitlistService.accept(
      requireRole(request, 'attendee').id,
      params.id,
    ),
  }));

  router.post('/api/checkin', async ({ request, body }) => {
    requireRole(request, 'staff');
    checkinLimiter?.check(`checkin:${getClientIp(request)}`);
    return {
      status: 200,
      body: await checkinService.checkIn(body),
    };
  });

  return router;
}
