/**
 * The admin console's API: Discord sign-in, site settings and Lanyard KV.
 *
 * Every route here except `login`, `callback` and `session` demands a session
 * cookie minted by a successful Discord login whose account id equals
 * `ADMIN_DISCORD_ID`. Mutations additionally require a same-origin request, and
 * nothing is cacheable (`ttlSeconds: 0` at registration, `no-store` on every
 * response).
 */
import type { Config } from '../config.ts';
import {
  buildCookie,
  discordAuthorizeUrl,
  discordConfig,
  exchangeDiscordCode,
  fetchDiscordUser,
  isSameOrigin,
  isSecureRequest,
  OAuthStates,
  parseCookies,
  requestOrigin,
  SESSION_COOKIE,
  Sessions,
  STATE_COOKIE,
} from '../auth.ts';
import { HttpError, json, type RouteContext } from '../http/response.ts';
import {
  createInvoice,
  deleteInvoice,
  findInvoice,
  listInvoices,
  updateInvoice,
} from '../invoices.ts';
import { createOxaPayment } from '../services/oxapay.ts';
import {
  readSettings,
  updateSettings,
  type SiteSettings,
} from '../settings.ts';

const LANYARD_API = 'https://api.lanyard.rest/v1';
const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

const redirect = (location: string, cookies: string[] = []): Response => {
  const response = new Response(null, {
    status: 302,
    headers: { location, 'cache-control': 'no-store' },
  });
  for (const cookie of cookies) response.headers.append('set-cookie', cookie);
  return response;
};

const clearCookie = (context: RouteContext, name: string): string =>
  buildCookie(name, '', {
    maxAgeSeconds: 0,
    secure: isSecureRequest(context),
  });

/** Crude per-IP limit, enough to stop the login route being hammered. */
function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (context: RouteContext): boolean => {
    const ip =
      context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const now = Date.now();
    const entry = hits.get(ip);
    if (!entry || entry.resetAt < now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  };
}

function lanyardKey(): string {
  return process.env.LANYARD_API_KEY ?? '';
}

/**
 * Whose Lanyard KV to manage: the configured id, then `LANYARD_USER_ID`, then
 * the signed-in owner — the store belongs to the account operating the console.
 */
function lanyardTarget(settings: SiteSettings, sessionUserId?: string): string {
  return (
    settings.lanyard.userId ||
    process.env.LANYARD_USER_ID ||
    sessionUserId ||
    ''
  );
}

