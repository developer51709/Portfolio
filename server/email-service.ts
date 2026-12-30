/**
 * Mail operations: merge Resend's data with the local store, send branded
 * messages and receipts, and record incoming mail from webhooks.
 */
import type { Config } from './config.ts';
import {
  deleteEmailMessage,
  emailIsDeleted,
  emailIsRead,
  emailIsTrashed,
  readEmailData,
  storeEmailMessage,
  type EmailAttachmentInfo,
  type EmailData,
  type StoredEmail,
  type Mailbox,
} from './email.ts';
import {
  renderMessageEmail,
  renderReceiptEmail,
  receiptNumberFor,
} from './email-template.ts';
import { HttpError } from './http/response.ts';
import { recordInvoiceReceipt, type Invoice } from './invoices.ts';
import {
  getReceived,
  getSent,
  listReceived,
  listSent,
  resendConfigured,
  sendEmail,
  type ResendAttachment,
  type ResendReceivedDetail,
  type ResendReceivedSummary,
  type ResendSentDetail,
  type ResendSentSummary,
} from './resend.ts';
import { readSettings } from './settings.ts';

export type EmailDirection = 'inbound' | 'outbound';
export type EmailFolder = 'inbox' | 'sent' | 'all' | 'trash';

export type EmailAttachment = EmailAttachmentInfo;

export interface EmailSummary {
  id: string;
  direction: EmailDirection;
  mailbox: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  preview: string;
  createdAt: string;
  read: boolean;
  lastEvent: string | null;
  messageId: string | null;
  /** Message ids from In-Reply-To and References, normalised. */
  references: string[];
  attachments: EmailAttachment[];
}

