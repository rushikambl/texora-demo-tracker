import { saveAccount } from '../data/firebase';
import { changeFirm, listFirms, onFirmChange } from '../data/texora';
import { level } from '../domain/access';
import { byUrgency, demoEnd, filterCounts, FIRM_FILTERS, firmOps, inFilter, isLiveClient, leadsByFirm, licenceDates, licenceError, licenceSpan, matchesFirm, planLabel, planTone, type Firm, type FirmFilter } from '../domain/clients';
import { maintenanceDays } from '../domain/leads';
import { session } from '../session';
import { state } from '../state';
import { on } from '../ui/actions';
import { empty, leadRow } from '../ui/components';
import { closeSheet, openSheet } from '../ui/sheets';
import { go, type Tab } from './nav';
import { addCareAlert, careAlert, refreshCare } from './today';
import { fail, toast } from '../ui/toast';
import { fmt, fmtY, today } from '../utils/dates';
import { el, esc, html, input, show, val } from '../utils/dom';
import { initials, money, waNumber } from '../utils/format';

const PAY_LABEL: Record<string, string> = { cash: 'Cash', cheque: 'Cheque', upi: 'UPI' };

/* ---------- Texora firms ---------- */

const view = { firms: [] as Firm[], filter: 'all' as FirmFilter, loaded: false, error: '', openCode: '', inactive: new Set<string>() };

/** Firms the team marked inactive (kept in the tracker only). Everywhere else in the app skips them. */
export const setInactive = (codes: Set<string>): void => { view.inactive = codes; renderFirms(); refreshFirm(); refreshCare(); };
export const isInactive = (code: string): boolean => view.inactive.has(code);
const activeFirms = (): Firm[] => view.firms.filter((f) => !view.inactive.has(f.firm_code));

const clientsLevel = (): number => (session.user ? level(session.user, 'clients') : 0);

