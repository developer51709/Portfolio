/**
 * Admin authentication: Discord OAuth, sessions and cookie plumbing.
 *
 * The admin page is a single-owner console, so the whole model is deliberately
 * small: a Discord authorization proves who is asking, the returned id must
 * equal `ADMIN_DISCORD_ID`, and success mints an opaque random session id kept
 * in the `sessions` collection in MongoDB and handed to the browser as an
 * HttpOnly cookie. Sessions survive restarts, so a deploy does not sign the
 * owner out. Nothing about the Discord token is stored; it is used once to read
 * the profile and dropped.
 */
import { randomBytes } from 'node:crypto';
import type { RouteContext } from './http/response.ts';
import { SESSIONS_COLLECTION, getDb, type StoredSession } from './mongo.ts';

export const SESSION_COOKIE = 'nyxen_admin';
export const STATE_COOKIE = 'nyxen_oauth_state';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;

export interface AdminUser {
  id: string;
  username: string;
  avatar: string | null;
}

interface Session<T> {
  user: T;
  expiresAt: number;
}

export class Sessions<T extends { id: string } = AdminUser> {
  private readonly memory = new Map<string, Session<T>>();
  /** MongoDB scope (for example `admin`); null keeps sessions in memory only. */
  private readonly scope: string | null;

  constructor(scope?: string) {
    this.scope = scope?.trim() || null;
  }

  private async collection() {
    const db = await getDb();
    return db.collection<StoredSession<T>>(SESSIONS_COLLECTION);
  }

  async create(user: T): Promise<string> {
    const id = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    if (!this.scope) {
      this.memory.set(id, { user, expiresAt });
      return id;
    }
    const collection = await this.collection();
    await collection.insertOne({
      _id: `${this.scope}:${id}`,
      scope: this.scope,
      sessionId: id,
      user,
      expiresAt: new Date(expiresAt),
    });
    return id;
  }

  async get(id: string | undefined): Promise<T | null> {
    if (!id) return null;
    if (!this.scope) {
      const session = this.memory.get(id);
      if (!session) return null;
      if (session.expiresAt <= Date.now()) {
        this.memory.delete(id);
        return null;
      }
      return session.user;
    }
    const collection = await this.collection();
    const key = `${this.scope}:${id}`;
    const session = await collection.findOne({ _id: key });
    if (!session) return null;
    const expiresAt =
      session.expiresAt instanceof Date
        ? session.expiresAt.getTime()
        : Number(session.expiresAt);
    if (
      !session.user ||
      typeof session.user.id !== 'string' ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    ) {
      await collection.deleteOne({ _id: key });
      return null;
    }
    return session.user;
  }

  async destroy(id: string | undefined): Promise<void> {
    if (!id) return;
    if (!this.scope) {
      this.memory.delete(id);
      return;
    }
    const collection = await this.collection();
    await collection.deleteOne({ _id: `${this.scope}:${id}` });
  }
}

/** One-time OAuth `state` values, so a callback cannot be replayed. */
export class OAuthStates {
  private readonly states = new Map<string, { expiresAt: number }>();

  create(): string {
    const state = randomBytes(24).toString('hex');
    this.states.set(state, { expiresAt: Date.now() + STATE_TTL_MS });
    return state;
  }

  consume(state: string | undefined): boolean {
    if (!state) return false;
    const entry = this.states.get(state);
    this.states.delete(state);
    return Boolean(entry && entry.expiresAt > Date.now());
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    cookies[part.slice(0, index).trim()] = decodeURIComponent(
      part.slice(index + 1).trim(),
    );
  }
  return cookies;
}

export function buildCookie(
  name: string,
  value: string,
  options: { maxAgeSeconds: number; secure: boolean },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${options.maxAgeSeconds}`,
  ];
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

/** The origin the browser used, honouring the tunnel's forwarding headers. */
export function requestOrigin(context: RouteContext): string {
  const headers = context.request.headers;
  const forwardedProto = headers.get('x-forwarded-proto');
  const proto = forwardedProto?.split(',')[0]?.trim() || 'http';
  const forwardedHost = headers.get('x-forwarded-host');
  const host = forwardedHost || headers.get('host') || 'localhost';
  return `${proto}://${host}`;
}

export function isSecureRequest(context: RouteContext): boolean {
  return requestOrigin(context).startsWith('https://');
}

