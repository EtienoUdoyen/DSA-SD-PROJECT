export function createMaintenanceJob({ bookingService, waitlistService }) {
  async function run() {
    const expiredBookings = await bookingService.expirePendingBookings();
    const expiredOffers = await waitlistService.expireOffers();
    return { expiredBookings, expiredOffers };
  }

  function start(intervalMs = 30_000) {
    const timer = setInterval(() => {
      run().catch(() => {});
    }, intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    return () => clearInterval(timer);
  }

  return { run, start };
}
