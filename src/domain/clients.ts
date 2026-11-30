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
  licence_start?: string | null;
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

export type FirmFilter = 'all' | 'demo' | 'ending' | 'live' | 'renewal' | 'locked';

export const FIRM_FILTERS: { key: FirmFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'demo', label: 'On demo' },
  { key: 'ending', label: 'Demo ending' },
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
    case 'demo': return !locked(f) && f.plan === 'demo';
    case 'ending': return f.plan === 'demo' && d != null && d <= 3;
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

export type FirmOp = 'extend' | 'lock' | 'unlock' | 'live' | 'delete';

/**
 * Which firm changes a level allows. Must match the bridge: extend needs edit, the rest need full,
 * and only the Owner deletes a live client.
 */
export const firmOps = (lvl: number, f: Firm, owner = false): FirmOp[] => {
  const ops: FirmOp[] = [];
  if (lvl >= 2 && f.plan === 'demo') ops.push('extend');
  if (lvl >= 3) {
    ops.push(locked(f) ? 'unlock' : 'lock');
    ops.push('live');
    if (!isLiveClient(f) || owner) ops.push('delete');
  }
  return ops;
};

/** What has to be typed before a delete goes through (the bridge checks the same text). */
export const deleteWord = (f: Firm): string => `DELETE ${f.firm_code}`;
