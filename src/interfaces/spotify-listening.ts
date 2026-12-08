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

export interface ListeningResponse {
  connected: boolean;
  error?: string;
  nowPlaying: NowPlaying | null;
  lastPlayed: ListeningPlay | null;
  history: ListeningPlay[];
  stats: ListeningStats | null;
  fetchedAt?: string;
}
