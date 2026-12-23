/**
 * The public half of an invoice: whoever holds the link can see what is owed.
 *
 * The id is unguessable and the projection leaves out the client's email and the
 * gateway's tracking id, so a forwarded link shares the bill, not the contact
 * details. Nothing here is cacheable: a status change must show on the next
 * reload. A paid invoice also takes an optional email address and sends the
 * payer a branded receipt.
 */
import { requestOrigin } from '../auth.ts';
import type { Config } from '../config.ts';
import { sendInvoiceReceipt } from '../email-service.ts';
import { rateLimiter } from '../http/rate-limit.ts';
import { HttpError, json, type RouteContext } from '../http/response.ts';
import { findInvoice, publicInvoice } from '../invoices.ts';

const PRIVATE_HEADERS = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
};

const NOT_FOUND = 'This invoice link is not valid.';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function invoices(config: Config) {
  return async (context: RouteContext): Promise<Response> => {
    const id = (context.params.id ?? '').trim();
    const invoice = id ? await findInvoice(config.dataDir, id) : null;

    if (!invoice) {
      return json(
        { error: NOT_FOUND },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }

    return json(
      { invoice: publicInvoice(invoice) },
      { headers: PRIVATE_HEADERS },
    );
  };
}

/** After an invoice is paid, the payer may ask for a receipt by email. */
export function invoiceReceipt(config: Config) {
  const limited = rateLimiter(10, 60_000);
  return async (context: RouteContext): Promise<Response> => {
    if (limited(context)) {
      throw new HttpError(429, 'Too many receipt requests, try again shortly');
    }
    const id = (context.params.id ?? '').trim();
    const invoice = id ? await findInvoice(config.dataDir, id) : null;
    if (!invoice) throw new HttpError(404, NOT_FOUND);
    if (invoice.status !== 'paid') {
      throw new HttpError(
        400,
        'A receipt can be sent after this invoice is paid',
      );
    }

    const body = (context.body ?? {}) as { email?: unknown };
    const entered = typeof body.email === 'string' ? body.email.trim() : '';
    const email = entered || invoice.clientEmail;
    if (!email) {
      throw new HttpError(400, 'Enter an email address to receive the receipt');
    }
    if (email.length > 200 || !EMAIL_PATTERN.test(email)) {
      throw new HttpError(400, 'Enter a valid email address');
    }

    const result = await sendInvoiceReceipt(
      config,
      invoice,
      email,
      requestOrigin(context),
    );
    return json(
      {
        ok: true,
        sentTo: result.sentTo,
        receiptNumber: result.receiptNumber,
        sentAt: result.sentAt,
      },
      { headers: PRIVATE_HEADERS },
    );
  };
}
