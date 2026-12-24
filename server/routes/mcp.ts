/**
 * Admin API for the MCP server: connection info, token rotation and revoke.
 * The token is shown once, like the git CLI tokens.
 */
import type { Config } from '../config.ts';
import { isSameOrigin, type AdminUser } from '../auth.ts';
import { HttpError, json, type RouteContext } from '../http/response.ts';
import {
  mcpAuthState,
  mcpUrl,
  revokeMcpToken,
  rotateMcpToken,
  toolSummaries,
} from '../mcp.ts';
import { listDocs } from '../docs.ts';

const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

export interface McpAdminRoutes {
  state(context: RouteContext): Promise<Response>;
  rotate(context: RouteContext): Promise<Response>;
  revoke(context: RouteContext): Promise<Response>;
}

export function createMcpAdminRoutes(
  config: Config,
  ownerOf: (context: RouteContext) => Promise<AdminUser | null>,
): McpAdminRoutes {
  const requireOwner = async (context: RouteContext): Promise<AdminUser> => {
    const owner = await ownerOf(context);
    if (!owner) throw new HttpError(401, 'Sign in to the admin console first');
    return owner;
  };
  const requireMutation = (context: RouteContext): void => {
    if (!isSameOrigin(context)) {
      throw new HttpError(403, 'Cross-origin request rejected');
    }
  };

  return {
    async state(context) {
      await requireOwner(context);
      const auth = await mcpAuthState(config);
      const url = mcpUrl(config);
      return noStore({
        token: auth,
        origin: url.origin,
        endpoint: url.endpoint,
        transport: 'Streamable HTTP (JSON-RPC 2.0 over POST)',
        tools: toolSummaries(),
        docs: listDocs(),
        cloudflare: {
          configured: Boolean(
            process.env.CLOUDFLARE_API_TOKEN &&
            process.env.CLOUDFLARE_ACCOUNT_ID,
          ),
        },
        github: { configured: Boolean(process.env.GITHUB_TOKEN) },
      });
    },

    async rotate(context) {
      await requireOwner(context);
      requireMutation(context);
      const { token, state } = await rotateMcpToken(config);
      return noStore({ token, tokenState: state }, 201);
    },

    async revoke(context) {
      await requireOwner(context);
      requireMutation(context);
      await revokeMcpToken(config);
      return noStore({ ok: true });
    },
  };
}
