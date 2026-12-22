import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { one } from './db';

export type SessionUser = {
  id: string;
  email: string | null;
  name: string;
  phone: string | null;
  diet: string;
  allergens: string[];
  budget: number | null;
  budget_cap: number | null;
  city: string;
  address_line: string;
  lat: number;
  lng: number;
  is_eval: boolean;
};

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Opaque bearer token. Only its SHA-256 hash is stored, so a DB leak cannot mint sessions. */
export async function createSession(userId: string, days = 30): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await one(
    `insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + ($3 || ' days')::interval)`,
    [hashToken(token), userId, String(days)],
  );
  return token;
}

export async function userFromToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  const row = await one<SessionUser>(
    `select u.id, u.email, u.name, u.phone, u.diet, u.allergens, u.budget,
            coalesce(u.budget_cap, u.budget) as budget_cap, u.city,
            u.address_line, u.lat, u.lng, u.is_eval
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(token)],
  );
  return row;
}

export function bearer(req: Request): string | undefined {
  const header = req.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (match) return match[1].trim();
  return req.headers.get('x-user-token') || undefined;
}

export async function userFromRequest(req: Request): Promise<SessionUser | null> {
  return userFromToken(bearer(req));
}

export async function userFromId(id: string): Promise<SessionUser | null> {
  return one<SessionUser>(
    `select id, email, name, phone, diet, allergens, budget,
            coalesce(budget_cap, budget) as budget_cap, city, address_line, lat, lng, is_eval
       from users where id = $1`,
    [id],
  );
}
