import { FormEvent, useEffect, useState } from 'react';
import {
  FaCheck,
  FaEnvelope,
  FaExternalLinkAlt,
  FaPrint,
} from 'react-icons/fa';
import type { InvoiceResponse, PublicInvoice } from '../../interfaces/invoice';

const money = (amount: number, currency: string): string => {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};

const day = (value: string | null): string => {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const STATUS: Record<
  PublicInvoice['status'],
  { label: string; className: string }
> = {
  draft: {
    label: 'Draft',
    className: 'bg-tint-strong text-base-content/60',
  },
  sent: {
    label: 'Awaiting payment',
    className: 'bg-warning-soft text-warning',
  },
  paid: { label: 'Paid', className: 'bg-success-soft text-success' },
  void: { label: 'Void', className: 'bg-error-soft text-error' },
};

const InvoicePage = ({ invoiceId }: { invoiceId: string }) => {
  const [invoice, setInvoice] = useState<PublicInvoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [receiptEmail, setReceiptEmail] = useState('');
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const [receiptSentTo, setReceiptSentTo] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  // Invoice links are private: keep them out of search indexes while mounted.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/invoices/${encodeURIComponent(invoiceId)}`,
        );
        const body = (await response.json().catch(() => null)) as
          InvoiceResponse | { error?: string } | null;
        if (cancelled) return;
        if (!response.ok || !body || !('invoice' in body)) {
          setError(
            (body && 'error' in body && body.error) ||
              'This invoice link is not valid.',
          );
          return;
        }
        setInvoice(body.invoice);
      } catch {
        if (!cancelled) {
          setError('This invoice could not be loaded. Please try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6">
        <div className="w-full max-w-2xl animate-pulse rounded-2xl bg-tint-strong h-72" />
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6">
        <div className="card card-body max-w-md text-center p-8">
          <h1 className="text-lg font-bold text-base-content">
            Invoice unavailable
          </h1>
          <p className="text-sm text-base-content/60 mt-2">
            {error ?? 'This invoice link is not valid or has been removed.'}
          </p>
        </div>
      </div>
    );
  }

  const status = STATUS[invoice.status];
  const payable = invoice.status !== 'paid' && invoice.status !== 'void';
  const email = CONFIG.social?.email;

  const sendReceipt = async (event: FormEvent) => {
    event.preventDefault();
    setSendingReceipt(true);
    setReceiptError(null);
    try {
      const response = await fetch(
        `/api/invoices/${encodeURIComponent(invoice.id)}/receipt`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: receiptEmail.trim() }),
        },
      );
      const body = (await response.json().catch(() => null)) as {
        sentTo?: string;
        receiptNumber?: string;
        sentAt?: string;
        error?: string;
      } | null;
      if (!response.ok) {
        setReceiptError(
          body?.error ?? 'Could not send the receipt. Please try again.',
        );
        return;
      }
      setReceiptSentTo(body?.sentTo ?? receiptEmail.trim());
      setReceiptEmail('');
      setInvoice((current) =>
        current
          ? {
              ...current,
              receiptNumber: body?.receiptNumber ?? current.receiptNumber,
              receiptSentAt: body?.sentAt ?? current.receiptSentAt,
            }
          : current,
      );
    } catch {
      setReceiptError('Could not send the receipt. Please try again.');
    } finally {
      setSendingReceipt(false);
    }
  };

  return (
    <div className="min-h-dvh px-4 py-10 sm:py-16 print:py-0">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-4 print:hidden">
          <p className="text-xs uppercase tracking-[0.2em] text-base-content/40">
            Invoice
          </p>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn btn-xs btn-ghost gap-2 rounded-full"
          >
            <FaPrint className="w-3 h-3" /> Print or save PDF
          </button>
        </div>

        <article className="card card-body p-6 sm:p-10 print:shadow-none print:p-0">
          <header className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b border-line">
            <div>
              <h1 className="text-2xl font-bold text-base-content">
                {CONFIG.seo?.title || 'Nyxen'}
              </h1>
              <p className="text-xs text-base-content/40 mt-1">
                Invoice {invoice.number}
              </p>
            </div>
            <span
              className={`badge border-0 rounded-full px-3 py-3 text-xs font-semibold ${status.className}`}
            >
              {status.label}
            </span>
          </header>

          <div className="grid gap-6 sm:grid-cols-2 py-6 text-sm">
            <div>
              <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
                Billed to
              </p>
              <p className="text-base-content font-medium">
                {invoice.clientName}
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
                Issued
              </p>
              <p className="text-base-content">{day(invoice.createdAt)}</p>
              <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1 mt-3">
                Due
              </p>
              <p className="text-base-content">{day(invoice.dueDate)}</p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl ">
            <div className="flex items-start justify-between gap-6 px-4 py-3 bg-tint text-[11px] uppercase tracking-widest text-base-content/40">
              <span>Description</span>
              <span>Amount</span>
            </div>
            <div className="flex items-start justify-between gap-6 px-4 py-4 text-sm">
              <span className="text-base-content/80 whitespace-pre-wrap">
                {invoice.description}
              </span>
              <span className="text-base-content font-medium whitespace-nowrap">
                {money(invoice.amount, invoice.currency)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-4 text-base">
            <span className="text-base-content/60">Total due</span>
            <span className="text-xl font-bold text-base-content">
              {money(invoice.amount, invoice.currency)}
            </span>
          </div>

          {invoice.notes && (
            <div className="mt-6 rounded-xl glass-surface p-4">
              <p className="text-[11px] uppercase tracking-widest text-base-content/40 mb-1">
                Notes
              </p>
              <p className="text-sm text-base-content/70 whitespace-pre-wrap">
                {invoice.notes}
              </p>
            </div>
          )}

          <div className="mt-8 flex flex-col sm:flex-row sm:items-center gap-3 print:hidden">
            {invoice.status === 'paid' ? (
              <span className="inline-flex items-center gap-2 text-sm text-success">
                <FaCheck className="w-3.5 h-3.5" /> Paid in full — thank you.
              </span>
            ) : payable && invoice.paymentUrl ? (
              <a
                href={invoice.paymentUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary gap-2 rounded-full px-6"
              >
                Pay {money(invoice.amount, invoice.currency)}{' '}
                <FaExternalLinkAlt className="w-3 h-3" />
              </a>
            ) : payable ? (
              <p className="text-sm text-base-content/60">
                Payment details will be sent with this invoice.
              </p>
            ) : null}

            {email && (
              <a
                href={`mailto:${email}?subject=${encodeURIComponent(
                  `Question about invoice ${invoice.number}`,
                )}`}
                className="btn btn-ghost gap-2 rounded-full"
              >
                <FaEnvelope className="w-3.5 h-3.5" /> Ask about this invoice
              </a>
            )}
          </div>

          {invoice.status === 'paid' && (
            <section className="mt-8 border-t border-line pt-6 print:hidden">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
                  <FaEnvelope className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-base font-semibold text-base-content">
                    Email receipt
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-base-content/55">
                    Want a branded receipt as proof of payment? Enter your email
                    and we will send it.
                  </p>
                </div>
              </div>

              <form
                onSubmit={sendReceipt}
                className="mt-4 flex flex-col gap-2.5 sm:flex-row"
              >
                <label className="sr-only" htmlFor="receipt-email">
                  Receipt email address
                </label>
                <input
                  id="receipt-email"
                  type="email"
                  value={receiptEmail}
                  onChange={(event) => setReceiptEmail(event.target.value)}
                  placeholder="you@example.com"
                  maxLength={200}
                  className="min-w-0 flex-1 rounded-full border-0 bg-field px-4 py-3 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  type="submit"
                  disabled={sendingReceipt}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content transition-opacity disabled:opacity-60"
                >
                  <FaEnvelope className="h-3.5 w-3.5" />
                  {sendingReceipt
                    ? 'Sending…'
                    : invoice.receiptSentAt
                      ? 'Resend receipt'
                      : 'Email receipt'}
                </button>
              </form>
              <p className="mt-2 px-1 text-xs text-base-content/35">
                Optional. Leave it blank to use the email on the invoice when
                there is one.
              </p>

              {receiptError && (
                <p
                  role="alert"
                  className="mt-3 rounded-[18px] bg-error-soft px-4 py-2.5 text-sm text-error"
                >
                  {receiptError}
                </p>
              )}
              {receiptSentTo && (
                <p
                  role="status"
                  className="mt-3 inline-flex items-center gap-2 rounded-full bg-success-soft px-4 py-2.5 text-sm text-success"
                >
                  <FaCheck className="h-3 w-3" /> Receipt sent to{' '}
                  {receiptSentTo}
                </p>
              )}
              {!receiptSentTo && invoice.receiptSentAt && (
                <p className="mt-3 text-xs text-base-content/45">
                  Last receipt sent {day(invoice.receiptSentAt)}
                  {invoice.receiptNumber ? ` · ${invoice.receiptNumber}` : ''}
                </p>
              )}
            </section>
          )}
        </article>

        <p className="text-center text-xs text-base-content/30 mt-6">
          {invoice.number} · issued with {CONFIG.seo?.title || 'Nyxen'}
        </p>
      </div>
    </div>
  );
};

export default InvoicePage;
