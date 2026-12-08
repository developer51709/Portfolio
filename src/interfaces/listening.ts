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

/** Machine-readable cause of an unavailable page. */
export type ListeningReason =
  | 'rate-limit'
  | 'unavailable'
  | 'not-configured'
  | 'not-found';

export interface ListeningResponse {
  connected: boolean;
  source: 'statsfm';
  error?: string;
  reason?: ListeningReason;
  /** Where the "Profile" button should point, when the source has one. */
  profileUrl?: string;
  nowPlaying: NowPlaying | null;
  lastPlayed: ListeningPlay | null;
  history: ListeningPlay[];
  stats: ListeningStats | null;
  fetchedAt?: string;
}