async function lanyardRequest(
  userId: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetch(`${LANYARD_API}${path}`, {
    ...init,
    headers: {
      Authorization: lanyardKey(),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (response.status === 401) {
    throw new HttpError(502, 'Lanyard rejected LANYARD_API_KEY');
  }
  if (response.status === 404) {
    throw new HttpError(404, `No Lanyard data for user ${userId}`);
  }
  return response;
}

const invoiceId = (context: RouteContext): string =>
  (context.params.id ?? '').trim();

export interface AdminRoutes {
  session(context: RouteContext): Promise<Response>;
  login(context: RouteContext): Promise<Response>;
  callback(context: RouteContext): Promise<Response>;
  logout(context: RouteContext): Promise<Response>;
  getSettings(context: RouteContext): Promise<Response>;
  putSettings(context: RouteContext): Promise<Response>;
  lanyardList(context: RouteContext): Promise<Response>;
  lanyardSet(context: RouteContext): Promise<Response>;
  lanyardDelete(context: RouteContext): Promise<Response>;
  invoicesList(context: RouteContext): Promise<Response>;
  invoiceCreate(context: RouteContext): Promise<Response>;
  invoiceUpdate(context: RouteContext): Promise<Response>;
  invoiceDelete(context: RouteContext): Promise<Response>;
  invoiceCheckout(context: RouteContext): Promise<Response>;
}

export function createAdminRoutes(config: Config): AdminRoutes {
  const sessions = new Sessions();
  const states = new OAuthStates();
  const loginLimited = rateLimiter(10, 60_000);

  const sessionUser = (context: RouteContext) => {
    const cookies = parseCookies(context.request.headers.get('cookie'));
    return sessions.get(cookies[SESSION_COOKIE]);
  };

  const requireSession = (context: RouteContext) => {
    const user = sessionUser(context);
    if (!user) throw new HttpError(401, 'Sign in with Discord first');
    return user;
  };

  const requireMutation = (context: RouteContext) => {
    if (!isSameOrigin(context)) {
      throw new HttpError(403, 'Cross-origin request rejected');
    }
  };

  return {
    async session(context) {
      const user = sessionUser(context);
      return noStore({
        authenticated: Boolean(user),
        user: user ?? null,
        configured: {
          discord: Boolean(discordConfig(requestOrigin(context))),
          adminId: Boolean(process.env.ADMIN_DISCORD_ID),
        },
      });
    },

    async login(context) {
      if (loginLimited(context)) {
        throw new HttpError(
          429,
          'Too many sign-in attempts, try again shortly',
        );
      }
      const origin = requestOrigin(context);
      const discord = discordConfig(origin);
      if (!discord) {
        throw new HttpError(
          503,
          'DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured',
        );
      }
      if (!discord.adminId) {
        throw new HttpError(503, 'ADMIN_DISCORD_ID is not configured');
      }

      const state = states.create();
      return redirect(discordAuthorizeUrl(discord, state), [
        buildCookie(STATE_COOKIE, state, {
          maxAgeSeconds: 600,
          secure: isSecureRequest(context),
        }),
      ]);
    },

    async callback(context) {
      const params = context.url.searchParams;
      const origin = requestOrigin(context);
      const discord = discordConfig(origin);
      if (!discord) {
        throw new HttpError(503, 'Discord login is not configured');
      }

      const cookies = parseCookies(context.request.headers.get('cookie'));
      const state = params.get('state');
      if (!state || cookies[STATE_COOKIE] !== state || !states.consume(state)) {
        throw new HttpError(400, 'This sign-in link is invalid or expired');
      }
      if (params.get('error')) {
        throw new HttpError(
          400,
          `Discord denied the request: ${params.get('error')}`,
        );
      }
      const code = params.get('code');
      if (!code) throw new HttpError(400, 'Discord returned no code');

      const token = await exchangeDiscordCode(discord, code);
      if (!token) throw new HttpError(502, 'Discord sign-in failed');

      const user = await fetchDiscordUser(token);
      if (!user) throw new HttpError(502, 'Could not read the Discord profile');

      if (!discord.adminId || user.id !== discord.adminId) {
        console.warn(
          `admin login rejected for Discord id ${user.id} (configured: ${discord.adminId || 'missing'})`,
        );
        throw new HttpError(403, 'This Discord account is not the site owner');
      }

      const session = sessions.create(user);
      return redirect('/admin', [
        buildCookie(SESSION_COOKIE, session, {
          maxAgeSeconds: 7 * 24 * 60 * 60,
          secure: isSecureRequest(context),
        }),
        clearCookie(context, STATE_COOKIE),
      ]);
    },

    async logout(context) {
      requireSession(context);
      requireMutation(context);
      const cookies = parseCookies(context.request.headers.get('cookie'));
      sessions.destroy(cookies[SESSION_COOKIE]);
      const response = noStore({ ok: true });
      response.headers.append(
        'set-cookie',
        clearCookie(context, SESSION_COOKIE),
      );
      return response;
    },

    async getSettings(context) {
      const user = requireSession(context);
      const settings = await readSettings(config.dataDir);
      return noStore({
        settings,
        integrations: {
          lanyard: {
            keyConfigured: Boolean(lanyardKey()),
            userId: lanyardTarget(settings, user.id),
          },
        },
        invoiceOrigin: config.invoiceOrigin,
      });
    },

    async putSettings(context) {
      requireSession(context);
      requireMutation(context);
      const settings = await updateSettings(config.dataDir, context.body);
      return noStore({ settings });
    },

    async lanyardList(context) {
      const user = requireSession(context);
      if (!lanyardKey()) {
        throw new HttpError(503, 'LANYARD_API_KEY is not configured');
      }
      const settings = await readSettings(config.dataDir);
      const userId = lanyardTarget(settings, user.id);
      if (!userId) {
        throw new HttpError(400, 'Set your Discord user id first');
      }

      const response = await lanyardRequest(userId, `/users/${userId}`);
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { kv?: Record<string, string> };
      } | null;
      if (!response.ok || !body?.success) {
        throw new HttpError(502, 'Lanyard did not return this user');
      }

      const kv = body.data?.kv ?? {};
      return noStore({
        userId,
        keys: Object.keys(kv)
          .sort()
          .map((key) => ({ key, value: kv[key] ?? '' })),
      });
    },

    async lanyardSet(context) {
      const user = requireSession(context);
      requireMutation(context);
      if (!lanyardKey()) {
        throw new HttpError(503, 'LANYARD_API_KEY is not configured');
      }
      const key = context.params.key ?? '';
      if (!/^[A-Za-z0-9_]{1,255}$/.test(key)) {
        throw new HttpError(
          400,
          'Keys are letters, numbers and underscores, at most 255 characters',
        );
      }
      const value = (context.body as { value?: unknown } | undefined)?.value;
      if (typeof value !== 'string') {
        throw new HttpError(400, 'A string `value` is required');
      }
      if (value.length > 30_000) {
        throw new HttpError(
          400,
          'Lanyard values are limited to 30000 characters',
        );
      }

      const settings = await readSettings(config.dataDir);
      const userId = lanyardTarget(settings, user.id);
      if (!userId) throw new HttpError(400, 'Set your Discord user id first');

      const response = await lanyardRequest(
        userId,
        `/users/${userId}/kv/${encodeURIComponent(key)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'text/plain' },
          body: value,
        },
      );
      if (!response.ok) {
        throw new HttpError(
          502,
          `Lanyard rejected the write (HTTP ${response.status})`,
        );
      }
      return noStore({ ok: true, key, value });
    },

    async lanyardDelete(context) {
      const user = requireSession(context);
      requireMutation(context);
      if (!lanyardKey()) {
        throw new HttpError(503, 'LANYARD_API_KEY is not configured');
      }
      const key = context.params.key ?? '';
      if (!/^[A-Za-z0-9_]{1,255}$/.test(key)) {
        throw new HttpError(400, 'That is not a valid Lanyard key');
      }
      const settings = await readSettings(config.dataDir);
      const userId = lanyardTarget(settings, user.id);
      if (!userId) throw new HttpError(400, 'Set your Discord user id first');

      const response = await lanyardRequest(
        userId,
        `/users/${userId}/kv/${encodeURIComponent(key)}`,
        { method: 'DELETE' },
      );
      if (!response.ok && response.status !== 404) {
        throw new HttpError(
          502,
          `Lanyard rejected the delete (HTTP ${response.status})`,
        );
      }
      return noStore({ ok: true });
    },

    async invoicesList(context) {
      requireSession(context);
      return noStore({ invoices: await listInvoices(config.dataDir) });
    },

    async invoiceCreate(context) {
      requireSession(context);
      requireMutation(context);
      const invoice = await createInvoice(
        config.dataDir,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ invoice }, 201);
    },

    async invoiceUpdate(context) {
      requireSession(context);
      requireMutation(context);
      const invoice = await updateInvoice(
        config.dataDir,
        invoiceId(context),
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ invoice });
    },

    async invoiceDelete(context) {
      requireSession(context);
      requireMutation(context);
      await deleteInvoice(config.dataDir, invoiceId(context));
      return noStore({ ok: true });
    },

    async invoiceCheckout(context) {
      requireSession(context);
      requireMutation(context);

      const invoice = await findInvoice(config.dataDir, invoiceId(context));
      if (!invoice) throw new HttpError(404, 'Invoice not found');

      const payment = await createOxaPayment({
        amount: invoice.amount,
        currency: invoice.currency,
        email: invoice.clientEmail || undefined,
        description: `${invoice.number} — ${invoice.description}`,
      });
      if (!payment.ok) {
        throw new HttpError(
          payment.status === 400 ? 502 : payment.status,
          payment.error,
        );
      }

      const updated = await updateInvoice(config.dataDir, invoice.id, {
        paymentUrl: payment.paymentUrl,
        paymentTrackId: payment.trackId ?? '',
      });
      return noStore({ invoice: updated });
    },
  };
}
