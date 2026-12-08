/**
 * Public Spotify profile data for a user id, using the client-credentials flow.
 *
 * The access token and the profiles are cached in memory for an hour; only
 * public profile fields are returned.
 */
import {
  json,
  queryValue,
  requireEnv,
  type RouteContext,
} from '../http/response.ts';

const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_BASE = 'https://api.spotify.com/v1';

const tokenCache: { token: string | null; expiresAt: number } = {
  token: null,
  expiresAt: 0,
};
const profileCache = new Map<
  string,
  { profile: Record<string, unknown> | null; expires: number }
>();
const PROFILE_TTL_MS = 60 * 60 * 1000; // 1 hour

async function getAccessToken(
  clientId: string,
  clientSecret: string,
): Promise<string | null> {
  if (tokenCache.token && tokenCache.expiresAt > Date.now() + 30_000) {
    return tokenCache.token;
  }
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(
        `${clientId}:${clientSecret}`,
      ).toString('base64')}`,
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    console.error('Spotify token request failed:', res.status);
    return null;
  }
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) return null;
  tokenCache.token = data.access_token;
  tokenCache.expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  return tokenCache.token;
}

export default async function spotifyUser(
  context: RouteContext,
): Promise<Response> {
  const clientId = requireEnv('SPOTIFY_CLIENT_ID');
  const clientSecret = requireEnv('SPOTIFY_CLIENT_SECRET');

  const userId = queryValue(context, 'id');
  if (!userId) {
    return json({ error: 'A Spotify user `id` is required' }, { status: 400 });
  }

  const cached = profileCache.get(userId);
  if (cached && cached.expires > Date.now()) {
    return json({ profile: cached.profile });
  }

  try {
    const token = await getAccessToken(clientId, clientSecret);
    if (!token) {
      return json(
        { error: 'Failed to authenticate with Spotify' },
        { status: 502 },
      );
    }

    const profileRes = await fetch(
      `${API_BASE}/users/${encodeURIComponent(userId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    if (profileRes.status === 404) {
      profileCache.set(userId, {
        profile: null,
        expires: Date.now() + PROFILE_TTL_MS,
      });
      return json({ profile: null });
    }
    if (!profileRes.ok) {
      return json(
        { error: `Spotify profile fetch failed (HTTP ${profileRes.status})` },
        { status: profileRes.status },
      );
    }

    const profile = (await profileRes.json()) as Record<string, unknown>;
    profileCache.set(userId, {
      profile,
      expires: Date.now() + PROFILE_TTL_MS,
    });
    return json({ profile });
  } catch (err) {
    console.error('spotify-user error:', err);
    return json({ error: 'Spotify API is unavailable' }, { status: 502 });
  }
}
