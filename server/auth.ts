/**
 * Admin authentication: Discord OAuth, sessions and cookie plumbing.
 *
 * The admin page is a single-owner console, so the whole model is deliberately
 * small: a Discord authorization proves who is asking, the returned id must
 * equal `ADMIN_DISCORD_ID`, and success mints an opaque random session id kept
 * in a small JSON file on the data disk and handed to the browser as an
 * HttpOnly cookie. The file survives restarts, so a deploy does not sign the
 * owner out. Nothing about the Discord token is stored; it is used once to read
 * the profile and dropped.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RouteContext } from './http/response.ts';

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
  private readonly sessions = new Map<string, Session<T>>();
  /** The JSON file that keeps the sessions across restarts, when given. */
  private readonly file: string | null;

  constructor(file?: string) {
    this.file = file ?? null;
    this.load();
  }

  create(user: T): string {
    const id = randomBytes(32).toString('hex');
    this.sessions.set(id, { user, expiresAt: Date.now() + SESSION_TTL_MS });
    this.save();
    return id;
  }

  get(id: string | undefined): T | null {
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(id);
      this.save();
      return null;
    }
    return session.user;
  }

  destroy(id: string | undefined): void {
    if (id) this.sessions.delete(id);
    this.save();
  }

  /** Read the file once at startup; expired entries are dropped. */
  private load(): void {
    if (!this.file) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as {
        sessions?: Record<string, Partial<Session<T>>>;
      };
      let dropped = false;
      for (const [id, entry] of Object.entries(parsed.sessions ?? {})) {
        const user = entry?.user;
        const expiresAt = Number(entry?.expiresAt);
        if (
          !user ||
          typeof user.id !== 'string' ||
          !Number.isFinite(expiresAt) ||
          expiresAt <= Date.now()
        ) {
          dropped = true;
          continue;
        }
        this.sessions.set(id, { user, expiresAt });
      }
      // Remove expired rows from the file so it does not grow without limit.
      if (dropped) this.save();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.error(
          `Could not read ${this.file}, starting with no sessions:`,
          (error as Error).message,
        );
      }
    }
  }

  /**
   * Write every session to the file. Sessions change only on login and logout,
   * so a plain synchronous write with a rename is enough here.
   */
  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${process.pid}.tmp`;
      const body = JSON.stringify(
        { sessions: Object.fromEntries(this.sessions) },
        null,
        2,
      );
      writeFileSync(temporary, `${body}\n`, { mode: 0o600 });
      renameSync(temporary, this.file);
    } catch (error) {
      console.error(`Could not save ${this.file}:`, (error as Error).message);
    }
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

export function discordAuthorizeUrl(
  config: DiscordConfig,
  state: string,
  /** `none` skips the consent screen; visitors need it the first time. */
  prompt?: 'none' | 'consent',
): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    scope: 'identify',
    redirect_uri: config.redirectUri,
    state,
  });
  if (prompt) params.set('prompt', prompt);
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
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
