/**
 * The email side's small store in MongoDB.
 *
 * Resend keeps the real mailboxes and message bodies; this document keeps the
 * owner's configuration (mailboxes and the trusted-access list), a copy of
 * messages this server sent, metadata for received messages, and which
 * messages were read.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Config } from './config.ts';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';

export const EMAIL_ACCESS_ROLES = ['partner', 'moderator', 'trusted'] as const;
export type EmailAccessRole = (typeof EMAIL_ACCESS_ROLES)[number];

export interface Mailbox {
  id: string;
  /** Local part, without the `@domain`. */
  local: string;
  address: string;
  name: string;
  /** Avatar colour in the mail page. */
  color: string;
  createdAt: string;
}

export interface EmailAccessEntry {
  id: string;
  discordId: string;
  /** A friendly name such as "Alex" or "Twitch mod team". */
  label: string;
  role: EmailAccessRole;
  /** One mailbox address this person may use; empty means every mailbox. */
  mailbox?: string;
  createdAt: string;
}

export interface EmailAttachmentInfo {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  disposition: string | null;
  contentId: string | null;
}

export interface StoredEmail {
  id: string;
  direction: 'inbound' | 'outbound';
  mailbox: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  preview: string;
  html: string | null;
  text: string | null;
  createdAt: string;
  messageId: string | null;
  /** Message ids from In-Reply-To and References, normalised. */
  references?: string[];
  lastEvent: string | null;
  attachments: EmailAttachmentInfo[];
}

export interface EmailData {
  mailboxes: Mailbox[];
  access: EmailAccessEntry[];
  messages: StoredEmail[];
  readIds: string[];
  /** Keys (`direction:id`) of messages in Trash. */
  trashedIds: string[];
  /** When each trashed message moved to Trash, keyed by `direction:id`. */
  trashedAt: Record<string, string>;
  /** Keys (`direction:id`) of messages the owner removed from the mail page. */
  deletedIds: string[];
}

const MAILBOX_COLORS = [
  '#4f7cff',
  '#22c55e',
  '#f59e0b',
  '#a78bfa',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#14b8a6',
];

const stores = new Map<string, JsonStore<EmailData>>();

function defaultMailbox(domain: string): Mailbox {
  return {
    id: 'mb_hello',
    local: 'hello',
    address: `hello@${domain}`,
    name: 'Nyxen',
    color: MAILBOX_COLORS[0] ?? '#4f7cff',
    createdAt: new Date().toISOString(),
  };
}

function defaults(config: Config): EmailData {
  return {
    mailboxes: [defaultMailbox(config.emailDomain)],
    access: [],
    messages: [],
    readIds: [],
    trashedIds: [],
    trashedAt: {},
    deletedIds: [],
  };
}

