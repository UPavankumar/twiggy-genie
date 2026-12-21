import { one } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { CITY_CENTERS, DIETS } from '@/lib/domain';
import { ensureReady } from '@/lib/db';
import { fail, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Hidden-test entry point: POST /api/eval/token with a profile creates a fresh
 * user and returns {"token": "..."} that works as the MCP bearer token.
 *
 *   {"profile": {"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 400}}
 *
 * The same fields are also accepted at the top level.
 */
export async function POST(req: Request) {
  await ensureReady();
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const profile = (body.profile ?? body) as Record<string, unknown>;
  const diet = String(profile.diet ?? 'nonveg').toLowerCase();
  if (!DIETS.includes(diet as never)) {
    return fail('invalid_diet', `diet must be one of ${DIETS.join(', ')}`);
  }
  const allergens = Array.isArray(profile.allergens) ? (profile.allergens as unknown[]).map((a) => String(a).toLowerCase()) : [];
  const cityRaw = String(profile.city ?? 'Bengaluru');
  const city = Object.keys(CITY_CENTERS).find((c) => c.toLowerCase() === cityRaw.toLowerCase()) ?? 'Bengaluru';
  const center = CITY_CENTERS[city];
  const budget = profile.budget == null ? null : Number(profile.budget);
  const address = String(profile.address ?? profile.address_line ?? center.label);
  const tag = Math.random().toString(36).slice(2, 8);

  const user = await one<{ id: string }>(
    `insert into users (email, name, diet, allergens, budget, city, address_line, lat, lng, is_eval)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) returning id`,
    [`eval-${Date.now()}-${tag}@twiggy.test`, `Eval ${tag}`, diet, allergens, budget, city, address, center.lat, center.lng],
  );
  const token = await createSession(user!.id, 7);
  return json({ token, user_id: user!.id, profile: { diet, allergens, city, budget, address_line: address } });
}
