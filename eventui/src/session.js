const SESSION_KEY = 'event-ticketing-session';

export function getSession() {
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
  localStorage.setItem(SESSION_KEY, JSON.stringify({ user, token }));
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}
