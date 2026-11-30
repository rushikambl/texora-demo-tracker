import type { Firm } from '../domain/clients';
import { serverNow } from '../domain/tickets';
import { BRIDGE_URL, cleanFirmCode, type FirmState } from '../domain/texora';
import { idToken } from './firebase';

export interface CreatedAccount {
  firm_code: string;
  username: string;
  password: string;
  web_url: string;
  demo_days: number;
  linked: boolean;
}

/** Call the Texora server as the signed-in tracker user; the server checks the login and role. */
const bridge = async <T>(action: string, body: Record<string, unknown>): Promise<T> => {
  const token = await idToken();
  if (!token) throw new Error('Sign in again to continue');
  let res: Response;
  try {
    res = await fetch(BRIDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id_token: token, ...body }),
    });
  } catch {
    throw new Error('Could not reach the Texora server. Check your internet and try again.');
  }
  const data = await res.json().catch(() => null) as ({ success?: boolean; error?: string } & T) | null;
  if (!data) throw new Error(`The Texora server did not answer properly (${res.status})`);
  if (!data.success) throw new Error(data.error || 'The Texora server refused the request');
  return data;
};

export const createTexoraAccount = (o: {
  leadId: string; firmName: string; contact: string; phone: string; city: string; refName: string;
}): Promise<CreatedAccount> => bridge<CreatedAccount>('create', {
  lead_id: o.leadId, firm_name: o.firmName, contact_person: o.contact, phone: o.phone, city: o.city, ref_name: o.refName,
});

const cache = new Map<string, { at: number; s: FirmState | undefined }>();
const FRESH = 5 * 60 * 1000;

/** Demo and licence state of firms, cached for five minutes. Missing codes come back undefined. */
export const firmStates = async (codes: string[]): Promise<Map<string, FirmState | undefined>> => {
  const want = [...new Set(codes.map(cleanFirmCode).filter(Boolean))];
  const stale = want.filter((c) => (cache.get(c)?.at ?? 0) < Date.now() - FRESH);
  if (stale.length) {
    const r = await bridge<{ firms: Record<string, FirmState> }>('status', { codes: stale });
    stale.forEach((c) => cache.set(c, { at: Date.now(), s: r.firms[c] }));
  }
  return new Map(want.map((c) => [c, cache.get(c)?.s]));
};

export const forgetFirm = (code: string): void => { cache.delete(cleanFirmCode(code)); };

let firmsCache: { at: number; firms: Firm[] } | null = null;

/** Every Texora firm, for the Clients page. Kept for two minutes unless `fresh` is asked for. */
export const listFirms = async (fresh = false): Promise<Firm[]> => {
  if (!fresh && firmsCache && firmsCache.at > Date.now() - 2 * 60 * 1000) return firmsCache.firms;
  const r = await bridge<{ firms: Firm[] }>('firms', {});
  firmsCache = { at: Date.now(), firms: r.firms };
  return r.firms;
};

type FirmChange = { days?: number; start?: string; end?: string };
const firmListeners: ((f: Firm) => void)[] = [];
/** Called after any firm changes on the server, so every screen holding a copy stays in step. */
export const onFirmChange = (fn: (f: Firm) => void): void => { firmListeners.push(fn); };

/** Extend a demo, lock, unlock, or make a firm live with licence dates. Returns the firm as it is now. */
export const changeFirm = async (code: string, op: 'extend' | 'lock' | 'unlock' | 'live', extra: FirmChange = {}): Promise<Firm> => {
  const r = await bridge<{ firm: Firm }>('firm', { code, op, ...extra });
  forgetFirm(code);
  if (firmsCache) firmsCache.firms = firmsCache.firms.map((f) => (f.firm_code === r.firm.firm_code ? r.firm : f));
  firmListeners.forEach((fn) => fn(r.firm));
  // An older bridge ignores the dates and starts a year from today: say so instead of pretending.
  if (op === 'live' && extra.start && (r.firm.licence_start !== extra.start || r.firm.licence_end !== extra.end)) {
    throw new Error('The Texora server saved the licence but not your dates (it needs an update). Check the dates on the client.');
  }
  return r.firm;
};

/** A support ticket raised from the Help & Support screen of the Texora app. */
export interface Ticket {
  id: number;
  firm_code: string;
  firm_name: string;
  username: string;
  mobile: string;
  subject: string;
  message: string;
  status: 'Open' | 'Resolved';
  created_at: string;
  resolved_at: string | null;
}

let ticketsCache: { at: number; tickets: Ticket[] } | null = null;

export const listTickets = async (fresh = false): Promise<Ticket[]> => {
  if (!fresh && ticketsCache && ticketsCache.at > Date.now() - 60 * 1000) return ticketsCache.tickets;
  const r = await bridge<{ tickets: Ticket[] }>('tickets', {});
  ticketsCache = { at: Date.now(), tickets: r.tickets };
  return r.tickets;
};

/** Resolve or reopen a ticket on the Texora server; the client sees the new status in their app. */
export const setTicketStatus = async (id: number, status: 'Open' | 'Resolved'): Promise<void> => {
  await bridge('ticket', { id, status });
  if (ticketsCache) ticketsCache.tickets = ticketsCache.tickets.map((t) => (t.id === id ? { ...t, status, resolved_at: status === 'Resolved' ? serverNow() : null } : t));
};
