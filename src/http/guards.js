
import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';

export function requireUser(request) {
  const authorization = request.headers.authorization;

  if (typeof authorization !== 'string') {
    throw new DomainError(
      'UNAUTHENTICATED',
      'Authentication required',
    );
  }

  const match = authorization.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    throw new DomainError(
      'UNAUTHENTICATED',
      'A valid Bearer token is required',
    );
  }

  const payload = verifyToken(match[1]);

  if (
    !payload ||
    typeof payload.sub !== 'string' ||
    !['attendee', 'organizer', 'staff'].includes(payload.role)
  ) {
    throw new DomainError(
      'UNAUTHENTICATED',
      'Invalid or expired authentication token',
    );
  }

  request.user = {
    id: payload.sub,
    email: payload.email,
    role: payload.role,
  };

  return request.user;
}

export function requireRole(request, ...allowedRoles) {
  const user = requireUser(request);

  if (!allowedRoles.includes(user.role)) {
    throw new DomainError(
      'FORBIDDEN',
      'You do not have permission to perform this action',
    );
  }

  return user;
}