/** Mutations must come from the site itself, not from a page somewhere else. */
export function isSameOrigin(context: RouteContext): boolean {
  // Modern browsers label the request. A same-origin label is authoritative
  // even when a reverse proxy rewrites Host; any other label is rejected.
  const site = context.request.headers.get('sec-fetch-site');
  if (site === 'same-origin' || site === 'none') return true;
  if (site) return false;

  const origin = context.request.headers.get('origin');
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expected = new URL(requestOrigin(context)).host.toLowerCase();
    if (originHost === expected) return true;
    // A proxy can rewrite the forwarded host while keeping Host intact; a
    // same-origin page still matches the Host header.
    const host = context.request.headers.get('host')?.split(',')[0]?.trim();
    return Boolean(host && host.toLowerCase() === originHost);
  } catch {
    return false;
  }
}

export interface DiscordConfig {
  clientId: string;
  clientSecret: string;
  adminId: string;
  redirectUri: string;
}

/** `null` when Discord login has not been configured on this deployment. */
export function discordConfig(
  origin: string,
  callbackPath = '/api/admin/callback',
): DiscordConfig | null {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    adminId: process.env.ADMIN_DISCORD_ID ?? '',
    redirectUri: `${origin}${callbackPath}`,
  };
}

/** Discord web clients with their own login sessions, for multi-account testing. */
export type DiscordLoginClient = 'stable' | 'canary' | 'ptb';

export function parseDiscordLoginClient(
  value: string | null | undefined,
): DiscordLoginClient {
  return value === 'canary' || value === 'ptb' ? value : 'stable';
}

export function discordAuthorizeUrl(
  config: DiscordConfig,
  state: string,
  /** `none` skips the consent screen; visitors need it the first time. */
  prompt?: 'none' | 'consent',
  /** Which Discord web client handles the sign-in; each has its own session. */
  client: DiscordLoginClient = 'stable',
): string {
  const host =
    client === 'canary'
      ? 'canary.discord.com'
      : client === 'ptb'
        ? 'ptb.discord.com'
        : 'discord.com';
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    scope: 'identify',
    redirect_uri: config.redirectUri,
    state,
  });
  if (prompt) params.set('prompt', prompt);
  return `https://${host}/oauth2/authorize?${params.toString()}`;
}

export async function exchangeDiscordCode(
  config: DiscordConfig,
  code: string,
): Promise<string | null> {
  const response = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
    }).toString(),
  });
  if (!response.ok) {
    console.error(
      `Discord token exchange failed (${response.status}):`,
      (await response.text()).slice(0, 200),
    );
    return null;
  }
  const body = (await response.json()) as { access_token?: string };
  return body.access_token ?? null;
}

/** The account behind an access token: both the handle and the display name. */
export interface DiscordProfile {
  id: string;
  /** The Discord handle, without the `@`. */
  username: string;
  /** The name Discord shows, which may differ from the handle. */
  displayName: string;
  avatar: string | null;
}

interface DiscordUserPayload {
  id?: string;
  username?: string;
  global_name?: string | null;
  avatar?: string | null;
}

function profileFromDiscordUser(
  user: DiscordUserPayload,
): DiscordProfile | null {
  if (!user.id || !user.username) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.global_name || user.username,
    avatar: user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
      : null,
  };
}

export async function fetchDiscordProfile(
  accessToken: string,
): Promise<DiscordProfile | null> {
  const response = await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  return profileFromDiscordUser((await response.json()) as DiscordUserPayload);
}

/** True when the bot token used to look up reviewers is configured. */
export function hasDiscordBotToken(): boolean {
  return Boolean(process.env.DISCORD_BOT_TOKEN?.trim());
}

/**
 * Read any Discord user by id with the bot token, so stored reviews pick up a
 * new display name, handle or picture without the visitor signing in again.
 * Failures return null and leave the stored profile in place.
 */
export async function fetchDiscordProfileById(
  userId: string,
): Promise<DiscordProfile | null> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) return null;
  try {
    const response = await fetch(
      `https://discord.com/api/v10/users/${encodeURIComponent(userId)}`,
      {
        headers: { Authorization: `Bot ${token}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      if (response.status !== 404) {
        console.error(
          `Discord user lookup failed for ${userId} (${response.status})`,
        );
      }
      return null;
    }
    const profile = profileFromDiscordUser(
      (await response.json()) as DiscordUserPayload,
    );
    return profile?.id === userId ? profile : null;
  } catch (error) {
    console.error(
      `Discord user lookup failed for ${userId}:`,
      (error as Error).message,
    );
    return null;
  }
}

export async function fetchDiscordUser(
  accessToken: string,
): Promise<AdminUser | null> {
  const profile = await fetchDiscordProfile(accessToken);
  if (!profile) return null;
  return {
    id: profile.id,
    username: profile.displayName,
    avatar: profile.avatar,
  };
}
