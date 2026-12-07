const json = (schema) => ({ content: { 'application/json': { schema } } });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

const errorResponse = (description, codes) => ({
  description: `${description} Possible codes: ${codes.map((code) => `\`${code}\``).join(', ')}.`,
  ...json(ref('Error')),
});

const asUser = [{ BearerAuth: [] }];
const anyone = [];
const eventIdParam = { name: 'id', in: 'path', required: true, description: 'Event id', schema: { type: 'string' } };
const referenceParam = {
  name: 'reference',
  in: 'path',
  required: true,
  description: 'Booking reference, for example `A4WMMBBT`',
  schema: { type: 'string' },
};
const waitlistIdParam = {
  name: 'id',
  in: 'path',
  required: true,
  description: 'Waitlist entry id',
  schema: { type: 'string' },
};

const errors = {
  validation: errorResponse('The input is missing or wrong.', ['VALIDATION', 'INVALID_JSON']),
  unauthenticated: errorResponse('A valid Bearer token is required.', ['UNAUTHENTICATED']),
  forbidden: errorResponse('You are not the owner.', ['FORBIDDEN']),
  notFound: errorResponse('It does not exist (or is a draft you cannot see).', ['NOT_FOUND']),
};

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Event Ticketing API',
    version: '0.8.0',
    description: [
      'The Build 8 API: authenticate users, create and publish events, search, book, pay, cancel with time-based refunds, expire unpaid holds, and join waitlists with timed offers.',
      '',
      '**Authentication.** Sign up or log in, then send `Authorization: Bearer <token>` on protected calls.',
      '',
      '**Money** is always a whole number of the smallest unit (kobo or cents): `500000` is 5,000.00.',
      '',
      '**Errors** always have the same shape: `{ "error": { "code": "SOLD_OUT", "message": "..." } }`.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This server' }],
  tags: [
    { name: 'Authentication', description: 'Sign up, log in and view the current user.' },
    { name: 'Events', description: 'Organizers create and publish events. Anyone can search published ones.' },
    { name: 'Bookings', description: 'Attendees book, pay, cancel and receive refunds.' },
    { name: 'Waitlist', description: 'Attendees join waitlists for sold-out tiers and accept timed offers.' },
    { name: 'System' },
  ],
  paths: {
    '/api/auth/signup': {
      post: {
        tags: ['Authentication'],
        summary: 'Create an account',
        operationId: 'signup',
        security: anyone,
        requestBody: { required: true, ...json(ref('Signup')) },
        responses: {
          201: { description: 'The new user and signed token.', ...json(ref('AuthResult')) },
          400: errors.validation,
          409: errorResponse('The email is already registered.', ['EMAIL_TAKEN']),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Log in',
        operationId: 'login',
        security: anyone,
        requestBody: { required: true, ...json(ref('Login')) },
        responses: {
          200: { description: 'The user and signed token.', ...json(ref('AuthResult')) },
          400: errors.validation,
          401: errorResponse('The email or password is incorrect.', ['INVALID_CREDENTIALS']),
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Authentication'],
        summary: 'Get the current user',
        operationId: 'getCurrentUser',
        security: asUser,
        responses: {
          200: { description: 'The authenticated user.', ...json({ type: 'object', properties: { user: ref('User') } }) },
          401: errors.unauthenticated,
        },
      },
    },
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check',
        operationId: 'health',
        security: anyone,
        responses: { 200: { description: 'The server is up.', ...json({ type: 'object', properties: { status: { const: 'ok' } } }) } },
      },
    },
    '/api/events': {
      post: {
        tags: ['Events'],
        summary: 'Create an event',
        operationId: 'createEvent',
        security: asUser,
        requestBody: { required: true, ...json(ref('NewEvent')) },
        responses: {
          201: { description: 'The new draft event.', ...json(ref('EventDetail')) },
          400: errors.validation,
          401: errors.unauthenticated,
        },
      },
      get: {
        tags: ['Events'],
        summary: 'Search published events',
        operationId: 'searchEvents',
        security: anyone,
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'city', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'maxPriceCents', in: 'query', schema: { type: 'integer', minimum: 0 } },
          { name: 'onlyAvailable', in: 'query', schema: { type: 'boolean' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['date', 'price', 'availability'], default: 'date' } },
        ],
        responses: {
          200: {
            description: 'Matching events.',
            ...json({ type: 'object', properties: { events: { type: 'array', items: ref('EventSummary') } } }),
          },
          400: errors.validation,
        },
      },
    },
    '/api/events/{id}': {
      get: {
        tags: ['Events'],
        summary: 'View an event',
        operationId: 'getEvent',
        security: [{}, { BearerAuth: [] }],
        parameters: [eventIdParam],
        responses: { 200: { description: 'The event and its tiers.', ...json(ref('EventDetail')) }, 404: errors.notFound },
      },
    },
    '/api/events/{id}/tiers': {
      post: {
        tags: ['Events'],
        summary: 'Add a ticket tier',
        operationId: 'addTier',
        security: asUser,
        parameters: [eventIdParam],
        requestBody: { required: true, ...json(ref('NewTier')) },
        responses: {
          201: { description: 'The new tier.', ...json(ref('Tier')) },
          400: errors.validation,
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/events/{id}/publish': {
      post: {
        tags: ['Events'],
        summary: 'Publish an event',
        operationId: 'publishEvent',
        security: asUser,
        parameters: [eventIdParam],
        responses: {
          200: { description: 'The published event.', ...json(ref('EventDetail')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The event has no tiers.', ['INVALID_STATE']),
        },
      },
    },
    '/api/events/{id}/unpublish': {
      post: {
        tags: ['Events'],
        summary: 'Unpublish an event',
        operationId: 'unpublishEvent',
        security: asUser,
        parameters: [eventIdParam],
        responses: {
          200: { description: 'The event, now a draft.', ...json(ref('EventDetail')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/bookings': {
      get: {
        tags: ['Bookings'],
        summary: 'List my bookings',
        operationId: 'listBookings',
        security: asUser,
        responses: {
          200: { description: 'Only the authenticated attendee’s bookings.', ...json({ type: 'object', properties: { bookings: { type: 'array', items: ref('Booking') } } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
      post: {
        tags: ['Bookings'],
        summary: 'Book tickets',
        operationId: 'book',
        security: asUser,
        requestBody: { required: true, ...json(ref('NewBooking')) },
        responses: {
          201: { description: 'The pending booking.', ...json(ref('Booking')) },
          400: errors.validation,
          401: errors.unauthenticated,
          404: errors.notFound,
          409: errorResponse('Not enough seats left, or the event is not published.', ['SOLD_OUT', 'INVALID_STATE']),
        },
      },
    },
    '/api/bookings/{reference}': {
      get: {
        tags: ['Bookings'],
        summary: 'View a booking',
        operationId: 'getBooking',
        security: asUser,
        parameters: [referenceParam],
        responses: {
          200: { description: 'The booking.', ...json(ref('Booking')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/bookings/{reference}/pay': {
      post: {
        tags: ['Bookings'],
        summary: 'Pay for a booking (mock)',
        operationId: 'pay',
        security: asUser,
        parameters: [referenceParam],
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['paymentToken'],
            properties: { paymentToken: { type: 'string', enum: ['tok_success', 'tok_declined'] } },
          }),
        },
        responses: {
          200: { description: 'The booking, now paid.', ...json(ref('Booking')) },
          400: errors.validation,
          401: errors.unauthenticated,
          402: errorResponse('The mock card was declined.', ['PAYMENT_DECLINED']),
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The booking is already paid, cancelled, or expired.', ['INVALID_TRANSITION', 'BOOKING_EXPIRED']),
        },
      },
    },
    '/api/bookings/{reference}/cancel': {
      post: {
        tags: ['Bookings'],
        summary: 'Cancel a booking (with policy-based refund if paid)',
        operationId: 'cancel',
        security: asUser,
        parameters: [referenceParam],
        responses: {
          200: { description: 'The cancelled or refunded booking.', ...json(ref('Booking')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('Cannot cancel this booking.', ['INVALID_STATE', 'INVALID_TRANSITION', 'EVENT_STARTED']),
        },
      },
    },
    '/api/checkin': {
      post: {
        summary: 'Check in a paid ticket QR code (staff only)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token'],
                properties: {
                  token: { type: 'string' },
                  eventId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Ticket checked in' },
          400: { description: 'Invalid or forged QR token', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          403: { description: 'Staff role required', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
          409: { description: 'Duplicate scan, wrong event, or invalid booking status', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        },
      },
    },
    '/api/waitlist': {
      get: {
        tags: ['Waitlist'],
        summary: 'List my waitlist entries',
        operationId: 'listWaitlist',
        security: asUser,
        responses: {
          200: { description: 'The attendee’s waitlist entries.', ...json({ type: 'object', properties: { entries: { type: 'array', items: ref('WaitlistEntry') } } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
      post: {
        tags: ['Waitlist'],
        summary: 'Join waitlist for a sold-out tier',
        operationId: 'joinWaitlist',
        security: asUser,
        requestBody: { required: true, ...json(ref('NewWaitlistEntry')) },
        responses: {
          201: { description: 'The new waitlist entry.', ...json(ref('WaitlistEntry')) },
          400: errors.validation,
          401: errors.unauthenticated,
          404: errors.notFound,
          409: errorResponse('Seats are available or user is already on the waitlist.', ['NOT_SOLD_OUT', 'ALREADY_ON_WAITLIST', 'INVALID_STATE']),
        },
      },
    },
    '/api/waitlist/{id}/accept': {
      post: {
        tags: ['Waitlist'],
        summary: 'Accept a waitlist seat offer',
        operationId: 'acceptWaitlistOffer',
        security: asUser,
        parameters: [waitlistIdParam],
        responses: {
          201: {
            description: 'The accepted waitlist entry and resulting pending booking.',
            ...json({
              type: 'object',
              properties: {
                entry: ref('WaitlistEntry'),
                booking: ref('Booking'),
              },
            }),
          },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The waitlist offer has expired or is not active.', ['OFFER_EXPIRED', 'INVALID_STATE']),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      Signup: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8, writeOnly: true },
          role: { type: 'string', enum: ['attendee', 'organizer', 'staff'], default: 'attendee' },
        },
      },
      Login: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', writeOnly: true },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: ['string', 'null'] },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['attendee', 'organizer', 'staff'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthResult: {
        type: 'object',
        properties: {
          user: ref('User'),
          token: { type: 'string' },
        },
      },
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'SOLD_OUT' },
              message: { type: 'string', example: 'Only 1 ticket(s) left in General' },
            },
          },
        },
      },
      NewEvent: {
        type: 'object',
        required: ['title', 'city', 'startsAt'],
        properties: {
          title: { type: 'string', example: 'Lagos Tech Meetup' },
          city: { type: 'string', example: 'Lagos' },
          venue: { type: 'string', example: 'Landmark Centre' },
          startsAt: { type: 'string', format: 'date-time', example: '2026-12-05T17:00:00Z' },
        },
      },
      EventSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          city: { type: 'string' },
          venue: { type: 'string' },
          startsAt: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['draft', 'published'] },
          tierCount: { type: 'integer' },
          minPriceCents: { type: ['integer', 'null'] },
          seatsLeft: { type: 'integer' },
        },
      },
      EventDetail: {
        allOf: [
          ref('EventSummary'),
          {
            type: 'object',
            properties: { organizerId: { type: 'string' }, tiers: { type: 'array', items: ref('Tier') } },
          },
        ],
      },
      NewTier: {
        type: 'object',
        required: ['name', 'priceCents', 'capacity'],
        properties: {
          name: { type: 'string', example: 'General' },
          priceCents: { type: 'integer', minimum: 0, example: 500000 },
          capacity: { type: 'integer', minimum: 1, example: 100 },
        },
      },
      Tier: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          eventId: { type: 'string' },
          name: { type: 'string' },
          priceCents: { type: 'integer' },
          capacity: { type: 'integer' },
          sold: { type: 'integer' },
          seatsLeft: { type: 'integer' },
        },
      },
      NewBooking: {
        type: 'object',
        required: ['tierId', 'quantity'],
        properties: { tierId: { type: 'string' }, quantity: { type: 'integer', minimum: 1, maximum: 10, example: 2 } },
      },
      Booking: {
        type: 'object',
        properties: {
          reference: { type: 'string', example: 'A4WMMBBT' },
          eventId: { type: 'string' },
          tierId: { type: 'string' },
          quantity: { type: 'integer' },
          amountCents: { type: 'integer' },
          status: { type: 'string', enum: ['pending', 'paid', 'cancelled', 'refunded', 'checked_in'] },
          createdAt: { type: 'string', format: 'date-time' },
          holdUntil: { type: 'string', format: 'date-time' },
          paidAt: { type: 'string', format: 'date-time' },
          cancelledAt: { type: 'string', format: 'date-time' },
          refundCents: { type: 'integer' },
        },
      },
      NewWaitlistEntry: {
        type: 'object',
        required: ['tierId'],
        properties: {
          tierId: { type: 'string' },
          quantity: { type: 'integer', minimum: 1, maximum: 10, default: 1 },
        },
      },
      WaitlistEntry: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          tierId: { type: 'string' },
          eventId: { type: 'string' },
          userId: { type: 'string' },
          quantity: { type: 'integer' },
          status: { type: 'string', enum: ['waiting', 'offered', 'accepted', 'expired', 'cancelled'] },
          createdAt: { type: 'string', format: 'date-time' },
          offeredAt: { type: 'string', format: 'date-time' },
          offerExpiresAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
};
