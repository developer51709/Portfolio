/**
 * Creates an OxaPay invoice for the sponsorship popup.
 *
 * The merchant key never leaves the server. Requests are rate limited per IP in
 * memory, which is enough to stop casual abuse of a donation form.
 */
import { json, requireEnv, type RouteContext } from '../http/response.ts';

const OXAPAY_INVOICE_URL = 'https://api.oxapay.com/v1/payment/invoice';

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
  const apiKey = requireEnv('OXAPAY_MERCHANT_API_KEY');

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

  try {
    const response = await fetch(OXAPAY_INVOICE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // OxaPay v1 authenticates via the `merchant_api_key` header.
        merchant_api_key: apiKey,
      },
      body: JSON.stringify({
        amount: amountNum,
        ...(currency ? { currency: String(currency) } : {}),
        ...(email ? { email: String(email) } : {}),
        description:
          (description as string) || 'Sponsorship / donation via portfolio',
        sandbox: process.env.OXAPAY_SANDBOX === 'true',
      }),
    });

    // OxaPay may return plain text on gateway errors — never assume JSON.
    const raw = await response.text();
    let data: {
      status?: number;
      message?: string;
      data?: { payment_url?: string; track_id?: string };
      error?: { message?: string };
    } | null = null;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error('OxaPay returned non-JSON response:', raw.slice(0, 300));
    }

    if (!response.ok || !data?.data?.payment_url) {
      return json(
        {
          error:
            data?.error?.message ||
            data?.message ||
            `Failed to create OxaPay invoice (HTTP ${response.status})`,
        },
        { status: response.ok ? 502 : response.status },
      );
    }

    return json({
      paymentUrl: data.data.payment_url,
      trackId: data.data.track_id,
    });
  } catch (err) {
    console.error('OxaPay invoice error:', err);
    return json({ error: 'Payment gateway is unavailable' }, { status: 502 });
  }
}
