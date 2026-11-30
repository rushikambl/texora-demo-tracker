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
