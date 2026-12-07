const SESSION_KEY = 'event-ticketing-session';
let memorySession = null;

function hasLocalStorage() {
  return typeof localStorage !== 'undefined' && localStorage !== null;
}

export function getSession() {
  if (!hasLocalStorage()) return memorySession;
  const saved = localStorage.getItem(SESSION_KEY);
  if (!saved) return null;
  try {
    return JSON.parse(saved);
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function getToken() {
  return getSession()?.token ?? null;
}

export function saveSession({ user, token }) {
  const value = { user, token };
  if (!hasLocalStorage()) {
    memorySession = value;
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(value));
}

export function clearSession() {
  if (!hasLocalStorage()) {
    memorySession = null;
    return;
  }
  localStorage.removeItem(SESSION_KEY);
}
