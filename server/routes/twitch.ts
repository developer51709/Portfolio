/**
 * The public Twitch endpoints: the state an overlay reads, the donation form's
 * checkout, the gateway callback that credits it, and Twitch's own webhooks.
 *
 * Nothing here is cached. An overlay polls the state every couple of seconds,
 * so a new alert must be in the very next answer.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  buildCookie,
  isSecureRequest,
  parseCookies,
  requestOrigin,
} from '../auth.ts';
import type { Config } from '../config.ts';
import {
  HttpError,
  json,
  redirect,
  type RouteContext,
} from '../http/response.ts';
import { createOxaPayment } from '../services/oxapay.ts';
import { readSettings } from '../settings.ts';
import {
  extensionCredentials,
  panelContent,
  verifyExtensionJwt,
} from '../twitch-extension.ts';
import {
  addPendingDonation,
  creditDonation,
  readTwitchState,
  recordEvent,
  TWITCH_SECONDS,
  type TwitchEventKind,
} from '../twitch.ts';
import { chatMessages, startChat } from '../twitch-chat.ts';
import {
  consumeTwitchState,
  exchangeTwitchCode,
  fetchTwitchLive,
  saveTwitchAuth,
  TWITCH_STATE_COOKIE,
  twitchCredentials,
  twitchRedirectUri,
  usableTwitchAuth,
  type TwitchLive,
} from '../twitch-auth.ts';

const noStore = { 'cache-control': 'no-store' };

/** The donation form is public, so it is limited per IP like the sponsor one. */
const hits = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 6;
const WINDOW_MS = 60_000;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.resetAt < now) {
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

/**
 * Twitch sends the owner back here after they approve the app.
 *
 * The state cookie proves the callback belongs to a sign-in this server
 * started, so a link from somewhere else cannot attach a stranger's channel.
 */
export function twitchAuthCallback(config: Config) {
  return async (context: RouteContext): Promise<Response> => {
    const { clientId, clientSecret } = twitchCredentials();
    if (!clientId || !clientSecret) {
      throw new HttpError(
        503,
        'TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not configured',
      );
    }

    const cookies = parseCookies(context.request.headers.get('cookie'));
    const state = context.url.searchParams.get('state');
    if (
      !state ||
      cookies[TWITCH_STATE_COOKIE] !== state ||
      !consumeTwitchState(state)
    ) {
      throw new HttpError(400, 'This Twitch link is invalid or expired');
    }

    const denied = context.url.searchParams.get('error');
    if (denied) {
      throw new HttpError(400, `Twitch denied the request: ${denied}`);
    }
    const code = context.url.searchParams.get('code');
    if (!code) throw new HttpError(400, 'Twitch returned no code');

    const auth = await exchangeTwitchCode(
      clientId,
      clientSecret,
      code,
      twitchRedirectUri(requestOrigin(context)),
    );
    if (!auth) throw new HttpError(502, 'Twitch sign-in failed');

    await saveTwitchAuth(config.dataDir, auth);
    return redirect('/twitch?twitch=connected', [
      buildCookie(TWITCH_STATE_COOKIE, '', {
        maxAgeSeconds: 0,
        secure: isSecureRequest(context),
      }),
    ]);
  };
}

/** The live status of the connected channel, cached for a few seconds. */
const liveCache = new Map<string, { at: number; value: TwitchLive }>();
const LIVE_TTL_MS = 20_000;

export function twitchLive(config: Config) {
  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const channel = settings.twitch.channel;
    const { clientId, clientSecret } = twitchCredentials();
    const auth = await usableTwitchAuth(config.dataDir, clientId, clientSecret);

    if (!auth) {
      const offline: TwitchLive = {
        connected: false,
        live: false,
        channel,
        title: '',
        game: '',
        viewers: 0,
        startedAt: null,
      };
      return json(offline, { headers: noStore });
    }

    const key = `${channel || auth.login}:${auth.userId}`;
    const cached = liveCache.get(key);
    if (cached && Date.now() - cached.at < LIVE_TTL_MS) {
      return json(cached.value, { headers: noStore });
    }

    const { live, stream } = await fetchTwitchLive(
      clientId,
      auth.accessToken,
      channel || auth.login,
    );
    const value: TwitchLive = {
      connected: true,
      live,
      channel: channel || auth.login,
      title: stream?.title ?? '',
      game: stream?.game_name ?? '',
      viewers: stream?.viewer_count ?? 0,
      startedAt: stream?.started_at ?? null,
    };
    liveCache.set(key, { at: Date.now(), value });
    return json(value, { headers: noStore });
  };
}

/**
 * The panel runs in Twitch's iframe on `<id>.ext-twitch.tv`, so its calls here
 * are cross-origin. The data is public and carries no cookies, so any origin
 * may read it. This also covers a site that lists `ALLOWED_ORIGINS`, which
 * would otherwise refuse the Twitch origin.
 */
const extensionCors = { 'access-control-allow-origin': '*' };

/** What the panel extension shows: the About text, the schedule, the socials. */
export function twitchExtensionPanel(config: Config) {
  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    return json(panelContent(settings), {
      headers: { ...noStore, ...extensionCors },
    });
  };
}

/**
 * Check the token Twitch hands the panel. The panel calls this once it is
 * authorized, so a token from another channel or an expired one is refused.
 */
