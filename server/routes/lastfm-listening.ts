/**
 * Listening from Last.fm, for anyone who scrobbles instead of connecting
 * Spotify to this site.
 *
 * The same ideas in Last.fm's vocabulary: recent tracks are the history, the one
 * flagged `nowplaying` is the current track, and `user.getTopArtists` supplies
 * the 7 day artist chart. Last.fm publishes no playback progress and usually no
 * track durations, so `durationMs` and `stats.minutes` are 0 and the page hides
 * the progress bar rather than inventing a number.
 *
 * Registered with the same 20 second cache lifetime as the Spotify route (see
 * `app.ts`), so polling from the page costs one upstream call per interval.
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

const API = 'https://ws.audioscrobbler.com/2.0/';
const HISTORY_LIMIT = 50;
const TOP_LIMIT = 8;

const UNAVAILABLE = 'Listening isn’t available right now. Check back soon.';
const UNREACHABLE = 'Couldn’t reach Last.fm just now. Try again in a moment.';

/** Last.fm error codes that mean the username, not the service, is the problem. */
const NOT_FOUND_CODES = new Set([6, 17]);

interface LastfmImage {
  size?: string;
  '#text'?: string;
}

interface LastfmArtistRef {
  '#text'?: string;
  name?: string;
}

interface LastfmTrack {
  name?: string;
  artist?: LastfmArtistRef | string;
  album?: { '#text'?: string };
  image?: LastfmImage[];
  url?: string;
  date?: { uts?: string };
  duration?: string;
  '@attr'?: { nowplaying?: string };
}

interface LastfmResponse {
  error?: number;
  message?: string;
  recenttracks?: { track?: LastfmTrack[] };
  topartists?: {
    artist?: Array<{
      name?: string;
      playcount?: string;
      image?: LastfmImage[];
    }>;
  };
}

/**
 * Last.fm lists sizes smallest → largest and pads the ones it lacks with an
 * empty string, so the last non-empty URL is the best image available.
 */
function largestImage(images: LastfmImage[] | undefined): string | null {
  if (!images?.length) return null;
  for (let index = images.length - 1; index >= 0; index -= 1) {
    const url = images[index]?.['#text']?.trim();
    if (url) return url;
  }
  return null;
}

function artistNames(track: LastfmTrack): string[] {
  const artist = track.artist;
  const name =
    typeof artist === 'string' ? artist : (artist?.['#text'] ?? artist?.name);
  return name?.trim() ? [name.trim()] : [];
}

function toTrack(track: LastfmTrack): ListeningTrack | null {
  if (!track.name?.trim()) return null;
  const seconds = Number(track.duration);
  return {
    // Last.fm has no stable track id; the URL is the closest thing to one.
    id: null,
    title: track.name,
    artists: artistNames(track),
    album: track.album?.['#text']?.trim() ?? '',
    albumArt: largestImage(track.image),
    url: track.url ?? null,
    durationMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
  };
}

async function lastfm(
  params: Record<string, string>,
  apiKey: string,
): Promise<{ status: number; body: LastfmResponse | null }> {
  const url = new URL(API);
  url.search = new URLSearchParams({
    ...params,
    api_key: apiKey,
    format: 'json',
  }).toString();
  const response = await fetch(url);
  if (!response.ok) return { status: response.status, body: null };
  return {
    status: response.status,
    body: (await response.json().catch(() => null)) as LastfmResponse | null,
  };
}

export function lastfmListening(config: Config) {
  return async (): Promise<Response> => {
    const apiKey = process.env.LASTFM_API_KEY;
    const settings = await readSettings(config.dataDir);
    const username =
      settings.listening.lastfmUsername || process.env.LASTFM_USERNAME || '';

    if (!apiKey) {
      console.warn('lastfm-listening: LASTFM_API_KEY is not set');
      return notConnected('lastfm', UNAVAILABLE, 'not-configured');
    }
    if (!username) {
      console.warn(
        'lastfm-listening: no Last.fm username; set one in the admin console',
      );
      return notConnected('lastfm', UNAVAILABLE, 'not-configured');
    }

    try {
      const [recent, top] = await Promise.all([
        lastfm(
          {
            method: 'user.getrecenttracks',
            user: username,
            limit: String(HISTORY_LIMIT),
            extended: '1',
          },
          apiKey,
        ),
        lastfm(
          {
            method: 'user.gettopartists',
            user: username,
            period: '7day',
            limit: String(TOP_LIMIT),
          },
          apiKey,
        ),
      ]);

      if (recent.body?.error && NOT_FOUND_CODES.has(recent.body.error)) {
        console.warn(
          `lastfm-listening: Last.fm does not know user "${username}" (code ${recent.body.error})`,
        );
        return notConnected('lastfm', UNAVAILABLE, 'not-found');
      }
      if (!recent.body?.recenttracks) {
        console.warn(
          `lastfm-listening: recent tracks unavailable (HTTP ${recent.status}${
            recent.body?.error ? `, code ${recent.body.error}` : ''
          })`,
        );
        return json({ error: UNREACHABLE, source: 'lastfm' }, { status: 502 });
      }

      const tracks = recent.body.recenttracks.track ?? [];
      const current = tracks.find(
        (track) => track['@attr']?.nowplaying === 'true',
      );
      const nowPlaying = current ? toTrack(current) : null;

      const history: ListeningPlay[] = tracks
        .filter((track) => !track['@attr']?.nowplaying && track.date?.uts)
        .map((track) => {
          const mapped = toTrack(track);
          const uts = Number(track.date?.uts);
          if (!mapped || !Number.isFinite(uts)) return null;
          return { ...mapped, playedAt: new Date(uts * 1000).toISOString() };
        })
        .filter((play): play is ListeningPlay => play !== null);

      // Last.fm's own 7 day chart says more than the 50 scrobbles we have, so
      // it replaces the one derived from the history when it is available.
      const chart: ListeningArtist[] = (top.body?.topartists?.artist ?? [])
        .map((artist) => ({
          name: artist.name?.trim() ?? '',
          plays: Math.max(0, Number(artist.playcount ?? 0)),
          minutes: 0,
          albumArt: largestImage(artist.image),
        }))
        .filter((artist) => artist.name !== '');

      const derived = buildStats(history);
      const payload: ListeningPayload = {
        connected: true,
        source: 'lastfm',
        profileUrl: `https://www.last.fm/user/${encodeURIComponent(username)}`,
        nowPlaying: nowPlaying
          ? {
              ...nowPlaying,
              // Last.fm only knows that it is playing, never how far in.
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
      console.error('lastfm-listening error:', error);
      return json({ error: UNREACHABLE, source: 'lastfm' }, { status: 502 });
    }
  };
}
