import { runTool } from '@/lib/tools';
import { userFromRequest, userFromToken } from '@/lib/auth';
import { ensureReady } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Server-sent events: order status pushed every 3 seconds until it is delivered or cancelled. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await ensureReady();
  // EventSource cannot send headers, so this one route also accepts ?token=.
  const url = new URL(req.url);
  const user = (await userFromRequest(req)) ?? (await userFromToken(url.searchParams.get('token')));
  if (!user) return new Response('unauthorized', { status: 401 });
  const { id } = await params;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const tick = async () => {
        const result = (await runTool('track_order', { order_id: id }, { user })) as Record<string, unknown>;
        send('status', result);
        if (result.status === 'DELIVERED' || result.status === 'CANCELLED' || result.ok === false) {
          closed = true;
          controller.close();
          return false;
        }
        return true;
      };
      if (!(await tick())) return;
      const timer = setInterval(async () => {
        try {
          if (!(await tick())) clearInterval(timer);
        } catch {
          clearInterval(timer);
          closed = true;
          controller.close();
        }
      }, 3000);
      req.signal.addEventListener('abort', () => {
        clearInterval(timer);
        closed = true;
        try { controller.close(); } catch { /* already closed */ }
      });
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'access-control-allow-origin': '*',
    },
  });
}
