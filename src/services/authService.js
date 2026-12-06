
import { randomUUID } from 'node:crypto';
import { DomainError } from '../domain/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { createToken } from '../lib/token.js';

const ALLOWED_ROLES = ['attendee', 'organizer', 'staff'];

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function requireObject(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new DomainError('VALIDATION', 'Request body must be a JSON object');
  }
  return input;
}

export function createAuthService({ repository }) {
  async function signup(rawInput = {}) {
    const input = requireObject(rawInput);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const email = typeof input.email === 'string'
      ? input.email.trim().toLowerCase()
      : '';
    const password = input.password;
    const role = input.role ?? 'attendee';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new DomainError('VALIDATION', 'A valid email address is required');
    }

    if (typeof password !== 'string' || password.length < 8) {
      throw new DomainError('VALIDATION', 'Password must contain at least 8 characters');
    }

    if (!ALLOWED_ROLES.includes(role)) {
      throw new DomainError('VALIDATION', 'A valid user role is required');
    }

    const existingUser = await repository.findUserByEmail(email);

    if (existingUser) {
      throw new DomainError('EMAIL_TAKEN', 'This email address is already registered');
    }

    const passwordHash = await hashPassword(password);

    let user;
    try {
      user = await repository.insertUser({
        id: randomUUID(),
        name: name || null,
        email,
        passwordHash,
        role,
      });
    } catch (error) {
      if (error.code === 'EMAIL_TAKEN') {
        throw new DomainError('EMAIL_TAKEN', 'This email address is already registered');
      }
      throw error;
    }

    const token = createToken(user);

    return {
      user: publicUser(user),
      token,
    };
  }

  async function login(rawInput = {}) {
    const input = requireObject(rawInput);
    const email = typeof input.email === 'string'
      ? input.email.trim().toLowerCase()
      : '';
    const password = input.password;

    const user = email
      ? await repository.findUserByEmail(email)
      : null;

    const validPassword = user?.passwordHash
      ? await verifyPassword(password, user.passwordHash)
      : false;

    if (!validPassword) {
      throw new DomainError(
        'INVALID_CREDENTIALS',
        'Email or password is incorrect',
      );
    }

    return {
      user: publicUser(user),
      token: createToken(user),
    };
  }

  async function getCurrentUser(userId) {
    const user = await repository.findUserById(userId);

    if (!user) {
      throw new DomainError('UNAUTHENTICATED', 'Authentication required');
    }

    return publicUser(user);
  }

  return {
    signup,
    login,
    getCurrentUser,
  };
}
