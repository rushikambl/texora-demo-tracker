import type { TicketMeta } from '../data/firebase';
import type { Ticket } from '../data/texora';

export type TicketFilter = 'open' | 'mine' | 'unassigned' | 'resolved' | 'all';

export const TICKET_FILTERS: { key: TicketFilter; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'mine', label: 'Mine' },
  { key: 'unassigned', label: 'Unassigned' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'all', label: 'All' },
];

export const PRIORITY_LABEL = { high: 'High', normal: 'Normal', low: 'Low' } as const;
const RANK = { high: 0, normal: 1, low: 2 } as const;

const isOpen = (t: Ticket): boolean => t.status !== 'Resolved';

export const inTicketFilter = (t: Ticket, m: TicketMeta | undefined, k: TicketFilter, uid: string): boolean => {
  switch (k) {
    case 'open': return isOpen(t);
    case 'mine': return isOpen(t) && m?.assignee === uid;
    case 'unassigned': return isOpen(t) && !m?.assignee;
    case 'resolved': return !isOpen(t);
    default: return true;
  }
};

/** Now, written the way the server writes times. */
export const serverNow = (d = new Date()): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** Server times are Indian time without a zone ("2026-11-30 14:05:00"). */
export const serverTime = (s: string | null | undefined): number => (s ? new Date(s.replace(' ', 'T')).getTime() || 0 : 0);

/**
 * Open tickets: high priority first, then the one waiting longest. Resolved: most recently resolved first.
 */
export const ticketOrder = (meta: Map<string, TicketMeta>) => (a: Ticket, b: Ticket): number => {
  if (isOpen(a) !== isOpen(b)) return isOpen(a) ? -1 : 1;
  if (!isOpen(a)) return serverTime(b.resolved_at || b.created_at) - serverTime(a.resolved_at || a.created_at);
  const pa = RANK[meta.get(String(a.id))?.priority || 'normal'];
  const pb = RANK[meta.get(String(b.id))?.priority || 'normal'];
  return pa - pb || serverTime(a.created_at) - serverTime(b.created_at);
};

export const matchesTicket = (t: Ticket, q: string): boolean => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [t.subject, t.message, t.firm_name, t.firm_code, t.username, t.mobile, `#${t.id}`]
    .some((v) => (v || '').toLowerCase().includes(s));
};

/** "Waiting 3 days" for open tickets; how long it took for resolved ones. */
export const waitLabel = (t: Ticket, now = Date.now()): string => {
  const from = serverTime(t.created_at);
  if (!from) return '';
  const to = isOpen(t) ? now : serverTime(t.resolved_at) || now;
  const h = Math.max(0, Math.round((to - from) / 3600000));
  const span = h < 1 ? 'under an hour' : h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`;
  return isOpen(t) ? `Waiting ${span}` : `Resolved in ${span}`;
};

/** Open tickets waiting more than a day need attention. */
export const overdue = (t: Ticket, now = Date.now()): boolean => isOpen(t) && now - serverTime(t.created_at) > 24 * 3600000;

/** WhatsApp text to the person who raised the ticket. */
export const ticketReply = (t: Ticket, from: string): string => [
  `Hello ${t.username || ''},`.replace(' ,', ','),
  '',
  `This is about your Texora support ticket #${t.id}: "${t.subject}".`,
  '',
  '',
  'Regards,',
  from,
  'Texora Technologies',
].join('\n');
