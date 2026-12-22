/**
 * Twitch sign-in for the owner's channel, and the live status it unlocks.
 *
 * Public stream data (title, game, viewers) comes from Twitch's Helix API,
 * which needs a token. The owner connects their channel once from the console:
 * the site sends them to Twitch, Twitch sends back a code, and the code becomes
 * an access token and a refresh token on the data disk. The tokens never reach
 * the browser — the page reads `/api/twitch/live` instead.
 */
import path from 'node:path';
import { OAuthStates } from './auth.ts';
import { JsonStore } from './store.ts';

const AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';
const HELIX = 'https://api.twitch.tv/helix';

/**
 * What the studio needs from the owner's connection: chat, moderation and
 * stream management. Twitch asks for consent once; a connection saved before
 * a scope was added must be reconnected before that action works.
 */
const SCOPES = [
  'chat:read',
  'chat:edit',
  'moderator:manage:chat_messages',
  'moderator:manage:banned_users',
  'moderator:manage:announcements',
  'channel:manage:broadcast',
  'clips:edit',
  // EventSub events: follows, subs, gift subs, resubs and cheers.
  'moderator:read:followers',
  'channel:read:subscriptions',
  'bits:read',
].join(' ');

/** Holds the sign-in state between the redirect to Twitch and the callback. */
export const TWITCH_STATE_COOKIE = 'twitch_state';

/** Refresh a little before Twitch expires the token, so a call never fails. */
const REFRESH_MARGIN_MS = 5 * 60_000;

export interface TwitchAuth {
  accessToken: string;
  refreshToken: string;
  /** When the access token stops working, in milliseconds. */
  expiresAt: number;
  login: string;
  displayName: string;
  userId: string;
  scopes: string[];
}

export interface TwitchLive {
  connected: boolean;
  live: boolean;
  channel: string;
  title: string;
  game: string;
  viewers: number;
  startedAt: string | null;
}

/** The file holds one connection, or nothing when the owner disconnected. */
interface TwitchAuthFile {
  auth: TwitchAuth | null;
}

const stores = new Map<string, JsonStore<TwitchAuthFile>>();

function storeFor(dataDir: string): JsonStore<TwitchAuthFile> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore<TwitchAuthFile>(
      path.join(dataDir, 'twitch-auth.json'),
      { auth: null },
    );
    stores.set(dataDir, store);
  }
  return store;
}

/** The sign-in states, shared by the login route and the callback. */
const states = new OAuthStates();

export const createTwitchState = (): string => states.create();
export const consumeTwitchState = (state: string | undefined): boolean =>
  states.consume(state);

export async function readTwitchAuth(
  dataDir: string,
): Promise<TwitchAuth | null> {
  return (await storeFor(dataDir).read()).auth;
}

export async function saveTwitchAuth(
  dataDir: string,
  auth: TwitchAuth,
): Promise<void> {
  await storeFor(dataDir).update(() => ({ auth }));
}

export async function clearTwitchAuth(dataDir: string): Promise<void> {
  await storeFor(dataDir).update(() => ({ auth: null }));
}

/**
 * The Twitch application the site signs in with. It lives in the server's
 * environment, so the owner never pastes a secret into a page.
 */
export const twitchCredentials = (): {
  clientId: string;
  clientSecret: string;
} => ({
  clientId: process.env.TWITCH_CLIENT_ID ?? '',
  clientSecret: process.env.TWITCH_CLIENT_SECRET ?? '',
});

/** Where Twitch sends the owner back; it must be registered on the app. */
export const twitchRedirectUri = (origin: string): string =>
  `${origin}/api/twitch/callback`;

export function twitchAuthorizeUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    state,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string[];
}

const postToken = async (
  body: Record<string, string>,
): Promise<TokenResponse | null> => {
  try {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    return (await response.json()) as TokenResponse;
  } catch {
    return null;
  }
};

interface HelixUser {
  id?: string;
  login?: string;
  display_name?: string;
}

/** The channel behind a token, so the console can show who is connected. */
const fetchUser = async (
  clientId: string,
  accessToken: string,
): Promise<HelixUser | null> => {
  try {
    const response = await fetch(`${HELIX}/users`, {
      headers: {
        'client-id': clientId,
        authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { data?: HelixUser[] };
    return data.data?.[0] ?? null;
  } catch {
    return null;
  }
};

/** Trade the code Twitch sent back for tokens, then read the channel. */
export async function exchangeTwitchCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
): Promise<TwitchAuth | null> {
  const token = await postToken({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (!token?.access_token || !token.refresh_token) return null;

  const user = await fetchUser(clientId, token.access_token);
  if (!user?.login) return null;

  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
    login: user.login,
    displayName: user.display_name ?? user.login,
    userId: user.id ?? '',
    scopes: token.scope ?? [],
  };
}

/** A fresh access token, refreshed in place when it is close to expiring. */
export async function usableTwitchAuth(
  dataDir: string,
  clientId: string,
  clientSecret: string,
): Promise<TwitchAuth | null> {
  const auth = await readTwitchAuth(dataDir);
  if (!auth) return null;
  if (auth.expiresAt - REFRESH_MARGIN_MS > Date.now()) return auth;

  const token = await postToken({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: auth.refreshToken,
  });
  if (!token?.access_token) return null;

  const next: TwitchAuth = {
    ...auth,
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
  };
  await saveTwitchAuth(dataDir, next);
  return next;
}

/** Check a token with Twitch; used to confirm a connection still works. */
export async function validateTwitchAuth(
  accessToken: string,
): Promise<boolean> {
  try {
    const response = await fetch(VALIDATE_URL, {
      headers: { authorization: `OAuth ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

interface HelixStream {
  title?: string;
  game_name?: string;
  viewer_count?: number;
  started_at?: string;
}

/** The live status of one channel, or `live: false` when it is offline. */
export async function fetchTwitchLive(
  clientId: string,
  accessToken: string,
  channel: string,
): Promise<{ live: boolean; stream: HelixStream | null }> {
  try {
    const url = new URL(`${HELIX}/streams`);
    url.searchParams.set('user_login', channel);
    const response = await fetch(url, {
      headers: {
        'client-id': clientId,
        authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { live: false, stream: null };
    const data = (await response.json()) as { data?: HelixStream[] };
    const stream = data.data?.[0] ?? null;
    return { live: Boolean(stream), stream };
  } catch {
    return { live: false, stream: null };
  }
}
