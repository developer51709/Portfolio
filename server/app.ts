/**
 * The site's request pipeline, independent of any HTTP server or platform.
 *
 * `createApp` takes a WHATWG `Request` and returns a `Response`: static site,
 * `/api/*` routes with the MongoDB response cache in front of them, and `/health`. Node's
 * server only adapts that to sockets (see `http/node.ts`), which keeps the
 * routing, caching and CORS rules testable without opening a port.
 */
import path from 'node:path';
import type { Config } from './config.ts';
import { createBroadcast } from './broadcast.ts';
import { ResponseCache } from './http/cache.ts';
import { bytes, HttpError, json, type RouteContext } from './http/response.ts';
import { Router } from './http/router.ts';
import { createAdminRoutes } from './routes/admin.ts';
import { createCards } from './routes/cards.ts';
import { createEmailRoutes } from './routes/email.ts';
import { createCliRoutes } from './routes/cli.ts';
import { createCommissionAdminRoutes } from './routes/commissions.ts';
import { createGitRoutes, type GitHttpMatch } from './routes/git.ts';
import { createMcpAdminRoutes } from './routes/mcp.ts';
import { createMcpHandler, mcpInfoPage } from './mcp.ts';
import { GIT_OWNER_PATTERN, GIT_REPO_PATTERN } from './git.ts';
import { createReadme } from './routes/readme.ts';
import createInvoice from './routes/create-invoice.ts';
import githubContributions from './routes/github-contributions.ts';
import githubStats from './routes/github-stats.ts';
import { lanyard } from './routes/lanyard.ts';
import { listening } from './routes/listening.ts';
import niko from './routes/niko.ts';
import { createReviewRoutes } from './routes/reviews.ts';
import { siteSettings } from './routes/site-settings.ts';
import { createStreamRoutes } from './routes/stream.ts';
import { readSettings } from './settings.ts';
import socialProfile from './routes/social-profile.ts';
import {
  twitchAuthCallback,
  twitchCallback,
  twitchChat,
  twitchDonate,
  twitchExtensionPanel,
  twitchExtensionVerify,
  twitchLive,
  twitchState,
} from './routes/twitch.ts';
import { startEvents, stopEvents } from './twitch-events.ts';
import spotifyUser from './routes/spotify-user.ts';
import { invoiceReceipt, invoices } from './routes/invoices.ts';
import { StaticFiles } from './static.ts';

export interface Stats {
  cacheHits: number;
  cacheStale: number;
  cacheMisses: number;
  apiErrors: number;
  staticFiles: number;
}

export interface App {
  config: Config;
  stats: Stats;
  handle(request: Request): Promise<Response>;
  /** Fill caches that would otherwise make the first page load slow. */
  warm(): Promise<void>;
  /** Stop the headless broadcast browser when the host shuts down. */
  shutdown(): void;
}

const log = (message: string, extra?: Record<string, unknown>): void => {
  console.log(
    `${new Date().toISOString()} ${message}${extra ? ` ${JSON.stringify(extra)}` : ''}`,
  );
};

