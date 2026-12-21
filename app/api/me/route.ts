import { one, q } from '@/lib/db';
import { CITY_CENTERS, DIETS } from '@/lib/domain';
import { fail, json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const cart = await one<{ n: string }>(
    `select coalesce(sum(ci.qty),0)::text as n from carts c join cart_items ci on ci.cart_id = c.id where c.user_id = $1`,
    [auth.user.id],
  );
  return json({ ok: true, user: auth.user, cart_items: Number(cart?.n ?? 0) });
}

export async function PATCH(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const sets: string[] = [];
  const values: unknown[] = [auth.user.id];
  const push = (col: string, value: unknown) => {
    values.push(value);
    sets.push(`${col} = $${values.length}`);
  };
  if (body.diet !== undefined) {
    const diet = String(body.diet);
    if (!DIETS.includes(diet as never)) return fail('invalid_diet', `diet must be one of ${DIETS.join(', ')}`);
    push('diet', diet);
  }
  if (body.allergens !== undefined) {
    const allergens = Array.isArray(body.allergens) ? (body.allergens as unknown[]).map((a) => String(a).toLowerCase()) : [];
    push('allergens', allergens);
  }
  if (body.budget !== undefined) push('budget', body.budget === null || body.budget === '' ? null : Number(body.budget));
  if (body.name !== undefined) push('name', String(body.name));
  if (body.address_line !== undefined) push('address_line', String(body.address_line));
  if (body.city !== undefined) {
    const city = Object.keys(CITY_CENTERS).find((c) => c.toLowerCase() === String(body.city).toLowerCase());
    if (!city) return fail('invalid_city', `city must be one of ${Object.keys(CITY_CENTERS).join(', ')}`);
    push('city', city);
    push('lat', CITY_CENTERS[city].lat);
    push('lng', CITY_CENTERS[city].lng);
    if (body.address_line === undefined) push('address_line', CITY_CENTERS[city].label);
  }
  if (!sets.length) return fail('nothing_to_update', 'Send at least one of diet, allergens, budget, name, city, address_line.');
  const user = await one(`update users set ${sets.join(', ')} where id = $1 returning id, email, name, diet, allergens, budget, city, address_line`, values);
  return json({ ok: true, user });
}
