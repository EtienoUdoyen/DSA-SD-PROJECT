export function createSystemClock() {
  return {
    now() {
      return new Date();
    },
  };
}

export function createFakeClock(initial = '2026-06-01T12:00:00.000Z') {
  let currentMs = new Date(initial).getTime();
  if (Number.isNaN(currentMs)) {
    throw new RangeError('Invalid initial clock timestamp');
  }

  return {
    now() {
      return new Date(currentMs);
    },
    advance(ms) {
      currentMs += ms;
      return new Date(currentMs);
    },
    advanceBy(ms) {
      return this.advance(ms);
    },
    set(value) {
      const nextMs = new Date(value).getTime();
      if (Number.isNaN(nextMs)) {
        throw new RangeError('Invalid clock timestamp');
      }
      currentMs = nextMs;
      return new Date(currentMs);
    },
    setNow(value) {
      return this.set(value);
    },
  };
}

export function resolveClock({ clock, now } = {}) {
  if (clock && typeof clock.now === 'function') return clock;
  if (typeof now === 'function') return { now };
  return createSystemClock();
}
