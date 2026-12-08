/**
 * What the listening page renders.
 *
 * stats.fm's answer is mapped into one shape: a current track, a history, and
 * numbers for the whole account rather than only the latest page of streams.
 */
import { json } from '../http/response.ts';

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
  /**
   * Null when stats.fm withholds play counts for this list (they are part of
   * its paid tier), in which case the rank is the useful number.
   */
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

/** Plays and minutes in the rolling 24 hour window. */
export interface ListeningWindow {
  plays: number;
  minutes: number;
}

/** One calendar month of listening, with gaps filled as zero-play months. */
export interface ListeningMonth {
  /** `YYYY-MM` */
  month: string;
  plays: number;
  minutes: number;
}

export interface NowPlaying extends ListeningTrack {
  isPlaying: boolean;
  progressMs: number;
  fetchedAt: string;
}

/** Machine-readable cause of an unavailable page. */
export type ListeningReason =
  'rate-limit' | 'unavailable' | 'not-configured' | 'not-found';

export interface ListeningStats {
  /** True when the numbers come from stats.fm's lifetime endpoints. */
  lifetime: boolean;
  /** First and last tracked day, `YYYY-MM-DD`. */
  spanStart: string | null;
  spanEnd: string | null;
  /** Days in the tracked range, including days with no plays. */
  days: number;
  /** Days with at least one play. */
  activeDays: number;
  plays: number;
  minutes: number;
  uniqueTracks: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  averagePerDay: { plays: number; minutes: number };
  /** Kept for the compact fallback tile; lifetime responses use the span. */
  windowHours: number;
  last24h: { plays: number; minutes: number };
  topArtists: ListeningArtist[];
  topTracks: Array<ListeningTrack & { rank: number; plays: number | null }>;
  topAlbums: ListeningAlbum[];
  months: ListeningMonth[];
}

/** The mapped lifetime response, before the 24 hour window is added. */
export interface LifetimeStatsInput {
  plays: number;
  minutes: number;
  uniqueTracks: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  days: number;
  activeDays: number;
  spanStart: string | null;
  spanEnd: string | null;
  months: ListeningMonth[];
  topArtists: ListeningArtist[];
  topTracks: ListeningStats['topTracks'];
  topAlbums: ListeningAlbum[];
}