export interface EmailDetail extends EmailSummary {
  html: string | null;
  text: string | null;
  messageId: string | null;
  headers: Record<string, string>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `"Nyxen" <hello@nyxen.dev>` -> `{ name: 'Nyxen', address: 'hello@nyxen.dev' }`. */
export function parseAddress(value: string): {
  name: string;
  address: string;
} {
  const trimmed = value.trim();
  const match = /^(.*)<([^>]+)>\s*$/.exec(trimmed);
  if (match) {
    const name = (match[1] ?? '').trim().replace(/^"|"$/g, '').trim();
    const address = (match[2] ?? '').trim();
    return { name: name || address, address };
  }
  return { name: trimmed, address: trimmed };
}

const normalizeMessageId = (value: string): string =>
  value
    .trim()
    .replace(/^<+|>+$/g, '')
    .trim()
    .toLowerCase();

/** Reply headers (`In-Reply-To` and `References`) as normalised message ids. */
function headerReferences(
  headers: Record<string, string> | undefined,
): string[] {
  const ids = new Set<string>();
  for (const [key, value] of Object.entries(headers ?? {})) {
    const name = key.toLowerCase();
    if (name !== 'in-reply-to' && name !== 'references') continue;
    if (typeof value !== 'string') continue;
    const tokens = value.match(/<[^<>]+>/g) ?? value.split(/\s+/);
    for (const token of tokens) {
      const id = normalizeMessageId(token);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/** The parent id plus the parent's own chain, for a reply's References. */
function replyReferences(data: EmailData, inReplyTo: string): string[] {
  const id = normalizeMessageId(inReplyTo);
  if (!id) return [];
  const parent = data.messages.find(
    (message) =>
      message.messageId && normalizeMessageId(message.messageId) === id,
  );
  const inherited = (parent?.references ?? [])
    .map(normalizeMessageId)
    .filter(Boolean);
  return [...new Set([...inherited, id])];
}

/** Resend sometimes uses `2026-04-03 22:13:42+00`; normalise to ISO. */
export function normalizeMailDate(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    return new Date().toISOString();
  }
  const raw = value.trim();
  let candidate = raw;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)) {
    candidate = raw.replace(' ', 'T');
    if (/[+-]\d{2}$/.test(candidate)) candidate = `${candidate}:00`;
  }
  const date = new Date(candidate);
  return Number.isNaN(date.getTime())
    ? new Date().toISOString()
    : date.toISOString();
}

const collapse = (value: string): string => value.replace(/\s+/g, ' ').trim();

const stripHtml = (html: string): string =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

const previewOf = (text: string): string => collapse(text).slice(0, 160);

function toAttachmentInfo(attachment: ResendAttachment): EmailAttachmentInfo {
  return {
    id: attachment.id,
    filename: attachment.filename || 'Attachment',
    contentType: attachment.content_type || 'application/octet-stream',
    size: typeof attachment.size === 'number' ? attachment.size : 0,
    disposition: attachment.content_disposition ?? null,
    contentId: attachment.content_id ?? null,
  };
}

const attachmentsOf = (
  value: ResendAttachment[] | undefined,
): EmailAttachmentInfo[] =>
  Array.isArray(value) ? value.map(toAttachmentInfo) : [];

/** A configured mailbox address matching any of these recipients. */
export function mailboxAddressFor(
  data: EmailData,
  addresses: string[],
): string | null {
  const known = new Map(
    data.mailboxes.map((mailbox) => [
      mailbox.address.toLowerCase(),
      mailbox.address,
    ]),
  );
  for (const value of addresses) {
    const address = parseAddress(value).address.toLowerCase();
    const match = known.get(address);
    if (match) return match;
  }
  return null;
}

/** The first mailbox used for receipts: billing first, then hello, then any. */
function receiptMailbox(data: EmailData): Mailbox | null {
  const preferred = ['billing', 'invoices', 'invoice', 'receipts', 'hello'];
  for (const local of preferred) {
    const found = data.mailboxes.find(
      (mailbox) => mailbox.local.toLowerCase() === local,
    );
    if (found) return found;
  }
  return data.mailboxes[0] ?? null;
}

function belongsToMailbox(data: EmailData, message: EmailSummary): boolean {
  const addresses = new Set(
    data.mailboxes.map((mailbox) => mailbox.address.toLowerCase()),
  );
  if (message.direction === 'inbound') {
    return [...message.to, ...message.cc].some((value) =>
      addresses.has(parseAddress(value).address.toLowerCase()),
    );
  }
  return addresses.has(parseAddress(message.from).address.toLowerCase());
}

/**
 * Inbox returns both directions so the mail page can put sent replies inside
 * their conversation threads; the page hides threads with no inbound mail.
 */
function matchesFolder(message: StoredEmail, folder: EmailFolder): boolean {
  if (folder === 'sent') return message.direction === 'outbound';
  return true;
}

function storedSummary(data: EmailData, message: StoredEmail): EmailSummary {
  return {
    id: message.id,
    direction: message.direction,
    mailbox: message.mailbox,
    from: message.from,
    to: message.to,
    cc: message.cc,
    subject: message.subject || '(No subject)',
    preview: message.preview || previewOf(message.text ?? ''),
    createdAt: normalizeMailDate(message.createdAt),
    read:
      message.direction === 'outbound' ||
      emailIsRead(data, message.direction, message.id),
    lastEvent: message.lastEvent ?? null,
    messageId: message.messageId ?? null,
    references: Array.isArray(message.references)
      ? message.references.map(normalizeMessageId).filter(Boolean)
      : [],
    attachments: message.attachments ?? [],
  };
}

function receivedSummary(
  data: EmailData,
  mailbox: string,
  item: ResendReceivedSummary,
): EmailSummary {
  return {
    id: item.id,
    direction: 'inbound',
    mailbox,
    from: item.from,
    to: item.to ?? [],
    cc: item.cc ?? [],
    subject: item.subject || '(No subject)',
    preview: '',
    createdAt: normalizeMailDate(item.created_at),
    read: emailIsRead(data, 'inbound', item.id),
    lastEvent: null,
    messageId: item.message_id ?? null,
    references: [],
    attachments: attachmentsOf(item.attachments),
  };
}

function sentSummary(
  data: EmailData,
  mailbox: string,
  item: ResendSentSummary,
): EmailSummary {
  return {
    id: item.id,
    direction: 'outbound',
    mailbox,
    from: item.from,
    to: item.to ?? [],
    cc: item.cc ?? [],
    subject: item.subject || '(No subject)',
    preview: '',
    createdAt: normalizeMailDate(item.created_at),
    read: true,
    lastEvent: item.last_event ?? null,
    messageId: item.message_id ?? null,
    references: [],
    attachments: [],
  };
}

function receivedDetail(
  data: EmailData,
  item: ResendReceivedDetail,
): EmailDetail {
  const recipients = [...(item.to ?? []), ...(item.cc ?? [])];
  const mailbox = mailboxAddressFor(data, recipients) ?? item.to?.[0] ?? '';
  return {
    ...receivedSummary(data, mailbox, item),
    from: item.headers?.from || item.from,
    html: item.html ?? null,
    text: item.text ?? null,
    messageId: item.message_id ?? null,
    references: headerReferences(item.headers),
    headers: item.headers ?? {},
    attachments: attachmentsOf(item.attachments),
    preview: previewOf(item.text ?? stripHtml(item.html ?? '')),
  };
}

function sentDetail(data: EmailData, item: ResendSentDetail): EmailDetail {
  const mailbox =
    mailboxAddressFor(data, [item.from]) ?? parseAddress(item.from).address;
  return {
    ...sentSummary(data, mailbox, item),
    html: item.html ?? null,
    text: item.text ?? null,
    messageId: item.message_id ?? null,
    references: headerReferences(item.headers),
    headers: item.headers ?? {},
    preview: previewOf(item.text ?? stripHtml(item.html ?? '')),
  };
}

function localDetail(data: EmailData, message: StoredEmail): EmailDetail {
  return {
    ...storedSummary(data, message),
    html: message.html ?? null,
    text: message.text ?? null,
    messageId: message.messageId ?? null,
    references: Array.isArray(message.references)
      ? message.references.map(normalizeMessageId).filter(Boolean)
      : [],
    headers: {},
    preview: message.preview || previewOf(message.text ?? ''),
  };
}

function mergeLocalBody(
  detail: EmailDetail,
  local: StoredEmail | undefined,
): EmailDetail {
  if (!local) return detail;
  return {
    ...detail,
    mailbox: detail.mailbox || local.mailbox,
    html: detail.html ?? local.html ?? null,
    text: detail.text ?? local.text ?? null,
    preview: detail.preview || local.preview || '',
    attachments:
      detail.attachments.length > 0 ? detail.attachments : local.attachments,
    messageId: detail.messageId ?? local.messageId ?? null,
    references:
      detail.references.length > 0
        ? detail.references
        : (local.references ?? []).map(normalizeMessageId).filter(Boolean),
  };
}

export interface MessageListResult {
  messages: EmailSummary[];
  warning?: string;
}

/** Short cache so the page, unread counts and refreshes share Resend lists. */
const LIST_CACHE_TTL_MS = 15_000;
const receivedCache = new Map<
  string,
  { at: number; data: ResendReceivedSummary[] }
>();
const receivedPending = new Map<string, Promise<ResendReceivedSummary[]>>();
let sentCache: { at: number; data: ResendSentSummary[] } = { at: 0, data: [] };
let sentPending: Promise<ResendSentSummary[]> | null = null;

export function clearMailCache(): void {
  receivedCache.clear();
  receivedPending.clear();
  sentCache = { at: 0, data: [] };
}

async function cachedReceived(
  address: string,
): Promise<ResendReceivedSummary[]> {
  const key = address.toLowerCase();
  const cached = receivedCache.get(key);
  if (cached && Date.now() - cached.at < LIST_CACHE_TTL_MS) return cached.data;
  const pending = receivedPending.get(key);
  if (pending) return pending;
  const task = listReceived(address).then(
    (data) => {
      receivedPending.delete(key);
      receivedCache.set(key, { at: Date.now(), data });
      return data;
    },
    (error: unknown) => {
      receivedPending.delete(key);
      throw error;
    },
  );
  receivedPending.set(key, task);
  return task;
}

async function cachedSent(): Promise<ResendSentSummary[]> {
  if (sentCache.at > 0 && Date.now() - sentCache.at < LIST_CACHE_TTL_MS) {
    return sentCache.data;
  }
  if (sentPending) return sentPending;
  const task = listSent().then(
    (data) => {
      sentPending = null;
      sentCache = { at: Date.now(), data };
      return data;
    },
    (error: unknown) => {
      sentPending = null;
      throw error;
    },
  );
  sentPending = task;
  return task;
}

/**
 * Permanently remove a message from this site. The Resend API has no delete
 * endpoint for sent or received emails, so the Resend copy stays there.
 */
export async function deleteMessageForever(
  config: Config,
  direction: EmailDirection,
  id: string,
): Promise<void> {
  await deleteEmailMessage(config, direction, id);
  clearMailCache();
}

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Permanently remove messages that have been in Trash for 30 days. */
export async function purgeExpiredTrash(config: Config): Promise<void> {
  const data = await readEmailData(config);
  if (data.trashedIds.length === 0) return;
  const now = Date.now();
  const expired = data.trashedIds.filter((key) => {
    const stamp = data.trashedAt[key];
    const time = stamp ? Date.parse(stamp) : NaN;
    return !Number.isFinite(time) || now - time >= TRASH_RETENTION_MS;
  });
  for (const key of expired) {
    const separator = key.indexOf(':');
    const direction = key.slice(0, separator);
    const id = key.slice(separator + 1);
    if ((direction !== 'inbound' && direction !== 'outbound') || !id) continue;
    await deleteMessageForever(config, direction, id);
  }
}

export async function listMessages(
  config: Config,
  address: string,
  folder: EmailFolder,
  query = '',
): Promise<MessageListResult> {
  await purgeExpiredTrash(config);
  const data = await readEmailData(config);
  const mailbox = data.mailboxes.find(
    (entry) => entry.address.toLowerCase() === address.toLowerCase(),
  );
  if (!mailbox) throw new HttpError(404, 'Mailbox not found');

  const local = data.messages.filter(
    (message) =>
      message.mailbox.toLowerCase() === mailbox.address.toLowerCase() &&
      matchesFolder(message, folder) &&
      (folder === 'trash'
        ? emailIsTrashed(data, message.direction, message.id)
        : !emailIsTrashed(data, message.direction, message.id)),
  );
  const merged = new Map<string, EmailSummary>();
  for (const message of local) {
    merged.set(
      `${message.direction}:${message.id}`,
      storedSummary(data, message),
    );
  }

  let warning: string | undefined;
  if (resendConfigured()) {
    // Sent mail is needed in every folder so Inbox threads include replies.
    // Fetch received and sent lists together and share them for a few seconds.
    const [receivedResult, sentResult] = await Promise.all([
      folder !== 'sent'
        ? cachedReceived(mailbox.address).then(
            (items) => ({ items }),
            (error: unknown) => ({ error }),
          )
        : Promise.resolve(null),
      cachedSent().then(
        (items) => ({ items }),
        (error: unknown) => ({ error }),
      ),
    ]);
    if (receivedResult) {
      if ('error' in receivedResult) {
        const error = receivedResult.error;
        warning =
          error instanceof HttpError
            ? error.message
            : 'Could not load received mail from Resend';
        console.error('Resend received list failed:', (error as Error).message);
      } else {
        for (const item of receivedResult.items) {
          const key = `inbound:${item.id}`;
          if (!merged.has(key)) {
            merged.set(key, receivedSummary(data, mailbox.address, item));
          }
        }
      }
    }
    if ('error' in sentResult) {
      const error = sentResult.error;
      warning =
        error instanceof HttpError
          ? error.message
          : 'Could not load sent mail from Resend';
      console.error('Resend sent list failed:', (error as Error).message);
    } else {
      for (const item of sentResult.items) {
        const from = parseAddress(item.from).address.toLowerCase();
        if (from !== mailbox.address.toLowerCase()) continue;
        const key = `outbound:${item.id}`;
        if (merged.has(key)) {
          const existing = merged.get(key);
          if (existing) {
            merged.set(key, {
              ...existing,
              lastEvent: item.last_event ?? existing.lastEvent,
            });
          }
          continue;
        }
        merged.set(key, sentSummary(data, mailbox.address, item));
      }
    }
  }

  const needle = query.trim().toLowerCase();
  const messages = [...merged.values()]
    .filter((message) => !emailIsDeleted(data, message.direction, message.id))
    .filter((message) =>
      folder === 'trash'
        ? emailIsTrashed(data, message.direction, message.id)
        : !emailIsTrashed(data, message.direction, message.id),
    )
    .filter((message) => {
      if (!needle) return true;
      return [message.from, message.subject, message.preview, ...message.to]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return warning ? { messages, warning } : { messages };
}

/** Count unread inbound mail for one mailbox without loading sent mail. */
async function unreadForMailbox(
  data: EmailData,
  mailbox: Mailbox,
): Promise<number> {
  const ids = new Set<string>();
  for (const message of data.messages) {
    if (message.direction !== 'inbound') continue;
    if (message.mailbox.toLowerCase() !== mailbox.address.toLowerCase()) {
      continue;
    }
    if (emailIsTrashed(data, 'inbound', message.id)) continue;
    if (emailIsDeleted(data, 'inbound', message.id)) continue;
    ids.add(message.id);
  }
  if (resendConfigured()) {
    try {
      const received = await cachedReceived(mailbox.address);
      for (const item of received) ids.add(item.id);
    } catch (error) {
      console.error('Resend received list failed:', (error as Error).message);
    }
  }
  let count = 0;
  for (const id of ids) {
    if (!emailIsRead(data, 'inbound', id)) count += 1;
  }
  return count;
}

export async function unreadCounts(
  config: Config,
): Promise<Record<string, number>> {
  await purgeExpiredTrash(config);
  const data = await readEmailData(config);
  const entries = await Promise.all(
    data.mailboxes.map(async (mailbox) => {
      try {
        return [
          mailbox.address.toLowerCase(),
          await unreadForMailbox(data, mailbox),
        ] as const;
      } catch {
        return [mailbox.address.toLowerCase(), 0] as const;
      }
    }),
  );
  return Object.fromEntries(entries);
}

export async function getMessage(
  config: Config,
  id: string,
  direction: EmailDirection,
): Promise<EmailDetail> {
  const data = await readEmailData(config);
  if (emailIsDeleted(data, direction, id)) {
    throw new HttpError(404, 'Message not found');
  }
  const local = data.messages.find(
    (message) => message.id === id && message.direction === direction,
  );
  let detail: EmailDetail | null = null;

  if (resendConfigured()) {
    try {
      detail =
        direction === 'inbound'
          ? receivedDetail(data, await getReceived(id))
          : sentDetail(data, await getSent(id));
    } catch (error) {
      if (!local) {
        if (error instanceof HttpError && error.status === 404) {
          throw new HttpError(404, 'Message not found');
        }
        if (error instanceof HttpError && error.status === 503) throw error;
        throw new HttpError(
          502,
          error instanceof HttpError
            ? error.message
            : 'Could not load this message from Resend',
        );
      }
      console.error('Resend message fetch failed:', (error as Error).message);
    }
  }

  if (!detail && local) detail = localDetail(data, local);
  if (!detail) throw new HttpError(404, 'Message not found');

  detail = mergeLocalBody(detail, local);
  if (!belongsToMailbox(data, detail)) {
    throw new HttpError(404, 'Message not found');
  }
  return detail;
}

export interface SendMessageInput {
  mailbox?: unknown;
  to?: unknown;
  cc?: unknown;
  subject?: unknown;
  body?: unknown;
  branded?: unknown;
  inReplyTo?: unknown;
}

const stringField = (
  value: unknown,
  field: string,
  max: number,
  required = false,
): string => {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${field} is required`);
    return '';
  }
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field} must be text`);
  }
  const result = value.trim();
  if (required && !result) throw new HttpError(400, `${field} is required`);
  if (result.length > max) {
    throw new HttpError(400, `${field} is longer than ${max} characters`);
  }
  return result;
};

const recipientList = (value: unknown, field: string): string[] => {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field} must be text`);
  }
  const entries = value
    .split(/[,;]/)
    .map((entry) => parseAddress(entry).address.trim())
    .filter(Boolean);
  if (entries.length > 10) {
    throw new HttpError(400, `${field} takes at most 10 addresses`);
  }
  for (const address of entries) {
    if (!EMAIL_PATTERN.test(address) || address.length > 200) {
      throw new HttpError(400, `${address} is not a valid email address`);
    }
  }
  return entries.map((address) => address.toLowerCase());
};

const resolveMailbox = (data: EmailData, value: unknown): Mailbox => {
  const wanted = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const mailbox = data.mailboxes.find(
    (entry) =>
      entry.id.toLowerCase() === wanted ||
      entry.address.toLowerCase() === wanted,
  );
  if (!mailbox) throw new HttpError(400, 'Choose a mailbox to send from');
  return mailbox;
};

export interface RenderedMessageInput {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  branded: boolean;
  inReplyTo: string;
}

function parseMessageInput(
  data: EmailData,
  input: SendMessageInput,
  requireRecipient = true,
): { mailbox: Mailbox } & RenderedMessageInput {
  const mailbox = resolveMailbox(data, input.mailbox);
  const to = recipientList(input.to, 'To');
  if (requireRecipient && to.length === 0) {
    throw new HttpError(400, 'Add at least one recipient');
  }
  const cc = recipientList(input.cc, 'Cc');
  const subject = stringField(input.subject, 'Subject', 200, true);
  const body = stringField(input.body, 'Message', 20_000, true);
  const branded = input.branded !== false;
  const inReplyTo = stringField(input.inReplyTo, 'Reply id', 300);
  return { mailbox, to, cc, subject, body, branded, inReplyTo };
}

export async function previewMessage(
  config: Config,
  input: SendMessageInput,
): Promise<{ html: string; subject: string }> {
  const data = await readEmailData(config);
  const parsed = parseMessageInput(data, input, false);
  const settings = await readSettings(config.dataDir);
  const rendered = renderMessageEmail({
    settings,
    mailboxName: parsed.mailbox.name,
    mailboxAddress: parsed.mailbox.address,
    subject: parsed.subject,
    body: parsed.body,
    branded: parsed.branded,
    domain: config.emailDomain,
  });
  return { html: rendered.html, subject: rendered.subject };
}

export async function sendMessage(
  config: Config,
  input: SendMessageInput,
): Promise<{ id: string; message: EmailSummary }> {
  if (!resendConfigured()) {
    throw new HttpError(503, 'RESEND_API_KEY is not configured');
  }
  const data = await readEmailData(config);
  const parsed = parseMessageInput(data, input);
  const settings = await readSettings(config.dataDir);
  const rendered = renderMessageEmail({
    settings,
    mailboxName: parsed.mailbox.name,
    mailboxAddress: parsed.mailbox.address,
    subject: parsed.subject,
    body: parsed.body,
    branded: parsed.branded,
    domain: config.emailDomain,
  });
  const from = `${parsed.mailbox.name} <${parsed.mailbox.address}>`;
  const replyRefs = parsed.inReplyTo
    ? replyReferences(data, parsed.inReplyTo)
    : [];
  const headers: Record<string, string> = {};
  if (parsed.inReplyTo) {
    headers['In-Reply-To'] = parsed.inReplyTo;
    headers.References = replyRefs.join(' ');
  }

  const sent = await sendEmail({
    from,
    to: parsed.to,
    cc: parsed.cc,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers,
  });

  const stored: StoredEmail = {
    id: sent.id,
    direction: 'outbound',
    mailbox: parsed.mailbox.address,
    from,
    to: parsed.to,
    cc: parsed.cc,
    bcc: [],
    subject: rendered.subject,
    preview: rendered.preview,
    html: rendered.html,
    text: rendered.text,
    createdAt: new Date().toISOString(),
    messageId: null,
    references: replyRefs,
    lastEvent: 'sent',
    attachments: [],
  };
  await storeEmailMessage(config, stored);
  clearMailCache();
  const fresh = await readEmailData(config);
  const message = storedSummary(fresh, stored) ?? {
    id: stored.id,
    direction: 'outbound' as const,
    mailbox: stored.mailbox,
    from: stored.from,
    to: stored.to,
    cc: stored.cc,
    subject: stored.subject,
    preview: stored.preview,
    createdAt: stored.createdAt,
    read: true,
    lastEvent: 'sent',
    messageId: null,
    references: replyRefs,
    attachments: [],
  };
  return { id: sent.id, message };
}

export interface ReceiptResult {
  receiptNumber: string;
  sentAt: string;
  sentTo: string;
}

/** Send the branded receipt for a paid invoice and remember it on the invoice. */
export async function sendInvoiceReceipt(
  config: Config,
  invoice: Invoice,
  email: string,
  origin: string,
): Promise<ReceiptResult> {
  if (!resendConfigured()) {
    throw new HttpError(503, 'RESEND_API_KEY is not configured');
  }
  const data = await readEmailData(config);
  const mailbox = receiptMailbox(data);
  if (!mailbox) {
    throw new HttpError(
      503,
      'Add a mailbox in Admin → Email before sending receipts',
    );
  }
  const settings = await readSettings(config.dataDir);
  const receiptNumber = invoice.receiptNumber || receiptNumberFor(invoice);
  const sentAt = new Date().toISOString();
  const invoiceUrl = config.invoiceOrigin
    ? `${config.invoiceOrigin}/${invoice.id}`
    : `${origin.replace(/\/+$/, '')}/invoice/${invoice.id}`;
  const rendered = renderReceiptEmail({
    settings,
    receiptNumber,
    invoiceNumber: invoice.number,
    clientName: invoice.clientName,
    description: invoice.description,
    amount: invoice.amount,
    currency: invoice.currency,
    paidAt: invoice.paidAt ?? sentAt,
    notes: invoice.notes,
    invoiceUrl,
    domain: config.emailDomain,
  });
  const from = `${mailbox.name} <${mailbox.address}>`;
  const sent = await sendEmail({
    from,
    to: [email],
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });
  const stored: StoredEmail = {
    id: sent.id,
    direction: 'outbound',
    mailbox: mailbox.address,
    from,
    to: [email],
    cc: [],
    bcc: [],
    subject: rendered.subject,
    preview: rendered.preview,
    html: rendered.html,
    text: rendered.text,
    createdAt: sentAt,
    messageId: null,
    lastEvent: 'sent',
    attachments: [],
  };
  await storeEmailMessage(config, stored);
  clearMailCache();
  await recordInvoiceReceipt(config.dataDir, invoice.id, {
    number: receiptNumber,
    email,
    sentAt,
  });
  return { receiptNumber, sentAt, sentTo: email };
}

/** Fill a stored inbound message with its body after the webhook arrives. */
export async function hydrateInbound(
  config: Config,
  id: string,
): Promise<void> {
  if (!resendConfigured()) return;
  const item = await getReceived(id);
  const data = await readEmailData(config);
  const existing = data.messages.find(
    (message) => message.id === id && message.direction === 'inbound',
  );
  const detail = receivedDetail(data, item);
  await storeEmailMessage(
    config,
    {
      id,
      direction: 'inbound',
      mailbox: detail.mailbox || existing?.mailbox || '',
      from: detail.from,
      to: detail.to,
      cc: detail.cc,
      bcc: item.bcc ?? [],
      subject: detail.subject,
      preview: detail.preview,
      html: detail.html,
      text: detail.text,
      createdAt: detail.createdAt,
      messageId: detail.messageId,
      references: headerReferences(item.headers),
      lastEvent: null,
      attachments: detail.attachments,
    },
    { merge: true },
  );
}

interface ReceivedEventData {
  email_id?: unknown;
  from?: unknown;
  to?: unknown;
  cc?: unknown;
  bcc?: unknown;
  subject?: unknown;
  created_at?: unknown;
  message_id?: unknown;
  attachments?: unknown;
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];

/** Record an `email.received` webhook event, then fetch its body in the background. */
export async function recordReceivedEvent(
  config: Config,
  payload: unknown,
): Promise<string | null> {
  const raw = (payload ?? {}) as ReceivedEventData;
  const id = typeof raw.email_id === 'string' ? raw.email_id.trim() : '';
  if (!id) return null;
  const data = await readEmailData(config);
  const to = stringList(raw.to);
  const cc = stringList(raw.cc);
  const bcc = stringList(raw.bcc);
  const attachments: EmailAttachmentInfo[] = Array.isArray(raw.attachments)
    ? raw.attachments
        .filter(
          (entry): entry is ResendAttachment =>
            Boolean(entry) &&
            typeof (entry as ResendAttachment).id === 'string',
        )
        .map(toAttachmentInfo)
    : [];
  const mailbox =
    mailboxAddressFor(data, [...to, ...cc, ...bcc]) ?? to[0] ?? '';
  await storeEmailMessage(
    config,
    {
      id,
      direction: 'inbound',
      mailbox,
      from: typeof raw.from === 'string' ? raw.from : '',
      to,
      cc,
      bcc,
      subject:
        typeof raw.subject === 'string' && raw.subject.trim()
          ? raw.subject
          : '(No subject)',
      preview: '',
      html: null,
      text: null,
      createdAt: normalizeMailDate(raw.created_at),
      messageId: typeof raw.message_id === 'string' ? raw.message_id : null,
      lastEvent: null,
      attachments,
    },
    { merge: true },
  );
  clearMailCache();
  void hydrateInbound(config, id).catch((error: Error) =>
    console.error('Email body fetch failed:', error.message),
  );
  return id;
}
