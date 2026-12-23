/**
 * Invoices live on the VM's persistent disk, next to the site settings.
 *
 * They are the owner's business records, so the store is written atomically and
 * owner-only; the public invoice endpoint projects a copy without the client's
 * email address or the gateway's tracking id.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';

export const INVOICE_STATUSES = ['draft', 'sent', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface Invoice {
  /** `inv_...`, so a short folder-style URL can be recognised on the subdomain. */
  id: string;
  number: string;
  clientName: string;
  clientEmail: string;
  description: string;
  amount: number;
  currency: string;
  status: InvoiceStatus;
  /** YYYY-MM-DD, or null when there is no deadline. */
  dueDate: string | null;
  notes: string;
  /** OxaPay checkout, once the owner generates one. */
  paymentUrl: string | null;
  paymentTrackId: string | null;
  paidAt: string | null;
  /** The receipt last sent to the payer, so the public page can show it. */
  receiptNumber: string | null;
  receiptEmail: string | null;
  receiptSentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface InvoiceData {
  nextNumber: number;
  invoices: Invoice[];
}

const stores = new Map<string, JsonStore<InvoiceData>>();

function storeFor(dataDir: string): JsonStore<InvoiceData> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore<InvoiceData>(path.join(dataDir, 'invoices.json'), {
      nextNumber: 1,
      invoices: [],
    });
    stores.set(dataDir, store);
  }
  return store;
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

const status = (value: unknown): InvoiceStatus => {
  if (
    typeof value === 'string' &&
    INVOICE_STATUSES.includes(value as InvoiceStatus)
  ) {
    return value as InvoiceStatus;
  }
  throw new HttpError(400, 'status must be draft, sent, paid or void');
};

const money = (value: unknown): number => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpError(400, 'amount must be a positive number');
  }
  if (amount > 10_000_000) {
    throw new HttpError(400, 'amount is too large');
  }
  return Math.round(amount * 100) / 100;
};

const due = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw new HttpError(400, 'dueDate must be YYYY-MM-DD');
  }
  const date = new Date(`${value.trim()}T00:00:00Z`);
  if (Number.isNaN(date.getTime()))
    throw new HttpError(400, 'dueDate is invalid');
  return value.trim();
};

const email = (value: unknown): string => {
  const result = text(value, 'clientEmail', 200);
  if (result && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) {
    throw new HttpError(400, 'clientEmail is not a valid address');
  }
  return result;
};

const currency = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return 'USD';
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value.trim())) {
    throw new HttpError(400, 'currency must be a three-letter code');
  }
  return value.trim().toUpperCase();
};

/** Older invoice files have no receipt fields; fill them in on read. */
const normalizeInvoice = (invoice: Invoice): Invoice => ({
  ...invoice,
  paymentUrl: invoice.paymentUrl ?? null,
  paymentTrackId: invoice.paymentTrackId ?? null,
  paidAt: invoice.paidAt ?? null,
  receiptNumber: invoice.receiptNumber ?? null,
  receiptEmail: invoice.receiptEmail ?? null,
  receiptSentAt: invoice.receiptSentAt ?? null,
});

