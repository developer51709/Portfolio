/**
 * Twitch EventSub over a WebSocket the server opens itself.
 *
 * Subs, gift subs, follows and cheers reach the site without a public webhook
 * address: the server connects to Twitch's EventSub WebSocket out of band,
 * subscribes with the owner's token, and records each notification in the
 * same alert feed the overlays read. The socket reconnects on its own and
 * recreates the subscriptions for every new session.
 */
import { readSettings } from './settings.ts';
import { helix, twitchSession } from './twitch-api.ts';
import { TWITCH_SECONDS, recordEvent, type TwitchEventKind } from './twitch.ts';
import { readTwitchAuth } from './twitch-auth.ts';

const EVENTS_URL = 'wss://eventsub.wss.twitch.tv/ws';
const RECONNECT_MS = 5_000;
const MAX_RECONNECT_MS = 60_000;
const MAX_SEEN = 200;

interface SubscriptionRequest {
  type: string;
  version: string;
  condition: Record<string, string>;
}

/** The event types the alert feed listens to, with the owner's channel. */
const subscriptionsFor = (broadcasterId: string): SubscriptionRequest[] => [
  {
    type: 'channel.follow',
    version: '2',
    condition: {
      broadcaster_user_id: broadcasterId,
      moderator_user_id: broadcasterId,
    },
  },
  {
    type: 'channel.subscribe',
    version: '1',
    condition: { broadcaster_user_id: broadcasterId },
  },
  {
    type: 'channel.subscription.message',
    version: '1',
    condition: { broadcaster_user_id: broadcasterId },
  },
  {
    type: 'channel.subscription.gift',
    version: '1',
    condition: { broadcaster_user_id: broadcasterId },
  },
  {
    type: 'channel.cheer',
    version: '1',
    condition: { broadcaster_user_id: broadcasterId },
  },
];

/** What one EventSub notification adds, or null for a type we ignore. */
const alertFor = (
  type: string | undefined,
  event: Record<string, unknown>,
): { kind: TwitchEventKind; seconds: number } | null => {
  const total = Number(event.total ?? 1);
  const bits = Number(event.bits ?? 0);

  switch (type) {
    case 'channel.subscribe':
      return { kind: 'sub', seconds: TWITCH_SECONDS.sub ?? 0 };
    case 'channel.subscription.message':
      return { kind: 'sub', seconds: TWITCH_SECONDS.resub ?? 0 };
    case 'channel.subscription.gift':
      return {
        kind: 'sub',
        seconds:
          (TWITCH_SECONDS.gift ?? 0) * (Number.isFinite(total) ? total : 1),
      };
    case 'channel.follow':
      return { kind: 'follow', seconds: TWITCH_SECONDS.follow ?? 0 };
    case 'channel.cheer':
      return {
        kind: 'cheer',
        seconds:
          (TWITCH_SECONDS.cheer ?? 0) * (Number.isFinite(bits) ? bits : 0),
      };
    default:
      return null;
  }
};

interface EventSubMessage {
  metadata?: { message_type?: string; message_id?: string };
  payload?: {
    session?: {
      id?: string;
      keepalive_timeout_seconds?: number;
      reconnect_url?: string;
    };
    subscription?: { type?: string };
    event?: Record<string, unknown>;
  };
}

interface Bridge {
  channel: string;
  socket: WebSocket | null;
  /** The old socket kept until a reconnect socket welcomes. */
  retiring: WebSocket | null;
  timer: ReturnType<typeof setTimeout> | null;
  keepalive: ReturnType<typeof setTimeout> | null;
  keepaliveMs: number;
  attempt: number;
  stopped: boolean;
  seen: Set<string>;
  error: string;
}

const bridges = new Map<string, Bridge>();

export interface EventsState {
  connected: boolean;
  channel: string;
  error: string;
}

function newBridge(channel: string): Bridge {
  return {
    channel,
    socket: null,
    retiring: null,
    timer: null,
    keepalive: null,
    keepaliveMs: 12_000,
    attempt: 0,
    stopped: false,
    seen: new Set(),
    error: '',
  };
}

