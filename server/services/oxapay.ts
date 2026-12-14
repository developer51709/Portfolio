/**
 * OxaPay checkout creation, shared by the public sponsorship form and the admin
 * invoice console.
 *
 * The merchant key never leaves the server. Callers get either a hosted payment
 * URL or a message they can show; every failure is logged with the gateway's
 * status first.
 */
import { requireEnv } from '../http/response.ts';

const OXAPAY_INVOICE_URL = 'https://api.oxapay.com/v1/payment/invoice';

export interface OxaPayment {
  amount: number;
  currency?: string;
  email?: string;
  description: string;
  /** Where the gateway posts the payment status, when the caller has one. */
  callbackUrl?: string;
}

export type OxaPaymentResult =
  | { ok: true; paymentUrl: string; trackId: string | null }
  | { ok: false; error: string; status: number };

export async function createOxaPayment(
  payment: OxaPayment,
): Promise<OxaPaymentResult> {
  const apiKey = requireEnv('OXAPAY_MERCHANT_API_KEY');

  try {
    const response = await fetch(OXAPAY_INVOICE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // OxaPay v1 authenticates via the `merchant_api_key` header.
        merchant_api_key: apiKey,
      },
      body: JSON.stringify({
        amount: payment.amount,
        ...(payment.currency ? { currency: payment.currency } : {}),
        ...(payment.email ? { email: payment.email } : {}),
        description: payment.description,
        ...(payment.callbackUrl ? { callback_url: payment.callbackUrl } : {}),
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
      console.error(
        `OxaPay invoice failed (HTTP ${response.status}):`,
        data?.error?.message ?? data?.message ?? raw.slice(0, 200),
      );
      return {
        ok: false,
        error:
          data?.error?.message ||
          data?.message ||
          'The payment gateway did not return a checkout link.',
        status: response.ok ? 502 : response.status,
      };
    }

    return {
      ok: true,
      paymentUrl: data.data.payment_url,
      trackId: data.data.track_id ?? null,
    };
  } catch (err) {
    console.error('OxaPay invoice error:', err);
    return {
      ok: false,
      error: 'The payment gateway is unavailable.',
      status: 502,
    };
  }
}
