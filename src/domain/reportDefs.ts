import type { Account, TicketMeta } from '../data/firebase';
import type { Ticket } from '../data/texora';
import type { AppUser, Lead, Role } from '../types';
import type { Payment } from './billing';
import type { Firm } from './clients';
import { dayDiff, today as todayStr, ymd } from '../utils/dates';
import { splitList } from '../utils/format';
import { isActive, maintenanceDate, maintenanceDays, nextDate, STATUS_LABEL } from './leads';
import { dateInRange, inRange, lastMonths, type Range } from './periods';

export type ColKind = 'text' | 'num' | 'money' | 'pct' | 'date' | 'days';
export interface Col { key: string; label: string; kind: ColKind; total?: boolean }
export type Cell = string | number | null;
/** A row opens its lead, or its Texora firm, when tapped. */
export interface Row { cells: Record<string, Cell>; leadId?: string; firm?: string }
export interface ReportResult { cols: Col[]; rows: Row[]; note?: string }

export interface Ctx {
  leads: Lead[];
  users: AppUser[];
  range: Range;
  now: Date;
  seeValue: boolean;
  seePhone: boolean;
  /** Clients, tickets, payments and onboarding, for the client-care reports. */
  care?: CareData;
}

export interface CareData {
  firms: Firm[];
  tickets: Ticket[];
  ticketMeta: Map<string, TicketMeta>;
  payments: Payment[];
  accounts: Map<string, Account>;
  ourGstin: string;
}

export type Group = 'Pipeline' | 'Demos' | 'Team & sources' | 'Revenue' | 'Lost & market' | 'Activity' | 'Client care';
export type CareModule = 'clients' | 'tickets' | 'billing';

export interface ReportDef {
  id: string;
  group: Group;
  title: string;
  desc: string;
  /** Whether the date range applies (snapshot reports like "Follow-ups due" ignore it). */
  dated: boolean;
  /** Hidden from roles that can't see money. */
  money?: boolean;
  /** Only Owner/Admin/Viewer: whole-business reports that compare people. */
  managers?: boolean;
  /** Client-care reports: shown only when the person's role reaches View on this module. */
  needs?: CareModule;
  build: (c: Ctx) => ReportResult;
}

const DAY = 86400000;
const nameOf = (c: Ctx, uid?: string | null): string => (uid ? c.users.find((u) => u.uid === uid)?.name || 'Former teammate' : 'Unassigned');
const isoOf = (ts?: number): string | null => (ts ? ymd(new Date(ts)) : null);
const pct = (a: number, b: number): number | null => (b ? Math.round((a * 1000) / b) / 10 : null);
const amt = (l: Lead): number => Number(l.amt) || 0;
const val = (l: Lead): number => Number(l.val) || 0;
const demoGiven = (l: Lead): boolean => !!l.givenAt || ['given', 'changes', 'redemo', 'closed'].includes(l.st);
const won = (l: Lead): boolean => l.st === 'closed';
const lost = (l: Lead): boolean => l.st === 'rejected';
const lastContact = (l: Lead): number => Math.max(l.lastCall || 0, l.touchedAt || 0, l.createdAt || 0);
const withMoney = (c: Ctx, cols: Col[]): Col[] => cols.filter((x) => c.seeValue || x.kind !== 'money');

/** Group leads by a key and compute the standard conversion columns for each group. */
const conversionBy = (c: Ctx, keyOf: (l: Lead) => string[], label: string): ReportResult => {
  const added = c.leads.filter((l) => inRange(c.range, l.createdAt));
  const map = new Map<string, Lead[]>();
  added.forEach((l) => keyOf(l).forEach((k) => map.set(k, [...(map.get(k) || []), l])));
  const cols = withMoney(c, [
    { key: 'k', label, kind: 'text' },
    { key: 'leads', label: 'Leads', kind: 'num', total: true },
    { key: 'open', label: 'Open', kind: 'num', total: true },
    { key: 'demos', label: 'Demos given', kind: 'num', total: true },
    { key: 'won', label: 'Won', kind: 'num', total: true },
    { key: 'lost', label: 'Lost', kind: 'num', total: true },
    { key: 'conv', label: 'Win rate', kind: 'pct' },
    { key: 'rev', label: 'Revenue', kind: 'money', total: true },
  ]);
  const rows = [...map.entries()].map(([k, ls]) => {
    const w = ls.filter(won).length;
    const lo = ls.filter(lost).length;
    return {
      cells: {
        k, leads: ls.length, open: ls.filter(isActive).length, demos: ls.filter(demoGiven).length,
        won: w, lost: lo, conv: pct(w, w + lo), rev: ls.filter(won).reduce((s, l) => s + amt(l), 0),
      },
    };
  }).sort((a, b) => Number(b.cells.leads) - Number(a.cells.leads));
  return { cols, rows, note: 'Counts leads added in the period; win rate is won ÷ (won + lost).' };
};

