import { updateLead } from '../data/firebase';
import { changeFirm, deleteFirm, listFirms } from '../data/texora';
import { level } from '../domain/access';
import { byUrgency, deleteWord, filterCounts, FIRM_FILTERS, firmOps, inFilter, isLiveClient, leadsByFirm, matchesFirm, planLabel, planTone, type Firm, type FirmFilter } from '../domain/clients';
import { activity, maintenanceDays } from '../domain/leads';
import { me, session } from '../session';
import { state } from '../state';
import { on } from '../ui/actions';
import { empty, leadRow } from '../ui/components';
import { closeSheet, openSheet } from '../ui/sheets';
import { go, type Tab } from './nav';
import { addCareAlert, careAlert, refreshCare } from './today';
import { fail, toast } from '../ui/toast';
import { fmt } from '../utils/dates';
import { el, esc, html, show, val } from '../utils/dom';
import { initials, money, waNumber } from '../utils/format';

const PAY_LABEL: Record<string, string> = { cash: 'Cash', cheque: 'Cheque', upi: 'UPI' };

/* ---------- Texora firms ---------- */

const view = { firms: [] as Firm[], filter: 'all' as FirmFilter, loaded: false, error: '', openCode: '' };

const clientsLevel = (): number => (session.user ? level(session.user, 'clients') : 0);

const firmRow = (f: Firm): string => {
  const lead = leadsByFirm(state.leads).get(f.firm_code);
  const sub = [`Code ${f.firm_code}`, f.city, f.contact_person].filter(Boolean).join(', ');
  return `<button type="button" class="lead-row firm-row" data-action="openFirm" data-arg="${esc(f.firm_code)}">
    <span class="av" aria-hidden="true">${esc(initials(f.firm_name))}</span>
    <span class="lead-info"><span class="lead-name">${esc(f.firm_name)}</span><span class="lead-sub">${esc(sub)}</span></span>
    <span class="lead-right"><span class="tag tone-${planTone(f)}">${esc(planLabel(f))}</span>${lead ? `<span class="lead-meta">${esc(lead.name)}</span>` : ''}</span></button>`;
};

const renderFirms = (): void => {
  const box = el('cl-texora');
  box.hidden = clientsLevel() < 1;
  if (box.hidden) return;
  if (!view.loaded) {
    html('l-firms', view.error ? empty('Could not load Texora clients', view.error) : empty('Loading Texora clients…', ''));
    return;
  }
  const counts = filterCounts(view.firms);
  const all = view.firms;
  const live = counts.live;
  const due = all.filter((f) => inFilter(f, 'renewal')).length;
  html('cl-kpis', [
    ['Firms', String(all.length)], ['On demo', String(counts.demo)], ['Live clients', String(live)], ['Renewals due (30 days)', String(due)],
  ].map(([l, v]) => `<div class="kpi"><span class="kpi-l">${l}</span><b>${v}</b></div>`).join(''));
  html('cl-chips', FIRM_FILTERS.map(({ key, label }) =>
    `<button type="button" class="chip${view.filter === key ? ' active' : ''}" data-action="clFilter" data-arg="${key}" aria-pressed="${view.filter === key}">${label}<span class="n">${counts[key]}</span></button>`).join(''));
  const q = val('cl-q');
  const rows = all.filter((f) => inFilter(f, view.filter) && matchesFirm(f, q)).sort(byUrgency);
  const liveRows = rows.filter(isLiveClient);
  const other = rows.filter((f) => !isLiveClient(f));
  const none = (what: string) => empty(q ? 'No firm matches' : `No ${what}`, q ? 'Try another name, code or city.' : '');
  el('c-live').textContent = String(liveRows.length);
  el('c-other').textContent = String(other.length);
  html('l-live', liveRows.length ? liveRows.map(firmRow).join('') : none('live clients here'));
  html('l-firms', other.length ? other.map(firmRow).join('') : none('demos or locked firms here'));
};

