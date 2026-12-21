import { runTool } from '@/lib/tools';
import { json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Commerce API: one restaurant and its menu. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const { id } = await params;
  const p = new URL(req.url).searchParams;
  const args: Record<string, unknown> = { restaurant_id: id };
  if (p.get('max_price')) args.max_price = Number(p.get('max_price'));
  if (p.get('veg_only')) args.veg_only = p.get('veg_only') === 'true';
  if (p.get('jain_only')) args.jain_only = p.get('jain_only') === 'true';
  return json(await runTool('get_menu', args, { user: auth.user }));
}
