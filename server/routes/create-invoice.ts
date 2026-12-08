/**
 * The public sponsorship checkout.
 *
 * Creates an OxaPay invoice from the popup form. Requests are rate limited per
 * IP in memory, which is enough to stop casual abuse of a donation form.
 */
import { json, type RouteContext } from '../http/response.ts';
import { createOxaPayment } from '../services/oxapay.ts';

const hits = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 10;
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

interface InvoiceBody {
  amount?: unknown;
  currency?: unknown;
  email?: unknown;
  description?: unknown;
}

export default async function createInvoice(
  context: RouteContext,
): Promise<Response> {
  const forwarded = context.request.headers.get('x-forwarded-for');
  const ip = forwarded?.split(',')[0]?.trim() || 'unknown';
  if (isRateLimited(ip)) {
    return json({ error: 'Too many requests' }, { status: 429 });
  }

  const { amount, currency, email, description } = (context.body ??
    {}) as InvoiceBody;

  const amountNum = Number(amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return json({ error: 'A positive `amount` is required' }, { status: 400 });
  }

  const result = await createOxaPayment({
    amount: amountNum,
    currency: currency ? String(currency) : undefined,
    email: email ? String(email) : undefined,
    description:
      (description as string) || 'Sponsorship / donation via portfolio',
  });

  if (!result.ok) {
    return json({ error: result.error }, { status: result.status });
  }

  return json({
    paymentUrl: result.paymentUrl,
    trackId: result.trackId,
  });
}
