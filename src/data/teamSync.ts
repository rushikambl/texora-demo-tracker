import { session } from '../session';
import { state } from '../state';
import type { LeadData } from '../types';
import { same } from '../utils/format';
import { patchLeads } from './firebase';

/** Which housekeeping writes leads need: owner on unassigned leads, and the partner whose name is on the lead. */
export const assignmentPatches = (
  leads: typeof state.leads, users: typeof state.users, ownerUid: string,
): { id: string; data: Partial<LeadData> }[] => {
  const partners = users.filter((u) => u.role === 'partner' && u.active && u.refName);
  const out: { id: string; data: Partial<LeadData> }[] = [];
  for (const l of leads) {
    const data: Partial<LeadData> = {};
    // Leads from before teams existed belong to the owner until someone reassigns them.
    if (l.assignedTo === undefined && !l.refUid) data.assignedTo = ownerUid;
    const partner = l.ref ? partners.find((p) => same(p.refName, l.ref)) : undefined;
    if (partner && l.refUid !== partner.uid) data.refUid = partner.uid;
    if (!partner && l.refUid && !users.some((u) => u.uid === l.refUid && u.role === 'partner' && u.active)) data.refUid = null;
    if (Object.keys(data).length) out.push({ id: l.id, data });
  }
  return out;
};

let running = false;

/** Owner/Admin only. Safe to call repeatedly; it writes nothing when everything is already in place. */
export const syncAssignments = async (): Promise<void> => {
  const u = session.user;
  if (!u || (u.role !== 'owner' && u.role !== 'admin') || running || !state.leadsLoaded || !state.users.length) return;
  const owner = state.users.find((x) => x.role === 'owner');
  const patches = assignmentPatches(state.leads, state.users, owner?.uid || u.uid);
  if (!patches.length) return;
  running = true;
  try { await patchLeads(patches); } catch (e) { console.error('Could not update lead assignments', e); } finally { running = false; }
};
