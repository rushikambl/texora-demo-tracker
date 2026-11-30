import type { Firm } from './clients';

export type PayMode = 'upi' | 'bank' | 'cheque' | 'cash';
export type PayKind = 'licence' | 'renewal' | 'setup' | 'other';

export const MODE_LABEL: Record<PayMode, string> = { upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', cash: 'Cash' };
export const KIND_LABEL: Record<PayKind, string> = { licence: 'New licence (1 year)', renewal: 'Renewal (1 year)', setup: 'Setup and training', other: 'Other' };

/** A payment received from a Texora client. Amounts in rupees; `amount` is before GST. */
export interface Payment {
  id: string;
  firm: string;
  firmName: string;
  kind: PayKind;
  amount: number;
  gst: number;
  date: string;
  mode: PayMode;
  ref?: string;
  note?: string;
  invoiceNo: string;
  createdAt?: number;
  by?: string;
  byName?: string;
}

export const GST_RATE = 0.18;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export const gstOn = (amount: number, withGst: boolean): number => (withGst ? round2(amount * GST_RATE) : 0);
export const totalOf = (p: Pick<Payment, 'amount' | 'gst'>): number => round2(p.amount + p.gst);

/**
 * Same state (first two digits of both GSTINs match, or the client has none): CGST + SGST, 9% each.
 * Different states: IGST 18%.
 */
export const gstSplit = (gst: number, ourGstin: string, theirGstin?: string): { cgst: number; sgst: number; igst: number } => {
  const ours = ourGstin.trim().slice(0, 2);
  const theirs = (theirGstin || '').trim().slice(0, 2);
  if (gst && ours && theirs && ours !== theirs) return { cgst: 0, sgst: 0, igst: gst };
  const half = round2(gst / 2);
  return { cgst: half, sgst: round2(gst - half), igst: 0 };
};

/** Indian financial year of a date, e.g. "2026-27" for 30 Nov 2026. */
export const finYear = (date: string): string => {
  const [y, m] = date.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

/** Next invoice number in the date's financial year: TX/2026-27/0007. */
export const nextInvoiceNo = (payments: Payment[], date: string): string => {
  const fy = finYear(date);
  const used = payments.map((p) => p.invoiceNo).filter((n) => n.startsWith(`TX/${fy}/`)).map((n) => Number(n.split('/')[2]) || 0);
  return `TX/${fy}/${String((used.length ? Math.max(...used) : 0) + 1).padStart(4, '0')}`;
};

export const inRange = (p: Payment, from: string, to: string): boolean => p.date >= from && p.date <= to;
export const sumTotal = (ps: Payment[]): number => round2(ps.reduce((s, p) => s + totalOf(p), 0));

/** Live firms whose licence ends within `days` (or already ended), soonest first. */
export const renewalsDue = (firms: Firm[], days = 30): Firm[] =>
  firms.filter((f) => f.plan === 'live' && f.days_left != null && f.days_left <= days)
    .sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number): string => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number): string => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;

/** Rupees in words the Indian way: "Rupees Eleven Thousand Eight Hundred Only". */
export const inWords = (amount: number): string => {
  let n = Math.floor(amount);
  const paise = Math.round((amount - n) * 100);
  if (!n && !paise) return 'Rupees Zero Only';
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  return `Rupees ${parts.join(' ') || 'Zero'}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
};

/** WhatsApp reminder for a licence that is about to end. */
export const renewalReminder = (f: Firm, from: string): string => {
  const d = f.days_left ?? 0;
  const when = d < 0 ? `ended ${-d} day${d === -1 ? '' : 's'} ago` : d === 0 ? 'ends today' : `ends in ${d} day${d === 1 ? '' : 's'}`;
  return [
    `Dear ${f.contact_person?.split(/\s+/)[0] || 'Sir'},`,
    '',
    `Your Texora licence for ${f.firm_name} (firm code ${f.firm_code}) ${when}.`,
    'Please renew it to keep using Texora without interruption. Reply to this message and we will share the renewal details.',
    '',
    'Regards,',
    from,
    'Texora Technologies',
  ].join('\n');
};

/** WhatsApp receipt after a payment. */
export const receiptMessage = (p: Payment, from: string): string => [
  `Dear ${p.firmName},`,
  '',
  `We have received ₹${totalOf(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })} for ${KIND_LABEL[p.kind].toLowerCase()}. Invoice ${p.invoiceNo}, dated ${p.date.split('-').reverse().join('-')}.`,
  'Thank you for choosing Texora.',
  '',
  'Regards,',
  from,
  'Texora Technologies',
].join('\n');
