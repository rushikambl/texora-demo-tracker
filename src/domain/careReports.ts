import { ymd } from '../utils/dates';
import { gstSplit, KIND_LABEL, MODE_LABEL, totalOf } from './billing';
import { ONBOARDING, planLabel } from './clients';
import { dateInRange, inRange, lastMonths } from './periods';
import type { CareData, ColKind, Ctx, ReportDef, ReportResult, Row } from './reportDefs';
import { PRIORITY_LABEL, serverTime } from './tickets';

const STEPS: [string, string][] = ONBOARDING.map((s) => [s.key, s.short]);

const HOUR = 3600000;
const care = (c: Ctx): CareData => c.care || { firms: [], tickets: [], ticketMeta: new Map(), payments: [], accounts: new Map(), ourGstin: '' };
const nameOf = (c: Ctx, uid?: string | null): string => (uid ? c.users.find((u) => u.uid === uid)?.name || 'Former teammate' : 'Unassigned');
const avg = (ns: number[]): number | null => (ns.length ? Math.round(ns.reduce((a, b) => a + b, 0) / ns.length) : null);
/** Hours from raised to resolved, for resolved tickets. */
const fixHours = (t: { created_at: string; resolved_at: string | null }): number | null =>
  t.resolved_at ? Math.max(0, Math.round((serverTime(t.resolved_at) - serverTime(t.created_at)) / HOUR)) : null;
const endDate = (days: number | null, now: Date): string | null =>
  days == null ? null : ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

const stepsDone = (d: CareData, code: string, live: boolean): number =>
  STEPS.filter(([k]) => (d.accounts.get(code)?.steps?.[k] || 0) > 0).length + (live ? 1 : 0);

/** Tickets per group (a firm, or a teammate) with the usual counts and speed. */
const ticketsBy = (c: Ctx, keyOf: (id: string, firm: string) => string, label: string): ReportResult => {
  const d = care(c);
  const map = new Map<string, typeof d.tickets>();
  d.tickets.filter((t) => inRange(c.range, serverTime(t.created_at))).forEach((t) => {
    const k = keyOf(String(t.id), t.firm_name || t.firm_code);
    map.set(k, [...(map.get(k) || []), t]);
  });
  return {
    cols: [
      { key: 'k', label, kind: 'text' }, { key: 'n', label: 'Raised', kind: 'num', total: true },
      { key: 'open', label: 'Still open', kind: 'num', total: true }, { key: 'done', label: 'Resolved', kind: 'num', total: true },
      { key: 'hrs', label: 'Average hours to resolve', kind: 'num' }, { key: 'slow', label: 'Slowest (hours)', kind: 'num' },
    ],
    rows: [...map.entries()].map(([k, ts]) => {
      const hrs = ts.map(fixHours).filter((h): h is number => h != null);
      return { cells: { k, n: ts.length, open: ts.filter((t) => t.status !== 'Resolved').length, done: hrs.length, hrs: avg(hrs), slow: hrs.length ? Math.max(...hrs) : null } };
    }).sort((a, b) => Number(b.cells.n) - Number(a.cells.n)),
    note: 'Tickets raised in the period. Hours to resolve counts from when the client raised it.',
  };
};

