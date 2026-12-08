/**
 * The public half of an invoice: whoever holds the link can see what is owed.
 *
 * The id is unguessable and the projection leaves out the client's email and the
 * gateway's tracking id, so a forwarded link shares the bill, not the contact
 * details. Nothing here is cacheable: a status change must show on the next
 * reload.
 */
import type { Config } from '../config.ts';
import { json, type RouteContext } from '../http/response.ts';

const PRIVATE_HEADERS = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
};
import { findInvoice, publicInvoice } from '../invoices.ts';

const NOT_FOUND = 'This invoice link is not valid.';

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
