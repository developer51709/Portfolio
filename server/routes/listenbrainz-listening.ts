/**
 * Listening from ListenBrainz, for anyone who scrobbles instead of connecting
 * Spotify to this site.
 *
 * The public API needs no key: `/1/user/:name/listens` is the history,
 * `/1/user/:name/playing-now` is the current track, and
 * `/1/stats/user/:name/artists?range=week` supplies the artist chart. The
 * endpoints are public, but requests carrying the account's own token get
 * relaxed rate limits, so `LISTENBRAINZ_TOKEN` is used when it is set.
 *
 * ListenBrainz returns MusicBrainz identifiers rather than artwork or (usually)
 * durations: cover art is built from Cover Art Archive when the listen has been
 * matched to a release with art, and `durationMs` stays 0 when unknown, which is
 * why the page hides the progress bar instead of inventing a number.
 *
 * Registered with the same in-route memo as the Spotify route (see
 * `listening.ts`), so polling from the page costs one upstream call per window.
 */
import type { Config } from '../config.ts';
import { json } from '../http/response.ts';
import { readSettings } from '../settings.ts';
import {
  buildStats,
  notConnected,
  type ListeningArtist,
  type ListeningPayload,
  type ListeningPlay,
  type ListeningTrack,
} from './listening-types.ts';

const API = 'https://api.listenbrainz.org/1';
const HISTORY_LIMIT = 50;
const TOP_LIMIT = 8;

const UNAVAILABLE = 'Listening isn’t available right now. Check back soon.';
const UNREACHABLE =
  'Couldn’t reach ListenBrainz just now. Try again in a moment.';

interface ListenBrainzMapping {
  recording_mbid?: string;
  release_mbid?: string;
  caa_release_mbid?: string;
  caa_id?: number;
}

interface ListenBrainzMetadata {
  artist_name?: string;
  track_name?: string;
  release_name?: string;
  additional_info?: {
    duration_ms?: number;
    recording_mbid?: string;
    release_mbid?: string;
  };
  mbid_mapping?: ListenBrainzMapping;
}

interface ListenBrainzListen {
  listened_at?: number;
  playing_now?: boolean;
  track_metadata?: ListenBrainzMetadata;
}

interface ListenBrainzResponse {
  payload?: {
    listens?: ListenBrainzListen[];
    playing_now?: boolean;
    artists?: Array<{
      artist_name?: string;
      listen_count?: number;
      artist_mbid?: string;
    }>;
  };
  error?: string;
}

/**
 * Cover Art Archive URL for a matched release.
 *
 * `caa_id` only exists when ListenBrainz found artwork, so it doubles as the
 * check that prevents every card requesting an image that does not exist.
 */
function coverArt(mapping: ListenBrainzMapping | undefined): string | null {
  if (!mapping?.caa_id) return null;
  const release = mapping.caa_release_mbid ?? mapping.release_mbid;
  if (!release) return null;
  return `https://coverartarchive.org/release/${release}/front-250`;
}

function toTrack(listen: ListenBrainzListen): ListeningTrack | null {
  const metadata = listen.track_metadata;
  if (!metadata?.track_name?.trim()) return null;

  const mapping = metadata.mbid_mapping ?? {};
  const info = metadata.additional_info ?? {};
  const recordingMbid = mapping.recording_mbid ?? info.recording_mbid;
  const durationMs = Number(info.duration_ms);

  return {
    id: recordingMbid ?? null,
    title: metadata.track_name,
    artists: metadata.artist_name?.trim() ? [metadata.artist_name.trim()] : [],
    album: metadata.release_name?.trim() ?? '',
    albumArt: coverArt(mapping),
    // A MusicBrainz recording page is the stable public link for a listen.
    url: recordingMbid
      ? `https://musicbrainz.org/recording/${recordingMbid}`
      : null,
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
  };
}

interface EndpointResult {
  status: number;
  body: ListenBrainzResponse | null;
  /** Why an `ok` response was unusable, for the log (e.g. a shape change). */
  problem?: string;
}

/**
 * One upstream call. Network failures resolve to `status: 0` instead of
 * throwing: the three calls run together, and a reset on the now-playing or
 * stats request must not blank out a perfectly good history (or vice versa).
 */
