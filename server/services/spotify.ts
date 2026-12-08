/**
 * Spotify tokens, in one place.
 *
 * `getAppToken` is the client-credentials flow: it sees public profile data only,
 * which is what the Spotify profile card on the site shows. The listening page
 * no longer uses Spotify: stats.fm serves it without keys or an account.
 */
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

interface CachedToken {
  token: string;
  expiresAt: number;
}

const appToken: { value: CachedToken | null } = { value: null };

const basicAuth = (clientId: string, clientSecret: string): string =>
  `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;

/** A token for public endpoints (profiles, public user data). */
export async function getAppToken(
  clientId: string,
  clientSecret: string,
): Promise<string | null> {
  if (appToken.value && appToken.value.expiresAt > Date.now()) {
    return appToken.value.token;
  }

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: basicAuth(clientId, clientSecret),
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
  });

  if (!response.ok) {
    console.error(
      `Spotify token request failed (${response.status}):`,
      (await response.text()).slice(0, 200),
    );
    appToken.value = null;
    return null;
  }

  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) {
    appToken.value = null;
    return null;
  }

  appToken.value = {
    token: data.access_token,
    // Refresh a little early so a request never starts with a dying token.
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 - 60_000,
  };
  return appToken.value.token;
}