function normalize(config: Config, stored: Partial<EmailData>): EmailData {
  const base = defaults(config);
  const mailboxes = Array.isArray(stored.mailboxes)
    ? stored.mailboxes
        .filter(
          (entry): entry is Mailbox =>
            Boolean(entry) &&
            typeof entry.address === 'string' &&
            typeof entry.id === 'string',
        )
        .map((entry, index) => ({
          ...entry,
          local:
            typeof entry.local === 'string'
              ? entry.local
              : (entry.address.split('@')[0] ?? ''),
          name: typeof entry.name === 'string' ? entry.name : entry.address,
          color:
            typeof entry.color === 'string' &&
            /^#[0-9a-fA-F]{6}$/.test(entry.color)
              ? entry.color
              : (MAILBOX_COLORS[index % MAILBOX_COLORS.length] ?? '#4f7cff'),
          createdAt:
            typeof entry.createdAt === 'string'
              ? entry.createdAt
              : new Date().toISOString(),
        }))
    : base.mailboxes;
  const access = Array.isArray(stored.access)
    ? stored.access
        .filter(
          (entry): entry is EmailAccessEntry =>
            Boolean(entry) &&
            typeof entry.discordId === 'string' &&
            typeof entry.id === 'string',
        )
        .map((entry) => ({
          ...entry,
          mailbox: typeof entry.mailbox === 'string' ? entry.mailbox : '',
        }))
    : [];
  const messages = Array.isArray(stored.messages)
    ? stored.messages.filter(
        (entry): entry is StoredEmail =>
          Boolean(entry) &&
          typeof entry.id === 'string' &&
          (entry.direction === 'inbound' || entry.direction === 'outbound'),
      )
    : [];
  const readIds = Array.isArray(stored.readIds)
    ? stored.readIds.filter((id): id is string => typeof id === 'string')
    : [];
  const trashedIds = Array.isArray(stored.trashedIds)
    ? stored.trashedIds.filter((id): id is string => typeof id === 'string')
    : [];
  const rawTrashedAt =
    stored.trashedAt && typeof stored.trashedAt === 'object'
      ? stored.trashedAt
      : {};
  const trashedAt: Record<string, string> = {};
  for (const key of trashedIds) {
    const value = rawTrashedAt[key];
    trashedAt[key] =
      typeof value === 'string' && Number.isFinite(Date.parse(value))
        ? value
        : new Date().toISOString();
  }
  const deletedIds = Array.isArray(stored.deletedIds)
    ? stored.deletedIds.filter((id): id is string => typeof id === 'string')
    : [];
  return {
    mailboxes: mailboxes.length > 0 ? mailboxes : base.mailboxes,
    access,
    messages,
    readIds,
    trashedIds,
    trashedAt,
    deletedIds,
  };
}

function storeFor(config: Config): JsonStore<EmailData> {
  const key = `${config.dataDir}:${config.emailDomain}`;
  let store = stores.get(key);
  if (!store) {
    store = new JsonStore<EmailData>(
      path.join(config.dataDir, 'email.json'),
      defaults(config),
    );
    stores.set(key, store);
  }
  return store;
}

/** Read the store and fill in any fields an older file may not have. */
export async function readEmailData(config: Config): Promise<EmailData> {
  return normalize(config, await storeFor(config).read());
}

async function updateEmailData(
  config: Config,
  change: (current: EmailData) => EmailData,
): Promise<EmailData> {
  const store = storeFor(config);
  const next = await store.update((current) =>
    change(normalize(config, current)),
  );
  return normalize(config, next);
}

const text = (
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
    throw new HttpError(400, `${field} must be a string`);
  }
  const result = value.trim();
  if (required && !result) throw new HttpError(400, `${field} is required`);
  if (result.length > max) {
    throw new HttpError(400, `${field} is longer than ${max} characters`);
  }
  return result;
};

export const emailKey = (
  direction: 'inbound' | 'outbound',
  id: string,
): string => `${direction}:${id}`;

export function emailIsRead(
  data: EmailData,
  direction: 'inbound' | 'outbound',
  id: string,
): boolean {
  return data.readIds.includes(emailKey(direction, id));
}

export function emailIsTrashed(
  data: EmailData,
  direction: 'inbound' | 'outbound',
  id: string,
): boolean {
  return data.trashedIds.includes(emailKey(direction, id));
}

export function emailIsDeleted(
  data: EmailData,
  direction: 'inbound' | 'outbound',
  id: string,
): boolean {
  return data.deletedIds.includes(emailKey(direction, id));
}

/** Move one message to Trash; it can be restored later. */
export async function trashEmailMessage(
  config: Config,
  direction: 'inbound' | 'outbound',
  id: string,
): Promise<void> {
  await updateEmailData(config, (current) => {
    const key = emailKey(direction, id);
    const now = new Date().toISOString();
    const trashedIds = current.trashedIds.includes(key)
      ? current.trashedIds
      : [...current.trashedIds, key].slice(-5000);
    const trashedAt: Record<string, string> = {};
    for (const entry of trashedIds) {
      trashedAt[entry] = current.trashedAt[entry] ?? now;
    }
    return {
      ...current,
      trashedIds,
      trashedAt,
    };
  });
}