async function listenbrainz(
  path: string,
  token: string | undefined,
): Promise<EndpointResult> {
  try {
    const response = await fetch(`${API}${path}`, {
      headers: {
        accept: 'application/json',
        ...(token ? { authorization: `Token ${token}` } : {}),
      },
    });
    if (!response.ok) return { status: response.status, body: null };

    // An `ok` status can still carry something other than the documented JSON
    // (an HTML error page, an empty body), so keep why parsing failed rather
    // than reporting a bare 200.
    const text = await response.text();
    let body: ListenBrainzResponse | null = null;
    try {
      body = JSON.parse(text) as ListenBrainzResponse;
    } catch {
      return {
        status: response.status,
        body: null,
        problem: `body is not JSON (${text.slice(0, 40).replace(/\s+/g, ' ') || 'empty'})`,
      };
    }
    if (body && typeof body === 'object' && typeof body.error === 'string') {
      return {
        status: response.status,
        body,
        problem: `ListenBrainz error: ${body.error}`,
      };
    }
    return { status: response.status, body };
  } catch (error) {
    console.error(
      `listenbrainz-listening: ${path.split('?')[0]} failed:`,
      (error as Error).cause ?? error,
    );
    return { status: 0, body: null, problem: 'request failed' };
  }
}

export function listenbrainzListening(config: Config) {
  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const username =
      settings.listening.listenbrainzUsername ||
      process.env.LISTENBRAINZ_USERNAME ||
      '';
    const token = process.env.LISTENBRAINZ_TOKEN || undefined;

    if (!username) {
      console.warn(
        'listenbrainz-listening: no ListenBrainz username; set one in the admin console',
      );
      return notConnected('listenbrainz', UNAVAILABLE, 'not-configured');
    }

    const user = encodeURIComponent(username);

    try {
      const [recent, current, artists] = await Promise.all([
        listenbrainz(`/user/${user}/listens?count=${HISTORY_LIMIT}`, token),
        listenbrainz(`/user/${user}/playing-now`, token),
        listenbrainz(
          `/stats/user/${user}/artists?range=week&count=${TOP_LIMIT}`,
          token,
        ),
      ]);

      if (recent.status === 404 || current.status === 404) {
        console.warn(
          `listenbrainz-listening: ListenBrainz does not know user "${username}"`,
        );
        return notConnected('listenbrainz', UNAVAILABLE, 'not-found');
      }
      if (!recent.body?.payload) {
        // Say which username and why, so a bad one is a one-line fix rather
        // than a bare status that looks like an outage.
        console.warn(
          `listenbrainz-listening: listens unavailable for user "${username}" (HTTP ${recent.status}${
            recent.problem ? `, ${recent.problem}` : ', no payload'
          })`,
        );
        return json(
          { error: UNREACHABLE, source: 'listenbrainz' },
          { status: 502 },
        );
      }

      const listens = recent.body.payload.listens ?? [];
      const nowPlaying = current.body?.payload?.listens?.[0]
        ? toTrack(current.body.payload.listens[0])
        : null;

      const history: ListeningPlay[] = listens
        .filter((listen) => typeof listen.listened_at === 'number')
        .map((listen) => {
          const track = toTrack(listen);
          if (!track) return null;
          return {
            ...track,
            playedAt: new Date(Number(listen.listened_at) * 1000).toISOString(),
          };
        })
        .filter((play): play is ListeningPlay => play !== null);

      // ListenBrainz computes its own weekly chart, which covers more listens
      // than the page fetched, so it replaces the derived one when present.
      const chart: ListeningArtist[] = (artists.body?.payload?.artists ?? [])
        .map((artist) => ({
          name: artist.artist_name?.trim() ?? '',
          plays: Math.max(0, Number(artist.listen_count ?? 0)),
          minutes: 0,
          albumArt: null,
        }))
        .filter((artist) => artist.name !== '');

      const derived = buildStats(history);
      const payload: ListeningPayload = {
        connected: true,
        source: 'listenbrainz',
        profileUrl: `https://listenbrainz.org/user/${user}/`,
        nowPlaying: nowPlaying
          ? {
              ...nowPlaying,
              // ListenBrainz only knows that it is playing, never how far in.
              isPlaying: true,
              progressMs: 0,
              fetchedAt: new Date().toISOString(),
            }
          : null,
        lastPlayed: history[0] ?? null,
        history,
        stats: chart.length ? { ...derived, topArtists: chart } : derived,
        fetchedAt: new Date().toISOString(),
      };

      return json(payload);
    } catch (error) {
      console.error('listenbrainz-listening error:', error);
      return json(
        { error: UNREACHABLE, source: 'listenbrainz' },
        { status: 502 },
      );
    }
  };
}
