/**
 * Lanyard presence, held on the server over its own WebSocket.
 *
 * The page used to reach Lanyard itself, so its first paint waited on a second
 * DNS lookup, a TLS handshake and Lanyard's rate limit. The browser also opened
 * its own socket, which left the card empty until that socket said hello.
 *
 * The server now keeps one Lanyard socket open and remembers the last presence
 * it pushed for each tracked id. `/api/lanyard` answers from that memory on the
 * connection the page already has, so the card paints with the page and then
 * hands over to the page's own socket for live changes. One shared socket also
 * means one subscription per id, however many visitors read the site, and no
 * REST polling to hit a rate limit.
 */
import {
  HttpError,
  json,
  queryValue,
  type RouteContext,
} from '../http/response.ts';

const SOCKET = 'wss://api.lanyard.rest/socket';
const REST = 'https://api.lanyard.rest/v1/users';

/** Stop following an id that no page has asked about for this long. */
const IDLE_MS = 10 * 60_000;
/** How long a request with nothing cached waits for the next push. */
const FIRST_MS = 3_000;
/** Reconnect delay after a closed socket. */
const RECONNECT_MS = 5_000;
/** The site needs one id; the cap keeps the public route from tracking many. */
const MAX_TRACKED = 8;

/** Discord snowflakes: 15 to 21 digits, nothing else. */
const USER_ID = /^\d{15,21}$/;

const responseBody = (body: string): Response =>
  new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // The page must see the newest push, not a copy the browser kept.
      'cache-control': 'no-store',
    },
  });

interface LanyardMessage {
  op: number;
  t?: string;
  d?: unknown;
}

/** A presence frame carries `discord_user`; a hello frame carries the interval. */
interface PresenceFrame {
  discord_user?: { id?: string };
}

export interface LanyardRoute {
  (context: RouteContext): Promise<Response>;
  /** Subscribe to an id before the first visitor asks for it. */
  warm(userId: string): Promise<void>;
}

