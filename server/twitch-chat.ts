/**
 * The stream chat, read from Twitch IRC and held in memory for the studio.
 *
 * Twitch chat is an IRC connection, not a REST feed, and the token that opens
 * it must stay on the server. So one bridge per data directory connects with
 * the owner's token, joins the channel, keeps the last messages, and lets the
 * studio poll for what is new. Sending a message goes back over the same
 * socket, which is also how moderation actions look right at once.
 *
 * The socket reconnects on its own: Twitch drops the connection when the access
 * token expires, and `usableTwitchAuth` refreshes it before each attempt.
 */
import { twitchSession } from './twitch-api.ts';

const IRC_URL = 'wss://irc-ws.chat.twitch.tv:443';
const MAX_MESSAGES = 150;
const RECONNECT_MS = 5_000;
/** How long a sent message waits for Twitch's USERSTATE reply. */
const PENDING_TTL_MS = 30_000;

export interface ChatMessage {
  /** Increases with every message, so the studio asks only for new ones. */
  seq: number;
  id: string;
  user: string;
  name: string;
  text: string;
  color: string;
  at: string;
  mod: boolean;
  sub: boolean;
  broadcaster: boolean;
}

interface PendingSend {
  text: string;
  user: string;
  name: string;
  at: number;
}

interface Bridge {
  channel: string;
  socket: WebSocket | null;
  connected: boolean;
  error: string;
  identity: { user: string; name: string } | null;
  pendingSends: PendingSend[];
  messages: ChatMessage[];
  seq: number;
  timer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
}

const bridges = new Map<string, Bridge>();

/** IRC escapes values with a backslash; undo the ones that matter. */
const unescape = (value: string): string =>
  value.replace(/\\([s:r\\n])/g, (_match, code: string) => {
    switch (code) {
      case 's':
        return ' ';
      case ':':
        return ';';
      case 'r':
        return '\r';
      case 'n':
        return '\n';
      default:
        return '\\';
    }
  });

function parseTags(line: string): Record<string, string> {
  if (!line.startsWith('@')) return {};
  const tags: Record<string, string> = {};
  const end = line.indexOf(' ');
  if (end < 0) return tags;
  for (const pair of line.slice(1, end).split(';')) {
    const index = pair.indexOf('=');
    if (index < 0) continue;
    tags[pair.slice(0, index)] = unescape(pair.slice(index + 1));
  }
  return tags;
}

function bridgeFor(dataDir: string, channel: string): Bridge {
  const existing = bridges.get(dataDir);
  if (existing && existing.channel === channel) return existing;

  if (existing) {
    existing.stopped = true;
    if (existing.timer) clearTimeout(existing.timer);
    existing.socket?.close();
  }

  const bridge: Bridge = {
    channel,
    socket: null,
    connected: false,
    error: '',
    identity: null,
    pendingSends: [],
    messages: [],
    seq: 0,
    timer: null,
    stopped: false,
  };
  bridges.set(dataDir, bridge);
  return bridge;
}

/** PRIVMSG puts the sender's login in the IRC prefix, not in the tags. */
function loginFromLine(line: string): string {
  const prefix = line.split(' ').find((part) => part.startsWith(':'));
  return prefix?.slice(1).split('!')[0] ?? '';
}

function push(
  bridge: Bridge,
  tags: Record<string, string>,
  text: string,
  login: string,
): void {
  const user = login || tags['login'] || '';
  if (!user) return;
  const message: ChatMessage = {
    seq: (bridge.seq += 1),
    id: tags['id'] || `irc-${bridge.seq}`,
    user,
    name: tags['display-name'] || user,
    text,
    color: tags['color'] || '',
    at: new Date().toISOString(),
    mod: tags['mod'] === '1',
    sub: tags['subscriber'] === '1',
    broadcaster: (tags['badges'] ?? '').includes('broadcaster'),
  };
  bridge.messages.push(message);
  if (bridge.messages.length > MAX_MESSAGES) {
    bridge.messages.splice(0, bridge.messages.length - MAX_MESSAGES);
  }
}

