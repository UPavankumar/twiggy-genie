import { ensureReady, one } from '@/lib/db';
import { json } from '@/lib/http';
import { llmConfigured, primaryModel } from '@/lib/agent';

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
      llm: llmConfigured(),
      model: primaryModel(),
      commit: (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7),
      eval_mint_per_minute: Number(process.env.EVAL_MINT_PER_MINUTE || 120),
      time: new Date().toISOString(),
    });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : 'unhealthy' }, 500);
  }
}
