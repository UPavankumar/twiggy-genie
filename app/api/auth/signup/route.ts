import { one } from '@/lib/db';
import { createSession, hashPassword } from '@/lib/auth';
import { CITY_CENTERS, DIETS } from '@/lib/domain';
import { ensureReady } from '@/lib/db';
import { fail, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  await ensureReady();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('invalid_email', 'Enter a valid email address.');
  if (password.length < 8) return fail('weak_password', 'Password must be at least 8 characters.');
  const diet = String(body.diet ?? 'nonveg');
  if (!DIETS.includes(diet as never)) return fail('invalid_diet', `diet must be one of ${DIETS.join(', ')}`);
  const cityRaw = String(body.city ?? 'Bengaluru');
  const city = Object.keys(CITY_CENTERS).find((c) => c.toLowerCase() === cityRaw.toLowerCase()) ?? 'Bengaluru';
  const center = CITY_CENTERS[city];
  const allergens = Array.isArray(body.allergens) ? (body.allergens as unknown[]).map((a) => String(a).toLowerCase()) : [];
  const budget = body.budget == null || body.budget === '' ? null : Number(body.budget);
  const exists = await one('select 1 from users where email = $1', [email]);
  if (exists) return fail('email_taken', 'That email already has an account. Sign in instead.');
  const user = await one<{ id: string }>(
    `insert into users (email, password_hash, name, diet, allergens, budget, city, address_line, lat, lng)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [email, hashPassword(password), String(body.name ?? email.split('@')[0]), diet, allergens, budget, city,
     String(body.address_line ?? center.label), center.lat, center.lng],
  );
  const token = await createSession(user!.id);
  return json({ ok: true, token, user: { id: user!.id, email, name: String(body.name ?? email.split('@')[0]), diet, allergens, budget, city, address_line: String(body.address_line ?? center.label) } });
}