export interface ListeningPayload {
  connected: boolean;
  source: 'statsfm';
  /** A visitor-safe sentence to show when listening is unavailable. */
  error?: string;
  /**
   * Machine-readable cause, so the owner's console can tell a Premium account
   * apart from an authorization missing a scope. Never rendered verbatim.
   */
  reason?: ListeningReason;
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
  error: string,
  reason: ListeningReason,
): Response =>
  json({
    connected: false,
    source: 'statsfm',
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

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_WINDOW_MS = DAY_MS;
const TOP_LIMIT = 8;

const dayKey = (time: number): string =>
  new Date(time).toISOString().slice(0, 10);

const monthKey = (time: number): string =>
  new Date(time).toISOString().slice(0, 7);

/** The 24 hour window stays tied to the recent history, lifetime or not. */
function recentWindow(history: ListeningPlay[]): {
  plays: number;
  minutes: number;
} {
  const since = Date.now() - RECENT_WINDOW_MS;
  let plays = 0;
  let durationMs = 0;

  for (const play of history) {
    const playedAt = Date.parse(play.playedAt);
    if (Number.isFinite(playedAt) && playedAt >= since) {
      plays += 1;
      durationMs += play.durationMs;
    }
  }

  return { plays, minutes: round(durationMs / 60_000) };
}

/**
 * All months between two days, including empty ones, so a monthly chart shows
 * quiet months as gaps in listening rather than skipping them.
 */
function monthsBetween(
  start: string | null,
  end: string | null,
): ListeningMonth[] {
  if (!start || !end) return [];
  const first = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) {
    return [];
  }

  const months: ListeningMonth[] = [];
  const cursor = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1),
  );
  const endMonth = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), 1);
  while (cursor.getTime() <= endMonth) {
    months.push({
      month: cursor.toISOString().slice(0, 7),
      plays: 0,
      minutes: 0,
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

/**
 * Lifetime totals from stats.fm, plus the current 24 hour window. `window` is
 * counted from the raw stream list when it is available, so a busy day is not
 * capped by the recent page's 50 streams.
 */
export function buildLifetimeStats(
  input: LifetimeStatsInput,
  history: ListeningPlay[],
  window: ListeningWindow | null = null,
): ListeningStats {
  const days = input.days;
  const average = {
    plays: days > 0 ? round(input.plays / days) : 0,
    minutes: days > 0 ? round(input.minutes / days) : 0,
  };

  return {
    ...input,
    lifetime: true,
    days,
    averagePerDay: average,
    windowHours:
      input.spanStart && input.spanEnd
        ? round(
            (Date.parse(`${input.spanEnd}T00:00:00Z`) -
              Date.parse(`${input.spanStart}T00:00:00Z`) +
              DAY_MS) /
              3_600_000,
          )
        : 0,
    last24h: window ?? recentWindow(history),
  };
}

/**
 * The fallback shape when stats.fm's lifetime endpoints are unavailable.
 * It is built from the recent history the page already has, and says so via
 * `lifetime: false`.
 */
export function buildStats(
  history: ListeningPlay[],
  window: ListeningWindow | null = null,
): ListeningStats {
  const artistPlays = new Map<
    string,
    { plays: number; minutes: number; art: string | null }
  >();
  const trackPlays = new Map<
    string,
    { track: ListeningTrack; plays: number }
  >();
  const albumPlays = new Map<
    string,
    {
      name: string;
      artists: string[];
      albumArt: string | null;
      url: string | null;
      plays: number;
      minutes: number;
    }
  >();
  const tracks = new Set<string>();
  const artists = new Set<string>();
  const albums = new Set<string>();
  const activeDays = new Set<string>();
  const monthPlays = new Map<string, { plays: number; minutes: number }>();
  const playedTimes: number[] = [];
  let durationMs = 0;

  for (const play of history) {
    durationMs += play.durationMs;
    tracks.add(play.id ?? `${play.title}:${play.artists.join(',')}`);
    albums.add(`${play.album}:${play.artists.join(',')}`);
    const playedAt = Date.parse(play.playedAt);
    if (Number.isFinite(playedAt)) {
      playedTimes.push(playedAt);
      activeDays.add(dayKey(playedAt));
      const key = monthKey(playedAt);
      const month = monthPlays.get(key) ?? { plays: 0, minutes: 0 };
      month.plays += 1;
      month.minutes += play.durationMs / 60_000;
      monthPlays.set(key, month);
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

    const albumKey = `${play.album}:${play.artists.join(',')}`;
    const albumEntry = albumPlays.get(albumKey) ?? {
      name: play.album,
      artists: play.artists,
      albumArt: play.albumArt,
      url: play.url,
      plays: 0,
      minutes: 0,
    };
    albumEntry.plays += 1;
    albumEntry.minutes += play.durationMs / 60_000;
    albumPlays.set(albumKey, albumEntry);
  }

  const oldest = playedTimes.length ? Math.min(...playedTimes) : NaN;
  const newest = playedTimes.length ? Math.max(...playedTimes) : NaN;
  const spanStart = Number.isFinite(oldest) ? dayKey(oldest) : null;
  const spanEnd = Number.isFinite(newest) ? dayKey(newest) : null;
  const days =
    spanStart && spanEnd
      ? Math.round(
          (Date.parse(`${spanEnd}T00:00:00Z`) -
            Date.parse(`${spanStart}T00:00:00Z`)) /
            DAY_MS,
        ) + 1
      : 0;
  const months = monthsBetween(spanStart, spanEnd).map((month) => {
    const entry = monthPlays.get(month.month);
    return entry
      ? {
          month: month.month,
          plays: entry.plays,
          minutes: round(entry.minutes),
        }
      : month;
  });

  return {
    lifetime: false,
    spanStart,
    spanEnd,
    days,
    activeDays: activeDays.size,
    plays: history.length,
    minutes: round(durationMs / 60_000),
    uniqueTracks: tracks.size,
    uniqueArtists: artists.size,
    uniqueAlbums: albums.size,
    averagePerDay: {
      plays: days > 0 ? round(history.length / days) : 0,
      minutes: days > 0 ? round(durationMs / 60_000 / days) : 0,
    },
    windowHours: Number.isFinite(oldest)
      ? round((Date.now() - oldest) / 3_600_000)
      : 0,
    last24h: window ?? recentWindow(history),
    topArtists: [...artistPlays.entries()]
      .map(([name, entry]) => ({
        name,
        plays: entry.plays,
        minutes: round(entry.minutes),
        albumArt: entry.art,
      }))
      .sort((a, b) => b.plays - a.plays)
      .slice(0, TOP_LIMIT)
      .map((artist, index) => ({ ...artist, rank: index + 1 })),
    topTracks: [...trackPlays.values()]
      .sort((a, b) => b.plays - a.plays)
      .slice(0, TOP_LIMIT)
      .map((entry, index) => ({
        ...entry.track,
        rank: index + 1,
        plays: entry.plays,
      })),
    topAlbums: [...albumPlays.values()]
      .sort((a, b) => b.plays - a.plays)
      .slice(0, TOP_LIMIT)
      .map((entry, index) => ({
        rank: index + 1,
        name: entry.name,
        artists: entry.artists,
        albumArt: entry.albumArt,
        url: entry.url,
        plays: entry.plays,
        minutes: round(entry.minutes),
      })),
    months,
  };
}
