// FRIENDLY room code generator. DB-only, no Docker import.
// A code is 6 chars from A-Z0-9, regenerated until it clashes with no open FRIENDLY match_sessions
// (a session is "open" while its status is not ENDED).
import { openLocalDatabase as getDb } from '@/lib/db';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_LENGTH = 6;

function randomCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function generateRoomCode(): string {
  const db = getDb();
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = randomCode();
    const clash = db.prepare("SELECT 1 AS ok FROM match_sessions WHERE room_code = ? AND queue_mode = 'FRIENDLY' AND status <> 'ENDED'").get(code);
    if (clash === undefined) return code;
  }
  throw new Error('could not generate a unique room code');
}
