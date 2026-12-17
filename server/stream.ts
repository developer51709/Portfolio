/**
 * The browser studio's state: live or not, which scene the overlay shows, the
 * Twitch stream key, and the people invited to help run the stream.
 *
 * Two clocks decide what an overlay draws: `scene` (starting, live or break)
 * and `live` (a publisher is connected). Both live on the VM's disk, so every
 * device — the studio on a laptop, the overlay in OBS, a producer's phone —
 * reads the same snapshot.
 *
 * Invites are the only way in for anyone but the owner. A link carries 32
 * random bytes, which are stored only as a SHA-256 hash, work once, expire, and
 * are revoked by deleting the row. A redeemed link mints a session cookie that
 * grants this studio and nothing else.
 */
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { JsonStore } from './store.ts';

/** The collaborator session cookie, set only after a link is redeemed. */
export const STREAM_COOKIE = 'nyxen_stream';
/** Holds the OAuth state between the sign-in redirect and its callback. */
export const STREAM_STATE_COOKIE = 'nyxen_stream_state';

/** What the scene overlay can draw. */
export const SCENES = ['starting', 'live', 'brb'] as const;
export type StreamScene = (typeof SCENES)[number];

/**
 * The overlays the studio can turn on and off, one by one. The starting soon
 * and break screens are not here: they follow the stream scene alone.
 */
export const OVERLAY_IDS = ['alerts', 'goal', 'subathon', 'chat'] as const;
export type OverlayId = (typeof OVERLAY_IDS)[number];

/** Every overlay starts on, so a fresh install shows the whole set. */
const defaultOverlays = (): Record<OverlayId, boolean> => ({
  alerts: true,
  goal: true,
  subathon: true,
  chat: true,
});

/** What a signed-in visitor may do. */
export const STREAM_ROLES = ['owner', 'producer', 'overlay'] as const;
export type StreamRole = (typeof STREAM_ROLES)[number];

/** The two roles a link can grant; the owner is never invited. */
export const INVITE_ROLES = ['producer', 'overlay'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_INVITES = 25;
const MAX_SESSIONS = 50;
/** Unused and revoked rows are dropped after this long. */
const KEEP_INVITES_MS = 30 * 24 * 60 * 60 * 1000;

/** One invite link, as the owner's studio lists it. Never carries the token. */
export interface StreamInvite {
  id: string;
  role: InviteRole;
  /** Who it was made for; shown to the owner only. */
  label: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  /** The name the link's visitor signed in with, when it has been used. */
  usedBy: string;
}

/** What a session cookie grants. */
export interface StreamSession {
  role: StreamRole;
  name: string;
  /** The invite that minted it; null for the owner. */
  inviteId: string | null;
  expiresAt: string;
}

/** The public half: what the studio header and the scene overlay read. */
export interface StreamState {
  live: boolean;
  scene: StreamScene;
  startedAt: string | null;
  /** Which overlays draw. A missing key means on. */
  overlays: Record<OverlayId, boolean>;
}

interface StoredSession extends StreamSession {
  tokenHash: string;
}

interface StreamData {
  live: boolean;
  scene: StreamScene;
  startedAt: string | null;
  overlays: Record<OverlayId, boolean>;
  /** The Twitch stream key. A server secret; never sent to a browser. */
  key: string;
  invites: Array<StreamInvite & { tokenHash: string }>;
  sessions: StoredSession[];
}

const defaults = (): StreamData => ({
  live: false,
  scene: 'starting',
  startedAt: null,
  overlays: defaultOverlays(),
  key: '',
  invites: [],
  sessions: [],
});

const stores = new Map<string, JsonStore<StreamData>>();

function storeFor(dataDir: string): JsonStore<StreamData> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore<StreamData>(
      path.join(dataDir, 'stream.json'),
      defaults(),
    );
    stores.set(dataDir, store);
  }
  return store;
}

