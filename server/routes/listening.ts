/**
 * Which listening source the page shows.
 *
 * The mode lives in the site settings so it can be switched from `/admin`
 * without a restart; every implementation answers with the same payload shape,
 * so the page only has to read `source` to label itself. Spotify and stats.fm
 * are the sources.
 *
 * Caching happens here rather than in the HTTP cache: a response cached under
 * the bare URL would outlive a mode switch (and its stale copy would keep being
 * served for the full stale window whenever the newly selected source failed),
 * so the page could go on showing Spotify after another source was chosen. One
 * memo per source makes the switch immediate and keeps the upstream call count
 * down; failures are never memoized.
 *
 * A snapshot older than the minute is still served, while a fresh one is fetched
 * in the background: stats.fm can take a few seconds to answer two paced calls,
 * and no visitor should wait for that. Only a request with nothing cached at all
 * ever blocks on the upstream.
 */
import type { Config } from '../config.ts';
import { readSettings } from '../settings.ts';
import { spotifyListening } from './spotify-listening.ts';
import { statsfmListening } from './statsfm-listening.ts';

/**
 * A fresh snapshot at most once a minute. The page polls every 20 seconds
 * (see `useListening`), so the extra requests are cheap; upstream, stats.fm rate
 * limits callers and can block an address that pushes past it, so an idle site
 * should cost it a couple of calls a minute, not one per visitor per poll.
 */
const MEMO_MS = 60_000;

interface Memo {
  storedAt: number;
  /** A kept copy, cloned per request so bodies can be read independently. */
  response: Response;
}

export function listening(config: Config) {
  const spotify = spotifyListening(config);
  const statsfm = statsfmListening();
  const memo = new Map<string, Memo>();
  /** One refresh per source at a time, so a burst of visitors costs one fetch. */
  const inFlight = new Map<string, Promise<Response>>();

  const refresh = (key: string, source: 'spotify' | 'statsfm') => {
    const running = inFlight.get(key);
    if (running) return running;

    const request = (async () => {
      try {
        const response =
          source === 'statsfm' ? await statsfm() : await spotify();
        // Only successes are kept, so a failing source is retried rather than
        // pinning an error (or the other source) for the window.
        if (response.status === 200) {
          memo.set(key, { storedAt: Date.now(), response: response.clone() });
        }
        return response;
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, request);
    return request;
  };

  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const source = settings.listening.source;
    const key = source;

    const hit = memo.get(key);
    if (hit) {
      if (Date.now() - hit.storedAt >= MEMO_MS) {
        // Serve what we have and bring it up to date behind the response.
        void refresh(key, source).catch(() => undefined);
      }
      return hit.response.clone();
    }

    return refresh(key, source);
  };
}