const loadFirms = async (fresh = false): Promise<void> => {
  if (clientsLevel() < 1) return;
  try {
    view.firms = await listFirms(fresh);
    view.loaded = true;
    view.error = '';
  } catch (e) {
    view.error = e instanceof Error ? e.message : 'Try again in a moment.';
  }
  renderFirms();
  refreshFirm();
  refreshCare();
};

/* ---------- Won and rejected leads (from the tracker) ---------- */

export const renderClients = (): void => {
  renderFirms();
  const won = state.leads.filter((l) => l.st === 'closed').sort((a, b) => (b.cd || '').localeCompare(a.cd || ''));
  el('c-won').textContent = won.length ? `${won.length}, ${money(won.reduce((s, l) => s + (Number(l.amt) || 0), 0))}` : '';
  html('l-won', won.length ? won.map((l) => {
    const d = l.pay === 'cash' ? maintenanceDays(l) : null;
    const meta = d == null ? `${PAY_LABEL[l.pay || 'cheque']}, ${fmt(l.cd)}` : d < 0 ? 'Maintenance overdue' : `Maintenance in ${d}d`;
    return leadRow(l, `<span class="tag t-closed">${money(l.amt)}</span><span class="lead-meta ${d != null && d < 0 ? 'over' : ''}">${meta}</span>`);
  }).join('') : empty('No clients yet', 'Leads you mark as Won appear here.'));

  const rejected = state.leads.filter((l) => l.st === 'rejected').sort((a, b) => (b.lostAt || 0) - (a.lostAt || 0));
  el('c-rej').textContent = rejected.length ? String(rejected.length) : '';
  html('l-rej', rejected.length
    ? rejected.map((l) => leadRow(l, `<span class="tag t-rejected">Rejected</span><span class="lead-meta">${esc(l.rejectReason || '')}</span>`)).join('')
    : empty('No rejected leads', ''));
};

/* ---------- One firm ---------- */

const row = (k: string, v: string): string => `<div class="info-row"><span>${k}</span><span>${v}</span></div>`;
const OP_COPY = {
  lock: { label: 'Lock firm', ask: 'Lock this firm? Nobody at the firm can use Texora until it is unlocked.', done: 'Firm locked' },
  unlock: { label: 'Unlock firm', ask: 'Unlock this firm so they can use Texora again?', done: 'Firm unlocked' },
  live: { label: 'Make live for 1 year', ask: 'Make this firm a live client? Their licence runs 365 days from today and the demo ends.', done: 'Firm is live for a year' },
} as const;

/** Extra sections other modules add to a firm's sheet (tickets, payments, onboarding). */
const sections: ((f: Firm) => string)[] = [];
export const addFirmSection = (fn: (f: Firm) => string): void => { sections.push(fn); };
const afterRender: ((f: Firm) => void)[] = [];
export const onFirmRender = (fn: (f: Firm) => void): void => { afterRender.push(fn); };

export const findFirm = (code: string): Firm | undefined => view.firms.find((f) => f.firm_code === code);

