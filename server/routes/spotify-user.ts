/**
 * Public Spotify profile data for a user id, using the client-credentials flow.
 *
 * The access token and the profiles are cached in memory for an hour; only
 * public profile fields are returned.
 */
import { json, queryValue, type RouteContext } from '../http/response.ts';
import { getAppToken } from '../services/spotify.ts';

const API_BASE = 'https://api.spotify.com/v1';

const profileCache = new Map<
  string,
  { profile: Record<string, unknown> | null; expires: number }
>();
const PROFILE_TTL_MS = 60 * 60 * 1000; // 1 hour

/** Public copy; the details belong in the server log, not on the page. */
const UNREACHABLE = 'Spotify data isn’t available right now.';

export default async function spotifyUser(
  context: RouteContext,
): Promise<Response> {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.warn(
      'spotify-user: SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are not set',
    );
    return json({ error: UNREACHABLE }, { status: 503 });
  }

  const userId = queryValue(context, 'id');
  if (!userId) {
    return json({ error: 'A Spotify user id is required' }, { status: 400 });
  }

  const cached = profileCache.get(userId);
  if (cached && cached.expires > Date.now()) {
    return json({ profile: cached.profile });
  }

  try {
    const token = await getAppToken(clientId, clientSecret);
    if (!token) {
      console.warn('spotify-user: Spotify rejected the app credentials');
      return json({ error: UNREACHABLE }, { status: 502 });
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
      console.warn(
        `spotify-user: profile fetch failed (HTTP ${profileRes.status})`,
      );
      return json({ error: UNREACHABLE }, { status: profileRes.status });
    }

    const profile = (await profileRes.json()) as Record<string, unknown>;
    profileCache.set(userId, {
      profile,
      expires: Date.now() + PROFILE_TTL_MS,
    });
    return json({ profile });
  } catch (err) {
    console.error('spotify-user error:', err);
    return json({ error: UNREACHABLE }, { status: 502 });
  }
}
