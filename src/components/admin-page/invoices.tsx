import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  FaCheck,
  FaCopy,
  FaExternalLinkAlt,
  FaFileInvoiceDollar,
  FaPlus,
  FaSyncAlt,
  FaTrash,
} from 'react-icons/fa';
import type {
  AdminInvoice,
  AdminInvoiceList,
  InvoiceStatus,
} from '../../interfaces/invoice';
import type { AdminPageProps } from './types';
import { Banner, Section, api, inputClass, labelClass, message } from './ui';

interface FormState {
  clientName: string;
  clientEmail: string;
  description: string;
  amount: string;
  currency: string;
  dueDate: string;
  notes: string;
}

const EMPTY: FormState = {
  clientName: '',
  clientEmail: '',
  description: '',
  amount: '',
  currency: 'USD',
  dueDate: '',
  notes: '',
};

const STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Awaiting payment',
  paid: 'Paid',
  void: 'Void',
};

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
  if (!value) return 'No due date';
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
};

const InvoicesPage = ({ settings, onExpired }: AdminPageProps) => {
  const [invoices, setInvoices] = useState<AdminInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<AdminInvoiceList>('/api/admin/invoices');
      setInvoices(data.invoices);
      setError(null);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [onExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = (patch: Partial<FormState>) =>
    setForm((current) => ({ ...current, ...patch }));

  const body = () => ({
    clientName: form.clientName,
    clientEmail: form.clientEmail,
    description: form.description,
    amount: Number(form.amount),
    currency: form.currency,
    dueDate: form.dueDate || null,
    notes: form.notes,
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await api(`/api/admin/invoices/${encodeURIComponent(editing)}`, {
          method: 'PUT',
          body: JSON.stringify(body()),
        });
      } else {
        await api('/api/admin/invoices', {
          method: 'POST',
          body: JSON.stringify(body()),
        });
      }
      setForm(EMPTY);
      setEditing(null);
      await load();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const edit = (invoice: AdminInvoice) => {
    setEditing(invoice.id);
    setForm({
      clientName: invoice.clientName,
      clientEmail: invoice.clientEmail,
      description: invoice.description,
      amount: String(invoice.amount),
      currency: invoice.currency,
      dueDate: invoice.dueDate ?? '',
      notes: invoice.notes,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const patch = async (invoice: AdminInvoice, changes: object) => {
    setBusy(invoice.id);
    setError(null);
    try {
      await api(`/api/admin/invoices/${encodeURIComponent(invoice.id)}`, {
        method: 'PUT',
        body: JSON.stringify(changes),
      });
      await load();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const checkout = async (invoice: AdminInvoice) => {
    setBusy(invoice.id);
    setError(null);
    try {
      await api(
        `/api/admin/invoices/${encodeURIComponent(invoice.id)}/checkout`,
        { method: 'POST' },
      );
      await load();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (invoice: AdminInvoice) => {
    if (
      !window.confirm(
        `Delete ${invoice.number} for ${invoice.clientName}? The link stops working.`,
      )
    ) {
      return;
    }
    setBusy(invoice.id);
    setError(null);
    try {
      await api(`/api/admin/invoices/${encodeURIComponent(invoice.id)}`, {
        method: 'DELETE',
      });
      if (editing === invoice.id) {
        setEditing(null);
        setForm(EMPTY);
      }
      await load();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const linkFor = (invoice: AdminInvoice): string => {
    const origin = settings.invoiceOrigin ?? window.location.origin;
    return settings.invoiceOrigin
      ? `${origin}/${invoice.id}`
      : `${origin}/invoice/${invoice.id}`;
  };

  const copy = async (invoice: AdminInvoice) => {
    try {
      await navigator.clipboard.writeText(linkFor(invoice));
      setCopied(invoice.id);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      setError('Could not copy the link. Select it in the address bar.');
    }
  };

  /** Totals are per currency: adding dollars to euros would be a lie. */
  const totals = (wanted: InvoiceStatus): string => {
    const sums = new Map<string, number>();
    for (const invoice of invoices) {
      if (invoice.status !== wanted) continue;
      sums.set(
        invoice.currency,
        (sums.get(invoice.currency) ?? 0) + invoice.amount,
      );
    }
    if (sums.size === 0) return '—';
    return [...sums.entries()]
      .map(([currency, amount]) => money(amount, currency))
      .join(' · ');
  };

  return (
    <div className="space-y-6">
      {error && <Banner tone="error">{error}</Banner>}

      <form onSubmit={submit}>
        <Section
          icon={<FaFileInvoiceDollar className="w-4 h-4" />}
          title={editing ? 'Edit invoice' : 'New invoice'}
          description="Issued to a client with a private link. Amounts are set here, not by the gateway."
        >
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>Client name</span>
                <input
                  className={inputClass}
                  value={form.clientName}
                  maxLength={120}
                  required
                  placeholder="Alex Doe"
                  onChange={(event) => set({ clientName: event.target.value })}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Client email (optional)</span>
                <input
                  className={inputClass}
                  value={form.clientEmail}
                  maxLength={200}
                  type="email"
                  placeholder="alex@example.com"
                  onChange={(event) => set({ clientEmail: event.target.value })}
                />
              </label>
            </div>

            <label className="block">
              <span className={labelClass}>Description</span>
              <input
                className={inputClass}
                value={form.description}
                maxLength={300}
                required
                placeholder="Discord bot — development and deployment"
                onChange={(event) => set({ description: event.target.value })}
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block">
                <span className={labelClass}>Amount</span>
                <input
                  className={inputClass}
                  value={form.amount}
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  placeholder="150"
                  onChange={(event) => set({ amount: event.target.value })}
                />
              </label>
              <label className="block">
                <span className={labelClass}>Currency</span>
                <select
                  className={inputClass}
                  value={form.currency}
                  onChange={(event) => set({ currency: event.target.value })}
                >
                  {['USD', 'EUR', 'GBP', 'CAD', 'AUD'].map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className={labelClass}>Due date</span>
                <input
                  className={inputClass}
                  value={form.dueDate}
                  type="date"
                  onChange={(event) => set({ dueDate: event.target.value })}
                />
              </label>
            </div>

            <label className="block">
              <span className={labelClass}>
                Notes for the client (optional)
              </span>
              <textarea
                className={`${inputClass} min-h-20`}
                value={form.notes}
                maxLength={1000}
                placeholder="Payment in USDT (TRC-20) or card through the checkout link."
                onChange={(event) => set({ notes: event.target.value })}
              />
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={saving}
                className="btn btn-primary btn-sm gap-2 rounded-full px-5"
              >
                {editing ? (
                  <FaCheck className="w-3 h-3" />
                ) : (
                  <FaPlus className="w-3 h-3" />
                )}
                {saving
                  ? 'Saving…'
                  : editing
                    ? 'Save invoice'
                    : 'Create invoice'}
              </button>
              {editing && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setForm(EMPTY);
                  }}
                  className="btn btn-sm btn-ghost rounded-full"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </Section>
      </form>

      <Section
        icon={<FaFileInvoiceDollar className="w-4 h-4" />}
        title="Issued invoices"
        description="Copy a link to send it, generate an OxaPay checkout, or mark it paid."
      >
        <div className="flex flex-wrap items-center gap-4 mb-4 text-xs text-base-content/50">
          <span>{invoices.length} total</span>
          <span>
            Outstanding{' '}
            <strong className="text-base-content">{totals('sent')}</strong>
          </span>
          <span>
            Paid <strong className="text-success">{totals('paid')}</strong>
          </span>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="btn btn-xs btn-ghost gap-2 rounded-full ml-auto"
          >
            <FaSyncAlt className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loading && invoices.length === 0 ? (
          <div className="animate-pulse rounded-xl bg-base-content/10 h-24 w-full" />
        ) : invoices.length === 0 ? (
          <p className="text-xs text-base-content/40">
            No invoices yet. Create one above and its link appears here.
          </p>
        ) : (
          <div className="space-y-2">
            {invoices.map((invoice) => (
              <div
                key={invoice.id}
                className="glass-surface rounded-xl px-3 py-3 sm:px-4"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="text-xs text-primary">
                        {invoice.number}
                      </code>
                      <span className="text-sm font-medium text-base-content truncate">
                        {invoice.clientName}
                      </span>
                      <span className="text-sm font-semibold text-base-content/80">
                        {money(invoice.amount, invoice.currency)}
                      </span>
                    </div>
                    <p className="text-xs text-base-content/50 truncate mt-0.5">
                      {invoice.description}
                    </p>
                    <p className="text-[11px] text-base-content/35 mt-0.5">
                      {day(invoice.dueDate)}
                      {invoice.paymentUrl ? ' · checkout ready' : ''}
                    </p>
                  </div>

                  <select
                    aria-label={`Status of ${invoice.number}`}
                    value={invoice.status}
                    disabled={busy === invoice.id}
                    onChange={(event) =>
                      void patch(invoice, { status: event.target.value })
                    }
                    className="select select-xs rounded-full bg-base-content/5 border-base-content/10 text-xs"
                  >
                    {(Object.keys(STATUS_LABELS) as InvoiceStatus[]).map(
                      (value) => (
                        <option key={value} value={value}>
                          {STATUS_LABELS[value]}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => void copy(invoice)}
                    className="btn btn-xs btn-ghost gap-1.5 rounded-full"
                  >
                    {copied === invoice.id ? (
                      <>
                        <FaCheck className="w-3 h-3 text-success" /> Copied
                      </>
                    ) : (
                      <>
                        <FaCopy className="w-3 h-3" /> Copy link
                      </>
                    )}
                  </button>
                  {invoice.paymentUrl ? (
                    <a
                      href={invoice.paymentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-xs btn-ghost gap-1.5 rounded-full"
                    >
                      <FaExternalLinkAlt className="w-3 h-3" /> Checkout
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void checkout(invoice)}
                      disabled={busy === invoice.id}
                      className="btn btn-xs btn-ghost gap-1.5 rounded-full"
                    >
                      <FaExternalLinkAlt className="w-3 h-3" />
                      {busy === invoice.id
                        ? 'Creating checkout…'
                        : 'Create checkout'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => edit(invoice)}
                    className="btn btn-xs btn-ghost rounded-full"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(invoice)}
                    disabled={busy === invoice.id}
                    aria-label={`Delete ${invoice.number}`}
                    className="btn btn-xs btn-ghost rounded-full text-error/80 ml-auto"
                  >
                    <FaTrash className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
};

export default InvoicesPage;