function renderFirm(code: string): void {
  const f = findFirm(code);
  if (!f) return;
  const lead = leadsByFirm(state.leads).get(f.firm_code);
  const ops = firmOps(clientsLevel(), f, me().role === 'owner');
  const live = isLiveClient(f);
  const c = esc(f.firm_code);
  const phone = (f.phone || '').trim();
  html('fm-body', `
  <div class="d-head"><div class="d-name" id="fm-name">${esc(f.firm_name)}</div><div class="d-co">${esc([`Firm ${f.firm_code}`, f.city].filter(Boolean).join(', '))}</div></div>
  <div class="d-tags"><span class="tag tone-${planTone(f)}">${esc(planLabel(f))}</span></div>
  ${phone ? `<div class="qa">
    <a class="call" href="tel:${esc(phone)}">Call</a>
    <a class="wa" href="https://wa.me/${waNumber(phone)}" target="_blank" rel="noopener">WhatsApp</a>
    ${lead ? `<button type="button" data-action="detail" data-arg="${esc(lead.id)}">Open lead</button>` : ''}
  </div>` : lead ? `<button type="button" class="btn-ghost" data-action="detail" data-arg="${esc(lead.id)}">Open lead</button>` : ''}
  <div class="info">
    ${row('Contact', f.contact_person ? esc(f.contact_person) : '<span class="muted">Not set</span>')}
    ${phone ? row('Phone', `<a href="tel:${esc(phone)}">${esc(phone)}</a>`) : ''}
    ${f.email ? row('Email', `<a href="mailto:${esc(f.email)}">${esc(f.email)}</a>`) : ''}
    ${f.gstin ? row('GSTIN', esc(f.gstin)) : ''}
    ${f.plan === 'demo' && f.demo_start ? row('Demo started', esc(fmt(f.demo_start))) : ''}
    ${f.plan === 'live' && f.licence_start ? row('Licence from', esc(fmt(f.licence_start))) : ''}
    ${f.ref_name ? row('Reference', esc(f.ref_name)) : ''}
    ${f.created_at ? row('Created', esc(fmt(f.created_at.slice(0, 10)))) : ''}
    ${row('Signed up', f.source === 'signup' ? 'Themselves, from the app' : 'By the Texora team')}
  </div>
  ${ops.length ? `<div class="sec-label flush">Account</div><div class="fm-ops">
    ${ops.includes('extend') ? `<button type="button" class="btn-ghost" data-action="firmExtend" data-arg="${c}" data-days="7">Extend demo 7 days</button><button type="button" class="btn-ghost" data-action="firmExtend" data-arg="${c}" data-days="15">Extend 15 days</button>` : ''}
    ${(['unlock', 'live', 'lock'] as const).filter((o) => ops.includes(o)).map((o) => `<button type="button" class="${o === 'lock' ? 'btn-ghost btn-quiet' : 'btn-ghost'}" data-action="firmAsk" data-arg="${o}">${OP_COPY[o].label}</button>`).join('')}
  </div>
  <div class="box" id="box-fmop"><div class="box-t" id="fm-ask"></div>
    <div class="row2"><button type="button" class="btn-ghost" data-action="hideBox" data-arg="fmop">Cancel</button><button type="button" class="btn-primary" id="fm-go" data-action="firmDo" data-arg="${c}">Confirm</button></div></div>` : ''}
  ${sections.map((s) => s(f)).join('')}
  ${ops.includes('delete') ? `<div class="box" id="box-fmdel">
    <div class="box-t">${live
      ? `Delete live client ${esc(f.firm_name)}? They are paying and using Texora. Their login stops working at once and all their data is removed from the server. A backup is kept on the server for recovery.`
      : `Delete ${esc(f.firm_name)}? Their login stops working and their data is removed from the server. A backup is kept on the server for recovery.`}</div>
    ${live ? `<div class="field"><label for="fm-del-word">Type <b>${esc(deleteWord(f))}</b> to confirm</label><input id="fm-del-word" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" data-input="firmDelWord" data-arg="${c}"></div>` : ''}
    <div class="row2"><button type="button" class="btn-ghost" data-action="hideBox" data-arg="fmdel">Keep firm</button><button type="button" class="btn-primary btn-red" id="fm-del-go" data-action="firmDelete" data-arg="${c}"${live ? ' disabled' : ''}>Delete permanently</button></div></div>
  <button type="button" class="btn-ghost btn-quiet fm-del" data-action="showBox" data-arg="fmdel">Delete ${live ? 'live client' : 'firm'}</button>` : ''}`);
  afterRender.forEach((fn) => fn(f));
}

/** Draw the open firm sheet again after its data changed elsewhere. */
export const refreshFirm = (): void => {
  if (view.openCode && el('firmOv').classList.contains('open')) renderFirm(view.openCode);
};

const openFirm = (code: string): void => {
  if (!findFirm(code)) { toast(clientsLevel() < 1 ? 'Your role cannot open Texora clients' : 'That firm is still loading. Try again in a moment.'); return; }
  view.openCode = code;
  renderFirm(code);
  openSheet('firmOv');
};

