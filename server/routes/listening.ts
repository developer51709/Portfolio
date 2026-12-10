/**
 * The listening snapshot and its cache.
 *
 * stats.fm is the only source: it is free and public, so there is nothing to
 * select or authorize. Caching happens here rather than in the HTTP cache so the
 * page's polls do not each cost two upstream calls; failures are never memoized.
 *
 * A snapshot older than the window is still served, while a fresh one is fetched
 * in the background: stats.fm can take a few seconds to answer two paced calls,
 * and no visitor should wait for that. Only a request with nothing cached at all
 * ever blocks on the upstream. `warm()` fills that first snapshot after boot.
 */
import { statsfmListening } from './statsfm-listening.ts';

/**
 * A fresh snapshot at most once every 20 seconds, the page's poll interval (see
 * `useListening`), so each poll can pick up a new play. Upstream, stats.fm rate
 * limits callers and can block an address that pushes past it, so the shared
 * cache still keeps one open page at about three pairs of calls a minute, not
 * one pair per visitor per poll.
 */
const MEMO_MS = 20_000;

interface Memo {
  storedAt: number;
  /** A kept copy, cloned per request so bodies can be read independently. */
  response: Response;
}

export function listening() {
  const statsfm = statsfmListening();
  let memo: Memo | null = null;
  /** One refresh at a time, so a burst of visitors costs one pair of calls. */
  let inFlight: Promise<Response> | null = null;

  const refresh = (): Promise<Response> => {
    if (inFlight) return inFlight;

    const request = (async () => {
      try {
        const response = await statsfm();
        // Only successes are kept, so a failure is retried rather than pinning
        // an error for the window.
        if (response.status === 200) {
          memo = { storedAt: Date.now(), response: response.clone() };
        }
        return response;
      } finally {
        inFlight = null;
      }
    })();

    inFlight = request;
    return request;
  };

  const handler = async (): Promise<Response> => {
    if (memo) {
      if (Date.now() - memo.storedAt >= MEMO_MS) {
        // Serve what we have and bring it up to date behind the response.
        void refresh().catch(() => undefined);
      }
      return memo.response.clone();
    }

    return refresh();
  };

  /** Fill the snapshot before the first visitor asks for it. */
  handler.warm = async (): Promise<void> => {
    await refresh();
  };

  return handler;
}