export function createApp(config: Config): App {
  const cache = new ResponseCache();
  const staticFiles = new StaticFiles(config.distDir);
  const api = new Router(config.defaultTtlMs);
  const stats: Stats = {
    cacheHits: 0,
    cacheStale: 0,
    cacheMisses: 0,
    apiErrors: 0,
    staticFiles: 0,
  };

  api.get('/api/cards/:card', createCards(config), { ttlSeconds: 15 * 60 });
  // One image per README block. Not disk-cached: the render reads the in-memory
  // GitHub cache, and a settings save must show up on the next view.
  api.get('/api/readme/:block', createReadme(config), { ttlSeconds: 0 });
  api.get('/api/github-contributions', githubContributions, {
    ttlSeconds: 6 * 60 * 60,
  });
  api.get('/api/github-stats', githubStats, { ttlSeconds: 15 * 60 });
  api.get('/api/social-profile', socialProfile, { ttlSeconds: 2 * 60 });
  // Niko's own API sends no CORS headers, so the card reads this proxy instead.
  // Never cached: the card shows live counts and uptime, so stale numbers would
  // be worse than a short fallback to the repository data.
  api.get('/api/niko', niko, { ttlSeconds: 0 });
  // stats.fm, memoized inside the route; `warm()` fills the first snapshot.
  const listeningRoute = listening();
  api.get('/api/listening', listeningRoute, { ttlSeconds: 0 });
  // Discord presence, polled by the server. The page reads this instead of
  // calling Lanyard from another origin, so the card paints with the page.
  const lanyardRoute = lanyard();
  api.get('/api/lanyard', lanyardRoute, { ttlSeconds: 0 });
  api.get('/api/spotify-user', spotifyUser, { ttlSeconds: 30 * 60 });

  // The Twitch stream: overlays poll the state, the donation page starts a
  // checkout, and the server's EventSub socket feeds subs and cheers. Never
  // cached.
  api.get('/api/twitch/state', twitchState(config), { ttlSeconds: 0 });
  api.get('/api/twitch/chat', twitchChat(config), { ttlSeconds: 0 });
  api.get('/api/twitch/live', twitchLive(config), { ttlSeconds: 0 });
  // The panel extension Twitch loads below the stream and in the About tab.
  api.get('/api/twitch/extension/panel', twitchExtensionPanel(config), {
    ttlSeconds: 0,
  });
  api.post('/api/twitch/extension/verify', twitchExtensionVerify(), {
    ttlSeconds: 0,
  });
  api.get('/api/twitch/callback', twitchAuthCallback(config), {
    ttlSeconds: 0,
  });
  api.post('/api/twitch/donate', twitchDonate(config), { ttlSeconds: 0 });
  api.post('/api/twitch/oxapay', twitchCallback(config), { ttlSeconds: 0 });
  api.get('/api/invoices/:id', invoices(config), { ttlSeconds: 0 });
  api.post('/api/invoices/:id/receipt', invoiceReceipt(config), {
    ttlSeconds: 0,
  });
  api.post('/api/create-invoice', createInvoice, { ttlSeconds: 0 });

  // Public settings the app merges over gitprofile.config.ts at boot. Never
  // cached: a console save must reach the next page load, colours included.
  api.get('/api/site-settings', siteSettings(config), { ttlSeconds: 0 });

  // Visitor reviews: the approved list is public, the rest is owner-only.
  // An approval or take-down must reach the page at once, so the public list
  // is never cached here or by the browser.
  const reviews = createReviewRoutes(config.dataDir);
  api.get('/api/reviews', reviews.list, { ttlSeconds: 0 });
  api.get('/api/reviews/session', reviews.session, { ttlSeconds: 0 });
  api.get('/api/reviews/login', reviews.login, { ttlSeconds: 0 });
  api.get('/api/reviews/callback', reviews.callback, { ttlSeconds: 0 });
  api.post('/api/reviews', reviews.submit, { ttlSeconds: 0 });

  // Admin console. Nothing here is cacheable: sessions, settings and secrets
  // must never be served from the response cache.
  const admin = createAdminRoutes(config);
  // The mail page: Resend sending/receiving and the allowlist. Admin routes
  // below `/api/admin/email` reuse the console session.
  const email = createEmailRoutes(config, (context) => admin.ownerOf(context));
  api.post('/api/email/webhook', email.webhook, { ttlSeconds: 0 });
  api.get('/api/email/session', email.session, { ttlSeconds: 0 });
  api.get('/api/email/login', email.login, { ttlSeconds: 0 });
  api.get('/api/email/callback', email.callback, { ttlSeconds: 0 });
  api.post('/api/email/logout', email.logout, { ttlSeconds: 0 });
  api.get('/api/email/messages', email.messages, { ttlSeconds: 0 });
  api.get('/api/email/unread', email.unread, { ttlSeconds: 0 });
  api.get(
    '/api/email/messages/:id/attachments/:attachmentId',
    email.attachment,
    { ttlSeconds: 0 },
  );
  api.get('/api/email/messages/:id', email.message, { ttlSeconds: 0 });
  api.delete('/api/email/messages/:id', email.remove, { ttlSeconds: 0 });
  api.post('/api/email/messages/:id/trash', email.trash, { ttlSeconds: 0 });
  api.post('/api/email/messages/:id/restore', email.restore, { ttlSeconds: 0 });
  api.post('/api/email/messages/:id/read', email.markRead, { ttlSeconds: 0 });
  api.post('/api/email/send', email.send, { ttlSeconds: 0 });
  api.post('/api/email/preview', email.preview, { ttlSeconds: 0 });
  api.get('/api/admin/email', email.adminState, { ttlSeconds: 0 });
  api.post('/api/admin/email/mailboxes', email.adminAddMailbox, {
    ttlSeconds: 0,
  });
  api.delete('/api/admin/email/mailboxes/:id', email.adminRemoveMailbox, {
    ttlSeconds: 0,
  });
  api.post('/api/admin/email/access', email.adminAddAccess, {
    ttlSeconds: 0,
  });
  api.put('/api/admin/email/access/:id', email.adminUpdateAccess, {
    ttlSeconds: 0,
  });
  api.delete('/api/admin/email/access/:id', email.adminRemoveAccess, {
    ttlSeconds: 0,
  });
  api.get('/api/admin/email/preview', email.adminPreview, { ttlSeconds: 0 });
  // Commission git: the client portal and admin repository grants. The git
  // CLI talks to the smart HTTP endpoint below, not through this router.
  const git = createGitRoutes(config, (context) => admin.ownerOf(context));
  api.get('/api/git/session', git.session, { ttlSeconds: 0 });
  api.get('/api/git/login', git.login, { ttlSeconds: 0 });
  api.get('/api/git/callback', git.callback, { ttlSeconds: 0 });
  api.post('/api/git/logout', git.logout, { ttlSeconds: 0 });
  api.get('/api/git/repos', git.repos, { ttlSeconds: 0 });
  api.get('/api/git/repo', git.repo, { ttlSeconds: 0 });
  api.get('/api/git/repos/:id/tree', git.tree, { ttlSeconds: 0 });
  api.get('/api/git/repos/:id/file', git.file, { ttlSeconds: 0 });
  api.get('/api/git/repos/:id/raw', git.raw, { ttlSeconds: 0 });
  api.get('/api/git/repos/:id/releases', git.releases, { ttlSeconds: 0 });
  api.get('/api/git/repos/:id/readme', git.readme, { ttlSeconds: 0 });
  api.get('/api/git/repos/:id/hosting', git.hosting, { ttlSeconds: 0 });
  api.post('/api/git/repos/:id/domain', git.setupDomain, { ttlSeconds: 0 });
  api.delete('/api/git/repos/:id/domain/:domainId', git.removeDomain, {
    ttlSeconds: 0,
  });
  api.post('/api/git/repos/:id/commands', git.queueHostCommand, {
    ttlSeconds: 0,
  });
  api.put('/api/git/repos/:id/file', git.saveFile, { ttlSeconds: 0 });
  api.post('/api/git/repos/:id/create', git.createEntry, { ttlSeconds: 0 });
  api.post('/api/git/repos/:id/rename', git.renameEntry, { ttlSeconds: 0 });
  api.delete('/api/git/repos/:id/entry', git.deleteEntry, { ttlSeconds: 0 });
  api.post('/api/git/token', git.createToken, { ttlSeconds: 0 });
  api.delete('/api/git/token', git.revokeToken, { ttlSeconds: 0 });
  api.get('/api/admin/git', git.adminState, { ttlSeconds: 0 });
  api.get('/api/admin/git/repos', git.adminAvailableRepos, {
    ttlSeconds: 0,
  });
  api.post('/api/admin/git/repos', git.adminAddRepo, { ttlSeconds: 0 });
  api.put('/api/admin/git/repos/:id', git.adminUpdateRepo, { ttlSeconds: 0 });
  api.delete('/api/admin/git/repos/:id', git.adminRemoveRepo, {
    ttlSeconds: 0,
  });
  api.post('/api/admin/git/access', git.adminAddAccess, { ttlSeconds: 0 });
  api.put('/api/admin/git/access/:id', git.adminUpdateAccess, {
    ttlSeconds: 0,
  });
  api.delete('/api/admin/git/access/:id', git.adminRemoveAccess, {
    ttlSeconds: 0,
  });
  // The nyx CLI: commission key setup, host polling, log uploads and results.
  const cli = createCliRoutes(config);
  api.post('/api/cli/setup', cli.setup, { ttlSeconds: 0 });
  api.get('/api/cli/state', cli.state, { ttlSeconds: 0 });
  api.post('/api/cli/result', cli.result, { ttlSeconds: 0 });
  api.post('/api/cli/logs', cli.logs, { ttlSeconds: 0 });
  api.post('/api/cli/env', cli.pushEnv, { ttlSeconds: 0 });
  api.post('/api/cli/queue', cli.queue, { ttlSeconds: 0 });
  // Commission hosting admin: runtime settings, env vars, keys, domains,
  // hosts, logs and remote commands.
  const commissionsAdmin = createCommissionAdminRoutes(config, (context) =>
    admin.ownerOf(context),
  );
  api.get('/api/admin/commissions', commissionsAdmin.state, {
    ttlSeconds: 0,
  });
  api.put('/api/admin/commissions/:repoId', commissionsAdmin.updateConfig, {
    ttlSeconds: 0,
  });
  api.post('/api/admin/commissions/:repoId/env', commissionsAdmin.addEnv, {
    ttlSeconds: 0,
  });
  api.put(
    '/api/admin/commissions/:repoId/env/:envId',
    commissionsAdmin.updateEnv,
    { ttlSeconds: 0 },
  );
  api.delete(
    '/api/admin/commissions/:repoId/env/:envId',
    commissionsAdmin.removeEnv,
    { ttlSeconds: 0 },
  );
  api.post('/api/admin/commissions/:repoId/key', commissionsAdmin.rotateKey, {
    ttlSeconds: 0,
  });
  api.delete('/api/admin/commissions/:repoId/key', commissionsAdmin.revokeKey, {
    ttlSeconds: 0,
  });
  api.post(
    '/api/admin/commissions/:repoId/domain',
    commissionsAdmin.setupDomain,
    { ttlSeconds: 0 },
  );
  api.delete(
    '/api/admin/commissions/:repoId/domain/:domainId',
    commissionsAdmin.removeDomain,
    { ttlSeconds: 0 },
  );
  api.post(
    '/api/admin/commissions/:repoId/commands',
    commissionsAdmin.queueCommand,
    { ttlSeconds: 0 },
  );
  api.get(
    '/api/admin/commissions/:repoId/hosts/:hostId/logs',
    commissionsAdmin.hostLogs,
    { ttlSeconds: 0 },
  );
  // MCP server token management.
  const mcpAdmin = createMcpAdminRoutes(config, (context) =>
    admin.ownerOf(context),
  );
  api.get('/api/admin/mcp', mcpAdmin.state, { ttlSeconds: 0 });
  api.post('/api/admin/mcp/token', mcpAdmin.rotate, { ttlSeconds: 0 });
  api.delete('/api/admin/mcp/token', mcpAdmin.revoke, { ttlSeconds: 0 });
  api.get('/api/admin/session', admin.session, { ttlSeconds: 0 });
  api.get('/api/admin/login', admin.login, { ttlSeconds: 0 });
  api.get('/api/admin/callback', admin.callback, { ttlSeconds: 0 });
  api.post('/api/admin/logout', admin.logout, { ttlSeconds: 0 });
  api.get('/api/admin/settings', admin.getSettings, { ttlSeconds: 0 });
  api.put(
    '/api/admin/settings',
    async (context) => {
      const response = await admin.putSettings(context);
      // The README card draws from these settings, so drop its cached copies
      // (one per theme): the next view renders the new colours, not the old.
      if (response.ok) {
        for (const key of [
          '/api/cards/profile',
          '/api/cards/profile?theme=dark',
          '/api/cards/profile?theme=light',
        ]) {
          await cache.remove(key);
        }
      }
      return response;
    },
    { ttlSeconds: 0 },
  );
  api.get('/api/admin/lanyard/kv', admin.lanyardList, { ttlSeconds: 0 });
  api.put('/api/admin/lanyard/kv/:key', admin.lanyardSet, { ttlSeconds: 0 });
  api.delete('/api/admin/lanyard/kv/:key', admin.lanyardDelete, {
    ttlSeconds: 0,
  });
  api.get('/api/admin/invoices', admin.invoicesList, { ttlSeconds: 0 });
  api.post('/api/admin/invoices', admin.invoiceCreate, { ttlSeconds: 0 });
  api.put('/api/admin/invoices/:id', admin.invoiceUpdate, { ttlSeconds: 0 });
  api.delete('/api/admin/invoices/:id', admin.invoiceDelete, { ttlSeconds: 0 });
  api.post('/api/admin/invoices/:id/checkout', admin.invoiceCheckout, {
    ttlSeconds: 0,
  });
  // The browser studio: the stream subdomain's page, its broadcast proxy and
  // the invite links. It reuses the admin session when it can, so the owner is
  // not asked to sign in twice on the main domain.
  const broadcast = createBroadcast(config, log);
  const stream = createStreamRoutes(
    config,
    (context) => admin.ownerOf(context),
    broadcast,
  );
  api.get('/api/stream/session', stream.session, { ttlSeconds: 0 });
  api.get('/api/stream/state', stream.state, { ttlSeconds: 0 });
  api.get('/api/stream/login', stream.login, { ttlSeconds: 0 });
  api.get('/api/stream/callback', stream.callback, { ttlSeconds: 0 });
  api.post('/api/stream/logout', stream.logout, { ttlSeconds: 0 });
  api.get('/api/stream/key', stream.getKey, { ttlSeconds: 0 });
  api.put('/api/stream/key', stream.putKey, { ttlSeconds: 0 });
  api.delete('/api/stream/key', stream.deleteKey, { ttlSeconds: 0 });
  api.post('/api/stream/scene', stream.setScene, { ttlSeconds: 0 });
  api.post('/api/stream/overlays', stream.setOverlay, { ttlSeconds: 0 });
  api.post('/api/stream/overlay-settings', stream.saveOverlaySettings, {
    ttlSeconds: 0,
  });
  api.post('/api/stream/live', stream.setLive, { ttlSeconds: 0 });
  api.post('/api/stream/whip', stream.whipPublish, { ttlSeconds: 0 });
  api.delete('/api/stream/whip', stream.whipStop, { ttlSeconds: 0 });
  api.get('/api/stream/broadcast', stream.broadcastStatus, { ttlSeconds: 0 });
  api.post('/api/stream/broadcast', stream.broadcastControl, {
    ttlSeconds: 0,
  });
  api.post('/api/stream/broadcast/report', stream.broadcastReport, {
    ttlSeconds: 0,
  });
  api.post('/api/stream/broadcast/signal', stream.broadcastSignalPost, {
    ttlSeconds: 0,
  });
  api.get('/api/stream/broadcast/signal', stream.broadcastSignalGet, {
    ttlSeconds: 0,
  });
  api.get('/api/stream/invites', stream.listInvites, { ttlSeconds: 0 });
  api.post('/api/stream/invites', stream.createInvite, { ttlSeconds: 0 });
  api.delete('/api/stream/invites/:id', stream.revokeInvite, {
    ttlSeconds: 0,
  });
  api.get('/api/stream/invite/:token', stream.invitePreview, {
    ttlSeconds: 0,
  });
  api.post('/api/stream/invite/:token', stream.redeemInvite, {
    ttlSeconds: 0,
  });
  api.post('/api/stream/alert', stream.alert, { ttlSeconds: 0 });
  api.get('/api/stream/chat', stream.chat, { ttlSeconds: 0 });
  api.post('/api/stream/chat', stream.sendChat, { ttlSeconds: 0 });
  api.post('/api/stream/moderation', stream.moderate, { ttlSeconds: 0 });
  api.get('/api/admin/twitch/login', admin.twitchLogin, { ttlSeconds: 0 });
  api.post('/api/admin/twitch/disconnect', admin.twitchDisconnect, {
    ttlSeconds: 0,
  });
  api.get('/api/admin/twitch/state', admin.twitchState, { ttlSeconds: 0 });
  api.post('/api/admin/twitch/alert', admin.twitchAlert, { ttlSeconds: 0 });
  api.post('/api/admin/twitch/reset', admin.twitchReset, { ttlSeconds: 0 });
  api.get('/api/admin/reviews', admin.reviewsList, { ttlSeconds: 0 });
  api.put('/api/admin/reviews/:id', admin.reviewDecide, { ttlSeconds: 0 });
  api.delete('/api/admin/reviews/:id', admin.reviewDelete, { ttlSeconds: 0 });
  /** Refreshes in flight, so a stampede of stale hits starts one upstream call. */
  const inflight = new Map<string, Promise<CachedBody | null>>();

  const corsHeaders = (request: Request): Record<string, string> => {
    const origin = request.headers.get('origin');
    if (!origin) return {};
    const allowed =
      config.allowedOrigins.length === 0 ||
      config.allowedOrigins.includes(origin);
    if (!allowed) return {};
    return { 'access-control-allow-origin': origin, vary: 'Origin' };
  };

  /**
   * True for any host that serves the invoice view. `*` matches one label, so
   * `*.invoices.example.dev` covers per-client subdomains without listing them.
   */
  const isInvoiceHost = (hostname: string): boolean =>
    (config.invoiceHosts ?? []).some((pattern) => {
      const escaped = pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '[^.]+');
      return new RegExp(`^${escaped}$`, 'i').test(hostname);
    });

  const isEmailHost = (hostname: string): boolean =>
    (config.emailHosts ?? []).some((pattern) => {
      const escaped = pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '[^.]+');
      return new RegExp(`^${escaped}$`, 'i').test(hostname);
    });

  const isMailHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    if (
      config.emailOrigin &&
      new URL(config.emailOrigin).hostname.toLowerCase() === host
    ) {
      return true;
    }
    return (config.emailHosts ?? []).length > 0 && isEmailHost(host);
  };

  const isGitHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    if (host.startsWith('git.')) return true;
    if (
      config.gitOrigin &&
      new URL(config.gitOrigin).hostname.toLowerCase() === host
    ) {
      return true;
    }
    return (config.gitHosts ?? []).some((pattern) => {
      const escaped = pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '[^.]+');
      return new RegExp(`^${escaped}$`, 'i').test(host);
    });
  };

  const isMcpHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();
    if (host.startsWith('mcp.')) return true;
    if (
      config.mcpOrigin &&
      new URL(config.mcpOrigin).hostname.toLowerCase() === host
    ) {
      return true;
    }
    return (config.mcpHosts ?? []).some((pattern) => {
      const escaped = pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '[^.]+');
      return new RegExp(`^${escaped}$`, 'i').test(host);
    });
  };

  const mcpHandler = createMcpHandler(config);

  /** `/<owner>/<repo>.git/...` on a git host, or `/git/...` elsewhere. */
  const gitHttpMatch = (
    pathname: string,
    search: string,
    onGitHost: boolean,
  ): GitHttpMatch | null => {
    let rest: string;
    if (onGitHost) rest = pathname;
    else if (pathname.startsWith('/git/')) rest = pathname.slice(4);
    else return null;
    const match =
      /^\/([^/]+)\/([^/]+)\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(
        rest,
      );
    if (!match) return null;
    try {
      const owner = decodeURIComponent(match[1] ?? '');
      let name = decodeURIComponent(match[2] ?? '');
      if (name.endsWith('.git')) name = name.slice(0, -4);
      if (
        !GIT_OWNER_PATTERN.test(owner) ||
        !GIT_REPO_PATTERN.test(name) ||
        name === '.' ||
        name === '..'
      ) {
        return null;
      }
      return {
        owner,
        name,
        action: match[3] as GitHttpMatch['action'],
        search,
      };
    } catch {
      return null;
    }
  };

  /** Root of an invoice subdomain: no id to show, so say how the links work. */
  const invoicePortal = (): Response =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Invoice</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d12;color:#e5e7eb;font:15px/1.6 system-ui,sans-serif;text-align:center;padding:2rem}strong{display:block;font-size:1.25rem;margin-bottom:.5rem}</style></head><body><div><strong>Invoice portal</strong>Open the link from your invoice to see it here.</div></body></html>`,
      {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex, nofollow',
        },
      },
    );

  const withCors = (request: Request, response: Response): Response => {
    const headers = corsHeaders(request);
    for (const [name, value] of Object.entries(headers)) {
      response.headers.set(name, value);
    }
    return response;
  };

  async function readBody(
    request: Request,
  ): Promise<{ body: unknown; raw: string; tooLarge: boolean }> {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return { body: undefined, raw: '', tooLarge: false };
    }
    const raw = await request.arrayBuffer();
    if (raw.byteLength > config.maxBodyBytes) {
      return { body: undefined, raw: '', tooLarge: true };
    }
    const text = Buffer.from(raw).toString('utf8');
    const type = request.headers.get('content-type') ?? '';
    if (type.includes('application/json')) {
      try {
        return {
          body: text ? JSON.parse(text) : {},
          raw: text,
          tooLarge: false,
        };
      } catch {
        return { body: text, raw: text, tooLarge: false };
      }
    }
    return { body: text, raw: text, tooLarge: false };
  }

  // stats.fm answers two paced calls, so the first visitor would otherwise wait
  // seconds. Warm the snapshot after the port is open; failures are logged and
  // the page still asks for itself.
  const warm = async (): Promise<void> => {
    // Both warm-ups are independent, and stats.fm can take seconds, so the
    // Discord socket must not wait behind it.
    const listeningWarm = listeningRoute().catch((error: Error) =>
      log('listening warm-up failed', { error: error.message }),
    );
    const lanyardWarm = (async () => {
      try {
        const settings = await readSettings(config.dataDir);
        const userId =
          settings.lanyard.userId || process.env.LANYARD_USER_ID || '';
        if (userId) await lanyardRoute.warm(userId);
      } catch (error) {
        log('lanyard warm-up failed', { error: (error as Error).message });
      }
    })();
    const twitchWarm = (async () => {
      try {
        const settings = await readSettings(config.dataDir);
        if (settings.twitch.channel) {
          await startEvents(config.dataDir, settings.twitch.channel);
        }
      } catch (error) {
        log('twitch events warm-up failed', {
          error: (error as Error).message,
        });
      }
    })();
    await Promise.all([listeningWarm, lanyardWarm, twitchWarm]);
  };

  return {
    config,
    stats,
    warm,
    shutdown: () => {
      broadcast.shutdown();
      stopEvents(config.dataDir);
    },
    async handle(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();

      if (method === 'OPTIONS') {
        return withCors(
          request,
          new Response(null, {
            status: 204,
            headers: {
              'access-control-allow-methods':
                'GET, HEAD, OPTIONS, POST, PUT, DELETE',
              // Authorization carries the extension's Twitch token and the
              // MCP bearer token; MCP clients may also send session headers.
              'access-control-allow-headers':
                'Accept, Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version',
              'access-control-max-age': '86400',
            },
          }),
        );
      }

      if (url.pathname === '/health') {
        return withCors(
          request,
          json({
            ok: true,
            uptimeSeconds: Math.round(process.uptime()),
            cache: stats,
            static: config.distDir,
          }),
        );
      }

      // The studio lives on its own subdomain. A `/stream` request anywhere else
      // goes there, so a bookmark or a shared link always lands on the studio.
      if (
        (method === 'GET' || method === 'HEAD') &&
        config.streamOrigin &&
        url.pathname.replace(/\/+$/, '') === '/stream'
      ) {
        const streamHost = new URL(config.streamOrigin).hostname.toLowerCase();
        if (url.hostname.toLowerCase() !== streamHost) {
          return new Response(null, {
            status: 302,
            headers: {
              location: `${config.streamOrigin}/${url.search}`,
              'cache-control': 'no-store',
            },
          });
        }
      }

      // The mail app lives at the root of the email subdomain. A `/email`
      // request on another host goes there, and `/email` on the mail host
      // itself redirects to the clean root URL.
      if (
        (method === 'GET' || method === 'HEAD') &&
        url.pathname.replace(/\/+$/, '') === '/email'
      ) {
        const mailHost = config.emailOrigin
          ? new URL(config.emailOrigin).hostname.toLowerCase()
          : null;
        if (config.emailOrigin && url.hostname.toLowerCase() !== mailHost) {
          return new Response(null, {
            status: 302,
            headers: {
              location: `${config.emailOrigin}/${url.search}`,
              'cache-control': 'no-store',
            },
          });
        }
        if (isMailHost(url.hostname)) {
          return new Response(null, {
            status: 302,
            headers: {
              location: `/${url.search}`,
              'cache-control': 'no-store',
            },
          });
        }
      }
      if (
        (method === 'GET' || method === 'HEAD') &&
        isMailHost(url.hostname) &&
        (url.pathname === '/' || url.pathname === '')
      ) {
        const shell = await staticFiles.shell();
        if (shell) {
          shell.headers.set('x-robots-tag', 'noindex, nofollow');
          return withCors(request, shell);
        }
      }

      // The MCP server: Streamable HTTP JSON-RPC at /mcp on any host, and at
      // the root of the mcp subdomain. A browser on the root sees a short page.
      if (
        url.pathname === '/mcp' ||
        (isMcpHost(url.hostname) &&
          (url.pathname === '/' || url.pathname === ''))
      ) {
        const mcpRoot =
          isMcpHost(url.hostname) &&
          (url.pathname === '/' || url.pathname === '');
        if (mcpRoot && (method === 'GET' || method === 'HEAD')) {
          return withCors(
            request,
            new Response(method === 'HEAD' ? null : mcpInfoPage(config), {
              headers: {
                'content-type': 'text/html; charset=utf-8',
                'cache-control': 'no-store',
                'x-robots-tag': 'noindex, nofollow',
              },
            }),
          );
        }
        return mcpHandler(request);
      }

      // The nyx CLI scripts: installed with curl, fetched from the site root.
      if (
        (method === 'GET' || method === 'HEAD') &&
        (url.pathname === '/cli/nyx' || url.pathname === '/cli/install')
      ) {
        const handler = url.pathname === '/cli/nyx' ? cli.nyx : cli.install;
        const scriptContext: RouteContext = {
          request,
          url,
          params: {},
          body: undefined,
        };
        return withCors(request, await handler(scriptContext));
      }

      // The commission git portal lives at the root of the git subdomain.
      // `/git` on another host goes there, and `/git` on the git host itself
      // redirects to the clean root URL.
      if (
        (method === 'GET' || method === 'HEAD') &&
        url.pathname.replace(/\/+$/, '') === '/git'
      ) {
        const gitHost = config.gitOrigin
          ? new URL(config.gitOrigin).hostname.toLowerCase()
          : null;
        if (config.gitOrigin && url.hostname.toLowerCase() !== gitHost) {
          return new Response(null, {
            status: 302,
            headers: {
              location: `${config.gitOrigin}/${url.search}`,
              'cache-control': 'no-store',
            },
          });
        }
        if (isGitHost(url.hostname)) {
          return new Response(null, {
            status: 302,
            headers: {
              location: `/${url.search}`,
              'cache-control': 'no-store',
            },
          });
        }
      }
      if (
        (method === 'GET' || method === 'HEAD') &&
        isGitHost(url.hostname) &&
        (url.pathname === '/' || url.pathname === '')
      ) {
        const shell = await staticFiles.shell();
        if (shell) {
          shell.headers.set('x-robots-tag', 'noindex, nofollow');
          return withCors(request, shell);
        }
      }

      // Invoice subdomains get folder-style links: `/<inv_...>` is redirected
      // to the canonical `/invoice/<id>` route, and the bare root explains the
      // portal instead of showing the portfolio.
      if (
        (method === 'GET' || method === 'HEAD') &&
        (config.invoiceHosts ?? []).length > 0 &&
        isInvoiceHost(url.hostname)
      ) {
        if (url.pathname === '/' || url.pathname === '') {
          return invoicePortal();
        }
        const short = url.pathname.match(/^\/(inv_[a-z0-9]+)\/?$/);
        if (short) {
          return new Response(null, {
            status: 302,
            headers: {
              location: `/invoice/${short[1]}${url.search}`,
              'cache-control': 'no-store',
            },
          });
        }
      }

      // Git smart HTTP: the git CLI clones and pushes through the git
      // subdomain (or `/git/...` on another host). Handle it before the API
      // body reader so binary packs keep their bytes and their larger limit.
      const gitMatch = gitHttpMatch(
        url.pathname,
        url.search,
        isGitHost(url.hostname),
      );
      if (gitMatch) {
        return withCors(request, await git.smartHttp(request, gitMatch));
      }

      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        const match = api.match(method, url.pathname);

        if (!match) {
          return withCors(
            request,
            json({ error: 'Unknown API route' }, { status: 404 }),
          );
        }
        if (!('handler' in match)) {
          return withCors(
            request,
            json(
              { error: 'Method not allowed' },
              { status: 405, headers: { allow: match.allow.join(', ') } },
            ),
          );
        }

        const { body, raw, tooLarge } = await readBody(request);
        if (tooLarge) {
          return withCors(
            request,
            json({ error: 'Request body is too large' }, { status: 413 }),
          );
        }

        const context: RouteContext = {
          request,
          url,
          params: match.params,
          body,
          raw,
        };
        const key = `${url.pathname}${url.search}`;
        const cacheable =
          (method === 'GET' || method === 'HEAD') && match.ttlMs > 0;

        const execute = async (): Promise<CachedBody | null> => {
          try {
            const response = await match.handler(context);
            const buffer = Buffer.from(await response.arrayBuffer());
            // Handlers own their headers (`Location`, `Set-Cookie`, `Allow`,
            // `Cache-Control`…); only the length is recomputed by the transport.
            const headers: Array<[string, string]> = [];
            response.headers.forEach((value, name) => {
              if (name === 'content-length' || name === 'set-cookie') return;
              headers.push([name, value]);
            });
            const cookies = (
              response.headers as Headers & { getSetCookie?: () => string[] }
            ).getSetCookie?.();
            for (const cookie of cookies ?? [])
              headers.push(['set-cookie', cookie]);
            return {
              status: response.status,
              contentType:
                response.headers.get('content-type') ??
                'application/octet-stream',
              cacheControl: response.headers.get('cache-control') ?? undefined,
              headers,
              body: buffer,
            };
          } catch (error) {
            stats.apiErrors += 1;
            if (error instanceof HttpError) {
              const headers: Array<[string, string]> = [
                ['content-type', 'application/json; charset=utf-8'],
                ...Object.entries(error.headers),
              ];
              return {
                status: error.status,
                contentType: 'application/json; charset=utf-8',
                headers,
                body: Buffer.from(JSON.stringify({ error: error.message })),
              };
            }
            log('api handler failed', {
              route: url.pathname,
              error: (error as Error).message,
            });
            return null;
          }
        };

        const store = (result: CachedBody, ttlMs: number) => {
          if (result.status !== 200 || result.body.length === 0) return;
          if (result.body.length > config.maxBodyBytes) return;
          if (result.headers.some(([name]) => name === 'set-cookie')) return;
          if (/no-store/i.test(result.cacheControl ?? '')) return;
          return cache
            .write(
              key,
              {
                status: result.status,
                contentType: result.contentType,
                body: result.body,
              },
              ttlMs,
            )
            .catch((error: Error) =>
              log('cache write failed', { key, error: error.message }),
            );
        };

        if (cacheable) {
          const entry = await cache.read(key);
          if (entry) {
            const fresh = Date.now() < entry.expiresAt;
            if (fresh) {
              stats.cacheHits += 1;
            } else {
              stats.cacheStale += 1;
              // Serve the stale copy and refresh behind the response.
              if (Date.now() - entry.storedAt < config.staleTtlMs) {
                if (!inflight.has(key)) {
                  const refresh = execute()
                    .then(async (result) => {
                      if (result) await store(result, match.ttlMs);
                      return result;
                    })
                    .finally(() => inflight.delete(key));
                  inflight.set(key, refresh);
                }
              }
            }
            return withCors(request, cacheResponse(entry, fresh));
          }
          stats.cacheMisses += 1;
        }

        const result = await execute();
        if (!result) {
          return withCors(
            request,
            json({ error: 'API handler failed' }, { status: 502 }),
          );
        }
        if (cacheable) await store(result, match.ttlMs);
        return withCors(
          request,
          renderBody(result, cacheable ? 'MISS' : 'BYPASS'),
        );
      }

      if (method !== 'GET' && method !== 'HEAD') {
        return withCors(
          request,
          json({ error: 'Method not allowed' }, { status: 405 }),
        );
      }

      const file = await staticFiles.serve(url.pathname);
      if (file) {
        stats.staticFiles += 1;
        return withCors(request, file);
      }

      // History fallback: extensionless paths are SPA routes, so answer with the
      // app shell instead of a 404.
      if (!path.extname(url.pathname)) {
        const shell = await staticFiles.shell();
        if (shell) {
          const response = withCors(request, shell);
          // Invoice links and the mail page are private; crawlers must not index them.
          if (
            url.pathname.startsWith('/invoice/') ||
            url.pathname === '/email' ||
            url.pathname.startsWith('/email/') ||
            url.pathname === '/git' ||
            url.pathname.startsWith('/git/') ||
            isEmailHost(url.hostname) ||
            isGitHost(url.hostname)
          ) {
            response.headers.set('x-robots-tag', 'noindex, nofollow');
          }
          return response;
        }
      }

      return withCors(request, json({ error: 'Not found' }, { status: 404 }));
    },
  };
}

interface CachedBody {
  status: number;
  contentType: string;
  cacheControl?: string;
  /** Every header the handler set, including repeated `set-cookie` values. */
  headers: Array<[string, string]>;
  body: Buffer;
}

function renderBody(body: CachedBody, cacheStatus: string): Response {
  const headers = new Headers();
  for (const [name, value] of body.headers) headers.append(name, value);
  if (!headers.has('content-type')) {
    headers.set('content-type', body.contentType);
  }
  headers.set('x-cache', cacheStatus);

  const bodyless = body.status === 204 || body.status === 304;
  return new Response(bodyless ? null : bytes(body.body), {
    status: body.status,
    headers,
  });
}

function cacheResponse(
  entry: {
    status: number;
    contentType: string;
    body: Buffer;
    expiresAt: number;
  },
  fresh: boolean,
): Response {
  return new Response(bytes(entry.body), {
    status: entry.status,
    headers: {
      'content-type': entry.contentType,
      'x-cache': fresh ? 'HIT' : 'STALE',
      'cache-control': `public, max-age=${Math.max(
        0,
        Math.floor((entry.expiresAt - Date.now()) / 1000),
      )}, stale-while-revalidate=86400`,
    },
  });
}
