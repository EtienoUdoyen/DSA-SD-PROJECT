# Security Checklist

- **Authentication & Role Authorization (`src/lib/token.js`, `src/http/guards.js`)**
  - Passwords hashed with salted `scrypt`; hashes are stripped from API responses.
  - Login JWTs signed with HMAC-SHA256 (`AUTH_SECRET`, min 16 chars) and verified in constant time.
  - Endpoints enforce role boundaries (`organizer`, `attendee`, `staff`).

- **Signed QR Ticket Tokens (`src/lib/ticketToken.js`)**
  - Ticket tokens are signed with a separate secret (`TICKET_SECRET`, min 32 chars, no default value in code) using HMAC-SHA256 and verified via `crypto.timingSafeEqual`.
  - Payloads store only `{ ref, iat }`—never attendee names, emails, or personal data.

- **Atomic Check-In & Replay Prevention (`src/services/checkinService.js`, `src/repositories/`)**
  - Check-in transitions a booking from `paid` to `checked_in` in a single atomic `UPDATE ... WHERE reference = ? AND status = 'paid'`.
  - Concurrent duplicate scans admit at most one entry; subsequent scans fail with `ALREADY_CHECKED_IN` and report the original check-in timestamp.
  - Cancelled, refunded, or wrong-event tickets are rejected.

- **HTTP Security Headers & Rate Limiting (`src/http/securityHeaders.js`, `src/lib/rateLimit.js`)**
  - Responses include `Content-Security-Policy` (scripts must be external; the API docs allow only the Scalar CDN), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `X-Frame-Options: DENY`.
  - Login and check-in endpoints enforce per-IP rate limiting (`429 RATE_LIMITED`).

- **Database & Secret Hygiene (`.gitignore`, `.env.example`)**
  - All SQLite queries use prepared statements with bound parameters.
  - `.env` and `data/*.db` are excluded from version control; `.env.example` documents required variable names without real secrets.
