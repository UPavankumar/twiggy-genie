import { runTool } from '@/lib/tools';
import { json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  return json(await runTool('preview_order', {}, { user: auth.user }));
}
