/**
 * Branded HTML for every email the site sends.
 *
 * The colours come from the same Material 3 palette as the site, so a change
 * in the admin console's Appearance page changes the receipt and composed
 * messages too. Inline styles are used because email clients do not load the
 * site's stylesheet.
 */
import type { Invoice } from './invoices.ts';
import { palette } from './cards/expressive/palette.ts';
import type { CardScheme, SiteSettings } from './settings.ts';

const HEX = /^#[0-9a-fA-F]{6}$/;

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** The short site name: "Nyxen — Building …" becomes "Nyxen". */
export function emailBrand(settings: SiteSettings): string {
  const title = settings.seo.title.trim();
  const short = title.split(/\s+[—|-]\s+/)[0]?.trim();
  return short || 'Nyxen';
}

function emailPalette(settings: SiteSettings) {
  const appearance = settings.appearance;
  const seed =
    appearance?.seed && HEX.test(appearance.seed) ? appearance.seed : '#4f7cff';
  const scheme = (appearance?.scheme ?? 'tonalSpot') as CardScheme;
  const dark = (appearance?.mode ?? 'dark') === 'dark';
  return palette(seed, scheme, dark);
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function paragraphs(value: string): string {
  const blocks = value
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '';
  return blocks
    .map(
      (block) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;">${escapeHtml(
          block,
        ).replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
}

function previewOf(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 140);
}

interface WrapInput {
  settings: SiteSettings;
  headerLabel: string;
  preheader: string;
  body: string;
  domain: string;
  footerNote?: string;
}

