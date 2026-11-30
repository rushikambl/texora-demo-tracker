import { describe, expect, it } from 'vitest';
import type { Ticket } from '../src/data/texora';
import type { Payment } from '../src/domain/billing';
import { CARE_REPORTS } from '../src/domain/careReports';
import type { Firm } from '../src/domain/clients';
import { reportsFor, totalsOf, type CareData, type Ctx } from '../src/domain/reportDefs';

const firm = (o: Partial<Firm>): Firm => ({ firm_code: '1', firm_name: 'A', status: 'Active', plan: 'demo', days_left: 10, ...o });
const ticket = (o: Partial<Ticket>): Ticket => ({ id: 1, firm_code: '1', firm_name: 'A', username: 'admin', mobile: '', subject: 'x', message: '', status: 'Open', created_at: '2026-11-10 10:00:00', resolved_at: null, ...o });
const pay = (o: Partial<Payment>): Payment => ({ id: 'p', firm: '1', firmName: 'A', kind: 'licence', amount: 10000, gst: 1800, date: '2026-11-15', mode: 'upi', invoiceNo: 'TX/2026-27/0001', ...o });

const care: CareData = {
  firms: [firm({ firm_code: '1', firm_name: 'Khushboo', gstin: '24AAAAA0000A1Z5' }), firm({ firm_code: '2', firm_name: 'Mumbai Mills', plan: 'live', days_left: 5, gstin: '27BBBBB0000B1Z5' }), firm({ firm_code: '3', firm_name: 'Old', plan: 'live', days_left: 300 })],
  tickets: [ticket({ id: 7, firm_code: '1', firm_name: 'Khushboo', status: 'Resolved', resolved_at: '2026-11-10 16:00:00' }), ticket({ id: 8, firm_code: '1', firm_name: 'Khushboo' }), ticket({ id: 9, firm_code: '2', firm_name: 'Mumbai Mills', created_at: '2025-01-01 10:00:00' })],
  ticketMeta: new Map([['7', { assignee: 'u1' }], ['8', { assignee: 'u1', priority: 'high' }]]),
  payments: [pay({}), pay({ id: 'q', firm: '2', firmName: 'Mumbai Mills', invoiceNo: 'TX/2026-27/0002', kind: 'renewal', date: '2026-11-20' })],
  accounts: new Map([['1', { steps: { training: 1, masters: 1 }, manager: 'u1' }]]),
  ourGstin: '24ZZZZZ0000Z1Z5',
};
const ctx: Ctx = {
  leads: [], users: [{ uid: 'u1', name: 'Dev', loginId: 'dev', role: 'support', active: true }],
  range: { from: new Date(2026, 10, 1).getTime(), to: new Date(2026, 11, 1).getTime(), label: 'November' },
  now: new Date(2026, 10, 30), seeValue: true, seePhone: true, care,
};
const run = (id: string) => CARE_REPORTS.find((r) => r.id === id)!.build(ctx);

describe('client-care reports', () => {
  it('lists every firm with onboarding, manager and open tickets', () => {
    const r = run('clients');
    expect(r.rows.map((x) => x.cells.firm)).toEqual(['Mumbai Mills', 'Khushboo', 'Old']);
    const k = r.rows.find((x) => x.cells.firm === 'Khushboo')!;
    expect(k.cells).toMatchObject({ onb: 2, mgr: 'Dev', tk: 1 });
    expect(k.firm).toBe('1');
  });
  it('shows what ends in 30 days with its end date', () => {
    const r = run('expiry');
    expect(r.rows.map((x) => x.cells.firm)).toEqual(['Mumbai Mills', 'Khushboo']);
    expect(r.rows[0].cells.ends).toBe('2026-12-05');
    expect(r.rows[0].cells.amt).toBe(11800);
  });
  it('registers tickets raised in the period with hours to resolve', () => {
    const r = run('tickets');
    expect(r.rows.map((x) => x.cells.id)).toEqual(['#8', '#7']);
    expect(r.rows[1].cells.hrs).toBe(6);
    expect(r.rows[0].cells.pr).toBe('High');
  });
  it('groups tickets by client and by teammate', () => {
    expect(run('ticketsByFirm').rows[0].cells).toMatchObject({ k: 'Khushboo', n: 2, open: 1, done: 1, hrs: 6 });
    expect(run('ticketsByPerson').rows[0].cells).toMatchObject({ k: 'Dev', n: 2 });
  });
  it('splits GST by state for the accountant', () => {
    const r = run('payments');
    expect(r.rows[0].cells).toMatchObject({ cgst: 900, sgst: 900, igst: 0, total: 11800 });
    expect(r.rows[1].cells).toMatchObject({ cgst: 0, sgst: 0, igst: 1800 });
    expect(totalsOf(r)).toMatchObject({ amt: 20000, total: 23600 });
  });
  it('sums collections per month', () => {
    const nov = run('collections').rows.find((x) => String(x.cells.m).startsWith('Nov'))!;
    expect(nov.cells).toMatchObject({ n: 2, new: 1, ren: 1, total: 23600 });
  });
  it('only shows a report when the role can see its module', () => {
    const ids = (lv: Record<string, number>, role: 'sales' | 'support' = 'sales') => reportsFor(role, true, CARE_REPORTS, (m) => (lv[m] || 0) >= 1).filter((r) => r.needs).map((r) => r.id);
    expect(ids({})).toEqual([]);
    expect(ids({ tickets: 1 })).toEqual(['tickets', 'ticketsByFirm']);
    expect(ids({ clients: 1, billing: 1 })).toEqual(['clients', 'expiry', 'onboarding', 'payments', 'collections']);
    expect(reportsFor('sales', false, CARE_REPORTS, () => true).some((r) => r.id === 'payments')).toBe(false);
  });
});