async function connect(dataDir: string, bridge: Bridge): Promise<void> {
  if (bridge.stopped) return;
  bridge.pendingSends = [];

  let session;
  try {
    session = await twitchSession(dataDir);
  } catch (error) {
    bridge.error = error instanceof Error ? error.message : 'Twitch is offline';
    return scheduleReconnect(dataDir, bridge);
  }
  if (bridge.stopped) return;

  const { auth } = session;
  bridge.identity = {
    user: auth.login,
    name: auth.displayName || auth.login,
  };
  const socket = new WebSocket(IRC_URL);
  bridge.socket = socket;

  socket.onopen = () => {
    socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
    socket.send(`PASS oauth:${auth.accessToken}`);
    socket.send(`NICK ${auth.login}`);
    socket.send(`JOIN #${bridge.channel}`);
    bridge.connected = true;
    bridge.error = '';
  };

  socket.onmessage = (event) => {
    const payload = typeof event.data === 'string' ? event.data : '';
    for (const line of payload.split('\r\n')) {
      if (!line) continue;
      if (line.startsWith('PING')) {
        socket.send('PONG :tmi.twitch.tv');
        continue;
      }
      if (line.includes('PRIVMSG')) {
        const tags = parseTags(line);
        const index = line.indexOf('PRIVMSG');
        const bodyIndex = line.indexOf(' :', index);
        if (bodyIndex >= 0) {
          push(bridge, tags, line.slice(bodyIndex + 2), loginFromLine(line));
        }
        continue;
      }
      // Twitch answers a sent PRIVMSG with USERSTATE, whose `id` tag is the
      // real message id. Keep the text pending until that reply arrives so
      // moderation can delete the message too.
      if (line.includes(' USERSTATE ')) {
        const tags = parseTags(line);
        const id = (tags['id'] ?? '').trim();
        const pending = id ? bridge.pendingSends.shift() : null;
        if (pending && Date.now() - pending.at <= PENDING_TTL_MS) {
          const broadcaster = pending.user.toLowerCase() === bridge.channel;
          push(
            bridge,
            {
              ...tags,
              id,
              'display-name': tags['display-name'] || pending.name,
              badges: tags['badges'] || (broadcaster ? 'broadcaster/1' : ''),
              mod: tags['mod'] || (broadcaster ? '1' : '0'),
              subscriber: tags['subscriber'] || '0',
            },
            pending.text,
            pending.user,
          );
        }
        continue;
      }
      if (line.startsWith('@msg-id=login_authentication_failed')) {
        bridge.error =
          'Twitch refused the chat login. Reconnect Twitch in the studio.';
      }
    }
  };

  socket.onerror = () => {
    bridge.error = 'Chat is unavailable. Twitch may be offline.';
  };

  socket.onclose = () => {
    bridge.connected = false;
    bridge.socket = null;
    scheduleReconnect(dataDir, bridge);
  };
}

function scheduleReconnect(dataDir: string, bridge: Bridge): void {
  if (bridge.stopped || bridge.timer) return;
  bridge.timer = setTimeout(() => {
    bridge.timer = null;
    void connect(dataDir, bridge);
  }, RECONNECT_MS);
  bridge.timer.unref?.();
}

/** Connect the chat for this channel, or keep the live bridge it already has. */
export async function startChat(
  dataDir: string,
  channel: string,
): Promise<{ connected: boolean; channel: string; error: string }> {
  const bridge = bridgeFor(dataDir, channel.toLowerCase());
  if (!bridge.socket) void connect(dataDir, bridge);
  return {
    connected: bridge.connected,
    channel: bridge.channel,
    error: bridge.error,
  };
}

/** Messages newer than `after`, oldest first. */
export function chatMessages(dataDir: string, after: number): ChatMessage[] {
  const bridge = bridges.get(dataDir);
  if (!bridge) return [];
  return bridge.messages.filter((message) => message.seq > after);
}

/** Say something in the channel; false when the socket is not open. */
export function sendChatMessage(dataDir: string, text: string): boolean {
  const bridge = bridges.get(dataDir);
  if (!bridge?.connected || !bridge.socket) return false;

  // Twitch does not send our own message back as a PRIVMSG on this
  // connection. It answers with USERSTATE, which carries the real message id;
  // hold the text here until that reply so the message can be deleted.
  const identity = bridge.identity;
  const now = Date.now();
  const pending: PendingSend | null = identity
    ? { text, user: identity.user, name: identity.name, at: now }
    : null;
  if (pending) {
    bridge.pendingSends = bridge.pendingSends.filter(
      (item) => now - item.at <= PENDING_TTL_MS,
    );
    bridge.pendingSends.push(pending);
  }

  try {
    bridge.socket.send(`PRIVMSG #${bridge.channel} :${text}`);
  } catch {
    if (pending) {
      bridge.pendingSends = bridge.pendingSends.filter(
        (item) => item !== pending,
      );
    }
    return false;
  }
  return true;
}

/** Drop one message from the local list once Twitch accepted the delete. */
export function dropChatMessage(dataDir: string, id: string): void {
  const bridge = bridges.get(dataDir);
  if (!bridge) return;
  bridge.messages = bridge.messages.filter((message) => message.id !== id);
}

/** Clear the local list after the owner clears chat on Twitch. */
export function clearChatMessages(dataDir: string): void {
  const bridge = bridges.get(dataDir);
  if (bridge) bridge.messages = [];
}
