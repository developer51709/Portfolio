/**
 * The owner's Spotify listening: recent plays, derived statistics and what is
 * playing right now.
 *
 * `user-read-recently-played` and `user-read-currently-playing` are private
 * scopes, so this uses the account's refresh token rather than an app token.
 * When that authorization is missing or no longer valid this answers 200 with
 * `connected: false`, because "not connected yet" is a state the page renders,
 * not a server error.
 *
 * The route is registered with a 20 second cache lifetime in `app.ts`, which is
 * what makes the page's realtime view cheap: every visitor polling sees the
 * same freshly fetched snapshot instead of one Spotify call each.
 */
import type { Config } from '../config.ts';
import { json } from '../http/response.ts';
import { spotifyRefreshToken } from '../secrets.ts';
import {
  classifySpotifyFailure,
  getUserToken,
  type SpotifyProblem,
} from '../services/spotify.ts';

const API = 'https://api.spotify.com/v1';
const HISTORY_LIMIT = 50;
const TOP_LIMIT = 8;
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

interface SpotifyImage {
  url?: string;
  width?: number;
  height?: number;
}

interface SpotifyArtistRef {
  name?: string;
}

interface SpotifyTrack {
  id?: string | null;
  name?: string;
  duration_ms?: number;
  external_urls?: { spotify?: string };
  album?: { name?: string; images?: SpotifyImage[] };
  artists?: SpotifyArtistRef[];
}

interface SpotifyPlay {
  track?: SpotifyTrack;
  played_at?: string;
}

interface PlayingSnapshot {
  is_playing?: boolean;
  progress_ms?: number;
  item?: SpotifyTrack | null;
}

export interface ListeningTrack {
  id: string | null;
  title: string;
  artists: string[];
  album: string;
  albumArt: string | null;
  url: string | null;
  durationMs: number;
}

export interface ListeningPlay extends ListeningTrack {
  playedAt: string;
}

export interface ListeningArtist {
  name: string;
  plays: number;
  minutes: number;
  albumArt: string | null;
}

export type ListeningReason = SpotifyProblem | 'not-configured';

export interface ListeningPayload {
  connected: boolean;
  /** A visitor-safe sentence to show when listening is unavailable. */
  error?: string;
  /**
   * Machine-readable cause, so the owner's console can tell a Premium account
   * apart from an authorization missing a scope. Never rendered verbatim.
   */
  reason?: ListeningReason;
  /**
   * Set when only live now-playing is blocked (Premium plan or a missing
   * scope); history and statistics are still populated in that case.
   */
  nowPlayingIssue?: SpotifyProblem;
  nowPlaying:
    | (ListeningTrack & {
        isPlaying: boolean;
        progressMs: number;
        fetchedAt: string;
      })
    | null;
  lastPlayed: ListeningPlay | null;
  history: ListeningPlay[];
  stats: {
    plays: number;
    minutes: number;
    uniqueTracks: number;
    uniqueArtists: number;
    windowHours: number;
    last24h: { plays: number; minutes: number };
    topArtists: ListeningArtist[];
    topTracks: Array<ListeningTrack & { plays: number }>;
  };
  fetchedAt: string;
}

/**
 * Volunteers on the public page can act on none of this: whether the server has
 * credentials or when the owner last reconnected is not their business, so the
 * payload stays friendly and the technical detail goes to the server log.
 */
const UNAVAILABLE = 'Listening isn’t available right now. Check back soon.';
const PREMIUM = 'Live listening isn’t available right now. Check back soon.';

/**
 * What the public page says. Every cause reads the same to a visitor, so the
 * copy stays neutral and the difference between a plan problem and a missing
 * permission lives in `reason` and the log, where it can be acted on.
 */
const copyFor = (problem: SpotifyProblem): string =>
  problem === 'premium' ? PREMIUM : UNAVAILABLE;

const notConnected = (
  error: string,
  reason: SpotifyProblem | 'not-configured',
): Response =>
  json({
    connected: false,
    reason,
    error,
    nowPlaying: null,
    lastPlayed: null,
    history: [],
    stats: null,
  });

const round = (value: number, places = 1): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** The smallest album image is crisp enough at card size and loads fastest. */
function smallestImage(images: SpotifyImage[] | undefined): string | null {
  if (!images?.length) return null;
  return images[images.length - 1]?.url ?? null;
}

function toTrack(track: SpotifyTrack | undefined): ListeningTrack | null {
  if (!track?.name) return null;
  return {
    id: track.id ?? null,
    title: track.name,
    artists: (track.artists ?? [])
      .map((artist) => artist.name ?? '')
      .filter(Boolean),
    album: track.album?.name ?? '',
    albumArt: smallestImage(track.album?.images),
    url: track.external_urls?.spotify ?? null,
    durationMs: Math.max(0, Number(track.duration_ms ?? 0)),
  };
}

