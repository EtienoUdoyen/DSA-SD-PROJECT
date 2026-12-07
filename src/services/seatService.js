export function createSeatService({ waitlistService }) {
  return {
    async releaseSeats(tierId, quantity) {
      return waitlistService.offerFreedSeats(tierId, quantity);
    },
  };
}
