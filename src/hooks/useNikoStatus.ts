import { useEffect, useState } from 'react';
import { NikoStatus } from '../interfaces/niko-status';

/** How often the card asks for fresh live status while it is on screen. */
const POLL_INTERVAL = 60_000;
const TIMEOUT_MS = 12_000;

const UNAVAILABLE: NikoStatus = {
  available: false,
  name: null,
  version: null,
  ready: null,
  online: null,
  guilds: null,
  users: null,
  commands: null,
  latencyMs: null,
  uptimeSeconds: null,
  shards: null,
  cogs: null,
  lavalinkNodes: null,
  avatarUrl: null,
  fetchedAt: new Date(0).toISOString(),
};

/**
 * `null` means the request is still in flight; an `available: false` snapshot
 * means the bot's API could not be reached and the card should use its
 * repository fallback. Failures never surface as page errors.
 *
 * The request bypasses the browser cache and polls while the tab is visible,
 * then refreshes when the visitor returns, so counts and uptime stay current.
 */
export function useNikoStatus(): NikoStatus | null {
  const [status, setStatus] = useState<NikoStatus | null>(null);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    let sequence = 0;

    const load = async () => {
      const id = ++sequence;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      const timer = window.setTimeout(() => current.abort(), TIMEOUT_MS);

      try {
        const response = await fetch('/api/niko', {
          cache: 'no-store',
          headers: { accept: 'application/json' },
          signal: current.signal,
        });
        if (!response.ok) {
          throw new Error(`Request failed (${response.status})`);
        }
        const data = (await response.json()) as NikoStatus;
        if (active && id === sequence) setStatus(data);
      } catch {
        if (active && id === sequence) {
          setStatus({ ...UNAVAILABLE, fetchedAt: new Date().toISOString() });
        }
      } finally {
        window.clearTimeout(timer);
      }
    };

    void load();

    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const interval = window.setInterval(refreshIfVisible, POLL_INTERVAL);
    document.addEventListener('visibilitychange', refreshIfVisible);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, []);

  return status;
}
