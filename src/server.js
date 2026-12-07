import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMaintenanceJob } from './jobs/maintenance.js';
import { createSystemClock } from './lib/clock.js';
import { createRateLimiter } from './lib/rateLimit.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createAuthService } from './services/authService.js';
import { createBookingService } from './services/bookingService.js';
import { createCheckinService } from './services/checkinService.js';
import { createEventService } from './services/eventService.js';
import { AUTH_SECRET, DATABASE_PATH, PORT } from './config.js';
import { createAuthService } from './services/authService.js';
import { createClock } from './lib/clock.js';
import { createWaitlistService } from './services/waitlistService.js';
import { createSeatService } from './services/seatService.js';
import { createMaintenanceJob } from './jobs/maintenance.js';

export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  clock = createClock(),
  bookingHoldMs,
  offerTimeMs,
  // The secret that signs login tokens. Tests pass their own.
  authSecret = AUTH_SECRET ?? randomBytes(32).toString('hex'),
} = {}) {
  const seatService = createSeatService({ repository });
  const eventService = createEventService({ repository });
  const waitlistService = createWaitlistService({ repository, clock, offerTimeMs });
  const seatService = createSeatService({ waitlistService });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    clock,
    holdTimeMs: bookingHoldMs,
    waitlistService,
    seatService,
  });
  const authService = createAuthService({ repository, authSecret });
  const router = registerApiRoutes(new Router(), {
    eventService,
    bookingService,
    waitlistService,
    authService,
    authSecret,
  });
  const server = createAppServer({ router });
  server.runMaintenance = createMaintenanceJob({
    repository,
    bookingService,
    waitlistService,
    clock,
    holdTimeMs: bookingHoldMs,
  }).run;
  return server;
}

export function startServer(port = PORT, databasePath = DATABASE_PATH) {
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({ repository });
  const interval = setInterval(() => {
    server.runMaintenance().catch((error) => console.error('Maintenance job failed:', error));
  }, 30_000);
  server.on('close', () => {
    clearInterval(interval);
    repository.close();
  });
  server.listen(port, () => {
    console.log(`Event ticketing server listening on port ${port}`);
    console.log(`Data is stored in ${databasePath}`);
    if (!AUTH_SECRET) console.log('AUTH_SECRET is not set: logins end when the server restarts.');
  });

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