export function twitchExtensionVerify() {
  return async (context: RouteContext): Promise<Response> => {
    const { secret } = extensionCredentials();
    if (!secret) {
      throw new HttpError(503, 'TWITCH_EXTENSION_SECRET is not configured');
    }

    const header = context.request.headers.get('authorization') ?? '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    const auth = verifyExtensionJwt(token, secret);
    if (!auth) {
      throw new HttpError(401, 'The extension token is not valid');
    }

    return json(
      { ok: true, channelId: auth.channelId, role: auth.role },
      { headers: { ...noStore, ...extensionCors } },
    );
  };
}

/** The public chat feed the stream overlays and broadcast page read. */
export function twitchChat(config: Config) {
  return async (context: RouteContext): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const channel = settings.twitch.channel;
    if (!channel) {
      return json(
        { connected: false, channel: '', messages: [] },
        { headers: noStore },
      );
    }
    const state = await startChat(config.dataDir, channel);
    const after = Number(context.url.searchParams.get('after') ?? 0);
    return json(
      {
        connected: state.connected,
        channel: state.channel,
        messages: chatMessages(
          config.dataDir,
          Number.isFinite(after) && after > 0 ? after : 0,
        ),
      },
      { headers: noStore },
    );
  };
}

/** What the overlays and the donation page read. */
export function twitchState(config: Config) {
  return async (): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    return json(await readTwitchState(config.dataDir, settings.twitch), {
      headers: noStore,
    });
  };
}

/** Start a checkout for a stream donation. */
export function twitchDonate(config: Config) {
  return async (context: RouteContext): Promise<Response> => {
    const forwarded = context.request.headers.get('x-forwarded-for');
    const ip = forwarded?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) {
      return json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = (context.body ?? {}) as Record<string, unknown>;
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 1 || amount > 5_000) {
      return json(
        { error: 'Enter an amount between $1 and $5,000' },
        { status: 400 },
      );
    }

    const name =
      typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
    const message =
      typeof body.message === 'string' ? body.message.trim().slice(0, 140) : '';

    const result = await createOxaPayment({
      amount,
      description: `Twitch donation${name ? ` from ${name}` : ''}`,
      callbackUrl: `${requestOrigin(context)}/api/twitch/oxapay`,
    });
    if (!result.ok) {
      return json({ error: result.error }, { status: result.status });
    }

    // The tracking id is the only thing a callback can match, so a checkout
    // without one cannot be credited automatically.
    if (result.trackId) {
      await addPendingDonation(config.dataDir, result.trackId, {
        amount,
        name,
        message,
      });
    }

    return json(
      { paymentUrl: result.paymentUrl, reference: result.trackId },
      { headers: noStore },
    );
  };
}

/**
 * The gateway's payment callback.
 *
 * A callback only credits a checkout this server started, and only once, so a
 * repeated or invented call cannot move the goal. The reference is the random
 * tracking id from the checkout, which is never listed publicly.
 */
export function twitchCallback(config: Config) {
  return async (context: RouteContext): Promise<Response> => {
    const body = (context.body ?? {}) as Record<string, unknown>;
    const reference = String(body.track_id ?? body.trackId ?? '');
    const status = String(body.status ?? '').toLowerCase();

    if (!reference) {
      return json({ ok: false, error: 'No reference' }, { status: 400 });
    }
    if (status !== 'paid' && status !== 'completed') {
      return json({ ok: true, credited: false }, { headers: noStore });
    }

    const settings = await readSettings(config.dataDir);
    const event = await creditDonation(
      config.dataDir,
      settings.twitch,
      reference,
    );
    return json({ ok: true, credited: Boolean(event) }, { headers: noStore });
  };
}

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

const sameSignature = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Twitch EventSub webhooks: subs, gift subs, follows and cheers.
 *
 * The owner registers the subscription in the Twitch developer console and
 * pastes the same secret here; Twitch signs every call with it, and the
 * signature covers the raw body, so it is checked before anything is parsed.
 */
export function twitchEventSub(config: Config) {
  return async (context: RouteContext): Promise<Response> => {
    const settings = await readSettings(config.dataDir);
    const secret = settings.twitch.eventSubSecret;
    if (!secret) {
      throw new HttpError(503, 'Twitch EventSub is not configured');
    }

    const id = context.request.headers.get('twitch-eventsub-message-id') ?? '';
    const timestamp =
      context.request.headers.get('twitch-eventsub-message-timestamp') ?? '';
    const signature =
      context.request.headers.get('twitch-eventsub-message-signature') ?? '';
    const expected = `sha256=${createHmac('sha256', secret)
      .update(id + timestamp + (context.raw ?? ''))
      .digest('hex')}`;

    if (!sameSignature(signature, expected)) {
      throw new HttpError(403, 'Bad webhook signature');
    }

    const type =
      context.request.headers.get('twitch-eventsub-message-type') ?? '';
    const body = (context.body ?? {}) as {
      challenge?: string;
      subscription?: { type?: string };
      event?: Record<string, unknown>;
    };

    if (type === 'webhook_callback_verification') {
      return new Response(body.challenge ?? '', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (type !== 'notification') {
      return new Response(null, { status: 204 });
    }

    const event = body.event ?? {};
    const alert = alertFor(body.subscription?.type, event);
    if (!alert) return new Response(null, { status: 204 });

    await recordEvent(config.dataDir, settings.twitch, {
      kind: alert.kind,
      name: String(event.user_name ?? event.user_login ?? ''),
      amount: 0,
      message: String(event.message ?? ''),
      seconds: alert.seconds,
    });
    return new Response(null, { status: 204 });
  };
}