export const REPORTS: ReportDef[] = [
  /* ---------------- Pipeline ---------------- */
  {
    id: 'register', group: 'Pipeline', title: 'Lead register', dated: true,
    desc: 'Every lead added in the period with its owner, stage and next action.',
    build: (c) => ({
      cols: withMoney(c, [
        { key: 'added', label: 'Added', kind: 'date' }, { key: 'name', label: 'Lead', kind: 'text' },
        { key: 'co', label: 'Company', kind: 'text' }, { key: 'city', label: 'City', kind: 'text' },
        ...(c.seePhone ? [{ key: 'ph', label: 'Phone', kind: 'text' as ColKind }] : []),
        { key: 'src', label: 'Source', kind: 'text' }, { key: 'ref', label: 'Referred by', kind: 'text' },
        { key: 'owner', label: 'Assigned to', kind: 'text' }, { key: 'st', label: 'Stage', kind: 'text' },
        { key: 'next', label: 'Next action', kind: 'date' }, { key: 'val', label: 'Expected', kind: 'money', total: true },
      ]),
      rows: c.leads.filter((l) => inRange(c.range, l.createdAt)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((l) => ({
        leadId: l.id,
        cells: {
          added: isoOf(l.createdAt), name: l.name, co: l.co || '', city: l.city || '', ph: l.ph || '', src: l.src || '',
          ref: l.ref || '', owner: nameOf(c, l.assignedTo), st: STATUS_LABEL[l.st], next: isActive(l) ? nextDate(l) : null, val: val(l) || null,
        },
      })),
    }),
  },
  {
    id: 'stages', group: 'Pipeline', title: 'Pipeline by stage', dated: false,
    desc: 'Open leads in each stage today, their expected value and how long they have been open.',
    build: (c) => {
      const t = c.now.getTime();
      const order = ['call', 'demo', 'given', 'changes', 'redemo'] as const;
      const open = c.leads.filter(isActive);
      return {
        cols: withMoney(c, [
          { key: 'st', label: 'Stage', kind: 'text' }, { key: 'n', label: 'Leads', kind: 'num', total: true },
          { key: 'share', label: 'Share', kind: 'pct' }, { key: 'val', label: 'Expected value', kind: 'money', total: true },
          { key: 'age', label: 'Average age', kind: 'days' }, { key: 'old', label: 'Oldest', kind: 'days' },
        ]),
        rows: order.map((st) => {
          const ls = open.filter((l) => l.st === st);
          const ages = ls.map((l) => Math.floor((t - (l.createdAt || t)) / DAY));
          return {
            cells: {
              st: STATUS_LABEL[st], n: ls.length, share: pct(ls.length, open.length), val: ls.reduce((s, l) => s + val(l), 0),
              age: ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : null, old: ages.length ? Math.max(...ages) : null,
            },
          };
        }),
        note: 'A snapshot of open leads right now; the date range does not apply.',
      };
    },
  },
  {
    id: 'followups', group: 'Pipeline', title: 'Follow-ups due and overdue', dated: false,
    desc: 'Open leads whose next call or demo is today or already late, most overdue first.',
    build: (c) => {
      const t = todayStr();
      return {
        cols: [
          { key: 'name', label: 'Lead', kind: 'text' }, { key: 'co', label: 'Company', kind: 'text' },
          ...(c.seePhone ? [{ key: 'ph', label: 'Phone', kind: 'text' as ColKind }] : []),
          { key: 'owner', label: 'Assigned to', kind: 'text' }, { key: 'st', label: 'Stage', kind: 'text' },
          { key: 'due', label: 'Due', kind: 'date' }, { key: 'late', label: 'Days late', kind: 'days' },
          { key: 'last', label: 'Last contact', kind: 'date' },
        ],
        rows: c.leads.filter((l) => isActive(l) && !!nextDate(l) && (nextDate(l) as string) <= t)
          .sort((a, b) => (nextDate(a) as string).localeCompare(nextDate(b) as string))
          .map((l) => ({
            leadId: l.id,
            cells: {
              name: l.name, co: l.co || '', ph: l.ph || '', owner: nameOf(c, l.assignedTo), st: STATUS_LABEL[l.st],
              due: nextDate(l), late: -dayDiff(nextDate(l) as string), last: isoOf(lastContact(l)),
            },
          })),
        note: 'Today\'s list; the date range does not apply.',
      };
    },
  },
  {
    id: 'ageing', group: 'Pipeline', title: 'Lead ageing', dated: false,
    desc: 'How long open leads have been waiting, by stage. Old leads are where deals die.',
    build: (c) => {
      const t = c.now.getTime();
      const buckets: [string, number, number][] = [['0–7 days', 0, 7], ['8–15 days', 8, 15], ['16–30 days', 16, 30], ['31–60 days', 31, 60], ['60+ days', 61, 1e9]];
      const order = ['call', 'demo', 'given', 'changes', 'redemo'] as const;
      const open = c.leads.filter(isActive);
      return {
        cols: [{ key: 'b', label: 'Age', kind: 'text' }, ...order.map((st) => ({ key: st, label: STATUS_LABEL[st], kind: 'num' as ColKind, total: true })),
          { key: 'all', label: 'Total', kind: 'num', total: true }],
        rows: buckets.map(([label, lo, hi]) => {
          const inB = open.filter((l) => { const a = Math.floor((t - (l.createdAt || t)) / DAY); return a >= lo && a <= hi; });
          const cells: Record<string, Cell> = { b: label, all: inB.length };
          order.forEach((st) => { cells[st] = inB.filter((l) => l.st === st).length; });
          return { cells };
        }),
        note: 'Age = days since the lead was added. Snapshot of open leads right now.',
      };
    },
  },

  /* ---------------- Demos ---------------- */
  {
    id: 'demos', group: 'Demos', title: 'Demo register', dated: true,
    desc: 'Every demo booked in the period, who gave it and what happened next.',
    build: (c) => ({
      cols: withMoney(c, [
        { key: 'date', label: 'Demo date', kind: 'date' }, { key: 'name', label: 'Lead', kind: 'text' },
        { key: 'co', label: 'Company', kind: 'text' }, { key: 'by', label: 'Demo by', kind: 'text' },
        { key: 'type', label: 'Type', kind: 'text' }, { key: 'owner', label: 'Assigned to', kind: 'text' },
        { key: 'st', label: 'Stage now', kind: 'text' }, { key: 'val', label: 'Expected', kind: 'money', total: true },
      ]),
      rows: c.leads.filter((l) => inRange(c.range, l.demoAt) || dateInRange(c.range, l.dd))
        .sort((a, b) => (b.dd || '').localeCompare(a.dd || ''))
        .map((l) => ({
          leadId: l.id,
          cells: {
            date: l.dd || isoOf(l.demoAt), name: l.name, co: l.co || '', by: l.demoBy ? nameOf(c, l.demoBy) : '—',
            type: l.dtype === 'online' ? 'Online' : l.dtype === 'offline' ? 'Offline' : '—', owner: nameOf(c, l.assignedTo),
            st: STATUS_LABEL[l.st], val: val(l) || null,
          },
        })),
    }),
  },
  {
    id: 'demoConv', group: 'Demos', title: 'Demo conversion by presenter', dated: true, managers: true,
    desc: 'For each person giving demos: demos given, deals won after them and the conversion rate.',
    build: (c) => {
      const ls = c.leads.filter((l) => inRange(c.range, l.demoAt) || inRange(c.range, l.givenAt) || dateInRange(c.range, l.dd));
      const map = new Map<string, Lead[]>();
      ls.forEach((l) => { const k = l.demoBy ? nameOf(c, l.demoBy) : 'Not set'; map.set(k, [...(map.get(k) || []), l]); });
      return {
        cols: withMoney(c, [
          { key: 'k', label: 'Presenter', kind: 'text' }, { key: 'booked', label: 'Booked', kind: 'num', total: true },
          { key: 'given', label: 'Given', kind: 'num', total: true }, { key: 'won', label: 'Won', kind: 'num', total: true },
          { key: 'lost', label: 'Lost', kind: 'num', total: true }, { key: 'conv', label: 'Demo → won', kind: 'pct' },
          { key: 'rev', label: 'Revenue', kind: 'money', total: true },
        ]),
        rows: [...map.entries()].map(([k, g]) => {
          const given = g.filter(demoGiven).length;
          const w = g.filter(won).length;
          return { cells: { k, booked: g.length, given, won: w, lost: g.filter(lost).length, conv: pct(w, given), rev: g.filter(won).reduce((s, l) => s + amt(l), 0) } };
        }).sort((a, b) => Number(b.cells.given) - Number(a.cells.given)),
      };
    },
  },

  /* ---------------- Team & sources ---------------- */
  {
    id: 'team', group: 'Team & sources', title: 'Team performance', dated: true, managers: true,
    desc: 'Calls, demos and deals per teammate in the period, with what is overdue on their desk now.',
    build: (c) => {
      const t = todayStr();
      const people = c.users.filter((u) => ['owner', 'admin', 'sales', 'demo'].includes(u.role));
      return {
        cols: withMoney(c, [
          { key: 'k', label: 'Teammate', kind: 'text' }, { key: 'role', label: 'Role', kind: 'text' },
          { key: 'added', label: 'Leads added', kind: 'num', total: true }, { key: 'calls', label: 'Calls logged', kind: 'num', total: true },
          { key: 'demos', label: 'Demos given', kind: 'num', total: true }, { key: 'won', label: 'Won', kind: 'num', total: true },
          { key: 'rev', label: 'Revenue', kind: 'money', total: true }, { key: 'open', label: 'Open now', kind: 'num', total: true },
          { key: 'late', label: 'Overdue now', kind: 'num', total: true },
        ]),
        rows: people.map((u) => {
          const mine = c.leads.filter((l) => l.assignedTo === u.uid);
          const calls = c.leads.reduce((s, l) => s + (l.act || []).filter((a) => a.k === 'call' && a.by === u.name && inRange(c.range, a.t)).length, 0);
          const wonL = mine.filter((l) => won(l) && dateInRange(c.range, l.cd));
          return {
            cells: {
              k: u.name, role: ROLE_LABEL[u.role], added: c.leads.filter((l) => l.createdBy === u.uid && inRange(c.range, l.createdAt)).length,
              calls, demos: c.leads.filter((l) => l.demoBy === u.uid && inRange(c.range, l.givenAt)).length,
              won: wonL.length, rev: wonL.reduce((s, l) => s + amt(l), 0), open: mine.filter(isActive).length,
              late: mine.filter((l) => isActive(l) && !!nextDate(l) && (nextDate(l) as string) < t).length,
            },
          };
        }).sort((a, b) => Number(b.cells.rev) - Number(a.cells.rev) || Number(b.cells.won) - Number(a.cells.won)),
        note: 'Calls are counted from logged calls; "Open now" and "Overdue now" are today\'s numbers.',
      };
    },
  },
  {
    id: 'sources', group: 'Team & sources', title: 'Lead source performance', dated: true,
    desc: 'Which channels bring leads that actually buy: reference, cold call, exhibition and more.',
    build: (c) => conversionBy(c, (l) => [l.src || 'Not set'], 'Source'),
  },
  {
    id: 'referrals', group: 'Team & sources', title: 'Referral partner report', dated: true,
    desc: 'Leads and deals from each reference giver. Use it to settle commissions.',
    build: (c) => conversionBy(c, (l) => (l.ref ? [l.ref] : []), 'Referred by'),
  },

  /* ---------------- Revenue ---------------- */
  {
    id: 'won', group: 'Revenue', title: 'Won deals register', dated: true, money: true,
    desc: 'Every deal closed in the period with amount, payment mode and who closed it.',
    build: (c) => ({
      cols: [
        { key: 'cd', label: 'Closed on', kind: 'date' }, { key: 'name', label: 'Client', kind: 'text' },
        { key: 'co', label: 'Company', kind: 'text' }, { key: 'owner', label: 'Closed by', kind: 'text' },
        { key: 'src', label: 'Source', kind: 'text' }, { key: 'pay', label: 'Payment', kind: 'text' },
        { key: 'days', label: 'Days to close', kind: 'days' }, { key: 'amt', label: 'Amount', kind: 'money', total: true },
      ],
      rows: c.leads.filter((l) => won(l) && dateInRange(c.range, l.cd)).sort((a, b) => (b.cd || '').localeCompare(a.cd || '')).map((l) => ({
        leadId: l.id,
        cells: {
          cd: l.cd || null, name: l.name, co: l.co || '', owner: nameOf(c, l.assignedTo), src: l.src || '',
          pay: l.pay === 'upi' ? 'UPI / Bank' : l.pay === 'cash' ? 'Cash' : 'Cheque',
          days: l.createdAt && l.cd ? Math.max(0, dayDiff(l.cd, ymd(new Date(l.createdAt)))) : null, amt: amt(l),
        },
      })),
    }),
  },
  {
    id: 'monthly', group: 'Revenue', title: 'Monthly sales summary', dated: false,
    desc: 'The last 12 months side by side: leads, demos, deals won, revenue and win rate.',
    build: (c) => ({
      cols: withMoney(c, [
        { key: 'm', label: 'Month', kind: 'text' }, { key: 'added', label: 'Leads added', kind: 'num', total: true },
        { key: 'demos', label: 'Demos given', kind: 'num', total: true }, { key: 'won', label: 'Won', kind: 'num', total: true },
        { key: 'lost', label: 'Lost', kind: 'num', total: true }, { key: 'conv', label: 'Win rate', kind: 'pct' },
        { key: 'rev', label: 'Revenue', kind: 'money', total: true },
      ]),
      rows: lastMonths(12, c.now).reverse().map((m) => {
        const r = { from: m.from, to: m.to, label: m.label };
        const w = c.leads.filter((l) => won(l) && dateInRange(r, l.cd));
        const lo = c.leads.filter((l) => lost(l) && inRange(r, l.lostAt)).length;
        return {
          cells: {
            m: m.label, added: c.leads.filter((l) => inRange(r, l.createdAt)).length, demos: c.leads.filter((l) => inRange(r, l.givenAt)).length,
            won: w.length, lost: lo, conv: pct(w.length, w.length + lo), rev: w.reduce((s, l) => s + amt(l), 0),
          },
        };
      }),
      note: 'Always the last 12 months, newest first.',
    }),
  },
  {
    id: 'amc', group: 'Revenue', title: 'Maintenance (AMC) due', dated: false, money: true,
    desc: 'Cash clients and their yearly maintenance date, soonest first. Overdue ones on top.',
    build: (c) => ({
      cols: [
        { key: 'name', label: 'Client', kind: 'text' }, { key: 'co', label: 'Company', kind: 'text' },
        ...(c.seePhone ? [{ key: 'ph', label: 'Phone', kind: 'text' as ColKind }] : []),
        { key: 'cd', label: 'Closed on', kind: 'date' }, { key: 'due', label: 'Maintenance due', kind: 'date' },
        { key: 'left', label: 'Days left', kind: 'days' }, { key: 'amt', label: 'Deal amount', kind: 'money', total: true },
      ],
      rows: c.leads.filter((l) => won(l) && l.pay === 'cash' && l.cd)
        .map((l) => ({ l, m: maintenanceDate(l), left: maintenanceDays(l, c.now) }))
        .sort((a, b) => (a.left ?? 0) - (b.left ?? 0))
        .map(({ l, m, left }) => ({
          leadId: l.id,
          cells: { name: l.name, co: l.co || '', ph: l.ph || '', cd: l.cd || null, due: m ? ymd(m) : null, left, amt: amt(l) },
        })),
      note: 'Cash deals only. Negative days left means the maintenance is overdue.',
    }),
  },

  /* ---------------- Lost & market ---------------- */
  {
    id: 'lostReasons', group: 'Lost & market', title: 'Lost deal analysis', dated: true,
    desc: 'Why leads said no, how far they got before dropping out and the value walked away.',
    build: (c) => {
      const ls = c.leads.filter((l) => lost(l) && inRange(c.range, l.lostAt));
      const map = new Map<string, Lead[]>();
      ls.forEach((l) => { const k = l.rejectReason || 'Other'; map.set(k, [...(map.get(k) || []), l]); });
      return {
        cols: withMoney(c, [
          { key: 'k', label: 'Reason', kind: 'text' }, { key: 'n', label: 'Leads', kind: 'num', total: true },
          { key: 'share', label: 'Share', kind: 'pct' }, { key: 'afterDemo', label: 'Lost after demo', kind: 'num', total: true },
          { key: 'val', label: 'Value lost', kind: 'money', total: true },
        ]),
        rows: [...map.entries()].map(([k, g]) => ({
          cells: { k, n: g.length, share: pct(g.length, ls.length), afterDemo: g.filter((l) => !!l.givenAt).length, val: g.reduce((s, l) => s + val(l), 0) },
        })).sort((a, b) => Number(b.cells.n) - Number(a.cells.n)),
      };
    },
  },
  {
    id: 'competitors', group: 'Lost & market', title: 'Competitor software', dated: true,
    desc: 'What leads use today (Equal, Chandni, Syspro…) and how often you win against each.',
    build: (c) => conversionBy(c, (l) => (splitList(l.curSw).length ? splitList(l.curSw) : ['Not recorded']), 'Current software'),
  },
  {
    id: 'accountants', group: 'Lost & market', title: 'Accountant-wise', dated: true,
    desc: 'Accountants influence the software decision. See which ones bring leads that close.',
    build: (c) => conversionBy(c, (l) => [l.accountant || 'Not recorded'], 'Accountant'),
  },
  {
    id: 'business', group: 'Lost & market', title: 'Business type', dated: true,
    desc: 'Rapier, airjet, waterjet and others: where the demand is and where you win.',
    build: (c) => conversionBy(c, (l) => [l.biz || 'Not recorded'], 'Business type'),
  },

  /* ---------------- Activity ---------------- */
  {
    id: 'activity', group: 'Activity', title: 'Activity log', dated: true,
    desc: 'Every call, note, status change and follow-up in the period, with who did it.',
    build: (c) => {
      const rows: Row[] = [];
      c.leads.forEach((l) => (l.act || []).forEach((a) => {
        if (!inRange(c.range, a.t)) return;
        rows.push({
          leadId: l.id,
          cells: {
            when: new Date(a.t).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
            ts: a.t, type: KIND_LABEL[a.k] || a.k, by: a.by || '—', name: l.name, x: a.x.replace(/\n/g, ' · '),
          },
        });
      }));
      rows.sort((a, b) => Number(b.cells.ts) - Number(a.cells.ts));
      return {
        cols: [
          { key: 'when', label: 'When', kind: 'text' }, { key: 'type', label: 'Type', kind: 'text' }, { key: 'by', label: 'By', kind: 'text' },
          { key: 'name', label: 'Lead', kind: 'text' }, { key: 'x', label: 'Details', kind: 'text' },
        ],
        rows,
      };
    },
  },
];

const KIND_LABEL: Record<string, string> = { call: 'Call', note: 'Note', status: 'Status', followup: 'Follow-up', created: 'Lead added' };
const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner', admin: 'Admin', sales: 'Sales', demo: 'Demo', support: 'Support', partner: 'Partner', viewer: 'Viewer',
};

