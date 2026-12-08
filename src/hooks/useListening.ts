import { useCallback, useEffect, useRef, useState } from 'react';
import { ListeningResponse, ListeningSource } from '../interfaces/listening';

/** How often the page asks for a fresh snapshot while it is on screen. */
const POLL_INTERVAL = 20_000;

/** Fallback copy: a visitor can retry, but nothing else here is theirs to fix. */
const UNAVAILABLE = 'Couldn’t load listening right now. Please try again.';

/**
 * Listening history plus what is playing right now, from whichever source the
 * admin console selected (Spotify, ListenBrainz or stats.fm).
 *
 * The server caches the snapshot for a minute, so polling here is not an
 * upstream call per visitor: the site talks to the service once a minute. Polling pauses when
 * the tab is hidden and resumes with an immediate fetch when it comes back, so a
 * background tab costs nothing.
 */
export function useListening(): {
  data: ListeningResponse | null;
  loading: boolean;
  error: string | null;
  /** Known from the payload, so a failed request still brands the page right. */
  source: ListeningSource | null;
  refresh: () => void;
} {
  const [data, setData] = useState<ListeningResponse | null>(null);
  const [source, setSource] = useState<ListeningSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const mounted = useRef(true);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await fetch('/api/listening', { signal });
      const body = (await response
        .json()
        .catch(() => null)) as ListeningResponse | null;
      if (mounted.current && body?.source) setSource(body.source);

      if (!response.ok) {
        throw new Error(
          body && 'error' in body && body.error ? body.error : UNAVAILABLE,
        );
      }
      if (!mounted.current) return;
      setData(body);
      // `connected: false` is a normal state, not a request failure.
      setError(null);
    } catch (err) {
      if ((err as Error).name === 'AbortError' || !mounted.current) return;
      setError((err as Error).message || UNAVAILABLE);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();

    void load(controller.signal);

    const poll = () => {
      if (document.visibilityState === 'visible') {
        void load(controller.signal);
      }
    };
    const interval = window.setInterval(poll, POLL_INTERVAL);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(controller.signal);
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      mounted.current = false;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, reloadToken]);

  const refresh = useCallback(() => setReloadToken((token) => token + 1), []);

  return { data, loading, error, source, refresh };
}
