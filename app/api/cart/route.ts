import { q } from '@/lib/db';
import { runTool } from '@/lib/tools';
import { json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  return json(await runTool('view_cart', {}, { user: auth.user }));
}

export async function POST(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return json(await runTool('add_to_cart', body, { user: auth.user }));
}

export async function DELETE(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  await q(`delete from cart_items where cart_id in (select id from carts where user_id = $1)`, [auth.user.id]);
  await q(`delete from carts where user_id = $1`, [auth.user.id]);
  return json({ ok: true, cart: { empty: true, items: [], total: 0 } });
}
