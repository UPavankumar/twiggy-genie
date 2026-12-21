import { one } from '@/lib/db';
import { createSession, verifyPassword } from '@/lib/auth';
import { ensureReady } from '@/lib/db';
import { fail, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  await ensureReady();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const user = await one<{ id: string; password_hash: string | null }>('select id, password_hash from users where email = $1', [email]);
  if (!user || !verifyPassword(password, user.password_hash)) return fail('invalid_credentials', 'Email or password is wrong.', 401);
  const token = await createSession(user.id);
  return json({ ok: true, token });
}
