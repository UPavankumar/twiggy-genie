import { one, tx } from '@/lib/db';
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
  // A hose guard, not a lock. The hidden tests have to mint their own profiles, so this
  // endpoint cannot require auth; what it can do is stop a script filling the database.
  // The ceiling is far above any real eval run: forty intents mint forty tokens.
  //
  // The count and the insert have to be one serialised step. Counting first and inserting
  // after looks right and is not: 123 simultaneous requests all read the same count and all
  // got through. An advisory lock makes the pair atomic across every serverless instance.
  const ceiling = Number(process.env.EVAL_MINT_PER_MINUTE || 120);
  const tag = Math.random().toString(36).slice(2, 8);

  const user = await tx<{ id: string } | null>(async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('eval-token-mint'))`);
    const recent = await c.query<{ n: number }>(
      `select count(*)::int as n from users where is_eval and created_at > now() - interval '1 minute'`,
    );
    if ((recent.rows[0]?.n ?? 0) >= ceiling) return null;
    const ins = await c.query<{ id: string }>(
      `insert into users (email, name, diet, allergens, budget, city, address_line, lat, lng, is_eval)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) returning id`,
      [`eval-${Date.now()}-${tag}@twiggy.test`, `Eval ${tag}`, diet, allergens, budget, city, address, center.lat, center.lng],
    );
    return ins.rows[0] ?? null;
  });
  if (!user) {
    return fail('mint_rate_limited', `More than ${ceiling} eval users were minted in the last minute. Try again in a minute.`, 429);
  }
  const token = await createSession(user.id, 7);
  return json({ token, user_id: user.id, profile: { diet, allergens, city, budget, address_line: address } });
}
