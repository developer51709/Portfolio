/**
 * Twitch's Helix API, called on the server with the owner's saved token.
 *
 * The token never reaches a page: the studio asks for an action, this module
 * calls Twitch, and only the result comes back. A 401 or 403 here almost always
 * means the saved connection lacks a permission, so it is reported as a
 * reconnect hint rather than as a Twitch failure.
 */
import { HttpError } from './http/response.ts';
import {
  twitchCredentials,
  usableTwitchAuth,
  type TwitchAuth,
} from './twitch-auth.ts';

const HELIX = 'https://api.twitch.tv/helix';

export interface TwitchSession {
  auth: TwitchAuth;
  clientId: string;
}

/** The owner's saved connection, or a 400 that tells the page what to do. */
export async function twitchSession(dataDir: string): Promise<TwitchSession> {
  const { clientId, clientSecret } = twitchCredentials();
  if (!clientId || !clientSecret) {
    throw new HttpError(
      503,
      'TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not configured',
    );
  }
  const auth = await usableTwitchAuth(dataDir, clientId, clientSecret);
  if (!auth) {
    throw new HttpError(400, 'Connect Twitch in the admin console first');
  }
  return { auth, clientId };
}

interface HelixRequest {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/** One Helix call. The caller gets the parsed body, or a clear error. */
export async function helix<T>(
  session: TwitchSession,
  request: HelixRequest,
): Promise<T> {
  const url = new URL(`${HELIX}${request.path}`);
  for (const [name, value] of Object.entries(request.query ?? {})) {
    url.searchParams.set(name, value);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: request.method ?? 'GET',
      headers: {
        'client-id': session.clientId,
        authorization: `Bearer ${session.auth.accessToken}`,
        ...(request.body === undefined
          ? {}
          : { 'content-type': 'application/json' }),
      },
      body:
        request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Twitch');
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      (payload as { message?: string } | null)?.message ??
      `Twitch returned HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(
        400,
        `${message}. Reconnect Twitch in the studio so it grants chat and moderation permissions.`,
      );
    }
    throw new HttpError(502, message);
  }

  return payload as T;
}

/** A login name to its user id; the moderation endpoints need the id. */
export async function userIdForLogin(
  session: TwitchSession,
  login: string,
): Promise<string> {
  const data = await helix<{ data?: Array<{ id?: string }> }>(session, {
    path: '/users',
    query: { login },
  });
  const id = data.data?.[0]?.id;
  if (!id) throw new HttpError(404, `Twitch has no user called ${login}`);
  return id;
}