const hash = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const isLive = (value: string): boolean =>
  new Date(value).getTime() > Date.now();

const publicState = (data: StreamData): StreamState => ({
  live: data.live,
  scene: data.scene,
  startedAt: data.startedAt,
  // Only the switchable overlays are sent. A file written before the switches
  // existed has no keys; those stay on, and old cover-screen keys are dropped.
  overlays: {
    alerts: data.overlays?.alerts !== false,
    goal: data.overlays?.goal !== false,
    subathon: data.overlays?.subathon !== false,
    chat: data.overlays?.chat !== false,
  },
});

/** Drop expired sessions and old invites, so the file cannot grow forever. */
function prune(data: StreamData): StreamData {
  const now = Date.now();
  return {
    ...data,
    invites: data.invites
      .filter((invite) => {
        const spent = Boolean(invite.usedAt) || !isLive(invite.expiresAt);
        if (!spent) return true;
        return now - new Date(invite.createdAt).getTime() < KEEP_INVITES_MS;
      })
      .slice(-MAX_INVITES),
    sessions: data.sessions.filter((session) => isLive(session.expiresAt)),
  };
}

export async function readStreamState(dataDir: string): Promise<StreamState> {
  return publicState(await storeFor(dataDir).read());
}

/** Switch the scene every overlay draws. */
export async function setStreamScene(
  dataDir: string,
  scene: StreamScene,
): Promise<StreamState> {
  const data = await storeFor(dataDir).update((current) => ({
    ...current,
    scene,
  }));
  return publicState(data);
}

/** Turn one overlay on or off; every device sees it on its next poll. */
export async function setStreamOverlay(
  dataDir: string,
  id: OverlayId,
  enabled: boolean,
): Promise<StreamState> {
  const data = await storeFor(dataDir).update((current) => ({
    ...current,
    overlays: { ...defaultOverlays(), ...current.overlays, [id]: enabled },
  }));
  return publicState(data);
}

/**
 * Record that a publisher connected or stopped. Going live starts the clock,
 * and stopping keeps the scene as it is: the owner chooses the break screen.
 */
export async function setStreamLive(
  dataDir: string,
  live: boolean,
): Promise<StreamState> {
  const data = await storeFor(dataDir).update((current) => ({
    ...current,
    live,
    startedAt: live
      ? current.live
        ? current.startedAt
        : new Date().toISOString()
      : null,
  }));
  return publicState(data);
}

export async function readStreamKey(dataDir: string): Promise<string> {
  return (await storeFor(dataDir).read()).key;
}

export async function saveStreamKey(
  dataDir: string,
  key: string,
): Promise<void> {
  await storeFor(dataDir).update((current) => ({
    ...current,
    key: key.trim(),
  }));
}

/** `••••abcd`: enough for the owner to tell two keys apart, not to use one. */
export const keyHint = (key: string): string =>
  key ? `•••• ${key.slice(-4)}` : '';

export interface CreatedInvite {
  invite: StreamInvite;
  /** The only time the raw token exists outside the visitor's link. */
  token: string;
}

/** Make a single-use link for one collaborator. */
export async function createInvite(
  dataDir: string,
  input: { role: InviteRole; label: string; hours: number },
): Promise<CreatedInvite> {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const invite = {
    id: randomBytes(6).toString('hex'),
    role: input.role,
    label: input.label.slice(0, 40),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + input.hours * 60 * 60 * 1000).toISOString(),
    usedAt: null,
    usedBy: '',
    tokenHash: hash(token),
  };

  await storeFor(dataDir).update((current) => {
    const next = prune(current);
    return { ...next, invites: [...next.invites, invite] };
  });

  return {
    invite: {
      id: invite.id,
      role: invite.role,
      label: invite.label,
      createdAt: invite.createdAt,
      expiresAt: invite.expiresAt,
      usedAt: invite.usedAt,
      usedBy: invite.usedBy,
    },
    token,
  };
}