function closeRetiring(bridge: Bridge): void {
  if (!bridge.retiring) return;
  const retiring = bridge.retiring;
  bridge.retiring = null;
  try {
    retiring.close();
  } catch {
    // Already closed.
  }
}

function stopBridge(bridge: Bridge): void {
  bridge.stopped = true;
  if (bridge.timer) clearTimeout(bridge.timer);
  if (bridge.keepalive) clearTimeout(bridge.keepalive);
  bridge.timer = null;
  bridge.keepalive = null;
  const sockets = [bridge.socket, bridge.retiring];
  bridge.socket = null;
  bridge.retiring = null;
  for (const socket of sockets) {
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
  }
}

function scheduleReconnect(dataDir: string, bridge: Bridge): void {
  if (bridge.stopped || bridge.timer) return;
  closeRetiring(bridge);
  const delay = Math.min(
    MAX_RECONNECT_MS,
    RECONNECT_MS * 2 ** Math.min(bridge.attempt, 4),
  );
  bridge.attempt += 1;
  bridge.timer = setTimeout(() => {
    bridge.timer = null;
    if (!bridge.stopped) open(dataDir, bridge, EVENTS_URL, false);
  }, delay);
  bridge.timer.unref?.();
}

async function subscribe(
  dataDir: string,
  bridge: Bridge,
  socket: WebSocket,
  sessionId: string,
): Promise<void> {
  let session;
  try {
    session = await twitchSession(dataDir);
  } catch (error) {
    bridge.error =
      error instanceof Error ? error.message : 'Twitch is not connected';
    if (bridge.socket === socket) socket.close();
    return;
  }

  const broadcasterId = session.auth.userId;
  if (!broadcasterId) {
    bridge.error = 'Twitch did not report a channel id';
    if (bridge.socket === socket) socket.close();
    return;
  }

  try {
    await Promise.all(
      subscriptionsFor(broadcasterId).map((request) =>
        helix(session, {
          method: 'POST',
          path: '/eventsub/subscriptions',
          body: {
            ...request,
            transport: { method: 'websocket', session_id: sessionId },
          },
        }),
      ),
    );
  } catch (error) {
    // Usually a missing permission; the backoff retries after a reconnect.
    bridge.error =
      error instanceof Error
        ? error.message
        : 'Twitch refused the event subscriptions';
    if (bridge.socket === socket) socket.close();
    return;
  }

  if (bridge.stopped || bridge.socket !== socket) return;
  bridge.attempt = 0;
  bridge.error = '';
}

async function handleNotification(
  dataDir: string,
  bridge: Bridge,
  message: EventSubMessage,
): Promise<void> {
  const id = String(message.metadata?.message_id ?? '');
  if (id) {
    if (bridge.seen.has(id)) return;
    bridge.seen.add(id);
    if (bridge.seen.size > MAX_SEEN) {
      const oldest = bridge.seen.values().next().value;
      if (oldest !== undefined) bridge.seen.delete(oldest);
    }
  }

  const payload = message.payload ?? {};
  const event = payload.event ?? {};
  const alert = alertFor(payload.subscription?.type, event);
  if (!alert) return;

  try {
    const settings = await readSettings(dataDir);
    await recordEvent(dataDir, settings.twitch, {
      kind: alert.kind,
      name: String(event.user_name ?? event.user_login ?? ''),
      amount: 0,
      message: String(event.message ?? ''),
      seconds: alert.seconds,
    });
  } catch (error) {
    console.warn(
      `${new Date().toISOString()} twitch event failed ${JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      })}`,
    );
  }
}

