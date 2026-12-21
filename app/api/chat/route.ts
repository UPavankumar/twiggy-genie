import { parseBudgetCap, runAgent } from '@/lib/agent';
import { q } from '@/lib/db';
import { json, withUser } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Genie chat. Streams newline-delimited JSON events (content-type:
 * application/x-ndjson) so the browser can render tool calls as they happen.
 * Send {"stream": false} to get one JSON object back instead — the eval script
 * and curl use that.
 */
export async function POST(req: Request) {
  const auth = await withUser(req);
  if ('response' in auth) return auth.response;
  const body = (await req.json().catch(() => ({}))) as {
    message?: string;
    history?: { role: 'user' | 'assistant'; content: string }[];
    stream?: boolean;
    require_model?: boolean;
  };
  const message = String(body.message ?? '').trim();
  if (!message) return json({ ok: false, error: { code: 'empty_message', message: 'Say what you want to eat.' } }, 400);

  // A budget the user states is a hard cap enforced by the tools, not a hint the
  // model may or may not honour. Cleared when the message names no budget.
  await q('update users set budget_cap = $2 where id = $1', [auth.user.id, parseBudgetCap(message)]);
  auth.user.budget_cap = parseBudgetCap(message);

  if (body.stream === false) {
    const events: unknown[] = [];
    let done: Record<string, unknown> | null = null;
    let degraded: string | null = null;
    for await (const event of runAgent(auth.user, message, body.history ?? [], { allowPlanner: !body.require_model })) {
      events.push(event);
      if (event.type === 'done') done = event as unknown as Record<string, unknown>;
      // A model error is not the end of the turn: runAgent falls back to the
      // deterministic planner and still produces a done event, so the caller
      // gets an answer instead of a 500.
      if (event.type === 'error') degraded = event.message;
    }
    if (!done) {
      return json({ ok: false, error: { code: 'agent_error', message: degraded ?? 'No answer' }, events }, 500);
    }
    return json({ ok: true, ...done, ...(degraded ? { degraded } : {}), events });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of runAgent(auth.user, message, body.history ?? [])) {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        }
      } catch (err) {
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : 'failed' })}\n`));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'access-control-allow-origin': '*',
    },
  });
}