/** Reports a role may open. */
const SUPPORT_REPORTS = ['won', 'amc', 'monthly', 'activity'];

export const reportsFor = (role: Role, seeValue: boolean, care: ReportDef[] = [], canSee: (m: CareModule) => boolean = () => false): ReportDef[] => {
  if (role === 'partner') return [];
  const mgr = role === 'owner' || role === 'admin' || role === 'viewer';
  const careOk = care.filter((r) => !!r.needs && canSee(r.needs) && (!r.managers || mgr) && (!r.money || seeValue));
  // Support only ever sees won clients, so only the client-side lead reports are useful to them.
  if (role === 'support') return [...REPORTS.filter((r) => SUPPORT_REPORTS.includes(r.id)), ...careOk];
  return [...REPORTS.filter((r) => (!r.money || seeValue) && (!r.managers || mgr)), ...careOk];
};

/** Totals row for columns marked total; percentages are not summed. */
export const totalsOf = (res: ReportResult): Record<string, Cell> | null => {
  const tot = res.cols.filter((x) => x.total);
  if (!tot.length || !res.rows.length) return null;
  const out: Record<string, Cell> = {};
  tot.forEach((x) => { out[x.key] = res.rows.reduce((s, r) => s + (Number(r.cells[x.key]) || 0), 0); });
  return out;
};
