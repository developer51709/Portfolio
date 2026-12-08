/**
 * The admin console's API: Discord sign-in, site settings, Lanyard KV and the
 * Spotify connection.
 *
 * Every route here except `login`, `callback` and `session` demands a session
 * cookie minted by a successful Discord login whose account id equals
 * `ADMIN_DISCORD_ID`. Mutations additionally require a same-origin request, and
 * nothing is cacheable (`ttlSeconds: 0` at registration, `no-store` on every
 * response).
 */
import type { Config } from '../config.ts';
import type { SpotifyAccount } from '../secrets.ts';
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
  clearSpotifyAuthorization,
  readSecrets,
  saveSpotifyAuthorization,
  spotifyAccount,
} from '../secrets.ts';
import {
  readSettings,
  updateSettings,
  type SiteSettings,
} from '../settings.ts';

const LANYARD_API = 'https://api.lanyard.rest/v1';
const SPOTIFY_AUTHORIZE = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SCOPES = [
  'user-read-recently-played',
  'user-read-currently-playing',
  // Needed for `product`, which is how the console knows Premium from Free.
  'user-read-private',
].join(' ');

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

function spotifyApp(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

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
  spotifyLogin(context: RouteContext): Promise<Response>;
  spotifyCallback(context: RouteContext): Promise<Response>;
  spotifyDisconnect(context: RouteContext): Promise<Response>;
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
      const [stored, account] = await Promise.all([
        readSecrets(config.dataDir),
        spotifyAccount(config.dataDir),
      ]);
      return noStore({
        settings,
        integrations: {
          lanyard: {
            keyConfigured: Boolean(lanyardKey()),
            userId: lanyardTarget(settings, user.id),
          },
          listenbrainz: {
            // The API is public; a token only relaxes the rate limits, and it
            // never leaves the server.
            tokenConfigured: Boolean(process.env.LISTENBRAINZ_TOKEN),
            username:
              settings.listening.listenbrainzUsername ||
              process.env.LISTENBRAINZ_USERNAME ||
              '',
          },
          spotify: {
            appConfigured: Boolean(spotifyApp()),
            connected: Boolean(
              stored.spotifyRefreshToken || process.env.SPOTIFY_REFRESH_TOKEN,
            ),
            account: account
              ? { ...account, premium: account.premium ?? null }
              : null,
          },
        },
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

    async spotifyLogin(context) {
      requireSession(context);
      const app = spotifyApp();
      if (!app) {
        throw new HttpError(
          503,
          'SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are not configured',
        );
      }
      const origin = requestOrigin(context);
      const state = states.create();
      const params = new URLSearchParams({
        client_id: app.clientId,
        response_type: 'code',
        scope: SPOTIFY_SCOPES,
        redirect_uri: `${origin}/api/admin/spotify/callback`,
        state,
      });
      return redirect(`${SPOTIFY_AUTHORIZE}?${params.toString()}`, [
        buildCookie(STATE_COOKIE, state, {
          maxAgeSeconds: 600,
          secure: isSecureRequest(context),
        }),
      ]);
    },

    async spotifyCallback(context) {
      requireSession(context);
      const app = spotifyApp();
      if (!app) throw new HttpError(503, 'Spotify is not configured');

      const cookies = parseCookies(context.request.headers.get('cookie'));
      const state = context.url.searchParams.get('state');
      if (!state || cookies[STATE_COOKIE] !== state || !states.consume(state)) {
        throw new HttpError(400, 'This Spotify link is invalid or expired');
      }
      if (context.url.searchParams.get('error')) {
        return redirect('/admin?spotify=denied');
      }
      const code = context.url.searchParams.get('code');
      if (!code) throw new HttpError(400, 'Spotify returned no code');

      const origin = requestOrigin(context);
      const tokenResponse = await fetch(SPOTIFY_TOKEN, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64')}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: `${origin}/api/admin/spotify/callback`,
        }).toString(),
      });

      const token = (await tokenResponse.json().catch(() => null)) as {
        refresh_token?: string;
      } | null;
      const refreshToken = token?.refresh_token;
      if (!tokenResponse.ok || !refreshToken) {
        console.error(
          `Spotify authorization failed (${tokenResponse.status})`,
          token,
        );
        throw new HttpError(502, 'Spotify did not return a refresh token');
      }

      const accessToken = (await (
        await fetch(SPOTIFY_TOKEN, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64')}`,
          },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
          }).toString(),
        })
      )
        .json()
        .catch(() => null)) as { access_token?: string } | null;

      let account: SpotifyAccount | null = null;
      if (accessToken?.access_token) {
        const me = await fetch('https://api.spotify.com/v1/me', {
          headers: { Authorization: `Bearer ${accessToken.access_token}` },
        })
          .then((response) => (response.ok ? response.json() : null))
          .catch(() => null);
        if (me) {
          const product = (me as { product?: string }).product;
          account = {
            id: String((me as { id?: string }).id ?? ''),
            displayName: String(
              (me as { display_name?: string }).display_name ??
                (me as { id?: string }).id ??
                'Spotify',
            ),
            premium:
              product === 'premium' ? true : product === 'free' ? false : null,
          };
        }
      }

      await saveSpotifyAuthorization(config.dataDir, refreshToken, account);
      return redirect('/admin?spotify=connected', [
        clearCookie(context, STATE_COOKIE),
      ]);
    },

    async spotifyDisconnect(context) {
      requireSession(context);
      requireMutation(context);
      await clearSpotifyAuthorization(config.dataDir);
      // The listening page falls back to the env token, so say what it will use.
      return noStore({
        ok: true,
        envTokenStillSet: Boolean(process.env.SPOTIFY_REFRESH_TOKEN),
      });
    },
  };
}
