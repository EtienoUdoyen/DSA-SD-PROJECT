
import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';

const ALGORITHM = 'HS256';
const TOKEN_LIFETIME_SECONDS = 60 * 60; // 1 hour

function getSecret() {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      'JWT_SECRET must be configured with at least 32 characters'
    );
  }

  return secret;
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function sign(input, secret) {
  return createHmac('sha256', secret)
    .update(input)
    .digest('base64url');
}

export function createToken(user) {
  const now = Math.floor(Date.now() / 1000);

  const header = {
    alg: ALGORITHM,
    typ: 'JWT',
  };

  const payload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    iat: now,
    exp: now + TOKEN_LIFETIME_SECONDS,
  };

  const unsignedToken = `${encode(header)}.${encode(payload)}`;

  const signature = sign(unsignedToken, getSecret());

  return `${unsignedToken}.${signature}`;
}

export function verifyToken(token) {
  if (typeof token !== 'string') return null;

  const parts = token.split('.');

  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, signature] = parts;

  try {
    const header = JSON.parse(
      Buffer.from(encodedHeader, 'base64url').toString()
    );

    const payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString()
    );

    if (header.alg !== ALGORITHM || header.typ !== 'JWT') {
      return null;
    }

    const expectedSignature = sign(
      `${encodedHeader}.${encodedPayload}`,
      getSecret()
    );

    const actualBuffer = Buffer.from(signature, 'base64url');
    const expectedBuffer = Buffer.from(expectedSignature, 'base64url');

    if (
      actualBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(actualBuffer, expectedBuffer)
    ) {
      return null;
    }

    const now = Math.floor(Date.now() / 1000);

    if (
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      !Number.isInteger(payload.exp) ||
      payload.exp <= now
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