/** Take one message out of Trash and put it back in its folders. */
export async function restoreEmailMessage(
  config: Config,
  direction: 'inbound' | 'outbound',
  id: string,
): Promise<void> {
  await updateEmailData(config, (current) => {
    const key = emailKey(direction, id);
    const trashedAt = { ...current.trashedAt };
    delete trashedAt[key];
    return {
      ...current,
      trashedIds: current.trashedIds.filter((entry) => entry !== key),
      trashedAt,
    };
  });
}

/** Remove one message from Trash for good and forget its local copy. */
export async function deleteEmailMessage(
  config: Config,
  direction: 'inbound' | 'outbound',
  id: string,
): Promise<void> {
  await updateEmailData(config, (current) => {
    const key = emailKey(direction, id);
    const trashedAt = { ...current.trashedAt };
    delete trashedAt[key];
    return {
      ...current,
      trashedIds: current.trashedIds.filter((entry) => entry !== key),
      trashedAt,
      deletedIds: current.deletedIds.includes(key)
        ? current.deletedIds
        : [...current.deletedIds, key].slice(-5000),
      messages: current.messages.filter(
        (message) => !(message.id === id && message.direction === direction),
      ),
      readIds: current.readIds.filter((entry) => entry !== key),
    };
  });
}

/** Add or update one stored message. New messages go to the front. */
export async function storeEmailMessage(
  config: Config,
  message: StoredEmail,
  options: { merge?: boolean } = {},
): Promise<void> {
  await updateEmailData(config, (current) => {
    const index = current.messages.findIndex(
      (entry) =>
        entry.id === message.id && entry.direction === message.direction,
    );
    const messages = [...current.messages];
    if (index >= 0 && options.merge) {
      const existing = messages[index];
      messages[index] = {
        ...existing,
        ...message,
        // Keep a cached body when a newer metadata-only event has none.
        html: message.html ?? existing?.html ?? null,
        text: message.text ?? existing?.text ?? null,
        preview: message.preview || existing?.preview || '',
        messageId: message.messageId ?? existing?.messageId ?? null,
        references:
          message.references && message.references.length > 0
            ? message.references
            : (existing?.references ?? []),
        attachments:
          message.attachments.length > 0
            ? message.attachments
            : (existing?.attachments ?? []),
      };
    } else if (index >= 0) {
      messages[index] = message;
    } else {
      messages.unshift(message);
    }
    messages.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...current, messages: messages.slice(0, 500) };
  });
}

/** Mark one message read; the list is capped so the document stays small. */
export async function markEmailRead(
  config: Config,
  direction: 'inbound' | 'outbound',
  id: string,
): Promise<void> {
  await updateEmailData(config, (current) => {
    const key = emailKey(direction, id);
    if (current.readIds.includes(key)) return current;
    return {
      ...current,
      readIds: [...current.readIds, key].slice(-2000),
    };
  });
}

export async function addMailbox(
  config: Config,
  input: Record<string, unknown>,
): Promise<Mailbox> {
  const local = text(input.local, 'Mailbox address', 40, true).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9._-]{0,29}[a-z0-9])?$/.test(local)) {
    throw new HttpError(
      400,
      'Use letters, numbers, dots, dashes or underscores for the address',
    );
  }
  const name = text(input.name, 'Display name', 60) || 'Nyxen';
  const address = `${local}@${config.emailDomain}`;

  let created: Mailbox | null = null;
  await updateEmailData(config, (current) => {
    if (
      current.mailboxes.some(
        (mailbox) => mailbox.address.toLowerCase() === address.toLowerCase(),
      )
    ) {
      throw new HttpError(409, `${address} already exists`);
    }
    const mailbox: Mailbox = {
      id: `mb_${randomBytes(4).toString('hex')}`,
      local,
      address,
      name,
      color:
        MAILBOX_COLORS[current.mailboxes.length % MAILBOX_COLORS.length] ??
        '#4f7cff',
      createdAt: new Date().toISOString(),
    };
    created = mailbox;
    return { ...current, mailboxes: [...current.mailboxes, mailbox] };
  });
  if (!created) throw new HttpError(500, 'Mailbox could not be stored');
  return created;
}

