/** Shape of `GET /api/spotify-listening` (see server/routes/spotify-listening.ts). */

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

export interface NowPlaying extends ListeningTrack {
  isPlaying: boolean;
  progressMs: number;
  fetchedAt: string;
}

/**
 * Machine-readable cause of an unavailable page. `premium` is Spotify's plan
 * requirement (403 PREMIUM_REQUIRED), `scope` a permission the authorization
 * never granted — they need different fixes, so they are never conflated.
 */
export type ListeningReason =
  | 'premium'
  | 'scope'
  | 'auth'
  | 'rate-limit'
  | 'unavailable'
  | 'not-configured';

export interface ListeningResponse {
  connected: boolean;
  error?: string;
  reason?: ListeningReason;
  /** Set when only now-playing is blocked; history and stats still load. */
  nowPlayingIssue?: Exclude<ListeningReason, 'not-configured'>;
  nowPlaying: NowPlaying | null;
  lastPlayed: ListeningPlay | null;
  history: ListeningPlay[];
  stats: ListeningStats | null;
  fetchedAt?: string;
}
