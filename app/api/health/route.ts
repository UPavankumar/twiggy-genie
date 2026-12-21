import { ensureReady, one } from '@/lib/db';
import { json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureReady();
    const r = await one<{ n: string }>('select count(*)::text as n from restaurants');
    const d = await one<{ n: string }>('select count(*)::text as n from dishes');
    return json({
      ok: true,
      service: 'twiggy-genie',
      restaurants: Number(r?.n ?? 0),
      dishes: Number(d?.n ?? 0),
      llm: Boolean(process.env.GROQ_API_KEY),
      model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
      commit: (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7),
      time: new Date().toISOString(),
    });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'unhealthy' }, 500);
  }
}
