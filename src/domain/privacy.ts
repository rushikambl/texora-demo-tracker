import type { Lead, LeadData, Role } from '../types';
import { can } from './roles';

/**
 * Firestore cannot hide single fields, so the fields some roles must not read live in their own documents:
 * contacts/{leadId} (phone, email: hidden from Viewer) and deals/{leadId} (money: hidden from Demo and Partner).
 * Each copy carries the lead's scope fields so the same per-role rules and queries work on it.
 */
export const CONTACT_FIELDS = ['ph', 'email'] as const;
export const DEAL_FIELDS = ['val', 'amt', 'pay'] as const;
export const SCOPE_FIELDS = ['assignedTo', 'demoBy', 'st', 'refUid'] as const;
const PRIVATE: string[] = [...CONTACT_FIELDS, ...DEAL_FIELDS];

export type Side = Record<string, unknown>;

export const readsContacts = (role: Role): boolean => can(role, 'seePhone');
export const readsDeals = (role: Role): boolean => can(role, 'seeValue');

const pick = (data: Record<string, unknown>, keys: readonly string[]): Side =>
  Object.fromEntries(keys.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));

/**
 * Split one lead write into the lead document and the two private copies. `after` is the whole lead once the
 * write lands; its scope fields are copied so the rules can check them against the lead. A private copy is only
 * written when the write touches its fields or the scope.
 */
export const splitWrite = (patch: Partial<LeadData>, after: Partial<LeadData>): { lead: Side; contact: Side | null; deal: Side | null } => {
  const p = patch as Record<string, unknown>;
  const lead = Object.fromEntries(Object.entries(p).filter(([k, v]) => !PRIVATE.includes(k) && v !== undefined));
  const scope = Object.fromEntries(SCOPE_FIELDS.map((k) => [k, (after as Record<string, unknown>)[k] ?? null]));
  const scoped = SCOPE_FIELDS.some((k) => k in p);
  const c = pick(p, CONTACT_FIELDS);
  const d = pick(p, DEAL_FIELDS);
  return {
    lead,
    contact: Object.keys(c).length || scoped ? { ...c, ...scope } : null,
    deal: Object.keys(d).length || scoped ? { ...d, ...scope } : null,
  };
};

/** Private fields still stored on the lead itself (leads saved before the split). */
export const inlinePrivate = (l: Partial<Lead>): string[] => PRIVATE.filter((k) => (l as Record<string, unknown>)[k] !== undefined);

/** One lead as the app uses it: the lead document plus whichever private copies this role can read. */
export const mergeLead = (lead: Lead, contact?: Side, deal?: Side): Lead => ({
  ...lead,
  ph: lead.ph ?? '',
  ...(contact ? pick(contact, CONTACT_FIELDS) : {}),
  ...(deal ? pick(deal, DEAL_FIELDS) : {}),
});
