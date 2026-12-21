import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import { ensureReady } from '@/lib/db';
import { userFromId, userFromToken } from '@/lib/auth';
import { TOOL_SPECS, inputShape } from '@/lib/spec';
import { runTool } from '@/lib/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Twiggy MCP server: remote Streamable HTTP at /mcp, authenticated per user with
 * the bearer token from /api/eval/token (or a web-app session token).
 *
 * The MCP server is stateless: every request carries its own token, so any
 * serverless instance can serve it and a client can reconnect freely.
 */
const mcp = createMcpHandler(
  async (server) => {
    for (const spec of TOOL_SPECS) {
      server.registerTool(
        spec.name,
        { title: spec.name, description: spec.desc, inputSchema: inputShape(spec) },
        async (args: Record<string, unknown>, extra: { authInfo?: { clientId?: string; extra?: Record<string, unknown> } }) => {
          await ensureReady();
          const userId = (extra.authInfo?.extra?.userId as string) ?? extra.authInfo?.clientId;
          const user = userId ? await userFromId(userId) : null;
          if (!user) {
            return {
              content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, error: { code: 'unauthorized', message: 'Invalid bearer token.' } }) }],
              isError: true,
            };
          }
          const result = (await runTool(spec.name, args ?? {}, { user })) as { ok?: boolean };
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
            structuredContent: result as Record<string, unknown>,
            ...(result?.ok === false ? { isError: true } : {}),
          };
        },
      );
    }
  },
  {},
  { basePath: '', maxDuration: 60, verboseLogs: false },
);

const authed = withMcpAuth(
  mcp,
  async (_req: Request, bearer?: string) => {
    const user = await userFromToken(bearer);
    if (!user) return undefined;
    return { token: bearer as string, clientId: user.id, scopes: ['twiggy'], extra: { userId: user.id } };
  },
  { required: true },
);

export const POST = authed;
export const GET = authed;
export const DELETE = authed;

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, mcp-session-id, mcp-protocol-version, accept',
      'access-control-expose-headers': 'mcp-session-id',
    },
  });
}
