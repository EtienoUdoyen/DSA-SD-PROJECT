import { BOOKING_HOLD_MS } from '../config.js';

export { BOOKING_HOLD_MS };

export function createMaintenanceJob({
  repository,
  bookingService,
  waitlistService,
  clock,
  holdTimeMs = BOOKING_HOLD_MS,
}) {
  return {
    async run() {
      const expiredOffers = await waitlistService.expireOffers();
      const cutoff = new Date(clock.now().getTime() - holdTimeMs).toISOString();
      const pendingBookings = await repository.listExpiredPendingBookings(cutoff);
      let cancelledBookings = 0;
      for (const booking of pendingBookings) {
        if (await bookingService.expire(booking.reference)) cancelledBookings += 1;
      }
      return { cancelledBookings, expiredOffers };
    },
  };
}
