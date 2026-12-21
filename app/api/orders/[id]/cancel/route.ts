import { runTool } from '@/lib/tools';
import { json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const { id } = await params;
  return json(await runTool('cancel_order', { order_id: id }, { user: auth.user }));
}
