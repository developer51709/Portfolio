/**
 * What the listening page renders, wherever the data came from.
 *
 * Spotify, ListenBrainz and stats.fm answer in very different shapes, but the
 * page wants one:
 * a current track, a history, and numbers derived from it. Every route maps into
 * this, so `source` is the only thing the UI branches on.
 */
import { json } from '../http/response.ts';
import type { SpotifyProblem } from '../services/spotify.ts';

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

export interface NowPlaying extends ListeningTrack {
  isPlaying: boolean;
  progressMs: number;
  fetchedAt: string;
}

/**
 * `premium` is Spotify's plan requirement (403 PREMIUM_REQUIRED), `scope` a
 * permission the authorization never granted, and `not-found` speaks for itself
 * on either source.
 */
export type ListeningReason = SpotifyProblem | 'not-configured' | 'not-found';

export type ListeningSource = 'spotify' | 'listenbrainz' | 'statsfm';

export interface ListeningStats {
  plays: number;
  minutes: number;
  uniqueTracks: number;
  uniqueArtists: number;
  windowHours: number;
  last24h: { plays: number; minutes: number };
  topArtists: ListeningArtist[];
  topTracks: Array<ListeningTrack & { plays: number }>;
}

export interface ListeningPayload {
  connected: boolean;
  source: ListeningSource;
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
  /** The profile the "Profile" button should open. */
  profileUrl?: string;
  nowPlaying: NowPlaying | null;
  lastPlayed: ListeningPlay | null;
  history: ListeningPlay[];
  stats: ListeningStats | null;
  fetchedAt: string;
}

/** The payload for "nothing to show", in the shape the page already renders. */
export const notConnected = (
  source: ListeningSource,
  error: string,
  reason: ListeningReason,
): Response =>
  json({
    connected: false,
    source,
    reason,
    error,
    nowPlaying: null,
    lastPlayed: null,
    history: [],
    stats: null,
  });

export const round = (value: number, places = 1): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const TOP_LIMIT = 8;

/**
 * Plays, unique tracks and artists, a 24 hour window and the top lists.
 *
 * Track durations are summed where the source provides them: Spotify always
 * does, ListenBrainz often does not, which is why `minutes` can be 0 with
 * plays > 0.
 */
export function buildStats(history: ListeningPlay[]): ListeningStats {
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
