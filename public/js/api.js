import { getToken } from './session.js';
import { mockEvents } from './mockData.js';

const MOCK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function mockError(code, message, status) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function mockReference() {
  return Array.from({ length: 8 }, (_, index) =>
    MOCK_ALPHABET[(index * 7 + Date.now()) % MOCK_ALPHABET.length],
  ).join('');
}

function requireMockQuantity(quantity) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    throw mockError('VALIDATION', 'quantity must be between 1 and 10', 400);
  }
}

const mockState = structuredClone(mockEvents);
const mockBookings = new Map();

function addMockStatus(error) {
  if (error.code && error.status === undefined) {
    error.status =
      error.code === 'NOT_FOUND' ? 404 :
      error.code === 'SOLD_OUT' ? 409 :
      error.code === 'INVALID_TRANSITION' ? 409 :
      400;
  }
  return error;
}

function mockDetail(eventId) {
  const event = mockState.find((item) => item.id === eventId);
  if (!event) throw mockError('NOT_FOUND', 'Event not found', 404);
  return {
    ...structuredClone(event),
    seatsLeft: event.tiers.reduce((total, tier) => total + tier.capacity - tier.sold, 0),
  };
}

function mockListEvents(criteria = {}) {
  if (
    criteria.maxPriceCents !== undefined &&
    (!Number.isInteger(criteria.maxPriceCents) || criteria.maxPriceCents < 0)
  ) {
    throw mockError('VALIDATION', 'maxPriceCents must be a whole number of cents', 400);
  }
  if (criteria.sort && !['date', 'price', 'availability'].includes(criteria.sort)) {
    throw mockError('VALIDATION', 'Unknown sort option', 400);
  }
  const summaries = mockState.filter((event) => event.status === 'published').map((event) => {
    const tiers = event.tiers;
    return {
      id: event.id,
      title: event.title,
      city: event.city,
      venue: event.venue,
      startsAt: event.startsAt,
      status: event.status,
      tierCount: tiers.length,
      minPriceCents: tiers.length ? Math.min(...tiers.map((tier) => tier.priceCents)) : null,
      seatsLeft: tiers.reduce((total, tier) => total + tier.capacity - tier.sold, 0),
    };
  });
  const { q, city, maxPriceCents, sort = 'date', from, to, onlyAvailable } = criteria;
  const filtered = summaries.filter((event) => {
    if (q && !`${event.title} ${event.venue}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (city && event.city.toLowerCase() !== city.toLowerCase()) return false;
    if (maxPriceCents !== undefined && (event.minPriceCents === null || event.minPriceCents > maxPriceCents)) return false;
    if (onlyAvailable && event.seatsLeft <= 0) return false;
    if (from && new Date(event.startsAt) < new Date(from)) return false;
    if (to && new Date(event.startsAt) > new Date(to)) return false;
    return true;
  });
  filtered.sort((a, b) => {
    if (sort === 'price') {
      const priceDifference = (a.minPriceCents ?? Infinity) - (b.minPriceCents ?? Infinity);
      return priceDifference || a.title.localeCompare(b.title);
    }
    if (sort === 'availability') {
      return b.seatsLeft - a.seatsLeft || a.title.localeCompare(b.title);
    }
    return new Date(a.startsAt) - new Date(b.startsAt) || a.title.localeCompare(b.title);
  });
  return { events: filtered };
}

function mockCreateBooking({ tierId, quantity }) {
  requireMockQuantity(quantity);
  const event = mockState.find((item) => item.tiers.some((tier) => tier.id === tierId));
  const tier = event?.tiers.find((item) => item.id === tierId);
  if (!tier) throw mockError('NOT_FOUND', 'Ticket tier not found', 404);
  if (tier.capacity - tier.sold < quantity) {
    throw mockError('SOLD_OUT', 'This ticket tier is sold out', 409);
  }

  tier.sold += quantity;
  const reference = mockReference();
  const now = new Date();
  const holdUntil = new Date(now.getTime() + 10 * 60 * 1000);
  const booking = {
    reference,
    eventId: event.id,
    tierId,
    quantity,
    amountCents: tier.priceCents * quantity,
    status: 'pending',
    createdAt: now.toISOString(),
    holdUntil: holdUntil.toISOString(),
  };
  mockBookings.set(reference, booking);
  return structuredClone(booking);
}

function mockPay(reference, paymentToken) {
  if (!paymentToken) throw mockError('VALIDATION', 'paymentToken is required', 400);
  const booking = mockBookings.get(reference);
  if (!booking) throw mockError('NOT_FOUND', 'Booking not found', 404);
  if (booking.status !== 'pending') {
    throw mockError('INVALID_TRANSITION', 'The booking cannot be paid', 409);
  }
  if (paymentToken !== 'tok_success') {
    throw mockError('PAYMENT_DECLINED', 'The card was declined', 402);
  }
  booking.status = 'paid';
  booking.paidAt = new Date().toISOString();
  return structuredClone(booking);
}

const inBrowser = typeof window !== 'undefined';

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

export function listEvents(criteria = {}) {
  if (!inBrowser) {
    try {
      return Promise.resolve(mockListEvents(criteria));
    } catch (error) {
      return Promise.reject(addMockStatus(error));
    }
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return request(`/api/events${params.size ? `?${params}` : ''}`);
}

export function getEvent(id) {
  if (!inBrowser) {
    try {
      return Promise.resolve(mockDetail(id));
    } catch (error) {
      return Promise.reject(addMockStatus(error));
    }
  }
  return request(`/api/events/${encodeURIComponent(id)}`);
}
export function createBooking(body) {
  if (!inBrowser) {
    try {
      return Promise.resolve(mockCreateBooking(body));
    } catch (error) {
      return Promise.reject(addMockStatus(error));
    }
  }
  return request('/api/bookings', { method: 'POST', body });
}
export const listBookings = () => request('/api/bookings');
export function pay(reference, paymentToken) {
  if (!inBrowser) {
    try {
      return Promise.resolve(mockPay(reference, paymentToken));
    } catch (error) {
      return Promise.reject(addMockStatus(error));
    }
  }
  return request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
    method: 'POST',
    body: { paymentToken },
  });
}
export const cancel = (reference) =>
  request(`/api/bookings/${encodeURIComponent(reference)}/cancel`, { method: 'POST' });
export const createEvent = (body) => request('/api/events', { method: 'POST', body });
export const addTier = (id, body) =>
  request(`/api/events/${encodeURIComponent(id)}/tiers`, { method: 'POST', body });
export const publishEvent = (id) =>
  request(`/api/events/${encodeURIComponent(id)}/publish`, { method: 'POST' });
