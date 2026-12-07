export function createSeatService({ repository, onSeatsFreed } = {}) {
  let freedHandler = onSeatsFreed;

  return {
    setOnSeatsFreed(handler) {
      freedHandler = handler;
    },

    async reserve(tierId, quantity) {
      return repository.reserveSeats(tierId, quantity);
    },

    async release(tierId, quantity) {
      const released = await repository.releaseSeats(tierId, quantity);
      if (released && typeof freedHandler === 'function') {
        await freedHandler(tierId);
      }
      return released;
    },
  };
}