export const CARE_REPORTS: ReportDef[] = [
  {
    id: 'clients', group: 'Client care', title: 'Texora clients', dated: false, needs: 'clients',
    desc: 'Every Texora firm with its plan, days left, account manager, onboarding and open tickets.',
    build: (c) => {
      const d = care(c);
      return {
        cols: [
          { key: 'firm', label: 'Firm', kind: 'text' }, { key: 'code', label: 'Code', kind: 'text' }, { key: 'city', label: 'City', kind: 'text' },
          { key: 'contact', label: 'Contact', kind: 'text' },
          ...(c.seePhone ? [{ key: 'ph', label: 'Phone', kind: 'text' as ColKind }] : []),
          { key: 'plan', label: 'Status', kind: 'text' }, { key: 'left', label: 'Days left', kind: 'days' },
          { key: 'mgr', label: 'Account manager', kind: 'text' }, { key: 'onb', label: 'Onboarding (of 5)', kind: 'num' },
          { key: 'tk', label: 'Open tickets', kind: 'num', total: true },
        ],
        rows: d.firms.map((f): Row => ({
          firm: f.firm_code,
          cells: {
            firm: f.firm_name, code: f.firm_code, city: f.city || '', contact: f.contact_person || '', ph: f.phone || '',
            plan: planLabel(f), left: f.days_left, mgr: d.accounts.get(f.firm_code)?.manager ? nameOf(c, d.accounts.get(f.firm_code)?.manager) : '',
            onb: stepsDone(d, f.firm_code, f.plan === 'live'),
            tk: d.tickets.filter((t) => t.firm_code === f.firm_code && t.status !== 'Resolved').length,
          },
        })).sort((a, b) => (Number(a.cells.left ?? 99999)) - (Number(b.cells.left ?? 99999))),
        note: 'A snapshot of the Texora server right now. Negative days left means the demo or licence has ended.',
      };
    },
  },
  {
    id: 'expiry', group: 'Client care', title: 'Demo and licence expiry', dated: false, needs: 'clients',
    desc: 'Demos and licences ending in the next 30 days, or already ended, with the date and last payment.',
    build: (c) => {
      const d = care(c);
      return {
        cols: [
          { key: 'firm', label: 'Firm', kind: 'text' }, { key: 'plan', label: 'Plan', kind: 'text' },
          { key: 'ends', label: 'Ends on', kind: 'date' }, { key: 'left', label: 'Days left', kind: 'days' },
          { key: 'paid', label: 'Last payment', kind: 'date' }, ...(c.seeValue ? [{ key: 'amt', label: 'Amount', kind: 'money' as ColKind }] : []),
        ],
        rows: d.firms.filter((f) => f.days_left != null && f.days_left <= 30).sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0)).map((f): Row => {
          const last = d.payments.filter((p) => p.firm === f.firm_code).sort((a, b) => b.date.localeCompare(a.date))[0];
          return {
            firm: f.firm_code,
            cells: { firm: f.firm_name, plan: f.plan === 'demo' ? 'Demo' : 'Licence', ends: endDate(f.days_left, c.now), left: f.days_left, paid: last?.date || null, amt: last ? totalOf(last) : null },
          };
        }),
        note: 'Call demos before they end; send renewal reminders from Billing.',
      };
    },
  },
  {
    id: 'onboarding', group: 'Client care', title: 'Onboarding progress', dated: false, needs: 'clients',
    desc: 'Which onboarding steps each client has finished, least finished first.',
    build: (c) => {
      const d = care(c);
      return {
        cols: [
          { key: 'firm', label: 'Firm', kind: 'text' }, { key: 'plan', label: 'Status', kind: 'text' },
          ...STEPS.map(([k, l]) => ({ key: k, label: l, kind: 'text' as ColKind })),
          { key: 'live', label: 'Live', kind: 'text' }, { key: 'n', label: 'Done (of 5)', kind: 'num' }, { key: 'mgr', label: 'Account manager', kind: 'text' },
        ],
        rows: d.firms.map((f): Row => {
          const a = d.accounts.get(f.firm_code);
          return {
            firm: f.firm_code,
            cells: {
              firm: f.firm_name, plan: planLabel(f),
              ...Object.fromEntries(STEPS.map(([k]) => [k, (a?.steps?.[k] || 0) > 0 ? 'Done' : ''])),
              live: f.plan === 'live' ? 'Done' : '', n: stepsDone(d, f.firm_code, f.plan === 'live'), mgr: a?.manager ? nameOf(c, a.manager) : '',
            },
          };
        }).sort((a, b) => Number(a.cells.n) - Number(b.cells.n)),
      };
    },
  },
  {
    id: 'tickets', group: 'Client care', title: 'Support ticket register', dated: true, needs: 'tickets',
    desc: 'Every ticket raised in the period: who raised it, its status, owner and how long it took.',
    build: (c) => {
      const d = care(c);
      return {
        cols: [
          { key: 'id', label: 'Ticket', kind: 'text' }, { key: 'on', label: 'Raised', kind: 'date' }, { key: 'firm', label: 'Firm', kind: 'text' },
          { key: 'by', label: 'Raised by', kind: 'text' }, { key: 'subject', label: 'Problem', kind: 'text' },
          { key: 'pr', label: 'Priority', kind: 'text' }, { key: 'owner', label: 'Assigned to', kind: 'text' },
          { key: 'st', label: 'Status', kind: 'text' }, { key: 'hrs', label: 'Hours to resolve', kind: 'num' },
        ],
        rows: d.tickets.filter((t) => inRange(c.range, serverTime(t.created_at))).sort((a, b) => b.id - a.id).map((t): Row => {
          const m = d.ticketMeta.get(String(t.id));
          return {
            firm: t.firm_code,
            cells: {
              id: `#${t.id}`, on: t.created_at.slice(0, 10), firm: t.firm_name || t.firm_code, by: t.username, subject: t.subject,
              pr: PRIORITY_LABEL[m?.priority || 'normal'], owner: nameOf(c, m?.assignee), st: t.status, hrs: fixHours(t),
            },
          };
        }),
      };
    },
  },
  {
    id: 'ticketsByFirm', group: 'Client care', title: 'Tickets by client', dated: true, needs: 'tickets',
    desc: 'Which clients raise the most tickets and how fast they are answered.',
    build: (c) => ticketsBy(c, (_id, firm) => firm, 'Firm'),
  },
  {
    id: 'ticketsByPerson', group: 'Client care', title: 'Support team performance', dated: true, needs: 'tickets', managers: true,
    desc: 'Tickets each teammate looks after, how many they resolved and how quickly.',
    build: (c) => ticketsBy(c, (id) => nameOf(c, care(c).ticketMeta.get(id)?.assignee), 'Assigned to'),
  },
  {
    id: 'payments', group: 'Client care', title: 'Payments and GST register', dated: true, needs: 'billing', money: true,
    desc: 'Every payment in the period with its invoice, CGST, SGST or IGST and total. Hand it to your accountant.',
    build: (c) => {
      const d = care(c);
      const gstinOf = (code: string) => d.firms.find((f) => f.firm_code === code)?.gstin;
      return {
        cols: [
          { key: 'date', label: 'Date', kind: 'date' }, { key: 'inv', label: 'Invoice', kind: 'text' }, { key: 'firm', label: 'Firm', kind: 'text' },
          { key: 'gstin', label: 'Client GSTIN', kind: 'text' }, { key: 'kind', label: 'For', kind: 'text' }, { key: 'mode', label: 'Paid by', kind: 'text' },
          { key: 'amt', label: 'Taxable value', kind: 'money', total: true }, { key: 'cgst', label: 'CGST', kind: 'money', total: true },
          { key: 'sgst', label: 'SGST', kind: 'money', total: true }, { key: 'igst', label: 'IGST', kind: 'money', total: true },
          { key: 'total', label: 'Total', kind: 'money', total: true },
        ],
        rows: d.payments.filter((p) => dateInRange(c.range, p.date)).sort((a, b) => a.date.localeCompare(b.date) || a.invoiceNo.localeCompare(b.invoiceNo)).map((p): Row => {
          const s = gstSplit(p.gst, d.ourGstin, gstinOf(p.firm));
          return {
            firm: p.firm,
            cells: { date: p.date, inv: p.invoiceNo, firm: p.firmName, gstin: gstinOf(p.firm) || '', kind: KIND_LABEL[p.kind], mode: MODE_LABEL[p.mode], amt: p.amount, cgst: s.cgst, sgst: s.sgst, igst: s.igst, total: totalOf(p) },
          };
        }),
        note: 'Same state as yours (by GSTIN): CGST + SGST. Different state: IGST.',
      };
    },
  },
  {
    id: 'collections', group: 'Client care', title: 'Collections by month', dated: false, needs: 'billing', money: true,
    desc: 'The last 12 months: payments received, taxable value, GST and total.',
    build: (c) => {
      const d = care(c);
      return {
        cols: [
          { key: 'm', label: 'Month', kind: 'text' }, { key: 'n', label: 'Payments', kind: 'num', total: true },
          { key: 'new', label: 'New licences', kind: 'num', total: true }, { key: 'ren', label: 'Renewals', kind: 'num', total: true },
          { key: 'amt', label: 'Taxable value', kind: 'money', total: true }, { key: 'gst', label: 'GST', kind: 'money', total: true },
          { key: 'total', label: 'Total', kind: 'money', total: true },
        ],
        rows: lastMonths(12, c.now).reverse().map((m) => {
          const ps = d.payments.filter((p) => dateInRange({ from: m.from, to: m.to, label: m.label }, p.date));
          return {
            cells: {
              m: m.label, n: ps.length, new: ps.filter((p) => p.kind === 'licence').length, ren: ps.filter((p) => p.kind === 'renewal').length,
              amt: ps.reduce((s, p) => s + p.amount, 0), gst: ps.reduce((s, p) => s + p.gst, 0), total: ps.reduce((s, p) => s + totalOf(p), 0),
            },
          };
        }),
        note: 'Always the last 12 months, newest first.',
      };
    },
  },
];
