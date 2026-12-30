/**
 * The email page's API and the admin console's email settings.
 *
 * Access is the site owner plus anyone on the trusted-access list. Both sign
 * in with Discord: the owner with `ADMIN_DISCORD_ID`, everyone else with an id
 * the owner added in the console. Whitelisted access is checked on every
 * request, so removing someone takes effect at once.
 */
import type { Config } from '../config.ts';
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
  Sessions,
  type AdminUser,
} from '../auth.ts';
import {
  addEmailAccess,
  addMailbox,
  findEmailAccess,
  markEmailRead,
  readEmailData,
  removeEmailAccess,
  removeMailbox,
  restoreEmailMessage,
  trashEmailMessage,
  updateEmailAccess,
  type EmailAccessRole,
  type EmailData,
  type Mailbox,
} from '../email.ts';
import {
  deleteMessageForever,
  getMessage,
  listMessages,
  previewMessage,
  recordReceivedEvent,
  sendMessage,
  unreadCounts,
  type EmailDirection,
  type EmailFolder,
} from '../email-service.ts';
import { renderSampleReceipt } from '../email-template.ts';
import { rateLimiter } from '../http/rate-limit.ts';
import {
  HttpError,
  json,
  redirect,
  type RouteContext,
} from '../http/response.ts';
import {
  getReceivedAttachment,
  resendConfigured,
  resendWebhookSecret,
  verifyResendWebhook,
} from '../resend.ts';
import { readSettings } from '../settings.ts';

const EMAIL_SESSION_COOKIE = 'nyxen_email';
const EMAIL_STATE_COOKIE = 'email_oauth_state';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

export interface EmailUser extends AdminUser {
  role: 'owner' | 'whitelisted';
  label: string;
  /** One mailbox address this user may use; null means every mailbox. */
  mailbox: string | null;
}

const noStore = (data: unknown, status = 200): Response =>
  json(data, { status, headers: { 'cache-control': 'no-store' } });

const clearCookie = (context: RouteContext, name: string): string =>
  buildCookie(name, '', {
    maxAgeSeconds: 0,
    secure: isSecureRequest(context),
  });

export interface EmailRoutes {
  session(context: RouteContext): Promise<Response>;
  login(context: RouteContext): Promise<Response>;
  callback(context: RouteContext): Promise<Response>;
  logout(context: RouteContext): Promise<Response>;
  messages(context: RouteContext): Promise<Response>;
  unread(context: RouteContext): Promise<Response>;
  message(context: RouteContext): Promise<Response>;
  remove(context: RouteContext): Promise<Response>;
  trash(context: RouteContext): Promise<Response>;
  restore(context: RouteContext): Promise<Response>;
  markRead(context: RouteContext): Promise<Response>;
  send(context: RouteContext): Promise<Response>;
  preview(context: RouteContext): Promise<Response>;
  attachment(context: RouteContext): Promise<Response>;
  webhook(context: RouteContext): Promise<Response>;
  adminState(context: RouteContext): Promise<Response>;
  adminAddMailbox(context: RouteContext): Promise<Response>;
  adminRemoveMailbox(context: RouteContext): Promise<Response>;
  adminAddAccess(context: RouteContext): Promise<Response>;
  adminUpdateAccess(context: RouteContext): Promise<Response>;
  adminRemoveAccess(context: RouteContext): Promise<Response>;
  adminPreview(context: RouteContext): Promise<Response>;
}

