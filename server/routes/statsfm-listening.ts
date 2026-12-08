/**
 * Listening from stats.fm, for an account whose listening is public there.
 *
 * stats.fm keeps its own Spotify authorization, so this needs no key, no app
 * registration and no Premium account of ours: `/users/:name/streams/recent`
 * gives the play history and `/users/:name/streams/current` gives the track that
 * is playing, with its position, straight from the service that saw it start.
 * The artist chart is derived from those recent plays rather than read from the
 * top-lists endpoint, whose play counts are a premium feature and would answer
 * differently depending on the account's plan.
 *
 * Everything goes through the paced client in `services/paced-json.ts`: stats.fm
 * rate-limits callers and answers with `429` and a `Retry-After`, and being
 * polite here keeps the site's address in good standing.
 */
import type { Config } from '../config.ts';
import { json } from '../http/response.ts';
import { readSettings } from '../settings.ts';
import { createPacedJsonClient } from '../services/paced-json.ts';
import {
  buildStats,
  notConnected,
  type ListeningPayload,
  type ListeningPlay,
  type ListeningTrack,
} from './listening-types.ts';

const API = 'https://api.stats.fm/api/v1';
const HISTORY_LIMIT = 50;

const UNAVAILABLE = 'Listening isn’t available right now. Check back soon.';
const UNREACHABLE = 'Couldn’t reach stats.fm just now. Try again in a moment.';

interface StatsFmArtist {
  name?: string;
}

interface StatsFmAlbum {
  name?: string;
  image?: string;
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

interface CurrentBody {
  item?: CurrentStream | null;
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
    albumArt: album?.image ?? null,
    // The track page on Spotify is the public link visitors expect.
    url: spotifyId ? `https://open.spotify.com/track/${spotifyId}` : null,
    durationMs: Math.max(0, Number(track?.durationMs ?? 0)),
  };
}

export function statsfmListening(config: Config) {
  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const username =
      settings.listening.statsfmUsername || process.env.STATSFM_USERNAME || '';

    if (!username) {
      console.warn(
        'statsfm-listening: no stats.fm username; set one in the admin console',
      );
      return notConnected('statsfm', UNAVAILABLE, 'not-configured');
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
        return notConnected('statsfm', UNAVAILABLE, 'not-found');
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
        stats: buildStats(history),
        fetchedAt: new Date().toISOString(),
      };

      return json(payload);
    } catch (error) {
      console.error('statsfm-listening error:', error);
      return json({ error: UNREACHABLE, source: 'statsfm' }, { status: 502 });
    }
  };
}