function open(
  dataDir: string,
  bridge: Bridge,
  url: string,
  reuse: boolean,
): void {
  if (bridge.stopped) return;
  if (bridge.keepalive) {
    clearTimeout(bridge.keepalive);
    bridge.keepalive = null;
  }
  bridge.keepaliveMs = 12_000;

  let socket: WebSocket;
  try {
    socket = new WebSocket(url);
  } catch {
    bridge.error = 'Could not open the Twitch event socket';
    scheduleReconnect(dataDir, bridge);
    return;
  }

  if (reuse) {
    if (bridge.socket) bridge.retiring = bridge.socket;
  } else {
    closeRetiring(bridge);
  }
  bridge.socket = socket;

  const active = (): boolean => bridge.socket === socket;

  /** Twitch sends keepalives; silence means the socket went away. */
  const arm = (): void => {
    if (!active()) return;
    if (bridge.keepalive) clearTimeout(bridge.keepalive);
    bridge.keepalive = setTimeout(() => {
      if (active()) socket.close();
    }, bridge.keepaliveMs + 5_000);
    bridge.keepalive.unref?.();
  };

  socket.onopen = () => {
    arm();
  };

  socket.onmessage = (event) => {
    if (!active() && bridge.retiring !== socket) return;
    arm();

    const raw = typeof event.data === 'string' ? event.data : '';
    let message: EventSubMessage;
    try {
      message = JSON.parse(raw) as EventSubMessage;
    } catch {
      return;
    }

    const type = message.metadata?.message_type ?? '';
    const payload = message.payload ?? {};

    if (type === 'session_keepalive') return;

    if (type === 'notification') {
      void handleNotification(dataDir, bridge, message);
      return;
    }

    // Control frames from a retiring socket are left to the new socket.
    if (!active()) return;

    if (type === 'session_welcome') {
      const session = payload.session;
      const sessionId = String(session?.id ?? '');
      const keepalive = Number(session?.keepalive_timeout_seconds ?? 10);
      bridge.keepaliveMs =
        (Number.isFinite(keepalive) && keepalive > 0 ? keepalive : 10) * 1000;
      arm();

      if (!sessionId) {
        socket.close();
        return;
      }

      if (reuse) {
        // The reconnect session inherits the old session's subscriptions.
        bridge.attempt = 0;
        bridge.error = '';
        closeRetiring(bridge);
        return;
      }
      void subscribe(dataDir, bridge, socket, sessionId);
      return;
    }

    if (type === 'session_reconnect') {
      const reconnectUrl = String(payload.session?.reconnect_url ?? '');
      if (!reconnectUrl) {
        socket.close();
        return;
      }
      open(dataDir, bridge, reconnectUrl, true);
      return;
    }

    if (type === 'revocation') {
      bridge.error = 'Twitch revoked an event subscription';
    }
  };

  socket.onerror = () => {
    // The close event always follows, and that is where reconnecting happens.
  };

  socket.onclose = () => {
    if (bridge.retiring === socket) bridge.retiring = null;
    if (!active()) return;
    bridge.socket = null;
    if (bridge.keepalive) {
      clearTimeout(bridge.keepalive);
      bridge.keepalive = null;
    }
    scheduleReconnect(dataDir, bridge);
  };
}

/**
 * Keep the EventSub socket connected for this channel.
 *
 * Safe to call on every poll: it reuses the live socket, starts one when the
 * channel is configured and Twitch is connected, and restarts it when the
 * channel changes.
 */
export async function startEvents(
  dataDir: string,
  channel: string,
): Promise<EventsState> {
  const name = channel.trim().toLowerCase();
  if (!name) {
    stopEvents(dataDir);
    return { connected: false, channel: '', error: '' };
  }

  let bridge = bridges.get(dataDir);
  if (bridge && bridge.channel !== name) {
    stopBridge(bridge);
    bridges.delete(dataDir);
    bridge = undefined;
  }
  if (!bridge) {
    bridge = newBridge(name);
    bridges.set(dataDir, bridge);
  }

  if (!bridge.socket && !bridge.timer) {
    await readTwitchAuth(dataDir);
    // A poll may have opened the socket while the file was read.
    if (bridges.get(dataDir) !== bridge || bridge.stopped) {
      return {
        connected: Boolean(bridge.socket),
        channel: bridge.channel,
        error: bridge.error,
      };
    }
    if (!bridge.socket && !bridge.timer) {
      open(dataDir, bridge, EVENTS_URL, false);
    }
  }

  return {
    connected: Boolean(bridge.socket),
    channel: bridge.channel,
    error: bridge.error,
  };
}

/** Close the EventSub socket, such as when the owner disconnects Twitch. */
export function stopEvents(dataDir: string): void {
  const bridge = bridges.get(dataDir);
  if (!bridge) return;
  stopBridge(bridge);
  bridges.delete(dataDir);
}
