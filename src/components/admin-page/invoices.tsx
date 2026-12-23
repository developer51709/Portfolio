import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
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
import { PrimaryButton, Section, api, bouncy, inputClass, message } from './ui';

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

const STATUS_TONE: Record<InvoiceStatus, string> = {
  draft: 'bg-tint-strong text-base-content/70',
  sent: 'bg-warning-soft text-warning',
  paid: 'bg-success-soft text-success',
  void: 'bg-error-soft text-error',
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

const Label = ({ children }: { children: ReactNode }) => (
  <span className="mb-1.5 block px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-base-content/40">
    {children}
  </span>
);

/** A small tonal pill button, pressed with the expressive spring. */
const PillButton = ({
  children,
  onClick,
  disabled,
  label,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    whileTap={disabled ? undefined : { scale: 0.94 }}
    transition={bouncy}
    className={`inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/75 transition-colors hover:bg-tint-strong hover:text-base-content disabled:opacity-50 ${className}`}
  >
    {children}
  </motion.button>
);

const InvoicesPage = ({ settings, onExpired, notify }: AdminPageProps) => {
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

  useEffect(() => {
    if (error) notify('error', error);
  }, [error, notify]);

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
    <div className="space-y-5">
      <form onSubmit={submit}>
        <Section
          icon={<FaFileInvoiceDollar className="h-4 w-4" />}
          title={editing ? 'Edit invoice' : 'New invoice'}
          description="Issued to a client with a private link. Amounts are set here, not by the gateway."
        >
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <Label>Client name</Label>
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
                <Label>Client email (optional)</Label>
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
              <Label>Description</Label>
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
                <Label>Amount</Label>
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
                <Label>Currency</Label>
                <select
                  className={`${inputClass} appearance-none`}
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
                <Label>Due date</Label>
                <input
                  className={inputClass}
                  value={form.dueDate}
                  type="date"
                  onChange={(event) => set({ dueDate: event.target.value })}
                />
              </label>
            </div>

            <label className="block">
              <Label>Notes for the client (optional)</Label>
              <textarea
                className={`${inputClass} min-h-24 resize-y`}
                value={form.notes}
                maxLength={1000}
                placeholder="Payment in USDT (TRC-20) or card through the checkout link."
                onChange={(event) => set({ notes: event.target.value })}
              />
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <PrimaryButton type="submit" disabled={saving}>
                {editing ? (
                  <FaCheck className="h-3 w-3" />
                ) : (
                  <FaPlus className="h-3 w-3" />
                )}
                {saving
                  ? 'Saving…'
                  : editing
                    ? 'Save invoice'
                    : 'Create invoice'}
              </PrimaryButton>
              {editing && (
                <PillButton
                  onClick={() => {
                    setEditing(null);
                    setForm(EMPTY);
                  }}
                  className="h-11 px-5 text-sm"
                >
                  Cancel
                </PillButton>
              )}
            </div>
          </div>
        </Section>
      </form>

      <Section
        icon={<FaFileInvoiceDollar className="h-4 w-4" />}
        title="Issued invoices"
        description="Copy a link to send it, generate an OxaPay checkout, or mark it paid."
      >
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-field px-3 py-1.5 text-base-content/60">
            {invoices.length} total
          </span>
          <span className="rounded-full bg-warning-soft px-3 py-1.5 text-warning">
            Outstanding{' '}
            <strong className="font-semibold">{totals('sent')}</strong>
          </span>
          <span className="rounded-full bg-success-soft px-3 py-1.5 text-success">
            Paid <strong className="font-semibold">{totals('paid')}</strong>
          </span>
          <PillButton
            onClick={() => void load()}
            disabled={loading}
            className="ml-auto"
          >
            <FaSyncAlt className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </PillButton>
        </div>

        {loading && invoices.length === 0 ? (
          <div className="h-24 w-full animate-pulse rounded-[24px] bg-tint-strong" />
        ) : invoices.length === 0 ? (
          <p className="rounded-[24px] bg-field px-4 py-6 text-center text-xs text-base-content/40">
            No invoices yet. Create one above and its link appears here.
          </p>
        ) : (
          <div className="space-y-2.5">
            {invoices.map((invoice) => (
              <motion.div
                key={invoice.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={bouncy}
                className="rounded-[24px] bg-row p-3 /6 sm:p-4"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
                        {invoice.number}
                      </code>
                      <span className="truncate text-sm font-medium text-base-content">
                        {invoice.clientName}
                      </span>
                      <span className="text-sm font-semibold text-base-content/80">
                        {money(invoice.amount, invoice.currency)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-base-content/50">
                      {invoice.description}
                    </p>
                    <p className="mt-0.5 text-[11px] text-base-content/35">
                      {day(invoice.dueDate)}
                      {invoice.paymentUrl ? ' · checkout ready' : ''}
                      {invoice.receiptSentAt ? ' · receipt sent' : ''}
                    </p>
                  </div>

                  <select
                    aria-label={`Status of ${invoice.number}`}
                    value={invoice.status}
                    disabled={busy === invoice.id}
                    onChange={(event) =>
                      void patch(invoice, { status: event.target.value })
                    }
                    className={`h-9 appearance-none rounded-full border-0 px-3 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/60 ${
                      STATUS_TONE[invoice.status]
                    }`}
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

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <PillButton onClick={() => void copy(invoice)}>
                    {copied === invoice.id ? (
                      <>
                        <FaCheck className="h-3 w-3 text-success" /> Copied
                      </>
                    ) : (
                      <>
                        <FaCopy className="h-3 w-3" /> Copy link
                      </>
                    )}
                  </PillButton>
                  {invoice.paymentUrl ? (
                    <motion.a
                      href={invoice.paymentUrl}
                      target="_blank"
                      rel="noreferrer"
                      whileTap={{ scale: 0.94 }}
                      transition={bouncy}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3 text-xs text-base-content/75 transition-colors hover:bg-tint-strong hover:text-base-content"
                    >
                      <FaExternalLinkAlt className="h-3 w-3" /> Checkout
                    </motion.a>
                  ) : (
                    <PillButton
                      onClick={() => void checkout(invoice)}
                      disabled={busy === invoice.id}
                    >
                      <FaExternalLinkAlt className="h-3 w-3" />
                      {busy === invoice.id
                        ? 'Creating checkout…'
                        : 'Create checkout'}
                    </PillButton>
                  )}
                  <PillButton onClick={() => edit(invoice)}>Edit</PillButton>
                  <PillButton
                    onClick={() => void remove(invoice)}
                    disabled={busy === invoice.id}
                    label={`Delete ${invoice.number}`}
                    className="ml-auto !text-error/80 hover:!bg-error-soft hover:!text-error"
                  >
                    <FaTrash className="h-3 w-3" />
                  </PillButton>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
};

export default InvoicesPage;
