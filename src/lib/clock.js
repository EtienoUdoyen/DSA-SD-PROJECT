export function createClock(now = () => new Date()) {
  return {
    now() {
      const current = now();
      return new Date(current);
    },
  };
}
