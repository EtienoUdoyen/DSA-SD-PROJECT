export function createClock(now = () => new Date()) {
  return {
    now() {
      const current = now();
      return new Date(current);
    },
  };
}

export function createFakeClock(start = new Date()) {
  let current = new Date(start);
  return {
    now() {
      return new Date(current);
    },
    advance(milliseconds) {
      current = new Date(current.getTime() + milliseconds);
    },
  };
}

export function resolveClock({ clock, now } = {}) {
  if (clock) return clock;
  return createClock(now ? () => new Date(now()) : undefined);
}
