import { q } from '@/lib/db';
import { runTool } from '@/lib/tools';
import { json, withUser } from '@/lib/http';
import { advanceOrder } from '@/lib/sim';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const rows = await q<{ id: string; status: string; placed_at: string; eta_minutes: number; total: number; restaurant_id: string; items: unknown }>(
    `select id, status, placed_at, eta_minutes, total, restaurant_id, items from orders where user_id = $1 order by placed_at desc limit 20`,
    [auth.user.id],
  );
  const orders = [];
  for (const row of rows) {
    const advanced = await advanceOrder(row);
    orders.push({ ...advanced });
  }
  return json({ ok: true, count: orders.length, orders });
}

export async function POST(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return json(await runTool('place_order', body, { user: auth.user }));
}
