/**
 * Admin authentication: Discord OAuth, sessions and cookie plumbing.
 *
 * The admin page is a single-owner console, so the whole model is deliberately
 * small: a Discord authorization proves who is asking, the returned id must
 * equal `ADMIN_DISCORD_ID`, and success mints an opaque random session id kept
 * in memory and handed to the browser as an HttpOnly cookie. Nothing about the
 * Discord token is stored; it is used once to read the profile and dropped.
 */
import { randomBytes } from 'node:crypto';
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

  create(user: T): string {
    const id = randomBytes(32).toString('hex');
    this.sessions.set(id, { user, expiresAt: Date.now() + SESSION_TTL_MS });
    return id;
  }

  get(id: string | undefined): T | null {
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(id);
      return null;
    }
    return session.user;
  }

  destroy(id: string | undefined): void {
    if (id) this.sessions.delete(id);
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
  // Modern browsers label the request; anything but our own page is rejected.
  const site = context.request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;

  const origin = context.request.headers.get('origin');
  if (!origin) return true;
  return origin === requestOrigin(context);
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

export async function fetchDiscordProfile(
  accessToken: string,
): Promise<DiscordProfile | null> {
  const response = await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;

  const user = (await response.json()) as {
    id?: string;
    username?: string;
    global_name?: string | null;
    avatar?: string | null;
  };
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
