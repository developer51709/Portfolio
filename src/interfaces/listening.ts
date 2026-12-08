/** Shape of `GET /api/listening` (see server/routes/listening.ts). */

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
 * never granted, `not-found` a username the service does not know — they need
 * different fixes, so they are never conflated.
 */
export type ListeningReason =
  | 'premium'
  | 'scope'
  | 'auth'
  | 'rate-limit'
  | 'unavailable'
  | 'not-configured'
  | 'not-found';

/** Which service answered; the page branches on this for labels and icons. */
export type ListeningSource = 'spotify' | 'listenbrainz' | 'statsfm';

export interface ListeningResponse {
  connected: boolean;
  source: ListeningSource;
  error?: string;
  reason?: ListeningReason;
  /** Set when only now-playing is blocked; history and stats still load. */
  nowPlayingIssue?: Exclude<ListeningReason, 'not-configured' | 'not-found'>;
  /** Where the "Profile" button should point, when the source has one. */
  profileUrl?: string;
  nowPlaying: NowPlaying | null;
  lastPlayed: ListeningPlay | null;
  history: ListeningPlay[];
  stats: ListeningStats | null;
  fetchedAt?: string;
}
