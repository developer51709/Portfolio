/**
 * Listening from stats.fm, for an account whose listening is public there.
 *
 * The profile is `listening.statsfm.username` in `gitprofile.config.ts`, and
 * stats.fm keeps its own Spotify authorization, so this needs no key, no app
 * registration and no Premium account of ours.
 *
 * The page has three scopes:
 *
 * - the latest 50 streams, for the current track and the recently played list;
 * - the last 24 hours, counted from the raw stream window so a busy day is not
 *   cut off at 50 plays;
 * - the account's lifetime totals, monthly history and top lists, read from
 *   stats.fm's lifetime endpoints and cached for an hour. Those numbers cover
 *   the whole account, not just the last page of streams.
 *
 * Everything goes through the paced client in `services/paced-json.ts`: stats.fm
 * rate-limits callers and answers with `429` and a `Retry-After`, and being
 * polite here keeps the site's address in good standing.
 */
import CONFIG from '../../gitprofile.config.ts';
import { json } from '../http/response.ts';
import { createPacedJsonClient } from '../services/paced-json.ts';
import {
  buildLifetimeStats,
  buildStats,
  notConnected,
  round,
  type LifetimeStatsInput,
  type ListeningAlbum,
  type ListeningArtist,
  type ListeningMonth,
  type ListeningPayload,
  type ListeningPlay,
  type ListeningTrack,
  type ListeningWindow,
} from './listening-types.ts';

const API = 'https://api.stats.fm/api/v1';
const HISTORY_LIMIT = 50;
const TOP_LIMIT = 10;
/** Raw streams in the 24 hour window, and enough pages for an extreme day. */
const WINDOW_LIMIT = 10_000;
const WINDOW_PAGES = 4;
const WINDOW_TTL = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** Lifetime numbers move one stream at a time, so an hour is enough. */
const LIFETIME_TTL = 60 * 60_000;
/** A failed lifetime read backs off for a few minutes, not the full hour. */
const LIFETIME_FAILURE_TTL = 5 * 60_000;

const UNAVAILABLE = 'Listening isn’t available right now. Check back soon.';
const UNREACHABLE = 'Couldn’t reach stats.fm just now. Try again in a moment.';

interface StatsFmArtist {
  name?: string;
  image?: string | null;
}

interface StatsFmAlbum {
  name?: string;
  image?: string | null;
  artists?: StatsFmArtist[];
  externalIds?: { spotify?: string[]; appleMusic?: string[] };
}

interface StatsFmTrack {
  name?: string;
  durationMs?: number;
  artists?: StatsFmArtist[];
  albums?: StatsFmAlbum[];
  externalIds?: { spotify?: string[]; appleMusic?: string[] };
}

interface RecentStream {
  endTime?: string;
  track?: StatsFmTrack;
}

interface CurrentStream {
  isPlaying?: boolean;
  progressMs?: number;
  track?: StatsFmTrack;
}

interface StreamsBody {
  items?: RecentStream[];
}

/** A bare stream record from `/streams`: no track or artist details. */
interface RawStream {
  id?: string;
  endTime?: string;
  playedMs?: number;
}

interface StreamListBody {
  items?: RawStream[];
}

interface CurrentBody {
  item?: CurrentStream | null;
}

interface StatsBody {
  items?: {
    count?: number;
    durationMs?: number;
    cardinality?: { tracks?: number; artists?: number; albums?: number };
  };
}

interface PerDayBody {
  items?: {
    days?: Record<string, { count?: number; durationMs?: number }>;
  };
}

interface TopArtistItem {
  position?: number;
  artist?: StatsFmArtist;
}

interface TopTrackItem {
  position?: number;
  track?: StatsFmTrack;
}

interface TopAlbumItem {
  position?: number;
  streams?: number | null;
  playedMs?: number | null;
  album?: StatsFmAlbum;
}

/**
 * stats.fm usually sends image URLs without a scheme (`i.scdn.co/...`), while
 * its recent-stream endpoint includes `https://`. Normalise both.
 */
function imageUrl(image: string | null | undefined): string | null {
  const value = image?.trim();
  if (!value) return null;
  if (value.startsWith('https://') || value.startsWith('http://')) return value;
  return `https://${value}`;
}

/**
 * A stats.fm account is public by default; a profile that is private or whose
 * name is wrong answers 404, which reads the same to a visitor.
 */
const client = createPacedJsonClient({
  label: 'statsfm-api',
  api: API,
  userAgent: 'nyxen-site/1.0 (+https://nyxen.dev)',
  minSpacingMs: 1_000,
});