export async function listInvites(dataDir: string): Promise<StreamInvite[]> {
  const data = prune(await storeFor(dataDir).read());
  return data.invites
    .slice()
    .reverse()
    .map((invite) => ({
      id: invite.id,
      role: invite.role,
      label: invite.label,
      createdAt: invite.createdAt,
      expiresAt: invite.expiresAt,
      usedAt: invite.usedAt,
      usedBy: invite.usedBy,
    }));
}

export async function revokeInvite(dataDir: string, id: string): Promise<void> {
  await storeFor(dataDir).update((current) => ({
    ...current,
    invites: current.invites.filter((invite) => invite.id !== id),
    // The link is gone, so its session must end too: revoking is a real stop,
    // not just a tidy list.
    sessions: current.sessions.filter((session) => session.inviteId !== id),
  }));
}

/** Read a link without using it, so the page can explain it before the click. */
export async function peekInvite(
  dataDir: string,
  token: string,
): Promise<{ role: InviteRole; label: string; expiresAt: string } | null> {
  const data = await storeFor(dataDir).read();
  const invite = data.invites.find((entry) => entry.tokenHash === hash(token));
  if (!invite || invite.usedAt || !isLive(invite.expiresAt)) return null;
  return {
    role: invite.role,
    label: invite.label,
    expiresAt: invite.expiresAt,
  };
}

/** Use a link once, then hold the session it hands back. */
export async function redeemInvite(
  dataDir: string,
  token: string,
  name: string,
): Promise<{ token: string; session: StreamSession } | null> {
  const tokenHash = hash(token);
  const minted = randomBytes(32).toString('base64url');
  let session: StreamSession | null = null;

  await storeFor(dataDir).update((current) => {
    const now = Date.now();
    const target = current.invites.find(
      (invite) => invite.tokenHash === tokenHash,
    );
    if (!target || target.usedAt) return current;
    if (new Date(target.expiresAt).getTime() <= now) return current;

    const next: StreamSession = {
      role: target.role,
      name: name.slice(0, 40) || target.label || 'Guest',
      inviteId: target.id,
      expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    };
    session = next;

    return prune({
      ...current,
      invites: current.invites.map((invite) =>
        invite.id === target.id
          ? {
              ...invite,
              usedAt: new Date(now).toISOString(),
              usedBy: next.name,
            }
          : invite,
      ),
      sessions: [
        ...current.sessions,
        { ...next, tokenHash: hash(minted) },
      ].slice(-MAX_SESSIONS),
    });
  });

  if (!session) return null;
  return { token: minted, session };
}

/** The owner's own studio session, minted after a Discord sign-in. */
export async function createOwnerSession(
  dataDir: string,
  name: string,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const owner: StoredSession = {
    tokenHash: hash(token),
    role: 'owner',
    name,
    inviteId: null,
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
  };
  await storeFor(dataDir).update((current) =>
    prune({
      ...current,
      sessions: [...current.sessions, owner].slice(-MAX_SESSIONS),
    }),
  );
  return token;
}

export async function readStreamSession(
  dataDir: string,
  token: string | undefined,
): Promise<StreamSession | null> {
  if (!token) return null;
  const data = await storeFor(dataDir).read();
  const session = data.sessions.find(
    (entry) => entry.tokenHash === hash(token),
  );
  if (!session || !isLive(session.expiresAt)) return null;
  return {
    role: session.role,
    name: session.name,
    inviteId: session.inviteId,
    expiresAt: session.expiresAt,
  };
}

export async function destroyStreamSession(
  dataDir: string,
  token: string | undefined,
): Promise<void> {
  if (!token) return;
  const tokenHash = hash(token);
  await storeFor(dataDir).update((current) => ({
    ...current,
    sessions: current.sessions.filter(
      (session) => session.tokenHash !== tokenHash,
    ),
  }));
}
