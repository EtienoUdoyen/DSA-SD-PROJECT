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
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';
import { DATABASE_PATH, PORT } from './config.js';

export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  clock = createSystemClock(),
  holdMs,
  offerMs,
  rateLimit = {},
} = {}) {
  const seatService = createSeatService({ repository });
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    seatService,
    clock,
    holdMs,
  });
  const waitlistService = createWaitlistService({
    repository,
    bookingService,
    clock,
    offerMs,
  });
  seatService.setOnSeatsFreed((tierId) => waitlistService.offerNext(tierId));

  const authService = createAuthService({ repository });
  const checkinService = createCheckinService({ repository, clock });
  const loginLimiter = createRateLimiter({
    maxAttempts: rateLimit.loginMax ?? 10,
    windowMs: rateLimit.windowMs ?? 60_000,
    clock,
  });
  const checkinLimiter = createRateLimiter({
    maxAttempts: rateLimit.checkinMax ?? 30,
    windowMs: rateLimit.windowMs ?? 60_000,
    clock,
  });
  const maintenanceJob = createMaintenanceJob({ bookingService, waitlistService });

  const router = registerApiRoutes(new Router(), {
    eventService,
    bookingService,
    authService,
    waitlistService,
    checkinService,
    loginLimiter,
    checkinLimiter,
  });

  const server = createAppServer({ router });
  server.maintenanceJob = maintenanceJob;
  return server;
}

export function startServer(port = PORT, databasePath = DATABASE_PATH) {
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({ repository });
  const stopMaintenance = server.maintenanceJob.start(30_000);

  server.on('close', () => {
    stopMaintenance();
    repository.close();
  });
  server.listen(port, () => {
    console.log(`Event ticketing server listening on port ${port}`);
    console.log(`Data is stored in ${databasePath}`);
  });

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