const run = async (code: string, op: 'extend' | 'lock' | 'unlock' | 'live', done: string, days?: number): Promise<void> => {
  try {
    const f = await changeFirm(code, op, days);
    view.firms = view.firms.map((x) => (x.firm_code === f.firm_code ? f : x));
    renderFirms();
    renderFirm(code);
    toast(done);
  } catch (e) { fail(e instanceof Error ? e.message : 'Could not change the firm')(e); }
};

on({
  openFirm: (b) => openFirm(b.dataset.arg || ''),
  careOpen: (b) => {
    if (b.dataset.arg === 'clients') view.filter = (b.dataset.filter || 'all') as FirmFilter;
    go(b.dataset.arg as Tab);
  },
  clFilter: (b) => { view.filter = (b.dataset.arg || 'all') as FirmFilter; renderFirms(); },
  clSearch: () => renderFirms(),
  clRefresh: () => loadFirms(true).then(() => { if (view.loaded) toast('Up to date'); }),
  firmExtend: (b) => run(b.dataset.arg || '', 'extend', `Demo extended by ${b.dataset.days} days`, Number(b.dataset.days)),
  firmAsk: (b) => {
    const op = b.dataset.arg as keyof typeof OP_COPY;
    el('fm-ask').textContent = OP_COPY[op].ask;
    el('fm-go').dataset.op = op;
    el('fm-go').textContent = OP_COPY[op].label;
    show('box-fmop', true);
    el('box-fmop').scrollIntoView({ block: 'nearest' });
  },
  firmDelWord: (b) => {
    const f = findFirm(b.dataset.arg || '');
    (el('fm-del-go') as HTMLButtonElement).disabled = !f || val('fm-del-word').trim().toUpperCase() !== deleteWord(f);
  },
  firmDelete: async (b) => {
    const f = findFirm(b.dataset.arg || '');
    if (!f) return;
    const typed = isLiveClient(f) ? val('fm-del-word').trim().toUpperCase() : deleteWord(f);
    if (typed !== deleteWord(f)) return;
    b.setAttribute('aria-busy', 'true');
    try {
      const backup = await deleteFirm(f.firm_code, typed);
      view.firms = view.firms.filter((x) => x.firm_code !== f.firm_code);
      view.openCode = '';
      closeSheet('firmOv');
      renderFirms();
      refreshCare();
      toast(`${f.firm_name} deleted. Backup: ${backup}`);
      const lead = leadsByFirm(state.leads).get(f.firm_code);
      if (lead) await updateLead(lead.id, { texoraFirm: null }, activity('note', `Texora firm ${f.firm_code} (${f.firm_name}) deleted`)).catch(() => undefined);
    } catch (e) {
      b.removeAttribute('aria-busy');
      fail(e instanceof Error ? e.message : 'Could not delete the firm')(e);
    }
  },
  firmDo: (b) => {
    const op = (b.dataset.op || '') as keyof typeof OP_COPY;
    if (!OP_COPY[op]) return undefined;
    return run(b.dataset.arg || '', op, OP_COPY[op].done);
  },
});

addCareAlert(() => {
  if (clientsLevel() < 1 || !view.loaded) return '';
  const ending = view.firms.filter((f) => f.status !== 'Locked' && f.plan === 'demo' && f.days_left != null && f.days_left >= 0 && f.days_left <= 3);
  if (!ending.length) return '';
  const names = ending.slice(0, 2).map((f) => f.firm_name).join(', ') + (ending.length > 2 ? ` and ${ending.length - 2} more` : '');
  return careAlert('clients', `${ending.length} demo${ending.length === 1 ? '' : 's'} ending in 3 days`, `${names}. Call them before the demo locks.`, 'ending');
});

/** Load Texora firms the first time Clients opens (and again when asked). */
export const startClients = (): Promise<void> => loadFirms();
export const careFirms = (): Firm[] => view.firms;
