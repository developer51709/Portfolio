/**
 * The stream studio's API: sign-in, the scene, the browser broadcast and the
 * invite links.
 *
 * Two kinds of caller reach these routes. The owner arrives through Discord and
 * lands on an owner session; a collaborator arrives through a single-use link
 * and gets a session for one role. Both are cookies that only this studio
 * accepts — the admin console keeps its own session, and the stream key stays
 * on the server.
 *
 * The broadcast itself runs on the server: the studio starts it here, and a
 * headless browser on the VM holds the Twitch WHIP connection so the stream
 * survives a page reload or a closed tab. `POST /api/stream/broadcast` starts
 * and stops it, `/api/stream/broadcast/signal` carries the WebRTC offer and
 * answer between the studio tab and that page, and `POST /api/stream/whip`
 * forwards the page's SDP offer to Twitch with the saved stream key, which
 * never leaves the server.
 */
import type { BroadcastManager } from '../broadcast.ts';
import {
  buildCookie,
  discordAuthorizeUrl,
  discordConfig,
  exchangeDiscordCode,
  fetchDiscordUser,
  isSameOrigin,
  isSecureRequest,
  OAuthStates,
  parseCookies,
  parseDiscordLoginClient,
  requestOrigin,
  type AdminUser,
} from '../auth.ts';
import type { Config } from '../config.ts';
import { rateLimiter } from '../http/rate-limit.ts';
import {
  HttpError,
  json,
  redirect,
  type RouteContext,
} from '../http/response.ts';
import { readSettings, updateSettings } from '../settings.ts';
import { helix, twitchSession, userIdForLogin } from '../twitch-api.ts';
import {
  chatMessages,
  clearChatMessages,
  dropChatMessage,
  sendChatMessage,
  startChat,
} from '../twitch-chat.ts';
import { startEvents } from '../twitch-events.ts';
import {
  createInvite as mintInvite,
  createOwnerSession,
  destroyStreamSession,
  INVITE_ROLES,
  keyHint,
  listInvites as readInvites,
  OVERLAY_IDS,
  peekInvite,
  readStreamKey,
  readStreamSession,
  readStreamState,
  redeemInvite as claimInvite,
  revokeInvite as removeInvite,
  saveStreamKey,
  SCENES,
  setStreamLive,
  setStreamOverlay,
  setStreamScene,
  STREAM_COOKIE,
  STREAM_STATE_COOKIE,
  type InviteRole,
  type OverlayId,
  type StreamRole,
  type StreamScene,
} from '../stream.ts';
import {
  readTwitchState,
  recordEvent,
  TWITCH_EVENT_KINDS,
  type TwitchEventKind,
} from '../twitch.ts';

/** Twitch's WebRTC ingest. Override with TWITCH_WHIP_URL for another relay. */
const WHIP_URL = 'https://g.webrtc.live-video.net:4443/v2/offer';

const SESSION_SECONDS = 12 * 60 * 60;

const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

/** Roles that may start and stop the broadcast. */
const canBroadcast = (role: StreamRole): boolean =>
  role === 'owner' || role === 'producer';

export interface StreamRoutes {
  session(context: RouteContext): Promise<Response>;
  state(context: RouteContext): Promise<Response>;
  login(context: RouteContext): Promise<Response>;
  callback(context: RouteContext): Promise<Response>;
  logout(context: RouteContext): Promise<Response>;
  getKey(context: RouteContext): Promise<Response>;
  putKey(context: RouteContext): Promise<Response>;
  deleteKey(context: RouteContext): Promise<Response>;
  setScene(context: RouteContext): Promise<Response>;
  setOverlay(context: RouteContext): Promise<Response>;
  saveOverlaySettings(context: RouteContext): Promise<Response>;
  setLive(context: RouteContext): Promise<Response>;
  whipPublish(context: RouteContext): Promise<Response>;
  whipStop(context: RouteContext): Promise<Response>;
  broadcastStatus(context: RouteContext): Promise<Response>;
  broadcastControl(context: RouteContext): Promise<Response>;
  broadcastReport(context: RouteContext): Promise<Response>;
  broadcastSignalPost(context: RouteContext): Promise<Response>;
  broadcastSignalGet(context: RouteContext): Promise<Response>;
  listInvites(context: RouteContext): Promise<Response>;
  createInvite(context: RouteContext): Promise<Response>;
  revokeInvite(context: RouteContext): Promise<Response>;
  invitePreview(context: RouteContext): Promise<Response>;
  redeemInvite(context: RouteContext): Promise<Response>;
  alert(context: RouteContext): Promise<Response>;
  chat(context: RouteContext): Promise<Response>;
  sendChat(context: RouteContext): Promise<Response>;
  moderate(context: RouteContext): Promise<Response>;
}

