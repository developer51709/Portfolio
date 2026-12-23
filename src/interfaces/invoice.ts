/**
 * The invoice contract shared by the console and the public invoice page.
 *
 * The server keeps the client's email and OxaPay's tracking id to itself; the
 * public endpoint sends `PublicInvoice`, which has neither.
 */
export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'void';

export interface PublicInvoice {
  id: string;
  number: string;
  clientName: string;
  description: string;
  amount: number;
  currency: string;
  status: InvoiceStatus;
  dueDate: string | null;
  notes: string;
  paymentUrl: string | null;
  paidAt: string | null;
  /** Set after a receipt is emailed to the payer. */
  receiptNumber: string | null;
  receiptSentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminInvoice extends PublicInvoice {
  clientEmail: string;
  paymentTrackId: string | null;
  receiptEmail: string | null;
}

export interface InvoiceResponse {
  invoice: PublicInvoice;
}

export interface AdminInvoiceList {
  invoices: AdminInvoice[];
}