export async function listInvoices(dataDir: string): Promise<Invoice[]> {
  const data = await storeFor(dataDir).read();
  return [...data.invoices]
    .map(normalizeInvoice)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function findInvoice(
  dataDir: string,
  id: string,
): Promise<Invoice | null> {
  const data = await storeFor(dataDir).read();
  const invoice = data.invoices.find((entry) => entry.id === id);
  return invoice ? normalizeInvoice(invoice) : null;
}

export async function createInvoice(
  dataDir: string,
  input: Record<string, unknown>,
): Promise<Invoice> {
  const now = new Date().toISOString();
  const statusValue =
    input.status === undefined ? 'draft' : status(input.status);

  const data = await storeFor(dataDir).update((current) => {
    const number = current.nextNumber;
    const invoice: Invoice = {
      id: `inv_${randomBytes(6).toString('hex')}`,
      number: `INV-${String(number).padStart(4, '0')}`,
      clientName: text(input.clientName, 'clientName', 120, true),
      clientEmail: email(input.clientEmail),
      description: text(input.description, 'description', 300, true),
      amount: money(input.amount),
      currency: currency(input.currency),
      status: statusValue,
      dueDate: due(input.dueDate),
      notes: text(input.notes, 'notes', 1000),
      paymentUrl: null,
      paymentTrackId: null,
      paidAt: statusValue === 'paid' ? now : null,
      receiptNumber: null,
      receiptEmail: null,
      receiptSentAt: null,
      createdAt: now,
      updatedAt: now,
    };
    return { nextNumber: number + 1, invoices: [invoice, ...current.invoices] };
  });

  const created = data.invoices[0];
  if (!created) throw new HttpError(500, 'Invoice could not be stored');
  return created;
}

export async function updateInvoice(
  dataDir: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<Invoice> {
  const data = await storeFor(dataDir).update((current) => {
    const index = current.invoices.findIndex((invoice) => invoice.id === id);
    const existing = current.invoices[index];
    if (index === -1 || !existing)
      throw new HttpError(404, 'Invoice not found');

    const next: Invoice = { ...normalizeInvoice(existing) };

    if (patch.clientName !== undefined) {
      next.clientName = text(patch.clientName, 'clientName', 120, true);
    }
    if (patch.clientEmail !== undefined) {
      next.clientEmail = email(patch.clientEmail);
    }
    if (patch.description !== undefined) {
      next.description = text(patch.description, 'description', 300, true);
    }
    if (patch.amount !== undefined) next.amount = money(patch.amount);
    if (patch.currency !== undefined) next.currency = currency(patch.currency);
    if (patch.dueDate !== undefined) next.dueDate = due(patch.dueDate);
    if (patch.notes !== undefined) {
      next.notes = text(patch.notes, 'notes', 1000);
    }
    if (patch.paymentTrackId !== undefined) {
      next.paymentTrackId =
        text(patch.paymentTrackId, 'paymentTrackId', 200) || null;
    }
    if (patch.paymentUrl !== undefined) {
      const url = text(patch.paymentUrl, 'paymentUrl', 500);
      if (url && !/^https?:\/\//i.test(url)) {
        throw new HttpError(400, 'paymentUrl must be an http(s) URL');
      }
      next.paymentUrl = url || null;
    }
    if (patch.status !== undefined) {
      next.status = status(patch.status);
      next.paidAt =
        next.status === 'paid'
          ? (existing.paidAt ?? new Date().toISOString())
          : null;
    }

    next.updatedAt = new Date().toISOString();
    const invoices = [...current.invoices];
    invoices[index] = next;
    return { ...current, invoices };
  });

  const updated = data.invoices.find((invoice) => invoice.id === id);
  if (!updated) throw new HttpError(500, 'Invoice could not be stored');
  return normalizeInvoice(updated);
}

/** Remember which receipt was emailed for an invoice. */
export async function recordInvoiceReceipt(
  dataDir: string,
  id: string,
  info: { number: string; email: string; sentAt: string },
): Promise<Invoice> {
  const data = await storeFor(dataDir).update((current) => {
    const index = current.invoices.findIndex((invoice) => invoice.id === id);
    const existing = current.invoices[index];
    if (index === -1 || !existing) {
      throw new HttpError(404, 'Invoice not found');
    }
    const next: Invoice = {
      ...normalizeInvoice(existing),
      receiptNumber: info.number,
      receiptEmail: info.email,
      receiptSentAt: info.sentAt,
      updatedAt: new Date().toISOString(),
    };
    const invoices = [...current.invoices];
    invoices[index] = next;
    return { ...current, invoices };
  });
  const updated = data.invoices.find((invoice) => invoice.id === id);
  if (!updated) throw new HttpError(500, 'Invoice could not be stored');
  return normalizeInvoice(updated);
}

export async function deleteInvoice(
  dataDir: string,
  id: string,
): Promise<void> {
  await storeFor(dataDir).update((current) => {
    const invoices = current.invoices.filter((invoice) => invoice.id !== id);
    if (invoices.length === current.invoices.length) {
      throw new HttpError(404, 'Invoice not found');
    }
    return { ...current, invoices };
  });
}

export type PublicInvoice = Omit<
  Invoice,
  'clientEmail' | 'paymentTrackId' | 'receiptEmail'
>;

/** What a visitor with the link may see: no email, no gateway tracking id. */
export const publicInvoice = (invoice: Invoice): PublicInvoice => {
  const copy: Partial<Invoice> = normalizeInvoice(invoice);
  delete copy.clientEmail;
  delete copy.paymentTrackId;
  delete copy.receiptEmail;
  return copy as PublicInvoice;
};