export function lanyard(): LanyardRoute {
  /** Lanyard's own JSON per id, kept as text so it is served unchanged. */
  const snapshots = new Map<string, string>();
  /** Ids the socket should keep live, with the last time a page asked. */
  const tracked = new Map<string, number>();
  /** What the open socket is subscribed to. */
  const subscribed = new Set<string>();
  /** Calls waiting for the next push, so a cold request is not left blank. */
  const waiters = new Set<() => void>();

  let socket: WebSocket | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let reconnect: ReturnType<typeof setTimeout> | null = null;

  const notify = (): void => {
    for (const check of [...waiters]) check();
  };

  /**
   * Keep one snapshot per id from a push.
   *
   * `subscribe_to_ids` answers `INIT_STATE` with a map of id to presence, while
   * an update carries one presence. Both are stored under `discord_user.id`,
   * which is the id the page asks for.
   */
  const presenceId = (value: unknown): string | null => {
    const frame = value as PresenceFrame | null | undefined;
    const id = frame?.discord_user?.id;
    return typeof id === 'string' ? id : null;
  };

  const record = (payload: unknown): boolean => {
    if (!payload || typeof payload !== 'object') return false;
    const frames = payload as Record<string, unknown>;

    const single = presenceId(frames);
    if (single) {
      snapshots.set(single, JSON.stringify({ success: true, data: payload }));
      return true;
    }

    let stored = false;
    for (const presence of Object.values(frames)) {
      const id = presenceId(presence);
      if (!id) continue;
      snapshots.set(id, JSON.stringify({ success: true, data: presence }));
      stored = true;
    }
    return stored;
  };

  const stopHeartbeat = (): void => {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  };

  const subscribe = (ids: string[]): void => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const wanted = ids.filter((id) => !subscribed.has(id));
    if (!wanted.length) return;
    socket.send(JSON.stringify({ op: 2, d: { subscribe_to_ids: wanted } }));
    for (const id of wanted) subscribed.add(id);
  };

  const closeSocket = (): void => {
    stopHeartbeat();
    subscribed.clear();
    const current = socket;
    socket = null;
    if (!current) return;
    current.onmessage = null;
    current.onclose = null;
    current.onerror = null;
    try {
      current.close();
    } catch {
      // Already gone; nothing to do.
    }
  };

  const scheduleReconnect = (): void => {
    if (reconnect || !tracked.size) return;
    reconnect = setTimeout(() => {
      reconnect = null;
      connect();
    }, RECONNECT_MS);
    reconnect.unref?.();
  };

  /** A last resort for a cold request while the socket is down. */
  const fetchOnce = async (id: string): Promise<string | null> => {
    try {
      const response = await fetch(`${REST}/${id}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
      });
      if (response.status !== 200) return null;
      return JSON.stringify(await response.json());
    } catch {
      return null;
    }
  };

  function connect(): void {
    if (socket || !tracked.size) return;

    const ws = new WebSocket(SOCKET);
    socket = ws;

    ws.onmessage = (event) => {
      let message: LanyardMessage;
      try {
        message = JSON.parse(String(event.data)) as LanyardMessage;
      } catch {
        return;
      }

      // Hello: start the heartbeat Lanyard asks for, then subscribe.
      if (message.op === 1) {
        stopHeartbeat();
        const hello = message.d as { heartbeat_interval?: number } | undefined;
        const interval = hello?.heartbeat_interval ?? 30_000;
        heartbeat = setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ op: 3 }));
          }
        }, interval);
        heartbeat.unref?.();
        subscribe([...tracked.keys()]);
        return;
      }

      // A presence push: remember it for every reader of that id.
      if (
        message.op === 0 &&
        (message.t === 'INIT_STATE' || message.t === 'PRESENCE_UPDATE')
      ) {
        if (record(message.d)) notify();
      }
    };

    ws.onclose = () => {
      stopHeartbeat();
      subscribed.clear();
      socket = null;
      scheduleReconnect();
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // The close handler still runs.
      }
    };
  }

  /** Drop ids nobody has asked about, and close the socket when none are left. */
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, asked] of tracked) {
      if (now - asked <= IDLE_MS) continue;
      tracked.delete(id);
      snapshots.delete(id);
    }
    if (!tracked.size) {
      closeSocket();
      if (reconnect) clearTimeout(reconnect);
      reconnect = null;
    }
  }, 60_000);
  sweep.unref?.();

  const track = (id: string): void => {
    if (tracked.has(id)) {
      tracked.set(id, Date.now());
      return;
    }
    if (tracked.size >= MAX_TRACKED) return;
    tracked.set(id, Date.now());
    if (socket) subscribe([id]);
    else connect();
  };

  const waitFor = (id: string, ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (snapshots.has(id)) {
        resolve();
        return;
      }
      let timer: ReturnType<typeof setTimeout>;
      const finish = (): void => {
        clearTimeout(timer);
        waiters.delete(check);
        resolve();
      };
      const check = (): void => {
        if (snapshots.has(id)) finish();
      };
      waiters.add(check);
      timer = setTimeout(finish, ms);
      timer.unref?.();
    });

  const handler = async (context: RouteContext): Promise<Response> => {
    const id = queryValue(context, 'userId');
    if (!USER_ID.test(id)) {
      throw new HttpError(400, 'A Discord user id is required');
    }

    track(id);
    const known = snapshots.get(id);
    if (known) return responseBody(known);

    // Nothing pushed yet: wait a moment for the socket's first state.
    await waitFor(id, FIRST_MS);
    const pushed = snapshots.get(id);
    if (pushed) return responseBody(pushed);

    const fetched = await fetchOnce(id);
    if (fetched) return responseBody(fetched);

    return json(
      { success: false, error: 'Lanyard is unavailable' },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  };

  handler.warm = async (id: string): Promise<void> => {
    if (!USER_ID.test(id)) return;
    track(id);
    await waitFor(id, FIRST_MS);
  };

  return handler;
}