function toTrack(track: StatsFmTrack | undefined): ListeningTrack | null {
  const title = track?.name?.trim();
  if (!title) return null;
  const album = track?.albums?.[0];
  const spotifyId = track?.externalIds?.spotify?.[0] ?? null;

  return {
    id: spotifyId,
    title,
    artists: (track?.artists ?? [])
      .map((artist) => artist.name?.trim() ?? '')
      .filter(Boolean),
    album: album?.name?.trim() ?? '',
    albumArt: imageUrl(album?.image),
    // The track page on Spotify is the public link visitors expect.
    url: spotifyId ? `https://open.spotify.com/track/${spotifyId}` : null,
    durationMs: Math.max(0, Number(track?.durationMs ?? 0)),
  };
}

/** Zero-filled months between the first and last tracked day. */
function monthsFor(
  start: string | null,
  end: string | null,
  buckets: Map<string, { plays: number; minutes: number }>,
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
    const month = cursor.toISOString().slice(0, 7);
    const bucket = buckets.get(month);
    months.push({
      month,
      plays: bucket?.plays ?? 0,
      minutes: round(bucket?.minutes ?? 0),
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

function toTopArtists(body: unknown): ListeningArtist[] {
  const items = (body as { items?: TopArtistItem[] } | null)?.items ?? [];
  const artists: ListeningArtist[] = [];
  items.forEach((item, index) => {
    const name = item.artist?.name?.trim();
    if (!name) return;
    const position = Number(item.position);
    artists.push({
      rank: Number.isFinite(position) ? position : index + 1,
      name,
      // These counts are part of stats.fm's paid tier.
      plays: null,
      minutes: null,
      albumArt: imageUrl(item.artist?.image),
    });
  });
  return artists;
}

function toTopTracks(
  body: unknown,
): Array<ListeningTrack & { rank: number; plays: number | null }> {
  const items = (body as { items?: TopTrackItem[] } | null)?.items ?? [];
  const tracks: Array<ListeningTrack & { rank: number; plays: number | null }> =
    [];
  items.forEach((item, index) => {
    const track = toTrack(item.track);
    if (!track) return;
    const position = Number(item.position);
    tracks.push({
      ...track,
      rank: Number.isFinite(position) ? position : index + 1,
      plays: null,
    });
  });
  return tracks;
}

function toTopAlbums(body: unknown): ListeningAlbum[] {
  const items = (body as { items?: TopAlbumItem[] } | null)?.items ?? [];
  return items
    .map((item, index) => {
      const album = item.album;
      const name = album?.name?.trim();
      if (!name) return null;
      const spotifyId = album?.externalIds?.spotify?.[0] ?? null;
      const position = Number(item.position);
      return {
        rank: Number.isFinite(position) ? position : index + 1,
        name,
        artists: (album?.artists ?? [])
          .map((artist) => artist.name?.trim() ?? '')
          .filter(Boolean),
        albumArt: imageUrl(album?.image),
        url: spotifyId ? `https://open.spotify.com/album/${spotifyId}` : null,
        plays:
          typeof item.streams === 'number' && Number.isFinite(item.streams)
            ? item.streams
            : null,
        minutes:
          typeof item.playedMs === 'number' && Number.isFinite(item.playedMs)
            ? round(item.playedMs / 60_000)
            : null,
      };
    })
    .filter((album): album is ListeningAlbum => album !== null);
}

/**
 * The last 24 hours, counted from the raw stream list rather than the recent
 * page: `streams/recent` stops at 50 streams, so a busy day would be capped.
 * A filled page is followed backwards by its oldest record until the window is
 * covered, and ids are de-duplicated because `before` is inclusive.
 */
async function fetchWindow(user: string): Promise<ListeningWindow | null> {
  const after = Date.now() - DAY_MS;
  let before = Date.now();
  const seen = new Set<string>();
  let plays = 0;
  let durationMs = 0;

  for (let page = 0; page < WINDOW_PAGES; page += 1) {
    const result = await client.getJson(
      `/users/${user}/streams?after=${after}&before=${before}&limit=${WINDOW_LIMIT}`,
    );
    const items = (result.body as StreamListBody | null)?.items;
    if (result.problem || result.status !== 200 || !Array.isArray(items)) {
      console.warn(
        `statsfm-listening: 24 hour window unavailable (HTTP ${result.status}${
          result.problem ? `, ${result.problem}` : ''
        })`,
      );
      return null;
    }

    let oldest = Number.POSITIVE_INFINITY;
    for (const stream of items) {
      const endedAt = Date.parse(stream.endTime ?? '');
      if (!Number.isFinite(endedAt) || endedAt < after) continue;
      oldest = Math.min(oldest, endedAt);
      if (stream.id && seen.has(stream.id)) continue;
      if (stream.id) seen.add(stream.id);
      plays += 1;
      durationMs += Math.max(0, Number(stream.playedMs ?? 0));
    }

    // Stop once the page reaches the start of the window, or adds nothing new.
    // The page size is not trusted: an upstream cap below `WINDOW_LIMIT` must
    // not pass for a complete window.
    if (!Number.isFinite(oldest) || oldest <= after || oldest >= before) {
      break;
    }
    before = oldest;
  }

  return { plays, minutes: round(durationMs / 60_000) };
}

/**
 * The lifetime endpoint set. Totals are required: without them the page would
 * show a "lifetime" heading over recent numbers, so it falls back instead. The
 * charts and top lists are optional and simply come back empty on failure.
 */
async function fetchLifetime(user: string): Promise<LifetimeStatsInput | null> {
  const stats = await client.getJson(
    `/users/${user}/streams/stats?range=lifetime`,
  );
  const totals = (stats.body as StatsBody | null)?.items;
  if (
    !totals ||
    typeof totals.count !== 'number' ||
    typeof totals.durationMs !== 'number'
  ) {
    console.warn(
      `statsfm-listening: lifetime totals unavailable for "${user}" (HTTP ${stats.status}${
        stats.problem ? `, ${stats.problem}` : ''
      })`,
    );
    return null;
  }

  const perDay = await client.getJson(
    `/users/${user}/streams/stats/per-day?range=lifetime&timeZone=UTC`,
  );
  if (perDay.problem || perDay.status !== 200) {
    console.warn(
      `statsfm-listening: lifetime daily history unavailable (HTTP ${perDay.status}${
        perDay.problem ? `, ${perDay.problem}` : ''
      })`,
    );
  }

  const days = (perDay.body as PerDayBody | null)?.items?.days ?? {};
  const dayKeys = Object.keys(days)
    .filter((key) => /^\d{4}-\d{2}-\d{2}/.test(key))
    .sort();
  const monthBuckets = new Map<string, { plays: number; minutes: number }>();
  let activeDays = 0;

  for (const key of dayKeys) {
    const day = days[key];
    const plays = Number(day?.count ?? 0);
    const durationMs = Number(day?.durationMs ?? 0);
    if (plays <= 0) continue;
    activeDays += 1;
    const month = key.slice(0, 7);
    const bucket = monthBuckets.get(month) ?? { plays: 0, minutes: 0 };
    bucket.plays += plays;
    bucket.minutes += Math.max(0, durationMs) / 60_000;
    monthBuckets.set(month, bucket);
  }

  const spanStart = dayKeys[0]?.slice(0, 10) ?? null;
  const spanEnd = dayKeys.at(-1)?.slice(0, 10) ?? null;

  const topArtists = await client.getJson(
    `/users/${user}/top/artists?range=lifetime&limit=${TOP_LIMIT}`,
  );
  if (topArtists.problem || topArtists.status !== 200) {
    console.warn(
      `statsfm-listening: lifetime top artists unavailable (HTTP ${topArtists.status}${
        topArtists.problem ? `, ${topArtists.problem}` : ''
      })`,
    );
  }

  const topTracks = await client.getJson(
    `/users/${user}/top/tracks?range=lifetime&limit=${TOP_LIMIT}`,
  );
  if (topTracks.problem || topTracks.status !== 200) {
    console.warn(
      `statsfm-listening: lifetime top tracks unavailable (HTTP ${topTracks.status}${
        topTracks.problem ? `, ${topTracks.problem}` : ''
      })`,
    );
  }

  const topAlbums = await client.getJson(
    `/users/${user}/top/albums?range=lifetime&limit=${TOP_LIMIT}`,
  );
  if (topAlbums.problem || topAlbums.status !== 200) {
    console.warn(
      `statsfm-listening: lifetime top albums unavailable (HTTP ${topAlbums.status}${
        topAlbums.problem ? `, ${topAlbums.problem}` : ''
      })`,
    );
  }

  return {
    plays: totals.count,
    minutes: round(totals.durationMs / 60_000),
    uniqueTracks: Math.max(0, Number(totals.cardinality?.tracks ?? 0)),
    uniqueArtists: Math.max(0, Number(totals.cardinality?.artists ?? 0)),
    uniqueAlbums: Math.max(0, Number(totals.cardinality?.albums ?? 0)),
    days: dayKeys.length,
    activeDays,
    spanStart,
    spanEnd,
    months: monthsFor(spanStart, spanEnd, monthBuckets),
    topArtists: toTopArtists(topArtists.body).slice(0, TOP_LIMIT),
    // stats.fm ignores the limit on this route and answers with more rows.
    topTracks: toTopTracks(topTracks.body).slice(0, TOP_LIMIT),
    topAlbums: toTopAlbums(topAlbums.body).slice(0, TOP_LIMIT),
  };
}

interface LifetimeCache {
  storedAt: number;
  data: LifetimeStatsInput | null;
}

let lifetimeCache: LifetimeCache | null = null;
let lifetimeInFlight: Promise<LifetimeStatsInput | null> | null = null;

interface WindowCache {
  storedAt: number;
  data: ListeningWindow | null;
}

let windowCache: WindowCache | null = null;
let windowInFlight: Promise<ListeningWindow | null> | null = null;

/** The window moves one play at a time; a minute is as fresh as the page needs. */
function last24h(user: string): Promise<ListeningWindow | null> {
  if (windowCache && Date.now() - windowCache.storedAt < WINDOW_TTL) {
    return Promise.resolve(windowCache.data);
  }
  if (windowInFlight) return windowInFlight;

  windowInFlight = fetchWindow(user)
    .then((data) => {
      windowCache = { storedAt: Date.now(), data };
      return data;
    })
    .catch((error) => {
      console.error('statsfm-listening window error:', error);
      windowCache = { storedAt: Date.now(), data: null };
      return null;
    })
    .finally(() => {
      windowInFlight = null;
    });

  return windowInFlight;
}

/** One lifetime refresh at a time, reused for an hour (or five minutes on failure). */
function lifetime(user: string): Promise<LifetimeStatsInput | null> {
  const ttl = lifetimeCache?.data ? LIFETIME_TTL : LIFETIME_FAILURE_TTL;
  if (lifetimeCache && Date.now() - lifetimeCache.storedAt < ttl) {
    return Promise.resolve(lifetimeCache.data);
  }
  if (lifetimeInFlight) return lifetimeInFlight;

  lifetimeInFlight = fetchLifetime(user)
    .then((data) => {
      lifetimeCache = { storedAt: Date.now(), data };
      return data;
    })
    .catch((error) => {
      console.error('statsfm-listening lifetime error:', error);
      lifetimeCache = { storedAt: Date.now(), data: null };
      return null;
    })
    .finally(() => {
      lifetimeInFlight = null;
    });

  return lifetimeInFlight;
}

export function statsfmListening() {
  return async (): Promise<Response> => {
    const username = CONFIG.listening.statsfm.username.trim();

    if (!username) {
      console.warn(
        'statsfm-listening: no stats.fm username; set listening.statsfm.username in gitprofile.config.ts',
      );
      return notConnected(UNAVAILABLE, 'not-configured');
    }

    const user = encodeURIComponent(username);

    try {
      const recent = await client.getJson(
        `/users/${user}/streams/recent?limit=${HISTORY_LIMIT}`,
      );
      if (recent.status === 404) {
        console.warn(
          `statsfm-listening: stats.fm does not know user "${username}" (or the profile is private)`,
        );
        return notConnected(UNAVAILABLE, 'not-found');
      }
      if (!(recent.body as StreamsBody | null)?.items) {
        console.warn(
          `statsfm-listening: recent streams unavailable for user "${username}" (HTTP ${recent.status}${
            recent.problem ? `, ${recent.problem}` : ', no items'
          })`,
        );
        return json({ error: UNREACHABLE, source: 'statsfm' }, { status: 502 });
      }

      // A missing now-playing is normal (paused, or nothing playing); it must
      // not cost the page its history.
      const current = await client.getJson(`/users/${user}/streams/current`);
      if (current.problem) {
        console.warn(
          `statsfm-listening: now-playing unavailable (HTTP ${current.status}, ${current.problem})`,
        );
      }
      const item = (current.body as CurrentBody | null)?.item ?? null;

      const history: ListeningPlay[] = (
        (recent.body as StreamsBody).items ?? []
      )
        .map((stream) => {
          const track = toTrack(stream.track);
          if (!track || !stream.endTime) return null;
          return { ...track, playedAt: stream.endTime };
        })
        .filter((play): play is ListeningPlay => play !== null);

      // The window is read before the (usually cached) lifetime totals, so a slow
      // lifetime refresh cannot hold the 24 hour card back.
      const day = await last24h(user);
      // Cached for an hour; only a cold cache adds the lifetime calls.
      const lifetimeStats = await lifetime(user);

      const nowPlaying = toTrack(item?.track ?? undefined);
      const payload: ListeningPayload = {
        connected: true,
        source: 'statsfm',
        profileUrl: `https://stats.fm/${user}`,
        nowPlaying: nowPlaying
          ? {
              ...nowPlaying,
              isPlaying: Boolean(item?.isPlaying),
              progressMs: Math.max(0, Number(item?.progressMs ?? 0)),
              fetchedAt: new Date().toISOString(),
            }
          : null,
        lastPlayed: history[0] ?? null,
        history,
        stats: lifetimeStats
          ? buildLifetimeStats(lifetimeStats, history, day)
          : buildStats(history, day),
        fetchedAt: new Date().toISOString(),
      };

      return json(payload);
    } catch (error) {
      console.error('statsfm-listening error:', error);
      return json({ error: UNREACHABLE, source: 'statsfm' }, { status: 502 });
    }
  };
}
