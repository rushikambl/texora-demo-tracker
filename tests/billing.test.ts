import { describe, expect, it } from 'vitest';
import { finYear, gstOn, gstSplit, inWords, nextInvoiceNo, renewalReminder, renewalsDue, totalOf, type Payment } from '../src/domain/billing';
import type { Firm } from '../src/domain/clients';

const pay = (o: Partial<Payment>): Payment => ({ id: 'p', firm: '1', firmName: 'A', kind: 'licence', amount: 100, gst: 0, date: '2026-11-30', mode: 'upi', invoiceNo: 'TX/2026-27/0001', ...o });

describe('billing', () => {
  it('works out GST and totals to the paisa', () => {
    expect(gstOn(10000, true)).toBe(1800);
    expect(gstOn(999.99, true)).toBe(180);
    expect(gstOn(10000, false)).toBe(0);
    expect(totalOf({ amount: 10000, gst: 1800 })).toBe(11800);
  });
  it('splits GST into CGST and SGST in the same state, IGST across states', () => {
    expect(gstSplit(1800, '24ABCDE1234F1Z5', '24XYZAB1234C1Z1')).toEqual({ cgst: 900, sgst: 900, igst: 0 });
    expect(gstSplit(1800, '24ABCDE1234F1Z5', '27XYZAB1234C1Z1')).toEqual({ cgst: 0, sgst: 0, igst: 1800 });
    expect(gstSplit(1800, '24ABCDE1234F1Z5', '')).toEqual({ cgst: 900, sgst: 900, igst: 0 });
  });
  it('numbers invoices per financial year', () => {
    expect(finYear('2026-11-30')).toBe('2026-27');
    expect(finYear('2027-03-31')).toBe('2026-27');
    expect(finYear('2027-04-01')).toBe('2027-28');
    const ps = [pay({ invoiceNo: 'TX/2026-27/0001' }), pay({ invoiceNo: 'TX/2026-27/0007' }), pay({ invoiceNo: 'TX/2025-26/0040' })];
    expect(nextInvoiceNo(ps, '2026-12-01')).toBe('TX/2026-27/0008');
    expect(nextInvoiceNo(ps, '2027-04-02')).toBe('TX/2027-28/0001');
  });
  it('writes amounts in words the Indian way', () => {
    expect(inWords(11800)).toBe('Rupees Eleven Thousand Eight Hundred Only');
    expect(inWords(1250000)).toBe('Rupees Twelve Lakh Fifty Thousand Only');
    expect(inWords(101.5)).toBe('Rupees One Hundred One and Fifty Paise Only');
  });
  it('lists live licences ending within 30 days, soonest first', () => {
    const f = (code: string, plan: 'demo' | 'live', d: number | null): Firm => ({ firm_code: code, firm_name: code, status: 'Active', plan, days_left: d });
    expect(renewalsDue([f('a', 'live', 40), f('b', 'live', 3), f('c', 'live', -2), f('d', 'demo', 1), f('e', 'live', null)]).map((x) => x.firm_code)).toEqual(['c', 'b']);
  });
  it('reminds in plain English', () => {
    const m = renewalReminder({ firm_code: '2700', firm_name: 'Baba Gangaram Fab', contact_person: 'Aditya Shah', status: 'Active', plan: 'live', days_left: 5 }, 'Rushi');
    expect(m).toContain('Dear Aditya,');
    expect(m).toContain('ends in 5 days');
    expect(m.trim().endsWith('Texora Technologies')).toBe(true);
  });
});