function wrapEmail(input: WrapInput): string {
  const p = emailPalette(input.settings);
  const brand = emailBrand(input.settings);
  const initial = escapeHtml(brand.charAt(0).toUpperCase() || 'N');
  const label = escapeHtml(input.headerLabel);
  const brandHtml = escapeHtml(brand);
  const footer = escapeHtml(
    input.footerNote ?? `Sent by ${brand} · ${input.domain}`,
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(input.preheader)}</title>
</head>
<body style="margin:0;padding:0;background:${p.surfaceDim};color:${p.onSurface};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${p.surfaceDim};">
  <tr>
    <td align="center" style="padding:36px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${p.surfaceContainerLow};border:1px solid ${p.outlineVariant};border-radius:28px;overflow:hidden;">
        <tr>
          <td style="padding:26px 30px;background:${p.surfaceContainer};border-bottom:1px solid ${p.outlineVariant};">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="46" valign="middle">
                  <div style="width:40px;height:40px;line-height:40px;border-radius:14px;background:${p.primary};color:${p.onPrimary};font-size:18px;font-weight:700;text-align:center;">${initial}</div>
                </td>
                <td valign="middle" style="padding-left:6px;font-size:16px;font-weight:700;letter-spacing:-0.01em;color:${p.onSurface};">${brandHtml}</td>
                <td align="right" valign="middle">
                  <span style="display:inline-block;padding:7px 12px;border-radius:999px;background:${p.primaryContainer};color:${p.onPrimaryContainer};font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">${label}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:30px;">
            ${input.body}
          </td>
        </tr>
        <tr>
          <td style="padding:18px 30px 26px;border-top:1px solid ${p.outlineVariant};color:${p.onSurfaceVariant};font-size:12px;line-height:1.6;">
            ${footer}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function detailRow(
  label: string,
  value: string,
  p: ReturnType<typeof emailPalette>,
): string {
  return `<tr>
    <td style="padding:7px 0;font-size:12px;color:${p.onSurfaceVariant};">${escapeHtml(label)}</td>
    <td align="right" style="padding:7px 0;font-size:13px;font-weight:600;color:${p.onSurface};">${escapeHtml(value)}</td>
  </tr>`;
}

export interface ReceiptEmailInput {
  settings: SiteSettings;
  receiptNumber: string;
  invoiceNumber: string;
  clientName: string;
  description: string;
  amount: number;
  currency: string;
  paidAt: string;
  notes?: string;
  invoiceUrl?: string;
  domain: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  preview: string;
}

/** The branded receipt a payer receives after an invoice is paid. */
export function renderReceiptEmail(input: ReceiptEmailInput): RenderedEmail {
  const p = emailPalette(input.settings);
  const brand = emailBrand(input.settings);
  const amount = formatMoney(input.amount, input.currency);
  const paidOn = formatDate(input.paidAt);
  const subject = `Receipt ${input.receiptNumber} for invoice ${input.invoiceNumber}`;
  const preheader = `Payment received — ${amount} for invoice ${input.invoiceNumber}.`;

  const button = input.invoiceUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 4px;">
        <tr>
          <td style="border-radius:999px;background:${p.primary};">
            <a href="${escapeHtml(
              input.invoiceUrl,
            )}" style="display:inline-block;padding:13px 22px;border-radius:999px;color:${p.onPrimary};font-size:13px;font-weight:700;text-decoration:none;">View invoice</a>
          </td>
        </tr>
      </table>`
    : '';

  const notes = input.notes
    ? `<div style="margin-top:22px;padding:16px 18px;border-radius:18px;background:${p.surfaceContainer};">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:${p.onSurfaceVariant};">Notes</p>
        <p style="margin:0;font-size:13px;line-height:1.6;color:${p.onSurface};">${escapeHtml(
          input.notes,
        ).replace(/\n/g, '<br>')}</p>
      </div>`
    : '';

  const body = `
    <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${p.primary};">Payment receipt</p>
    <h1 style="margin:0 0 10px;font-size:26px;line-height:1.2;letter-spacing:-0.02em;color:${p.onSurface};">Payment received</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:${p.onSurfaceVariant};">Thank you, ${escapeHtml(
      input.clientName,
    )}. This confirms that invoice ${escapeHtml(
      input.invoiceNumber,
    )} was paid in full. Keep this email as proof of payment.</p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;padding:16px 18px;border-radius:20px;background:${p.surfaceContainer};">
      <tr><td style="padding:0 0 8px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          ${detailRow('Receipt number', input.receiptNumber, p)}
          ${detailRow('Invoice', input.invoiceNumber, p)}
          ${detailRow('Paid on', paidOn, p)}
          ${detailRow('Billed to', input.clientName, p)}
        </table>
      </td></tr>
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-radius:20px;border:1px solid ${p.outlineVariant};overflow:hidden;">
      <tr>
        <td style="padding:12px 16px;background:${p.surfaceContainer};font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${p.onSurfaceVariant};">Description</td>
        <td align="right" style="padding:12px 16px;background:${p.surfaceContainer};font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${p.onSurfaceVariant};">Amount</td>
      </tr>
      <tr>
        <td style="padding:16px;font-size:14px;line-height:1.5;color:${p.onSurface};">${escapeHtml(
          input.description,
        )}</td>
        <td align="right" valign="top" style="padding:16px;font-size:14px;font-weight:600;color:${p.onSurface};white-space:nowrap;">${escapeHtml(
          amount,
        )}</td>
      </tr>
      <tr>
        <td style="padding:14px 16px;border-top:1px solid ${p.outlineVariant};font-size:13px;font-weight:700;color:${p.onSurface};">Total paid</td>
        <td align="right" style="padding:14px 16px;border-top:1px solid ${p.outlineVariant};font-size:18px;font-weight:700;color:${p.primary};white-space:nowrap;">${escapeHtml(
          amount,
        )}</td>
      </tr>
    </table>

    <div style="margin-top:18px;">
      <span style="display:inline-block;padding:7px 12px;border-radius:999px;background:${p.surfaceContainer};color:${p.primary};font-size:11px;font-weight:700;letter-spacing:0.04em;">PAID IN FULL</span>
    </div>
    ${notes}
    ${button}
    <p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:${p.onSurfaceVariant};">Questions about this payment? Reply to this email and it reaches ${escapeHtml(
      brand,
    )}.</p>
  `;

  const plain = [
    `PAYMENT RECEIPT — ${brand}`,
    '',
    `Receipt: ${input.receiptNumber}`,
    `Invoice: ${input.invoiceNumber}`,
    `Paid on: ${paidOn}`,
    `Billed to: ${input.clientName}`,
    '',
    `Description: ${input.description}`,
    `Total paid: ${amount}`,
    '',
    input.notes ? `Notes: ${input.notes}` : '',
    input.invoiceUrl ? `View invoice: ${input.invoiceUrl}` : '',
    '',
    `Questions? Reply to this email.`,
  ]
    .filter((line) => line !== '')
    .join('\n');

  return {
    subject,
    html: wrapEmail({
      settings: input.settings,
      headerLabel: 'Receipt',
      preheader,
      body,
      domain: input.domain,
      footerNote: `Receipt from ${brand} · ${input.domain} · This email is proof of payment.`,
    }),
    text: plain,
    preview: previewOf(preheader),
  };
}

export interface MessageEmailInput {
  settings: SiteSettings;
  mailboxName: string;
  subject: string;
  body: string;
  branded: boolean;
  domain: string;
}

/** A message composed in the mail page, wrapped in the site's branding. */
export function renderMessageEmail(input: MessageEmailInput): RenderedEmail {
  const subject = input.subject.trim() || '(No subject)';
  const preview = previewOf(input.body);
  if (!input.branded) {
    const html = `<!doctype html><html><body style="margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111827;background:#ffffff;">${paragraphs(
      input.body,
    )}</body></html>`;
    return { subject, html, text: input.body, preview };
  }

  const p = emailPalette(input.settings);
  const body = `
    <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${p.primary};">${escapeHtml(
      input.mailboxName,
    )}</p>
    <h1 style="margin:0 0 18px;font-size:24px;line-height:1.25;letter-spacing:-0.02em;color:${p.onSurface};">${escapeHtml(
      subject,
    )}</h1>
    <div style="font-size:15px;line-height:1.65;color:${p.onSurface};">${paragraphs(
      input.body,
    )}</div>
    <p style="margin:26px 0 0;font-size:12px;line-height:1.6;color:${p.onSurfaceVariant};">Sent by ${escapeHtml(
      input.mailboxName,
    )} · ${escapeHtml(input.domain)}</p>
  `;

  return {
    subject,
    html: wrapEmail({
      settings: input.settings,
      headerLabel: 'Message',
      preheader: preview || subject,
      body,
      domain: input.domain,
    }),
    text: input.body,
    preview,
  };
}

/** A sample receipt for the admin console's email preview. */
export function renderSampleReceipt(
  settings: SiteSettings,
  domain: string,
  origin: string | null,
): RenderedEmail {
  const invoiceUrl = origin
    ? `${origin.replace(/\/+$/, '')}/invoice/inv_sample`
    : '';
  return renderReceiptEmail({
    settings,
    receiptNumber: 'RCPT-0042',
    invoiceNumber: 'INV-0042',
    clientName: 'Alex Doe',
    description: 'Discord bot — development and deployment',
    amount: 150,
    currency: 'USD',
    paidAt: new Date().toISOString(),
    notes: 'Paid in USDT (TRC-20) through the checkout link.',
    invoiceUrl,
    domain,
  });
}

export function receiptNumberFor(invoice: Invoice): string {
  const digits = invoice.number.replace(/[^0-9]/g, '');
  return `RCPT-${digits || '0001'}`;
}
