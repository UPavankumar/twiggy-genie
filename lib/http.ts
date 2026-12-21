import { NextResponse } from 'next/server';
import { ensureReady } from './db';
import { SessionUser, userFromRequest } from './auth';

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
  });
}

export function fail(code: string, message: string, status = 400) {
  return json({ ok: false, error: { code, message } }, status);
}

/** Every API route funnels through here: schema check, then auth. */
export async function withUser(req: Request): Promise<{ user: SessionUser } | { response: NextResponse }> {
  await ensureReady();
  const user = await userFromRequest(req);
  if (!user) {
    return {
      response: fail(
        'unauthorized',
        'Missing or invalid bearer token. POST /api/eval/token to mint one, or sign in on the web app.',
        401,
      ),
    };
  }
  return { user };
}

export function isResponse(x: unknown): x is { response: NextResponse } {
  return typeof x === 'object' && x !== null && 'response' in x;
}