export function createEmailRoutes(
  config: Config,
  ownerOf: (context: RouteContext) => Promise<AdminUser | null>,
): EmailRoutes {
  const sessions = new Sessions<AdminUser>('email');
  const states = new OAuthStates();
  const loginLimited = rateLimiter(10, 60_000);
  const sendLimited = rateLimiter(30, 60_000);
  const previewLimited = rateLimiter(60, 60_000);

  const requireMutation = (context: RouteContext): void => {
    if (!isSameOrigin(context)) {
      throw new HttpError(403, 'Cross-origin request rejected');
    }
  };

  /** The mail page is at the email subdomain root, or `/email` elsewhere. */
  const mailHome = (context: RouteContext, search = ''): string => {
    const host = new URL(requestOrigin(context)).hostname.toLowerCase();
    const mailHost = config.emailOrigin
      ? new URL(config.emailOrigin).hostname.toLowerCase()
      : null;
    const onMailHost =
      mailHost === host ||
      (config.emailHosts ?? []).some((pattern) => {
        const escaped = pattern
          .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '[^.]+');
        return new RegExp(`^${escaped}$`, 'i').test(host);
      });
    return `${onMailHost ? '/' : '/email'}${search}`;
  };

  /** Owner or allowlisted member, or null when this browser is signed out. */
  const mailUser = async (context: RouteContext): Promise<EmailUser | null> => {
    const owner = await ownerOf(context);
    if (owner) {
      return { ...owner, role: 'owner', label: 'Owner', mailbox: null };
    }
    const cookies = parseCookies(context.request.headers.get('cookie'));
    const sessionId = cookies[EMAIL_SESSION_COOKIE];
    const session = await sessions.get(sessionId);
    if (!session) return null;

    const adminId = process.env.ADMIN_DISCORD_ID?.trim() ?? '';
    if (adminId && session.id === adminId) {
      return { ...session, role: 'owner', label: 'Owner', mailbox: null };
    }
    const access = await findEmailAccess(config, session.id);
    if (!access) {
      await sessions.destroy(sessionId);
      return null;
    }
    const roleLabel: Record<EmailAccessRole, string> = {
      partner: 'Partner',
      moderator: 'Twitch moderator',
      trusted: 'Trusted',
    };
    return {
      ...session,
      role: 'whitelisted',
      label: access.label || roleLabel[access.role],
      mailbox: access.mailbox ? access.mailbox : null,
    };
  };

  const canUseMailbox = (user: EmailUser, address: string): boolean =>
    !user.mailbox ||
    user.mailbox.toLowerCase() === address.trim().toLowerCase();

  const requireMailboxAccess = async (
    context: RouteContext,
    user: EmailUser,
    address: string,
  ): Promise<Mailbox> => {
    const data = await readEmailData(config);
    const mailbox = data.mailboxes.find(
      (entry) => entry.address.toLowerCase() === address.trim().toLowerCase(),
    );
    if (!mailbox) throw new HttpError(404, 'Mailbox not found');
    if (!canUseMailbox(user, mailbox.address)) {
      throw new HttpError(403, 'You do not have access to this mailbox');
    }
    return mailbox;
  };

  const requireMessageAccess = (
    context: RouteContext,
    user: EmailUser,
    id: string,
    direction: EmailDirection,
  ): Promise<{ mailbox: string }> => {
    return getMessage(config, id, direction).then((message) => {
      if (!canUseMailbox(user, message.mailbox)) {
        throw new HttpError(403, 'You do not have access to this message');
      }
      return message;
    });
  };

  const checkSendMailbox = async (
    user: EmailUser,
    body: unknown,
  ): Promise<void> => {
    if (!user.mailbox) return;
    const wanted = (body ?? {}) as { mailbox?: unknown };
    const value =
      typeof wanted.mailbox === 'string'
        ? wanted.mailbox.trim().toLowerCase()
        : '';
    const data = await readEmailData(config);
    const mailbox = data.mailboxes.find(
      (entry) =>
        entry.id.toLowerCase() === value ||
        entry.address.toLowerCase() === value,
    );
    if (mailbox && !canUseMailbox(user, mailbox.address)) {
      throw new HttpError(403, 'You can only send from your mailbox');
    }
  };

  const requireMailUser = async (context: RouteContext): Promise<EmailUser> => {
    const user = await mailUser(context);
    if (!user) throw new HttpError(401, 'Sign in to use email');
    return user;
  };

  const requireOwner = async (context: RouteContext): Promise<AdminUser> => {
    const owner = await ownerOf(context);
    if (!owner) throw new HttpError(401, 'Sign in to the admin console first');
    return owner;
  };

  return {
    async session(context) {
      const user = await mailUser(context);
      const data = user ? await readEmailData(config) : null;
      const origin = requestOrigin(context);
      const visibleMailboxes = (data?.mailboxes ?? []).filter((mailbox) =>
        user ? canUseMailbox(user, mailbox.address) : false,
      );
      return noStore({
        authenticated: Boolean(user),
        user,
        configured: {
          discord: Boolean(discordConfig(origin)),
          resend: resendConfigured(),
          webhook: Boolean(resendWebhookSecret()),
        },
        domain: config.emailDomain,
        emailOrigin: config.emailOrigin,
        mailboxes: visibleMailboxes,
      });
    },

    async login(context) {
      if (loginLimited(context)) {
        throw new HttpError(
          429,
          'Too many sign-in attempts, try again shortly',
        );
      }
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/email/callback');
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
          buildCookie(EMAIL_STATE_COOKIE, state, {
            maxAgeSeconds: 600,
            secure: isSecureRequest(context),
          }),
        ],
      );
    },

    async callback(context) {
      const origin = requestOrigin(context);
      const discord = discordConfig(origin, '/api/email/callback');
      if (!discord) throw new HttpError(503, 'Discord login is not configured');

      const params = context.url.searchParams;
      const cookies = parseCookies(context.request.headers.get('cookie'));
      const state = params.get('state');
      if (
        !state ||
        cookies[EMAIL_STATE_COOKIE] !== state ||
        !states.consume(state)
      ) {
        throw new HttpError(400, 'This sign-in link is invalid or expired');
      }
      if (params.get('error')) {
        return redirect(mailHome(context, '?error=denied'), [
          clearCookie(context, EMAIL_STATE_COOKIE),
        ]);
      }
      const code = params.get('code');
      if (!code) throw new HttpError(400, 'Discord returned no code');

      const token = await exchangeDiscordCode(discord, code);
      if (!token) throw new HttpError(502, 'Discord sign-in failed');
      const user = await fetchDiscordUser(token);
      if (!user) throw new HttpError(502, 'Could not read the Discord profile');

      const isOwner = Boolean(discord.adminId) && user.id === discord.adminId;
      const access = isOwner ? null : await findEmailAccess(config, user.id);
      if (!isOwner && !access) {
        console.warn(`email login rejected for Discord id ${user.id}`);
        return redirect(mailHome(context, '?error=not-allowed'), [
          clearCookie(context, EMAIL_STATE_COOKIE),
        ]);
      }

      const session = await sessions.create({
        id: user.id,
        username: user.username,
        avatar: user.avatar,
      });
      return redirect(mailHome(context), [
        buildCookie(EMAIL_SESSION_COOKIE, session, {
          maxAgeSeconds: SESSION_SECONDS,
          secure: isSecureRequest(context),
        }),
        clearCookie(context, EMAIL_STATE_COOKIE),
      ]);
    },

    async logout(context) {
      requireMutation(context);
      const cookies = parseCookies(context.request.headers.get('cookie'));
      await sessions.destroy(cookies[EMAIL_SESSION_COOKIE]);
      const response = noStore({ ok: true });
      response.headers.append(
        'set-cookie',
        clearCookie(context, EMAIL_SESSION_COOKIE),
      );
      return response;
    },

    async messages(context) {
      const user = await requireMailUser(context);
      const address = (context.url.searchParams.get('mailbox') ?? '').trim();
      if (!address) throw new HttpError(400, 'mailbox is required');
      await requireMailboxAccess(context, user, address);
      const folderValue = (context.url.searchParams.get('folder') ?? 'inbox')
        .trim()
        .toLowerCase();
      if (
        folderValue !== 'inbox' &&
        folderValue !== 'sent' &&
        folderValue !== 'all' &&
        folderValue !== 'trash'
      ) {
        throw new HttpError(400, 'folder must be inbox, sent, all or trash');
      }
      const query = context.url.searchParams.get('q') ?? '';
      const result = await listMessages(
        config,
        address,
        folderValue as EmailFolder,
        query,
      );
      return noStore(result);
    },

    async unread(context) {
      const user = await requireMailUser(context);
      const counts = await unreadCounts(config);
      if (!user.mailbox) return noStore({ counts });
      const allowed: Record<string, number> = {};
      for (const [address, count] of Object.entries(counts)) {
        if (canUseMailbox(user, address)) allowed[address] = count;
      }
      return noStore({ counts: allowed });
    },

    async message(context) {
      const user = await requireMailUser(context);
      const id = (context.params.id ?? '').trim();
      if (!id) throw new HttpError(400, 'Message id is required');
      const directionValue = (
        context.url.searchParams.get('direction') ?? 'inbound'
      )
        .trim()
        .toLowerCase();
      if (directionValue !== 'inbound' && directionValue !== 'outbound') {
        throw new HttpError(400, 'direction must be inbound or outbound');
      }
      const message = await getMessage(
        config,
        id,
        directionValue as EmailDirection,
      );
      if (!canUseMailbox(user, message.mailbox)) {
        throw new HttpError(403, 'You do not have access to this message');
      }
      return noStore({ message });
    },

    async remove(context) {
      const user = await requireMailUser(context);
      requireMutation(context);
      const id = (context.params.id ?? '').trim();
      if (!id) throw new HttpError(400, 'Message id is required');
      const body = (context.body ?? {}) as { direction?: unknown };
      const queryDirection = context.url.searchParams.get('direction');
      const direction: EmailDirection =
        (body.direction ?? queryDirection) === 'outbound'
          ? 'outbound'
          : 'inbound';
      await requireMessageAccess(context, user, id, direction);
      await deleteMessageForever(config, direction, id);
      return noStore({ ok: true });
    },

    async trash(context) {
      const user = await requireMailUser(context);
      requireMutation(context);
      const id = (context.params.id ?? '').trim();
      if (!id) throw new HttpError(400, 'Message id is required');
      const body = (context.body ?? {}) as { direction?: unknown };
      const queryDirection = context.url.searchParams.get('direction');
      const direction: EmailDirection =
        (body.direction ?? queryDirection) === 'outbound'
          ? 'outbound'
          : 'inbound';
      await requireMessageAccess(context, user, id, direction);
      await trashEmailMessage(config, direction, id);
      return noStore({ ok: true });
    },

    async restore(context) {
      const user = await requireMailUser(context);
      requireMutation(context);
      const id = (context.params.id ?? '').trim();
      if (!id) throw new HttpError(400, 'Message id is required');
      const body = (context.body ?? {}) as { direction?: unknown };
      const queryDirection = context.url.searchParams.get('direction');
      const direction: EmailDirection =
        (body.direction ?? queryDirection) === 'outbound'
          ? 'outbound'
          : 'inbound';
      await requireMessageAccess(context, user, id, direction);
      await restoreEmailMessage(config, direction, id);
      return noStore({ ok: true });
    },

    async markRead(context) {
      const user = await requireMailUser(context);
      requireMutation(context);
      const id = (context.params.id ?? '').trim();
      const body = (context.body ?? {}) as { direction?: unknown };
      const direction = body.direction === 'outbound' ? 'outbound' : 'inbound';
      if (!id) throw new HttpError(400, 'Message id is required');
      await requireMessageAccess(context, user, id, direction);
      await markEmailRead(config, direction, id);
      return noStore({ ok: true });
    },

    async send(context) {
      const user = await requireMailUser(context);
      requireMutation(context);
      if (sendLimited(context)) {
        throw new HttpError(429, 'Too many messages sent, wait a minute');
      }
      await checkSendMailbox(user, context.body);
      const result = await sendMessage(
        config,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore(result, 201);
    },

    async preview(context) {
      const user = await requireMailUser(context);
      requireMutation(context);
      if (previewLimited(context)) {
        throw new HttpError(429, 'Too many previews, wait a minute');
      }
      await checkSendMailbox(user, context.body);
      const result = await previewMessage(
        config,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore(result);
    },

    async attachment(context) {
      const user = await requireMailUser(context);
      const id = (context.params.id ?? '').trim();
      const attachmentId = (context.params.attachmentId ?? '').trim();
      if (!id || !attachmentId) {
        throw new HttpError(400, 'Attachment is missing');
      }
      await requireMessageAccess(context, user, id, 'inbound');
      const attachment = await getReceivedAttachment(id, attachmentId);
      if (!attachment.download_url) {
        throw new HttpError(502, 'Resend returned no download link');
      }
      let download: Response;
      try {
        download = await fetch(attachment.download_url, {
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new HttpError(502, 'Could not download the attachment');
      }
      if (!download.ok) {
        throw new HttpError(502, 'Could not download the attachment');
      }
      const bytes = await download.arrayBuffer();
      const filename = (attachment.filename || 'attachment').replace(
        /["\r\n]/g,
        '',
      );
      return new Response(bytes, {
        headers: {
          'content-type': attachment.content_type || 'application/octet-stream',
          'content-disposition': `attachment; filename="${filename}"`,
          'cache-control': 'no-store',
        },
      });
    },

    async webhook(context) {
      const secret = resendWebhookSecret();
      if (!secret) {
        throw new HttpError(503, 'RESEND_WEBHOOK_SECRET is not configured');
      }
      const raw = context.raw ?? '';
      if (!verifyResendWebhook(raw, context.request.headers, secret)) {
        throw new HttpError(401, 'Invalid webhook signature');
      }
      let event: { type?: unknown; data?: unknown };
      try {
        event = JSON.parse(raw) as { type?: unknown; data?: unknown };
      } catch {
        throw new HttpError(400, 'Webhook body is not JSON');
      }
      if (event.type === 'email.received') {
        await recordReceivedEvent(config, event.data);
      }
      return noStore({ ok: true });
    },

    async adminState(context) {
      await requireOwner(context);
      const data = await readEmailData(config);
      const origin = requestOrigin(context);
      const base = config.publicUrl ?? origin;
      return noStore({
        mailboxes: data.mailboxes,
        access: data.access,
        domain: config.emailDomain,
        configured: {
          resend: resendConfigured(),
          webhook: Boolean(resendWebhookSecret()),
        },
        webhookUrl: `${base}/api/email/webhook`,
        mailUrl: config.emailOrigin ?? `${base}/email`,
      });
    },

    async adminAddMailbox(context) {
      await requireOwner(context);
      requireMutation(context);
      const mailbox = await addMailbox(
        config,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ mailbox }, 201);
    },

    async adminRemoveMailbox(context) {
      await requireOwner(context);
      requireMutation(context);
      await removeMailbox(config, (context.params.id ?? '').trim());
      return noStore({ ok: true });
    },

    async adminAddAccess(context) {
      await requireOwner(context);
      requireMutation(context);
      const access = await addEmailAccess(
        config,
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ access }, 201);
    },

    async adminUpdateAccess(context) {
      await requireOwner(context);
      requireMutation(context);
      const access = await updateEmailAccess(
        config,
        (context.params.id ?? '').trim(),
        (context.body ?? {}) as Record<string, unknown>,
      );
      return noStore({ access });
    },

    async adminRemoveAccess(context) {
      await requireOwner(context);
      requireMutation(context);
      await removeEmailAccess(config, (context.params.id ?? '').trim());
      return noStore({ ok: true });
    },

    async adminPreview(context) {
      await requireOwner(context);
      const settings = await readSettings(config.dataDir);
      const rendered = renderSampleReceipt(
        settings,
        config.emailDomain,
        config.invoiceOrigin ?? requestOrigin(context),
      );
      return noStore({ html: rendered.html });
    },
  };
}