/**
 * `ownerOf` reads the admin console's session. On the main domain the studio
 * reuses it, so the owner is not asked to sign in twice; on the stream
 * subdomain the cookie belongs to another host, and the Discord sign-in below
 * mints a studio session instead.
 */
export function createStreamRoutes(
  config: Config,
  ownerOf: (context: RouteContext) => Promise<AdminUser | null>,
  broadcast: BroadcastManager,
): StreamRoutes {
  const states = new OAuthStates();
  const loginLimited = rateLimiter(10, 60_000);
  const redeemLimited = rateLimiter(20, 60_000);

  const requireSameOrigin = (context: RouteContext): void => {
    if (!isSameOrigin(context)) {
      throw new HttpError(403, 'Cross-origin request rejected');
    }
  };

  /** Who is asking: the owner's console session, or a redeemed studio cookie. */
  const who = async (
    context: RouteContext,
  ): Promise<{ role: StreamRole; name: string } | null> => {
    const owner = await ownerOf(context);
    if (owner) return { role: 'owner', name: owner.username };

    const cookies = parseCookies(context.request.headers.get('cookie'));
    const session = await readStreamSession(
      config.dataDir,
      cookies[STREAM_COOKIE],
    );
    return session ? { role: session.role, name: session.name } : null;
  };

  const requireSignedIn = async (
    context: RouteContext,
  ): Promise<{ role: StreamRole; name: string }> => {
    const user = await who(context);
    if (!user) throw new HttpError(401, 'Sign in to the studio first');
    return user;
  };

  const requireOwner = async (
    context: RouteContext,
  ): Promise<{ role: StreamRole; name: string }> => {
    const user = await requireSignedIn(context);
    if (user.role !== 'owner') {
      throw new HttpError(403, 'Only the site owner can do this');
    }
    return user;
  };

  const requireBroadcast = async (
    context: RouteContext,
  ): Promise<{ role: StreamRole; name: string }> => {
    const user = await requireSignedIn(context);
    if (!canBroadcast(user.role)) {
      throw new HttpError(403, 'This role cannot start the stream');
    }
    return user;
  };

  /** The broadcast page carries its own token; people carry a session. */
  const isBroadcaster = (context: RouteContext): boolean =>
    broadcast.authorized(context.request.headers.get('authorization'));

  return {
    async session(context) {
      const user = await who(context);
      return noStore({ role: user?.role ?? null, name: user?.name ?? '' });
    },

    /** Public: the studio header and the scene overlay both read this. */
    async state() {
      return noStore(await readStreamState(config.dataDir));
    },

    async login(context) {
      if (loginLimited(context)) {
        throw new HttpError(
          429,
          'Too many sign-in attempts, try again shortly',
        );
      }
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/stream/callback');
      if (!discord) {
        throw new HttpError(
          503,
          'DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured',
        );
      }
      if (!discord.adminId) {
        throw new HttpError(503, 'ADMIN_DISCORD_ID is not configured');
      }

      const state = states.create();
      return redirect(
        discordAuthorizeUrl(
          discord,
          state,
          'none',
          parseDiscordLoginClient(context.url.searchParams.get('client')),
        ),
        [
        buildCookie(STREAM_STATE_COOKIE, state, {
          maxAgeSeconds: 600,
          secure: isSecureRequest(context),
        }),
      ]);
    },

    async callback(context) {
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/stream/callback');
      if (!discord) {
        throw new HttpError(503, 'Discord sign-in is not configured');
      }

      const cookies = parseCookies(context.request.headers.get('cookie'));
      const state = context.url.searchParams.get('state');
      if (
        !state ||
        cookies[STREAM_STATE_COOKIE] !== state ||
        !states.consume(state)
      ) {
        throw new HttpError(400, 'This sign-in link is invalid or expired');
      }
      if (context.url.searchParams.get('error')) {
        throw new HttpError(400, 'Discord denied the request');
      }
      const code = context.url.searchParams.get('code');
      if (!code) throw new HttpError(400, 'Discord returned no code');

      const token = await exchangeDiscordCode(discord, code);
      if (!token) throw new HttpError(502, 'Discord sign-in failed');
      const user = await fetchDiscordUser(token);
      if (!user) throw new HttpError(502, 'Could not read the Discord profile');

      if (!discord.adminId || user.id !== discord.adminId) {
        throw new HttpError(403, 'This Discord account is not the site owner');
      }

      const session = await createOwnerSession(config.dataDir, user.username);
      return redirect('/stream', [
        buildCookie(STREAM_COOKIE, session, {
          maxAgeSeconds: SESSION_SECONDS,
          secure: isSecureRequest(context),
        }),
        buildCookie(STREAM_STATE_COOKIE, '', {
          maxAgeSeconds: 0,
          secure: isSecureRequest(context),
        }),
      ]);
    },

    async logout(context) {
      requireSameOrigin(context);
      const cookies = parseCookies(context.request.headers.get('cookie'));
      await destroyStreamSession(config.dataDir, cookies[STREAM_COOKIE]);
      const response = noStore({ ok: true });
      response.headers.append(
        'set-cookie',
        buildCookie(STREAM_COOKIE, '', {
          maxAgeSeconds: 0,
          secure: isSecureRequest(context),
        }),
      );
      return response;
    },

    async getKey(context) {
      await requireOwner(context);
      const key = await readStreamKey(config.dataDir);
      return noStore({ configured: Boolean(key), hint: keyHint(key) });
    },

    async putKey(context) {
      requireSameOrigin(context);
      await requireOwner(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      if (key.length < 8 || key.length > 200 || /\s/.test(key)) {
        throw new HttpError(400, 'That does not look like a Twitch stream key');
      }
      await saveStreamKey(config.dataDir, key);
      return noStore({ configured: true, hint: keyHint(key) });
    },

    async deleteKey(context) {
      requireSameOrigin(context);
      await requireOwner(context);
      await saveStreamKey(config.dataDir, '');
      return noStore({ configured: false, hint: '' });
    },

    async setScene(context) {
      requireSameOrigin(context);
      // The overlay crew exists to switch screens, so every role may do this.
      await requireSignedIn(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const scene = String(body.scene ?? '') as StreamScene;
      if (!SCENES.includes(scene)) {
        throw new HttpError(400, 'scene must be starting, live or brb');
      }
      return noStore(await setStreamScene(config.dataDir, scene));
    },

    async setOverlay(context) {
      requireSameOrigin(context);
      // The overlay crew looks after what the stream draws, so every role may
      // turn an overlay on or off.
      await requireSignedIn(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const id = String(body.id ?? '') as OverlayId;
      if (!OVERLAY_IDS.includes(id)) {
        throw new HttpError(400, 'id must be alerts, goal, subathon or chat');
      }
      if (typeof body.enabled !== 'boolean') {
        throw new HttpError(400, 'enabled must be true or false');
      }
      return noStore(await setStreamOverlay(config.dataDir, id, body.enabled));
    },

    /**
     * The text and numbers one overlay draws. They live in the site settings,
     * so the admin console and the studio edit the same values.
     */
    async saveOverlaySettings(context) {
      requireSameOrigin(context);
      const user = await requireSignedIn(context);
      if (user.role === 'overlay') {
        throw new HttpError(
          403,
          'Only the owner or a producer may change overlay settings',
        );
      }
      const body = (context.body ?? {}) as Record<string, unknown>;
      const id = String(body.id ?? '');
      const values = body.values;
      if (!values || typeof values !== 'object' || Array.isArray(values)) {
        throw new HttpError(400, 'values must be an object');
      }
      const fields = values as Record<string, unknown>;
      const text = (key: string, max: number): string | undefined => {
        const value = fields[key];
        return value === undefined ? undefined : String(value).slice(0, max);
      };

      let twitch: Record<string, unknown>;
      switch (id) {
        case 'goal': {
          const goal: Record<string, unknown> = {};
          const title = text('title', 60);
          if (title !== undefined) goal.title = title;
          if (fields.target !== undefined) goal.target = Number(fields.target);
          twitch = { goal };
          break;
        }
        case 'subathon': {
          const endsAt = text('endsAt', 40);
          twitch = { subathon: endsAt === undefined ? {} : { endsAt } };
          break;
        }
        case 'starting': {
          const starting: Record<string, unknown> = {};
          const title = text('title', 60);
          const message = text('message', 140);
          const startsAt = text('startsAt', 40);
          if (title !== undefined) starting.title = title;
          if (message !== undefined) starting.message = message;
          if (startsAt !== undefined) starting.startsAt = startsAt;
          twitch = { screens: { starting } };
          break;
        }
        case 'brb': {
          const brb: Record<string, unknown> = {};
          const title = text('title', 60);
          const message = text('message', 140);
          if (title !== undefined) brb.title = title;
          if (message !== undefined) brb.message = message;
          twitch = { screens: { brb } };
          break;
        }
        case 'alerts':
          throw new HttpError(400, 'The alert box has no settings to save');
        default:
          throw new HttpError(400, 'Unknown overlay');
      }

      const settings = await updateSettings(config.dataDir, { twitch });
      return noStore(await readTwitchState(config.dataDir, settings.twitch));
    },

    async setLive(context) {
      requireSameOrigin(context);
      await requireBroadcast(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      if (typeof body.live !== 'boolean') {
        throw new HttpError(400, 'live must be true or false');
      }
      return noStore(await setStreamLive(config.dataDir, body.live));
    },

    /** Send the broadcast page's SDP offer to Twitch with the key attached. */
    async whipPublish(context) {
      if (!isBroadcaster(context)) {
        requireSameOrigin(context);
        await requireBroadcast(context);
      }

      const offer =
        typeof context.body === 'string' ? context.body : (context.raw ?? '');
      if (!offer || offer.length > 1_000_000 || !offer.includes('v=0')) {
        throw new HttpError(400, 'The browser sent no stream offer');
      }

      const key = await readStreamKey(config.dataDir);
      if (!key) {
        throw new HttpError(
          400,
          'Save your Twitch stream key in the studio first',
        );
      }

      let response: Response;
      try {
        response = await fetch(
          process.env.TWITCH_WHIP_URL?.trim() || WHIP_URL,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/sdp',
              authorization: `Bearer ${key}`,
            },
            body: offer,
            signal: AbortSignal.timeout(15_000),
          },
        );
      } catch {
        throw new HttpError(502, 'Could not reach Twitch to start the stream');
      }

      const answer = await response.text();
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new HttpError(
            400,
            'Twitch rejected the stream key. Check it in the studio.',
          );
        }
        throw new HttpError(
          502,
          `Twitch refused the stream (HTTP ${response.status})`,
        );
      }

      broadcast.setWhip(response.headers.get('location') ?? '', key);
      return new Response(answer, {
        status: 201,
        headers: {
          'content-type': 'application/sdp',
          'cache-control': 'no-store',
        },
      });
    },

    /** Close the Twitch session the publisher opened. */
    async whipStop(context) {
      if (!isBroadcaster(context)) {
        requireSameOrigin(context);
        await requireBroadcast(context);
      }
      await broadcast.closeWhip();
      await setStreamLive(config.dataDir, false);
      return new Response(null, { status: 204 });
    },

    /** How the server-side broadcast is doing; the studio polls this. */
    async broadcastStatus(context) {
      await requireSignedIn(context);
      return noStore(broadcast.status());
    },

    /** Start or stop the server-side broadcast (owner or producer). */
    async broadcastControl(context) {
      requireSameOrigin(context);
      await requireBroadcast(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const action = String(body.action ?? '');
      if (action === 'start') {
        const key = await readStreamKey(config.dataDir);
        if (!key) {
          throw new HttpError(400, 'Save your stream key in the studio first');
        }
        return noStore(await broadcast.start());
      }
      if (action === 'stop') {
        return noStore(await broadcast.stop());
      }
      throw new HttpError(400, 'action must be start or stop');
    },

    /** What the broadcast page tells the server about the stream. */
    async broadcastReport(context) {
      if (!isBroadcaster(context)) {
        throw new HttpError(401, 'This is not the broadcast page');
      }
      const body = (context.body ?? {}) as Record<string, unknown>;
      const input: { publishing?: boolean; source?: boolean; error?: string } =
        {};
      if (typeof body.publishing === 'boolean') {
        input.publishing = body.publishing;
      }
      if (typeof body.source === 'boolean') input.source = body.source;
      if (typeof body.error === 'string' && body.error.trim()) {
        input.error = body.error.trim().slice(0, 300);
      }
      return noStore(await broadcast.report(input));
    },

    /** The studio's offer or the page's answer, queued for the other side. */
    async broadcastSignalPost(context) {
      const fromPage = isBroadcaster(context);
      if (!fromPage) {
        requireSameOrigin(context);
        await requireBroadcast(context);
      }
      if (!broadcast.status().active) {
        throw new HttpError(409, 'The broadcast is not running');
      }
      const body = (context.body ?? {}) as Record<string, unknown>;
      if (body.data === undefined) {
        throw new HttpError(400, 'data is required');
      }
      const seq = broadcast.postSignal(fromPage ? 'page' : 'studio', body.data);
      return noStore({ seq });
    },

    /** Messages for one side after its cursor, and the cursor to send next. */
    async broadcastSignalGet(context) {
      const fromPage = isBroadcaster(context);
      if (!fromPage) {
        await requireSignedIn(context);
      }
      const after = Number(context.url.searchParams.get('after') ?? 0);
      const side = fromPage ? 'page' : 'studio';
      return noStore({
        seq: broadcast.signalSeq(),
        messages: broadcast.readSignal(
          side,
          Number.isFinite(after) && after > 0 ? after : 0,
        ),
        status: broadcast.status(),
      });
    },

    async listInvites(context) {
      await requireOwner(context);
      return noStore({ invites: await readInvites(config.dataDir) });
    },

    async createInvite(context) {
      requireSameOrigin(context);
      await requireOwner(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const role = String(body.role ?? '') as InviteRole;
      if (!INVITE_ROLES.includes(role)) {
        throw new HttpError(400, 'role must be producer or overlay');
      }
      const label = typeof body.label === 'string' ? body.label.trim() : '';
      if (label.length > 40) {
        throw new HttpError(400, 'The name is longer than 40 characters');
      }
      const hours = Number(body.hours ?? 24);
      if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
        throw new HttpError(400, 'An invite can last 1 to 168 hours');
      }

      const created = await mintInvite(config.dataDir, {
        role,
        label,
        hours: Math.round(hours),
      });
      const base = config.streamOrigin ?? requestOrigin(context);
      return noStore(
        {
          invite: created.invite,
          url: `${base}/stream?invite=${encodeURIComponent(created.token)}`,
        },
        201,
      );
    },

    async revokeInvite(context) {
      requireSameOrigin(context);
      await requireOwner(context);
      const id = (context.params.id ?? '').trim();
      if (!/^[a-f0-9]{4,32}$/.test(id)) {
        throw new HttpError(400, 'That is not an invite id');
      }
      await removeInvite(config.dataDir, id);
      return noStore({ ok: true });
    },

    /** Show what a link grants before the visitor accepts it. */
    async invitePreview(context) {
      const token = (context.params.token ?? '').trim();
      const invite = token ? await peekInvite(config.dataDir, token) : null;
      return noStore({ valid: Boolean(invite), ...invite });
    },

    async redeemInvite(context) {
      requireSameOrigin(context);
      if (redeemLimited(context)) {
        throw new HttpError(429, 'Too many tries, wait a minute and try again');
      }
      const token = (context.params.token ?? '').trim();
      if (!token) throw new HttpError(400, 'This invite link is incomplete');

      const body = (context.body ?? {}) as Record<string, unknown>;
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const redeemed = await claimInvite(config.dataDir, token, name);
      if (!redeemed) {
        throw new HttpError(
          400,
          'This invite is not valid: it may be used already or expired',
        );
      }

      const response = noStore({ ok: true, role: redeemed.session.role });
      response.headers.append(
        'set-cookie',
        buildCookie(STREAM_COOKIE, redeemed.token, {
          maxAgeSeconds: SESSION_SECONDS,
          secure: isSecureRequest(context),
        }),
      );
      return response;
    },

    /** A test alert, so the crew can check the alert overlay. */
    async alert(context) {
      requireSameOrigin(context);
      await requireSignedIn(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const kind = String(body.kind ?? 'test') as TwitchEventKind;
      if (!TWITCH_EVENT_KINDS.includes(kind)) {
        throw new HttpError(400, 'kind is not a Twitch event');
      }
      const settings = await readSettings(config.dataDir);
      const event = await recordEvent(config.dataDir, settings.twitch, {
        kind,
        name: String(body.name ?? 'Test alert').slice(0, 40),
        amount: 0,
        message: String(body.message ?? '').slice(0, 140),
      });
      return noStore({ event });
    },

    /** What the studio's chat panel polls: new messages since its cursor. */
    async chat(context) {
      await requireSignedIn(context);
      const settings = await readSettings(config.dataDir);
      const channel = settings.twitch.channel;
      if (!channel) {
        throw new HttpError(
          400,
          'Set your Twitch channel in the admin console first',
        );
      }
      const state = await startChat(config.dataDir, channel);
      await startEvents(config.dataDir, channel);
      const after = Number(context.url.searchParams.get('after') ?? 0);
      return noStore({
        ...state,
        messages: chatMessages(
          config.dataDir,
          Number.isFinite(after) && after > 0 ? after : 0,
        ),
      });
    },

    async sendChat(context) {
      requireSameOrigin(context);
      await requireSignedIn(context);
      const body = (context.body ?? {}) as Record<string, unknown>;
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) throw new HttpError(400, 'Write a message first');
      if (text.length > 500) {
        throw new HttpError(400, 'Chat messages are at most 500 characters');
      }
      if (!sendChatMessage(config.dataDir, text)) {
        throw new HttpError(400, 'Chat is not connected yet');
      }
      return noStore({ ok: true });
    },

    /** Chat moderation and the stream actions that need Twitch's API. */
    async moderate(context) {
      requireSameOrigin(context);
      const user = await requireSignedIn(context);
      if (user.role === 'overlay') {
        throw new HttpError(403, 'This role cannot moderate the chat');
      }

      const body = (context.body ?? {}) as Record<string, unknown>;
      const action = String(body.action ?? '');
      const session = await twitchSession(config.dataDir);
      const broadcasterId = session.auth.userId;
      if (!broadcasterId) {
        throw new HttpError(400, 'Twitch did not report a channel id');
      }
      const scope = {
        broadcaster_id: broadcasterId,
        moderator_id: broadcasterId,
      };

      switch (action) {
        case 'delete': {
          const messageId = String(body.messageId ?? '').trim();
          if (!messageId) throw new HttpError(400, 'messageId is required');
          await helix(session, {
            method: 'DELETE',
            path: '/moderation/chat',
            query: { ...scope, message_id: messageId },
          });
          dropChatMessage(config.dataDir, messageId);
          return noStore({ ok: true });
        }
        case 'clear': {
          await helix(session, {
            method: 'DELETE',
            path: '/moderation/chat',
            query: scope,
          });
          clearChatMessages(config.dataDir);
          return noStore({ ok: true });
        }
        case 'timeout':
        case 'ban': {
          const login = String(body.user ?? '')
            .trim()
            .toLowerCase();
          if (!/^[a-z0-9_]{1,40}$/.test(login)) {
            throw new HttpError(400, 'user is not a Twitch login name');
          }
          const userId = await userIdForLogin(session, login);
          if (userId === broadcasterId) {
            throw new HttpError(400, 'You cannot moderate your own account');
          }
          const seconds =
            action === 'timeout' ? Number(body.seconds ?? 600) : 0;
          if (
            action === 'timeout' &&
            (!Number.isFinite(seconds) || seconds < 1 || seconds > 1_209_600)
          ) {
            throw new HttpError(
              400,
              'A timeout lasts between 1 second and 14 days',
            );
          }
          const reason =
            typeof body.reason === 'string'
              ? body.reason.trim().slice(0, 200)
              : '';
          await helix(session, {
            method: 'POST',
            path: '/moderation/bans',
            query: scope,
            body: {
              data: {
                user_id: userId,
                ...(reason ? { reason } : {}),
                ...(action === 'timeout'
                  ? { duration: Math.round(seconds) }
                  : {}),
              },
            },
          });
          return noStore({ ok: true });
        }
        case 'unban': {
          const login = String(body.user ?? '')
            .trim()
            .toLowerCase();
          if (!/^[a-z0-9_]{1,40}$/.test(login)) {
            throw new HttpError(400, 'user is not a Twitch login name');
          }
          const userId = await userIdForLogin(session, login);
          await helix(session, {
            method: 'DELETE',
            path: '/moderation/bans',
            query: { ...scope, user_id: userId },
          });
          return noStore({ ok: true });
        }
        case 'announce': {
          const message = String(body.message ?? '').trim();
          if (!message) throw new HttpError(400, 'Write a message to announce');
          await helix(session, {
            method: 'POST',
            path: '/chat/announcements',
            query: scope,
            body: { message: message.slice(0, 500), color: 'primary' },
          });
          return noStore({ ok: true });
        }
        case 'clip': {
          const result = await helix<{
            data?: Array<{ edit_url?: string }>;
          }>(session, {
            method: 'POST',
            path: '/clips',
            query: { broadcaster_id: broadcasterId },
          });
          return noStore({ ok: true, url: result.data?.[0]?.edit_url ?? '' });
        }
        case 'marker': {
          const description =
            typeof body.description === 'string'
              ? body.description.trim().slice(0, 140)
              : '';
          await helix(session, {
            method: 'POST',
            path: '/streams/markers',
            query: { user_id: broadcasterId },
            body: description ? { description } : {},
          });
          return noStore({ ok: true });
        }
        case 'title': {
          const title = String(body.title ?? '').trim();
          if (!title) throw new HttpError(400, 'The title cannot be empty');
          await helix(session, {
            method: 'PATCH',
            path: '/channels',
            query: { broadcaster_id: broadcasterId },
            body: { title: title.slice(0, 140) },
          });
          return noStore({ ok: true });
        }
        default:
          throw new HttpError(400, 'Unknown moderation action');
      }
    },
  };
}
