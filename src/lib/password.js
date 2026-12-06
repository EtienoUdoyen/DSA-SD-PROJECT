
import {
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';

import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

/**
 * Hash a password using scrypt.
 * The returned string contains the algorithm, salt and hash.
 */
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Password must contain at least 8 characters');
  }

  const salt = randomBytes(SALT_LENGTH).toString('hex');

  const derivedKey = await scryptAsync(
    password,
    salt,
    KEY_LENGTH
  );

  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

/**
 * Verify a password against its stored hash.
 */
export async function verifyPassword(password, storedHash) {
  if (
    typeof password !== 'string' ||
    typeof storedHash !== 'string'
  ) {
    return false;
  }

  const parts = storedHash.split('$');

  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, salt, originalHash] = parts;

  if (
    !/^[a-f0-9]{32}$/i.test(salt) ||
    !/^[a-f0-9]{128}$/i.test(originalHash)
  ) {
    return false;
  }

  const derivedKey = await scryptAsync(password, salt, KEY_LENGTH);
  const originalBuffer = Buffer.from(originalHash, 'hex');

  return timingSafeEqual(derivedKey, originalBuffer);
}
