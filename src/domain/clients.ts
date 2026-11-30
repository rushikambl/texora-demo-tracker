import type { Lead } from '../types';
import { cleanFirmCode, type FirmState } from './texora';

/** One Texora firm as the bridge returns it (no database names or passwords ever leave the server). */
export interface Firm extends FirmState {
  firm_code: string;
  firm_name: string;
  contact_person?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  city?: string;
  state?: string;
  demo_start?: string | null;
  demo_days?: number | string | null;
  licence_start?: string | null;
  licence_end?: string | null;
  created_at?: string;
  source?: string;
  ref_name?: string;
}

/** Onboarding steps the team ticks off for each client. Going live is read from the Texora server. */
export const ONBOARDING: { key: string; label: string; short: string }[] = [
  { key: 'training', label: 'Training given', short: 'Training' },
  { key: 'masters', label: 'Masters set up (parties, designs, yarn)', short: 'Masters' },
  { key: 'import', label: 'Old data and opening stock entered', short: 'Opening data' },
  { key: 'daily', label: 'Using Texora every day', short: 'Daily use' },
];

export type FirmFilter = 'all' | 'demo' | 'ending' | 'over' | 'live' | 'renewal' | 'locked';

export const FIRM_FILTERS: { key: FirmFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'demo', label: 'On demo' },
  { key: 'ending', label: 'Demo ending' },
  { key: 'over', label: 'Demo over' },
  { key: 'live', label: 'Live' },
  { key: 'renewal', label: 'Renewal due' },
  { key: 'locked', label: 'Locked' },
];

const locked = (f: Firm): boolean => f.status === 'Locked';

/** Which filters a firm shows up under (besides All). */
export const inFilter = (f: Firm, k: FirmFilter): boolean => {
  const d = f.days_left;
  switch (k) {
    case 'all': return true;
    case 'locked': return locked(f);
    case 'demo': return !locked(f) && f.plan === 'demo' && (d == null || d >= 0);
    case 'ending': return !locked(f) && f.plan === 'demo' && d != null && d >= 0 && d <= 3;
    case 'over': return !locked(f) && f.plan === 'demo' && d != null && d < 0;
    case 'live': return !locked(f) && f.plan === 'live';
    case 'renewal': return f.plan === 'live' && d != null && d <= 30;
    default: return false;
  }
};

export const filterCounts = (firms: Firm[]): Record<FirmFilter, number> => {
  const out = {} as Record<FirmFilter, number>;
  FIRM_FILTERS.forEach(({ key }) => { out[key] = firms.filter((f) => inFilter(f, key)).length; });
  return out;
};

/** Most urgent first: fewest days left, then firms with no end date, by name. */
export const byUrgency = (a: Firm, b: Firm): number => {
  const da = a.days_left ?? Infinity;
  const db = b.days_left ?? Infinity;
  return da - db || a.firm_name.localeCompare(b.firm_name);
};

export const matchesFirm = (f: Firm, q: string): boolean => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [f.firm_name, f.firm_code, f.contact_person, f.phone, f.city, f.ref_name]
    .some((v) => (v || '').toLowerCase().includes(s));
};

/** The tracker lead each firm came from, by firm code. */
export const leadsByFirm = (leads: Lead[]): Map<string, Lead> => {
  const m = new Map<string, Lead>();
  leads.forEach((l) => { if (l.texoraFirm) m.set(cleanFirmCode(l.texoraFirm), l); });
  return m;
};

/** The day a demo ends (or ended): start plus its days. */
export const demoEnd = (f: Firm): string => {
  const days = Number(f.demo_days) || 0;
  if (f.plan !== 'demo' || !f.demo_start || days <= 0) return '';
  const d = new Date(`${f.demo_start.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Short state label for a list row. */
export const planLabel = (f: Firm): string => {
  if (locked(f)) return 'Locked';
  const d = f.days_left;
  if (f.plan === 'demo') return d == null ? 'Demo' : d < 0 ? 'Demo over' : d === 0 ? 'Demo, last day' : `Demo, ${d}d left`;
  return d == null ? 'Live' : d < 0 ? 'Renewal overdue' : `Live, ${d}d left`;
};

/** Tone for the state tag: red when it needs action now, amber when soon. */
export const planTone = (f: Firm): 'red' | 'amber' | 'green' | 'muted' => {
  const d = f.days_left;
  if (locked(f) || (d != null && d < 0)) return 'red';
  if (d != null && d <= (f.plan === 'demo' ? 3 : 30)) return 'amber';
  return f.plan === 'live' ? 'green' : 'muted';
};

/** A paying client whose licence is running: the firms that need the most care to delete. */
export const isLiveClient = (f: Firm): boolean => f.plan === 'live' && !locked(f);

export type FirmOp = 'extend' | 'lock' | 'unlock' | 'live' | 'dates';

/** A live firm with a licence period on the server (older live firms may have none). */
export const hasLicence = (f: Firm): boolean => f.plan === 'live' && !!f.licence_start && !!f.licence_end;

/**
 * Which firm changes a level allows. Must match the bridge: extend needs edit, the rest need full.
 * Demos (and live firms with no licence yet) get "Make live"; live firms get "Change licence dates".
 */
export const firmOps = (lvl: number, f: Firm): FirmOp[] => {
  const ops: FirmOp[] = [];
  if (lvl >= 2 && f.plan === 'demo') ops.push('extend');
  if (lvl >= 3) {
    ops.push(locked(f) ? 'unlock' : 'lock');
    ops.push(hasLicence(f) ? 'dates' : 'live');
  }
  return ops;
};

/** The same day a number of years later; 29 Feb becomes 28 Feb. */
export const addYears = (iso: string, n = 1): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate();
  return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/**
 * Dates to fill in when setting a licence. Making a firm live starts today; changing dates shows the current ones;
 * a renewal carries on from the current end date while the licence is still running, otherwise from `from`.
 */
export const licenceDates = (f: Firm | undefined, from: string, renewal = false): { start: string; end: string } => {
  if (f && hasLicence(f)) {
    const end = f.licence_end as string;
    if (!renewal) return { start: f.licence_start as string, end };
    if (end >= from) return { start: end, end: addYears(end) };
  }
  return { start: from, end: addYears(from) };
};

/** Why a licence period cannot be saved, or '' when it can. Must match the bridge's checks. */
export const licenceError = (start: string, end: string, today: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 'Enter both dates';
  const days = daysBetween(start, end);
  if (days < 1) return 'The end date must be after the start date';
  if (days > 1830) return 'A licence can run 5 years at most';
  if (Math.abs(daysBetween(today, start)) > 730) return 'The start date must be within 2 years of today';
  return '';
};

/** "365 days" under the date fields. */
export const licenceSpan = (start: string, end: string): string => {
  const d = daysBetween(start, end);
  return d > 0 ? `${d} day${d === 1 ? '' : 's'}` : '';
};
