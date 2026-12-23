/**
 * The small piece of Resend this site uses: send mail, read mail and verify
 * incoming webhooks.
 *
 * Everything talks to Resend's REST API with plain `fetch`, so no SDK is
 * bundled. The API key and webhook signing secret stay in the server's
 * environment and never reach a page.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from './http/response.ts';

const API = 'https://api.resend.com';
const TIMEOUT_MS = 20_000;
const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export const resendKey = (): string => process.env.RESEND_API_KEY?.trim() ?? '';
export const resendWebhookSecret = (): string =>
  process.env.RESEND_WEBHOOK_SECRET?.trim() ?? '';
export const resendConfigured = (): boolean => Boolean(resendKey());

export interface ResendAttachment {
  id: string;
  filename?: string;
  content_type?: string;
  size?: number;
  content_disposition?: string | null;
  content_id?: string | null;
  download_url?: string;
  expires_at?: string;
}

export interface ResendReceivedSummary {
  id: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  from: string;
  created_at: string;
  subject?: string;
  message_id?: string;
  attachments?: ResendAttachment[];
}

export interface ResendSentSummary {
  id: string;
  to?: string[] | null;
  cc?: string[] | null;
  bcc?: string[] | null;
  reply_to?: string[] | null;
  from: string;
  created_at: string;
  subject?: string;
  message_id?: string;
  last_event?: string | null;
}

export interface ResendSentDetail extends ResendSentSummary {
  html?: string | null;
  text?: string | null;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
}

export interface ResendReceivedDetail extends ResendReceivedSummary {
  html?: string | null;
  text?: string | null;
  html_format?: string;
  headers?: Record<string, string>;
  reply_to?: string[];
}

export interface ResendList<T> {
  object?: string;
  has_more?: boolean;
  data?: T[];
}

interface ResendErrorBody {
  statusCode?: number;
  name?: string;
  message?: string;
}

/** One API call. A refused call becomes a clear 502 for the page. */
export async function resendRequest<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const key = resendKey();
  if (!key) throw new HttpError(503, 'RESEND_API_KEY is not configured');

  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${key}`,
        accept: 'application/json',
        ...(init.body === undefined
          ? {}
          : { 'content-type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Resend');
  }

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const detail = (payload as ResendErrorBody | null)?.message;
    if (response.status === 401) {
      throw new HttpError(502, 'Resend rejected RESEND_API_KEY');
    }
    throw new HttpError(
      502,
      detail ? `Resend: ${detail}` : `Resend returned HTTP ${response.status}`,
    );
  }

  return payload as T;
}

export interface SendEmailInput {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  replyTo?: string[];
  headers?: Record<string, string>;
}

/** Send one email and return Resend's id. */
export async function sendEmail(
  input: SendEmailInput,
): Promise<{ id: string }> {
  const body: Record<string, unknown> = {
    from: input.from,
    to: input.to,
    subject: input.subject,
  };
  if (input.cc?.length) body.cc = input.cc;
  if (input.bcc?.length) body.bcc = input.bcc;
  if (input.html !== undefined) body.html = input.html;
  if (input.text !== undefined) body.text = input.text;
  if (input.replyTo?.length) body.reply_to = input.replyTo;
  if (input.headers && Object.keys(input.headers).length > 0) {
    body.headers = input.headers;
  }
  return resendRequest<{ id: string }>('/emails', {
    method: 'POST',
    body,
  });
}

export async function listReceived(
  address: string,
): Promise<ResendReceivedSummary[]> {
  const query = new URLSearchParams({ to: address, limit: '100' });
  const data = await resendRequest<ResendList<ResendReceivedSummary>>(
    `/emails/receiving?${query.toString()}`,
  );
  return data.data ?? [];
}

export async function listSent(): Promise<ResendSentSummary[]> {
  const data =
    await resendRequest<ResendList<ResendSentSummary>>('/emails?limit=100');
  return data.data ?? [];
}

export async function getReceived(id: string): Promise<ResendReceivedDetail> {
  return resendRequest<ResendReceivedDetail>(
    `/emails/receiving/${encodeURIComponent(id)}`,
  );
}

export async function getSent(id: string): Promise<ResendSentDetail> {
  return resendRequest<ResendSentDetail>(`/emails/${encodeURIComponent(id)}`);
}

export async function getReceivedAttachment(
  emailId: string,
  attachmentId: string,
): Promise<ResendAttachment> {
  return resendRequest<ResendAttachment>(
    `/emails/receiving/${encodeURIComponent(
      emailId,
    )}/attachments/${encodeURIComponent(attachmentId)}`,
  );
}

/**
 * Verify a Resend webhook. Resend signs with Svix: HMAC-SHA256 over
 * `{svix-id}.{svix-timestamp}.{raw body}`, keyed with the base64 part of the
 * `whsec_` secret. A signature header can list several space-separated tokens.
 */
export function verifyResendWebhook(
  rawBody: string,
  headers: Headers,
  secret: string,
  now = Date.now(),
): boolean {
  if (!secret) return false;
  const id = headers.get('svix-id') ?? '';
  const timestamp = headers.get('svix-timestamp') ?? '';
  const signature = headers.get('svix-signature') ?? '';
  if (!id || !timestamp || !signature) return false;

  const seconds = Number(timestamp);
  if (
    !Number.isInteger(seconds) ||
    Math.abs(now / 1000 - seconds) > WEBHOOK_TOLERANCE_SECONDS
  ) {
    return false;
  }

  try {
    const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const signed = Buffer.concat([
      Buffer.from(`${id}.${timestamp}.`, 'utf8'),
      Buffer.from(rawBody, 'utf8'),
    ]);
    const expected = createHmac('sha256', key).update(signed).digest();
    for (const token of signature.split(' ')) {
      const comma = token.indexOf(',');
      if (comma < 0) continue;
      if (token.slice(0, comma) !== 'v1') continue;
      const candidate = Buffer.from(token.slice(comma + 1), 'base64');
      if (
        candidate.length === expected.length &&
        timingSafeEqual(candidate, expected)
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}