const firmRow = (f: Firm): string => {
  const lead = leadsByFirm(state.leads).get(f.firm_code);
  const who = f.contact_person && f.contact_person.trim().toLowerCase() !== f.firm_name.trim().toLowerCase() ? f.contact_person : '';
  const sub = [`Code ${f.firm_code}`, f.city, who].filter(Boolean).join(', ');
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
  const all = activeFirms();
  const counts = filterCounts(all);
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
  // Inactive firms: only people who can hide or show firms see them, at the bottom.
  const hidden = clientsLevel() >= 3 ? view.firms.filter((f) => view.inactive.has(f.firm_code) && matchesFirm(f, q)).sort((a, b) => a.firm_name.localeCompare(b.firm_name)) : [];
  el('cl-inactive').hidden = !hidden.length;
  el('c-inactive').textContent = String(hidden.length);
  html('l-inactive', hidden.map(firmRow).join(''));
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
} as const;
const DATES_COPY = {
  live: { label: 'Make live', go: 'Make live', ask: 'Make this firm a live client. The demo ends and the licence runs between these dates.', done: 'Firm is live' },
  dates: { label: 'Change licence dates', go: 'Save dates', ask: 'Change the licence period. The firm can use Texora until the end date.', done: 'Licence dates saved' },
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
  const ops = firmOps(clientsLevel(), f);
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
    ${f.plan === 'demo' && f.demo_start ? row('Demo started', esc(fmtY(f.demo_start))) : ''}
    ${demoEnd(f) ? row((f.days_left ?? 0) < 0 ? 'Demo ended' : 'Demo ends', esc(fmtY(demoEnd(f)))) : ''}
    ${f.plan === 'live' && f.licence_start ? row('Licence from', esc(fmtY(f.licence_start))) : ''}
    ${f.plan === 'live' && f.licence_end ? row('Licence until', esc(fmtY(f.licence_end))) : ''}
    ${f.ref_name ? row('Reference', esc(f.ref_name)) : ''}
    ${f.created_at ? row('Created', esc(fmtY(f.created_at.slice(0, 10)))) : ''}
    ${row('Signed up', f.source === 'signup' ? 'Themselves, from the app' : 'By the Texora team')}
  </div>
  ${ops.length ? `<div class="sec-label flush">Account</div><div class="fm-ops">
    ${ops.includes('extend') ? `<button type="button" class="btn-ghost" data-action="firmExtend" data-arg="${c}" data-days="7">Extend demo 7 days</button><button type="button" class="btn-ghost" data-action="firmExtend" data-arg="${c}" data-days="15">Extend 15 days</button>` : ''}
    ${(['live', 'dates'] as const).filter((o) => ops.includes(o)).map((o) => `<button type="button" class="btn-ghost" data-action="firmDates" data-arg="${o}">${DATES_COPY[o].label}</button>`).join('')}
    ${(['unlock', 'lock'] as const).filter((o) => ops.includes(o)).map((o) => `<button type="button" class="${o === 'lock' ? 'btn-ghost btn-quiet' : 'btn-ghost'}" data-action="firmAsk" data-arg="${o}">${OP_COPY[o].label}</button>`).join('')}
  </div>
  <div class="box box-calm" id="box-fmlive"><div class="box-t" id="fm-live-ask"></div>
    <div class="row2 fields2">
      <div class="field"><label for="fm-ls">Licence from</label><input id="fm-ls" type="date" required data-input="firmSpan"></div>
      <div class="field"><label for="fm-le">Licence until</label><input id="fm-le" type="date" required data-input="firmSpan"></div>
    </div>
    <div class="help" id="fm-span" aria-live="polite"></div>
    <div class="row2"><button type="button" class="btn-ghost" data-action="hideBox" data-arg="fmlive">Cancel</button><button type="button" class="btn-primary" id="fm-live-go" data-action="firmLive" data-arg="${c}">Save</button></div></div>
  <div class="box" id="box-fmop"><div class="box-t" id="fm-ask"></div>
    <div class="row2"><button type="button" class="btn-ghost" data-action="hideBox" data-arg="fmop">Cancel</button><button type="button" class="btn-primary" id="fm-go" data-action="firmDo" data-arg="${c}">Confirm</button></div></div>` : ''}
  ${sections.map((s) => s(f)).join('')}
  ${clientsLevel() >= 3 ? (view.inactive.has(f.firm_code)
    ? `<button type="button" class="btn-ghost fm-del" data-action="firmActive" data-arg="${c}" data-v="0">Show again in Clients</button>`
    : `<div class="box" id="box-fmhide"><div class="box-t">Hide ${esc(f.firm_name)} from Clients, Today, Billing and Reports? Nothing changes on the Texora server: if they can log in now, they still can. Lock the firm too if they should not.</div>
    <div class="row2"><button type="button" class="btn-ghost" data-action="hideBox" data-arg="fmhide">Keep showing</button><button type="button" class="btn-primary" data-action="firmActive" data-arg="${c}" data-v="1">Mark inactive</button></div></div>
  <button type="button" class="btn-ghost btn-quiet fm-del" data-action="showBox" data-arg="fmhide">Mark inactive</button>`) : ''}`);
  afterRender.forEach((fn) => fn(f));
}

/** Draw the open firm sheet again after its data changed elsewhere. */
export const refreshFirm = (): void => {
  if (view.openCode && el('firmOv').classList.contains('open')) renderFirm(view.openCode);
};

const openFirm = async (code: string): Promise<void> => {
  if (clientsLevel() < 1) { toast('Your role cannot open Texora clients'); return; }
  if (!findFirm(code)) await loadFirms(true);
  if (!findFirm(code)) { toast(view.error || `Firm ${code} is not on the Texora server`); return; }
  view.openCode = code;
  renderFirm(code);
  openSheet('firmOv');
};

const run = async (code: string, op: 'extend' | 'lock' | 'unlock' | 'live', done: string, extra: { days?: number; start?: string; end?: string } = {}): Promise<void> => {
  try {
    await changeFirm(code, op, extra);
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
  firmExtend: (b) => run(b.dataset.arg || '', 'extend', `Demo extended by ${b.dataset.days} days`, { days: Number(b.dataset.days) }),
  firmDates: (b) => {
    const op = (b.dataset.arg === 'dates' ? 'dates' : 'live') as keyof typeof DATES_COPY;
    const f = findFirm(view.openCode);
    const d = licenceDates(op === 'dates' ? f : undefined, today());
    el('fm-live-ask').textContent = DATES_COPY[op].ask + (f?.status === 'Locked' ? ' It also unlocks the firm.' : '');
    input('fm-ls').value = d.start;
    input('fm-le').value = d.end;
    el('fm-live-go').dataset.op = op;
    el('fm-live-go').textContent = DATES_COPY[op].go;
    spanLine();
    show('box-fmop', false);
    show('box-fmlive', true);
    el('box-fmlive').scrollIntoView({ block: 'nearest' });
  },
  firmSpan: () => spanLine(),
  firmLive: (b) => {
    const start = input('fm-ls').value;
    const end = input('fm-le').value;
    if (licenceError(start, end, today())) { spanLine(); return undefined; }
    const op = (b.dataset.op === 'dates' ? 'dates' : 'live') as keyof typeof DATES_COPY;
    return run(b.dataset.arg || '', 'live', `${DATES_COPY[op].done}: ${fmtY(start)} to ${fmtY(end)}`, { start, end });
  },
  firmAsk: (b) => {
    if (el('box-fmlive')) show('box-fmlive', false);
    const op = b.dataset.arg as keyof typeof OP_COPY;
    el('fm-ask').textContent = OP_COPY[op].ask;
    el('fm-go').dataset.op = op;
    el('fm-go').textContent = OP_COPY[op].label;
    show('box-fmop', true);
    el('box-fmop').scrollIntoView({ block: 'nearest' });
  },
  firmActive: async (b) => {
    const code = b.dataset.arg || '';
    const hide = b.dataset.v === '1';
    try {
      await saveAccount(code, { inactive: hide });
      if (hide) { view.openCode = ''; closeSheet('firmOv'); }
      toast(hide ? `${findFirm(code)?.firm_name || 'Firm'} is inactive. Find it under Inactive at the bottom of Clients.` : 'Shown again in Clients');
    } catch (e) { fail('Could not save. Check your connection.')(e); }
  },
  firmDo: (b) => {
    const op = (b.dataset.op || '') as keyof typeof OP_COPY;
    if (!OP_COPY[op]) return undefined;
    return run(b.dataset.arg || '', op, OP_COPY[op].done);
  },
});

addCareAlert(() => {
  if (clientsLevel() < 1 || !view.loaded) return '';
  const ending = activeFirms().filter((f) => inFilter(f, 'ending'));
  if (!ending.length) return '';
  const names = ending.slice(0, 2).map((f) => f.firm_name).join(', ') + (ending.length > 2 ? ` and ${ending.length - 2} more` : '');
  return careAlert('clients', `${ending.length} demo${ending.length === 1 ? '' : 's'} ending in 3 days`, `${names}. Call them before the demo locks.`, 'ending');
});

addCareAlert(() => {
  if (clientsLevel() < 1 || !view.loaded) return '';
  const over = activeFirms().filter((f) => inFilter(f, 'over'));
  if (!over.length) return '';
  const names = over.slice(0, 2).map((f) => f.firm_name).join(', ') + (over.length > 2 ? ` and ${over.length - 2} more` : '');
  return careAlert('clients', `${over.length} demo${over.length === 1 ? '' : 's'} over`, `${names}. Call to make them live, extend the demo, or mark them inactive.`, 'over');
});

/** Under the licence dates: how long it runs, or what is wrong. */
function spanLine(): void {
  const start = input('fm-ls').value;
  const end = input('fm-le').value;
  const err = licenceError(start, end, today());
  const help = el('fm-span');
  help.textContent = err || `${licenceSpan(start, end)}, ending ${fmtY(end)}`;
  help.classList.toggle('bad', !!err);
  (el('fm-live-go') as HTMLButtonElement).disabled = !!err;
}

// Any change to a firm (here, from Billing, or a lead) updates the list and the open sheet.
onFirmChange((f) => {
  view.firms = view.firms.map((x) => (x.firm_code === f.firm_code ? f : x));
  renderFirms();
  refreshFirm();
  refreshCare();
});

/** Load Texora firms the first time Clients opens (and again when asked). */
export const startClients = (): Promise<void> => loadFirms();
export const careFirms = (): Firm[] => activeFirms();
