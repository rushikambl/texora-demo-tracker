import { removeLead, updateLead } from '../data/firebase';
import { leadsToCsv } from '../domain/csv';
import { activity, stageStamps, STATUS_LABEL } from '../domain/leads';
import { allowedStatuses, can, canEditLead } from '../domain/roles';
import { me, session } from '../session';
import { state, teammates, userName } from '../state';
import type { Lead, Status } from '../types';
import { on } from '../ui/actions';
import { fail, toast } from '../ui/toast';
import { today } from '../utils/dates';
import { el, esc, html, select } from '../utils/dom';
import { downloadCsv } from '../utils/download';
import { fileSlug } from '../domain/settings';
import { onSelectionChange, renderLeads, selected } from './leads';

let confirmDelete = false;

const picked = (): Lead[] => state.leads.filter((l) => selected.has(l.id));

/** Show the bar while anything is ticked, with only the actions this role may use. */
const drawBulk = (): void => {
  const n = selected.size;
  const bar = el('bulk');
  bar.hidden = n === 0;
  document.body.classList.toggle('bulk-on', n > 0);
  if (!n || !session.user) { confirmDelete = false; return; }
  el('bulk-n').textContent = `${n} selected`;
  const people = teammates(['owner', 'admin', 'sales']);
  html('bulk-as', `<option value="">Assign to…</option>${people.map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}</option>`).join('')}<option value="__none">Unassigned</option>`);
  // Won needs an amount and demos need a date, so those go through the lead's own form, one at a time.
  const stages = allowedStatuses(me().role).filter((s) => s !== 'closed' && s !== 'demo' && s !== 'redemo');
  html('bulk-st', `<option value="">Move to stage…</option>${stages.map((s) => `<option value="${s}">${STATUS_LABEL[s]}</option>`).join('')}`);
  select('bulk-st').hidden = !stages.length;
  const del = bar.querySelector<HTMLElement>('[data-action=bulkDelete]');
  if (del) {
    del.hidden = !can(me().role, 'deleteLead');
    del.textContent = confirmDelete ? `Delete ${n} permanently?` : 'Delete';
  }
};

onSelectionChange(drawBulk);

/** Run one write per lead, then report how many worked. */
const each = async (ls: Lead[], fn: (l: Lead) => Promise<void>, done: string): Promise<void> => {
  let ok = 0;
  for (const l of ls) {
    try { await fn(l); ok += 1; } catch (e) { console.error('Bulk update failed for', l.id, e); }
  }
  toast(ok === ls.length ? done : `${ok} of ${ls.length} updated. The rest are not yours to change`);
};

on({
  bulkClear: () => { selected.clear(); confirmDelete = false; renderLeads(); },
  bulkAssign: async () => {
    const v = select('bulk-as').value;
    if (!v) return;
    const to = v === '__none' ? null : v;
    const ls = picked();
    await each(ls, (l) => updateLead(l.id, { assignedTo: to }, activity('status', `Assigned to ${to ? userName(to) : 'nobody'}`)),
      `${ls.length} lead${ls.length === 1 ? '' : 's'} assigned to ${to ? userName(to) : 'nobody'}`);
    selected.clear();
    renderLeads();
  },
  bulkStage: async () => {
    const st = select('bulk-st').value as Status;
    if (!st) return;
    const u = me();
    const ls = picked().filter((l) => canEditLead(u.role, u.uid, l) && l.st !== st);
    if (!ls.length) { toast('Nothing to change'); drawBulk(); return; }
    await each(ls, (l) => updateLead(l.id, {
      st, ...stageStamps(l.st, st), ...(st === 'rejected' ? { rejectReason: l.rejectReason || 'Other', fu: null } : {}),
      ...(st === 'call' && l.st === 'rejected' ? { rejectReason: null, fu: today() } : {}),
    }, activity('status', `Status changed to ${STATUS_LABEL[st]}`)), `${ls.length} lead${ls.length === 1 ? '' : 's'} moved to ${STATUS_LABEL[st]}`);
    selected.clear();
    renderLeads();
  },
  bulkExport: () => {
    const ls = picked();
    downloadCsv(`${fileSlug(state.settings)}-leads-${today()}.csv`, leadsToCsv(ls));
    toast(`Exported ${ls.length} lead${ls.length === 1 ? '' : 's'}`);
  },
  bulkDelete: async () => {
    if (!can(me().role, 'deleteLead')) return;
    if (!confirmDelete) { confirmDelete = true; drawBulk(); return; }
    confirmDelete = false;
    const ls = picked();
    await each(ls, (l) => removeLead(l.id), `${ls.length} lead${ls.length === 1 ? '' : 's'} deleted`).catch(fail('Could not delete.'));
    selected.clear();
    renderLeads();
  },
});
