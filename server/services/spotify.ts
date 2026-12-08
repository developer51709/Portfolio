/**
 * Spotify tokens, in one place.
 *
 * `getAppToken` is the client-credentials flow: it sees public profile data only.
 * `getUserToken` refreshes the owner's own authorization, which is what the
 * listening page needs — recently played and currently playing are private to
 * the account and unavailable to an app token.
 */
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

/**
 * Why Spotify refused a request.
 *
 * A subscription problem and a missing permission both arrive as `403`, so the
 * difference has to come from the body: Spotify sets
 * `error.reason = "PREMIUM_REQUIRED"` (message "Player command failed: Premium
 * required") when the account's plan is the blocker, and talks about scopes when
 * the authorization never included the permission. The Web API requires a
 * Premium account, so this is a normal state for a free account, not a bug.
 */
export type SpotifyProblem =
  | 'premium'
  | 'scope'
  | 'auth'
  | 'rate-limit'
  | 'unavailable';

export function classifySpotifyFailure(
  status: number,
  body: unknown,
): SpotifyProblem {
  if (status === 401) return 'auth';
  if (status === 429) return 'rate-limit';
  if (status !== 403) return 'unavailable';

  const error = (
    body as { error?: { message?: string; reason?: string } } | null
  )?.error;
  const reason = error?.reason ?? '';
  const message = error?.message ?? '';
  if (reason === 'PREMIUM_REQUIRED' || /premium/i.test(message)) {
    return 'premium';
  }
  if (/scope/i.test(message) || /scope/i.test(reason)) return 'scope';
  return 'unavailable';
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

const appToken: { value: CachedToken | null } = { value: null };
const userTokens = new Map<string, CachedToken>();

const basicAuth = (clientId: string, clientSecret: string): string =>
  `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;

async function requestToken(
  body: Record<string, string>,
  clientId: string,
  clientSecret: string,
): Promise<CachedToken | null> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: basicAuth(clientId, clientSecret),
    },
    body: new URLSearchParams(body).toString(),
  });

  if (!response.ok) {
    console.error(
      `Spotify token request failed (${response.status}):`,
      (await response.text()).slice(0, 200),
    );
    return null;
  }

  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) return null;

  return {
    token: data.access_token,
    // Refresh a little early so a request never starts with a dying token.
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 - 60_000,
  };
}

/** A token for public endpoints (profiles, public user data). */
export async function getAppToken(
  clientId: string,
  clientSecret: string,
): Promise<string | null> {
  if (appToken.value && appToken.value.expiresAt > Date.now()) {
    return appToken.value.token;
  }
  const token = await requestToken(
    { grant_type: 'client_credentials' },
    clientId,
    clientSecret,
  );
  appToken.value = token;
  return token?.token ?? null;
}

/**
 * A token for the account behind `refreshToken`.
 *
 * Returns `null` when Spotify rejects the grant (revoked access, wrong client,
 * or a refresh token from a different app), which the listener route reports as
 * "not connected" rather than as an error.
 */
export async function getUserToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<string | null> {
  const cached = userTokens.get(refreshToken);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const token = await requestToken(
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    clientId,
    clientSecret,
  );
  if (!token) return null;

  userTokens.set(refreshToken, token);
  return token.token;
}