export async function removeMailbox(config: Config, id: string): Promise<void> {
  await updateEmailData(config, (current) => {
    const mailboxes = current.mailboxes.filter((mailbox) => mailbox.id !== id);
    if (mailboxes.length === current.mailboxes.length) {
      throw new HttpError(404, 'Mailbox not found');
    }
    if (mailboxes.length === 0) {
      throw new HttpError(400, 'Keep at least one mailbox');
    }
    return { ...current, mailboxes };
  });
}

export async function addEmailAccess(
  config: Config,
  input: Record<string, unknown>,
): Promise<EmailAccessEntry> {
  const discordId = text(input.discordId, 'Discord ID', 25, true);
  if (!/^\d{5,25}$/.test(discordId)) {
    throw new HttpError(400, 'A Discord ID is a number, copied from Discord');
  }
  const label = text(input.label, 'Name', 60);
  const wantedMailbox = text(input.mailbox, 'Mailbox', 200);
  const role = String(input.role ?? 'trusted') as EmailAccessRole;
  if (!EMAIL_ACCESS_ROLES.includes(role)) {
    throw new HttpError(400, 'role must be partner, moderator or trusted');
  }

  let created: EmailAccessEntry | null = null;
  await updateEmailData(config, (current) => {
    if (current.access.some((entry) => entry.discordId === discordId)) {
      throw new HttpError(409, 'That Discord account is already allowed');
    }
    let mailbox = '';
    if (wantedMailbox) {
      const match = current.mailboxes.find(
        (entry) =>
          entry.address.toLowerCase() === wantedMailbox.toLowerCase() ||
          entry.id.toLowerCase() === wantedMailbox.toLowerCase(),
      );
      if (!match) {
        throw new HttpError(
          400,
          'Choose a mailbox that exists, or all mailboxes',
        );
      }
      mailbox = match.address;
    }
    const entry: EmailAccessEntry = {
      id: `ea_${randomBytes(4).toString('hex')}`,
      discordId,
      label,
      role,
      mailbox,
      createdAt: new Date().toISOString(),
    };
    created = entry;
    return { ...current, access: [...current.access, entry] };
  });
  if (!created) throw new HttpError(500, 'Access could not be stored');
  return created;
}

export async function updateEmailAccess(
  config: Config,
  id: string,
  input: Record<string, unknown>,
): Promise<EmailAccessEntry> {
  if (input.mailbox === undefined) {
    throw new HttpError(400, 'mailbox is required');
  }
  const wantedMailbox = text(input.mailbox, 'Mailbox', 200);
  let updated: EmailAccessEntry | null = null;
  await updateEmailData(config, (current) => {
    const index = current.access.findIndex((entry) => entry.id === id);
    if (index < 0) throw new HttpError(404, 'Access entry not found');
    const existing = current.access[index];
    if (!existing) throw new HttpError(404, 'Access entry not found');
    let mailbox = '';
    if (wantedMailbox) {
      const match = current.mailboxes.find(
        (entry) =>
          entry.address.toLowerCase() === wantedMailbox.toLowerCase() ||
          entry.id.toLowerCase() === wantedMailbox.toLowerCase(),
      );
      if (!match) {
        throw new HttpError(
          400,
          'Choose a mailbox that exists, or all mailboxes',
        );
      }
      mailbox = match.address;
    }
    const next: EmailAccessEntry = { ...existing, mailbox };
    updated = next;
    const access = [...current.access];
    access[index] = next;
    return { ...current, access };
  });
  if (!updated) throw new HttpError(500, 'Access could not be updated');
  return updated;
}

export async function removeEmailAccess(
  config: Config,
  id: string,
): Promise<void> {
  await updateEmailData(config, (current) => {
    const access = current.access.filter((entry) => entry.id !== id);
    if (access.length === current.access.length) {
      throw new HttpError(404, 'Access entry not found');
    }
    return { ...current, access };
  });
}

export async function findEmailAccess(
  config: Config,
  discordId: string,
): Promise<EmailAccessEntry | null> {
  const data = await readEmailData(config);
  return data.access.find((entry) => entry.discordId === discordId) ?? null;
}
