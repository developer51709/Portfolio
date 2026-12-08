/**
 * Which listening source the page shows.
 *
 * The mode lives in the site settings so it can be switched from `/admin`
 * without a restart; every implementation answers with the same payload shape,
 * so the page only has to read `source` to label itself. Spotify, ListenBrainz
 * and stats.fm are the sources.
 *
 * Caching happens here rather than in the HTTP cache: a response cached under
 * the bare URL would outlive a mode switch (and its stale copy would keep being
 * served for the full stale window whenever the newly selected source failed),
 * so the page could go on showing Spotify after another source was chosen. One
 * memo per source and usernames makes the switch immediate and keeps the upstream
 * call count down; failures are never memoized.
 */
import type { Config } from '../config.ts';
import { readSettings } from '../settings.ts';
import { listenbrainzListening } from './listenbrainz-listening.ts';
import { spotifyListening } from './spotify-listening.ts';
import { statsfmListening } from './statsfm-listening.ts';

/**
 * A fresh snapshot at most once a minute. The page polls every 20 seconds
 * (see `useListening`), so the extra requests are cheap; upstream, ListenBrainz
 * asks for no more than one call per second and blocks clients that push past
 * it, so an idle site should cost it a handful of calls a minute, not one per
 * visitor per poll.
 */
const MEMO_MS = 60_000;

interface Memo {
  storedAt: number;
  /** A kept copy, cloned per request so bodies can be read independently. */
  response: Response;
}

export function listening(config: Config) {
  const spotify = spotifyListening(config);
  const listenbrainz = listenbrainzListening(config);
  const statsfm = statsfmListening(config);
  const memo = new Map<string, Memo>();

  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const source = settings.listening.source;
    const key = `${source}:${settings.listening.listenbrainzUsername}:${settings.listening.statsfmUsername}`;

    const hit = memo.get(key);
    if (hit && Date.now() - hit.storedAt < MEMO_MS) {
      return hit.response.clone();
    }

    const response =
      source === 'statsfm'
        ? await statsfm()
        : source === 'listenbrainz'
          ? await listenbrainz()
          : await spotify();
    // Only successes are kept, so a failing source is retried rather than
    // pinning an error (or the other source) for the window.
    if (response.status === 200) {
      memo.set(key, { storedAt: Date.now(), response: response.clone() });
    }
    return response;
  };
}
