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
  rank: number;
  name: string;
  /** Null when stats.fm withholds play counts behind its paid tier. */
  plays: number | null;
  minutes: number | null;
  albumArt: string | null;
}

export interface ListeningAlbum {
  rank: number;
  name: string;
  artists: string[];
  albumArt: string | null;
  url: string | null;
  plays: number | null;
  minutes: number | null;
}

export interface ListeningMonth {
  /** `YYYY-MM` */
  month: string;
  plays: number;
  minutes: number;
}

export interface ListeningStats {
  /** True when the numbers come from stats.fm's lifetime endpoints. */
  lifetime: boolean;
  spanStart: string | null;
  spanEnd: string | null;
  days: number;
  activeDays: number;
  plays: number;
  minutes: number;
  uniqueTracks: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  averagePerDay: { plays: number; minutes: number };
  windowHours: number;
  last24h: { plays: number; minutes: number };
  topArtists: ListeningArtist[];
  topTracks: Array<ListeningTrack & { rank: number; plays: number | null }>;
  topAlbums: ListeningAlbum[];
  months: ListeningMonth[];
}

export interface NowPlaying extends ListeningTrack {
  isPlaying: boolean;
  progressMs: number;
  fetchedAt: string;
}

/** Machine-readable cause of an unavailable page. */
export type ListeningReason =
  'rate-limit' | 'unavailable' | 'not-configured' | 'not-found';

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
