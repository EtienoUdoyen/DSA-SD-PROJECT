import { randomBytes } from 'node:crypto';

const randomSecret = () => randomBytes(32).toString('hex');
process.env.AUTH_SECRET ||= randomSecret();
if (!process.env.TICKET_SECRET) {
  do {
    process.env.TICKET_SECRET = randomSecret();
  } while (process.env.TICKET_SECRET === process.env.AUTH_SECRET);
}
