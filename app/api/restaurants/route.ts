import { runTool } from '@/lib/tools';
import { json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Commerce API: search restaurants. Filters: q, cuisine, city, veg_only, max_price, min_rating, max_eta_minutes, limit */
export async function GET(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const p = new URL(req.url).searchParams;
  const args: Record<string, unknown> = {};
  for (const key of ['q', 'cuisine', 'city']) if (p.get(key)) args[key] = p.get(key);
  for (const key of ['max_price', 'min_rating', 'max_eta_minutes', 'limit']) if (p.get(key)) args[key] = Number(p.get(key));
  for (const key of ['veg_only', 'open_now']) if (p.get(key)) args[key] = p.get(key) === 'true';
  return json(await runTool('search_restaurants', args, { user: auth.user }));
}
