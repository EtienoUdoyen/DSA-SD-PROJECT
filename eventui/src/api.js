import { getToken } from './session.js';

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error?.message ?? 'The request failed.');
    error.status = response.status;
    error.code = result.error?.code;
    throw error;
  }
  return result;
}

export const signup = (body) => request('/api/auth/signup', { method: 'POST', body });
export const login = (body) => request('/api/auth/login', { method: 'POST', body });
export const listEvents = (criteria = {}) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return request(`/api/events${params.size ? `?${params}` : ''}`);
};
export const getEvent = (id) => request(`/api/events/${encodeURIComponent(id)}`);
export const createBooking = (body) => request('/api/bookings', { method: 'POST', body });
export const pay = (reference, paymentToken) =>
  request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
    method: 'POST',
    body: { paymentToken },
  });
export const listBookings = () => request('/api/bookings');
export const cancel = (reference) =>
  request(`/api/bookings/${encodeURIComponent(reference)}/cancel`, { method: 'POST' });
export const refundQuote = (reference) =>
  request(`/api/bookings/${encodeURIComponent(reference)}/refund-quote`);
export const joinWaitlist = (tierId, quantity) =>
  request('/api/waitlist', { method: 'POST', body: { tierId, quantity } });
export const listWaitlistOffers = () => request('/api/waitlist/offers');
export const acceptWaitlistOffer = (offerId) =>
  request(`/api/waitlist/offers/${encodeURIComponent(offerId)}/accept`, { method: 'POST' });
export const createEvent = (body) => request('/api/events', { method: 'POST', body });
export const addTier = (id, body) =>
  request(`/api/events/${encodeURIComponent(id)}/tiers`, { method: 'POST', body });
export const publishEvent = (id) =>
  request(`/api/events/${encodeURIComponent(id)}/publish`, { method: 'POST' });

export const joinWaitlist = (body) => request('/api/waitlist', { method: 'POST', body });
export const listWaitlist = () => request('/api/waitlist');
export const acceptWaitlistOffer = (id) =>
  request(`/api/waitlist/${encodeURIComponent(id)}/accept`, { method: 'POST' });

export const checkIn = (body) => request('/api/checkin', { method: 'POST', body });
