import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

function getTicketSecret() {
  const secret = process.env.TICKET_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('TICKET_SECRET must be configured with at least 32 characters');
  }
  return secret;
}

function encodeBase64Url(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodeBase64Url(segment) {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function computeSignature(encodedPayload, secret) {
  return createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function signTicketToken(reference, now = new Date()) {
  if (typeof reference !== 'string' || !reference.trim()) {
    throw new DomainError('VALIDATION', 'Booking reference is required to sign a ticket');
  }
  const secret = getTicketSecret();
  const payload = {
    ref: reference.trim().toUpperCase(),
    iat: Math.floor(new Date(now).getTime() / 1000),
  };
  const encodedPayload = encodeBase64Url(payload);
  const signature = computeSignature(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export function verifyTicketToken(token) {
  const secret = getTicketSecret();
  if (typeof token !== 'string') return null;

  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  const [encodedPayload, providedSig] = parts;
  const expectedSig = computeSignature(encodedPayload, secret);

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(providedBuf, expectedBuf)) return null;

  const payload = decodeBase64Url(encodedPayload);
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.ref !== 'string' ||
    !payload.ref ||
    typeof payload.iat !== 'number'
  ) {
    return null;
  }

  return { ref: payload.ref, iat: payload.iat };
}