function buildStats(history: ListeningPlay[]): ListeningPayload['stats'] {
  const artistPlays = new Map<
    string,
    { plays: number; minutes: number; art: string | null }
  >();
  const trackPlays = new Map<
    string,
    { track: ListeningTrack; plays: number }
  >();
  const tracks = new Set<string>();
  const artists = new Set<string>();
  let durationMs = 0;
  let recentPlays = 0;
  let recentMs = 0;
  const since = Date.now() - RECENT_WINDOW_MS;

  for (const play of history) {
    durationMs += play.durationMs;
    tracks.add(play.id ?? `${play.title}:${play.artists.join(',')}`);
    const playedAt = Date.parse(play.playedAt);
    if (Number.isFinite(playedAt) && playedAt >= since) {
      recentPlays += 1;
      recentMs += play.durationMs;
    }

    for (const name of play.artists) {
      artists.add(name);
      const entry = artistPlays.get(name) ?? {
        plays: 0,
        minutes: 0,
        art: null,
      };
      entry.plays += 1;
      entry.minutes += play.durationMs / 60_000;
      entry.art ??= play.albumArt;
      artistPlays.set(name, entry);
    }

    const key = play.id ?? `${play.title}:${play.artists.join(',')}`;
    const trackEntry = trackPlays.get(key) ?? { track: play, plays: 0 };
    trackEntry.plays += 1;
    trackPlays.set(key, trackEntry);
  }

  const oldest = history.reduce((min, play) => {
    const at = Date.parse(play.playedAt);
    return Number.isFinite(at) && at < min ? at : min;
  }, Number.POSITIVE_INFINITY);

  return {
    plays: history.length,
    minutes: round(durationMs / 60_000),
    uniqueTracks: tracks.size,
    uniqueArtists: artists.size,
    windowHours: Number.isFinite(oldest)
      ? round((Date.now() - oldest) / 3_600_000)
      : 0,
    last24h: { plays: recentPlays, minutes: round(recentMs / 60_000) },
    topArtists: [...artistPlays.entries()]
      .map(([name, entry]) => ({
        name,
        plays: entry.plays,
        minutes: round(entry.minutes),
        albumArt: entry.art,
      }))
      .sort((a, b) => b.plays - a.plays || b.minutes - a.minutes)
      .slice(0, TOP_LIMIT),
    topTracks: [...trackPlays.values()]
      .sort((a, b) => b.plays - a.plays)
      .slice(0, TOP_LIMIT)
      .map((entry) => ({ ...entry.track, plays: entry.plays })),
  };
}

async function spotifyGet<T>(
  path: string,
  token: string,
): Promise<{ status: number; body: T | null; problem: SpotifyProblem | null }> {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 204) {
    return { status: 204, body: null, problem: null };
  }
  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    return {
      status: response.status,
      body: null,
      problem: classifySpotifyFailure(response.status, errorBody),
    };
  }
  return {
    status: response.status,
    body: (await response.json()) as T,
    problem: null,
  };
}

export function spotifyListening(config: Config) {
  return async (): Promise<Response> => {
    const clientId = process.env.SPOTIFY_CLIENT_ID;
    const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
    const refreshToken = await spotifyRefreshToken(config.dataDir);

    if (!clientId || !clientSecret) {
      console.warn(
        'spotify-listening: SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are not set',
      );
      return notConnected(UNAVAILABLE, 'not-configured');
    }
    if (!refreshToken) {
      console.warn(
        'spotify-listening: no Spotify refresh token; connect from /admin',
      );
      return notConnected(UNAVAILABLE, 'not-configured');
    }

    try {
      const token = await getUserToken(clientId, clientSecret, refreshToken);
      if (!token) {
        console.warn(
          'spotify-listening: Spotify rejected the stored authorization; reconnect from /admin',
        );
        return notConnected(UNAVAILABLE, 'auth');
      }

      const [recent, playing] = await Promise.all([
        spotifyGet<{ items?: SpotifyPlay[] }>(
          `/me/player/recently-played?limit=${HISTORY_LIMIT}`,
          token,
        ),
        spotifyGet<PlayingSnapshot>('/me/player/currently-playing', token),
      ]);

      if (recent.problem === 'auth' || playing.problem === 'auth') {
        console.warn(
          'spotify-listening: Spotify rejected the access token; reconnect from /admin',
        );
        return notConnected(UNAVAILABLE, 'auth');
      }
      if (recent.problem) {
        // Distinguish a plan problem from a missing permission for the owner:
        // reconnecting fixes the second, subscribing fixes the first.
        console.warn(
          `spotify-listening: recently-played is blocked (${recent.problem}, HTTP ${recent.status})`,
        );
        return notConnected(copyFor(recent.problem), recent.problem);
      }
      if (playing.problem) {
        // History and statistics are unaffected, so the page keeps them.
        console.warn(
          `spotify-listening: now-playing is blocked (${playing.problem}, HTTP ${playing.status})`,
        );
      }

      const history: ListeningPlay[] = (recent.body?.items ?? [])
        .map((item) => {
          const track = toTrack(item.track);
          if (!track || !item.played_at) return null;
          return { ...track, playedAt: item.played_at };
        })
        .filter((play): play is ListeningPlay => play !== null);

      const current = toTrack(playing.body?.item ?? undefined);
      const payload: ListeningPayload = {
        connected: true,
        nowPlaying: current
          ? {
              ...current,
              isPlaying: Boolean(playing.body?.is_playing),
              progressMs: Math.max(0, Number(playing.body?.progress_ms ?? 0)),
              // The page counts forward from here so the bar moves between polls.
              fetchedAt: new Date().toISOString(),
            }
          : null,
        lastPlayed: history[0] ?? null,
        history,
        stats: buildStats(history),
        fetchedAt: new Date().toISOString(),
        ...(playing.problem ? { nowPlayingIssue: playing.problem } : {}),
      };

      return json(payload);
    } catch (error) {
      console.error('spotify-listening error:', error);
      return json(
        { error: 'Couldn’t reach Spotify just now. Try again in a moment.' },
        { status: 502 },
      );
    }
  };
}
