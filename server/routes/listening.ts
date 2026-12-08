/**
 * Which listening source the page shows.
 *
 * The mode lives in the site settings so it can be switched from `/admin`
 * without a restart; both implementations answer with the same payload shape,
 * so the page only has to read `source` to label itself. Spotify Premium and
 * ListenBrainz are the two sources.
 *
 * Caching happens here rather than in the HTTP cache: a response cached under
 * the bare URL would outlive a mode switch (and its stale copy would keep being
 * served for the full stale window whenever the newly selected source failed),
 * so the page could go on showing Spotify after the other source was chosen. One memo
 * per source and username keeps the upstream call count the same as before and
 * makes the switch immediate; failures are never memoized.
 */
import type { Config } from '../config.ts';
import { readSettings } from '../settings.ts';
import { listenbrainzListening } from './listenbrainz-listening.ts';
import { spotifyListening } from './spotify-listening.ts';

/** Matches the 20 second lifetime the route used to have in the HTTP cache. */
const MEMO_MS = 20_000;

interface Memo {
  storedAt: number;
  /** A kept copy, cloned per request so bodies can be read independently. */
  response: Response;
}

export function listening(config: Config) {
  const spotify = spotifyListening(config);
  const listenbrainz = listenbrainzListening(config);
  const memo = new Map<string, Memo>();

  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const source = settings.listening.source;
    const key = `${source}:${settings.listening.listenbrainzUsername}`;

    const hit = memo.get(key);
    if (hit && Date.now() - hit.storedAt < MEMO_MS) {
      return hit.response.clone();
    }

    const response =
      source === 'listenbrainz' ? await listenbrainz() : await spotify();
    // Only successes are kept, so a failing source is retried rather than
    // pinning an error (or the other source) for the window.
    if (response.status === 200) {
      memo.set(key, { storedAt: Date.now(), response: response.clone() });
    }
    return response;
  };
}
