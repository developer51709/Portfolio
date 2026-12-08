import { useEffect, useState } from 'react';
import axios from 'axios';
import { NikoStatus } from '../interfaces/niko-status';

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
 */
export function useNikoStatus(): NikoStatus | null {
  const [status, setStatus] = useState<NikoStatus | null>(null);

  useEffect(() => {
    let active = true;

    axios
      .get<NikoStatus>('/api/niko', { timeout: 12_000 })
      .then(({ data }) => {
        if (active) setStatus(data);
      })
      .catch(() => {
        if (active) {
          setStatus({ ...UNAVAILABLE, fetchedAt: new Date().toISOString() });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return status;
}
