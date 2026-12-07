
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = readFileSync(
  new URL('./schema.sql', import.meta.url),
  'utf8'
);

export const MEMORY = ':memory:';

/**
 * Add columns to existing tables without destroying data.
 */
function runMigrations(db) {
  const userColumns = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .map((column) => column.name);

  if (!userColumns.includes('password_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
  }

  const bookingColumns = db
    .prepare('PRAGMA table_info(bookings)')
    .all()
    .map((column) => column.name);

  if (!bookingColumns.includes('checked_in_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN checked_in_at TEXT');
  }
}

export function openDatabase(path = MEMORY) {
  if (path !== MEMORY) {
    mkdirSync(dirname(path), { recursive: true });
  }

  const db = new DatabaseSync(path);

  db.exec('PRAGMA foreign_keys = ON;');

  if (path !== MEMORY) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }

  // Create tables first.
  db.exec(SCHEMA);

  // Then update existing tables safely.
  runMigrations(db);

  return db;
}
