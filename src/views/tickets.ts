import { saveTicketMeta, watchTicketMeta, type TicketMeta } from '../data/firebase';
import { listTickets, setTicketStatus, type Ticket } from '../data/texora';
import { level } from '../domain/access';
import {
  inTicketFilter, matchesTicket, overdue, PRIORITY_LABEL, serverTime, TICKET_FILTERS, ticketOrder, ticketReply, waitLabel, type TicketFilter,
} from '../domain/tickets';
import { me, session } from '../session';
import { state, userName } from '../state';
import { on } from '../ui/actions';
import { empty, segValue, setSeg } from '../ui/components';
import { openSheet } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { ago } from '../utils/dates';
import { el, esc, html, select, setVal, val } from '../utils/dom';
import { initials, waNumber } from '../utils/format';
import { addFirmSection, onFirmRender } from './clients';
import { addCareAlert, careAlert, refreshCare } from './today';

const view = {
  tickets: [] as Ticket[], meta: new Map<string, TicketMeta>(), filter: 'open' as TicketFilter,
  loaded: false, error: '', watching: false, openId: 0,
};

const tLevel = (): number => (session.user ? level(session.user, 'tickets') : 0);
const metaOf = (t: Ticket): TicketMeta | undefined => view.meta.get(String(t.id));
const openCount = (): number => view.tickets.filter((t) => t.status !== 'Resolved').length;

const ticketRow = (t: Ticket): string => {
  const m = metaOf(t);
  const pr = m?.priority && m.priority !== 'normal' ? `<span class="tag ${m.priority === 'high' ? 'tone-red' : 'tone-muted'}">${PRIORITY_LABEL[m.priority]}</span>` : '';
  // The filter already says which tickets are open, so only priority and Resolved get a tag.
  const right = t.status === 'Resolved' ? '<span class="tag tone-green">Resolved</span>' : pr;
  const who = m?.assignee ? userName(m.assignee) : 'Unassigned';
  return `<button type="button" class="lead-row tk-row" data-action="openTicket" data-arg="${t.id}">
    <span class="av" aria-hidden="true">${esc(initials(t.firm_name || t.firm_code))}</span>
    <span class="lead-info"><span class="lead-name">${esc(t.subject || 'No subject')}</span><span class="lead-sub">${esc([t.firm_name || t.firm_code, t.username].filter(Boolean).join(', '))}</span></span>
    <span class="lead-right">${right}<span class="lead-meta${overdue(t) ? ' over' : ''}">${esc(t.status === 'Resolved' ? waitLabel(t) : `${who}, ${waitLabel(t).toLowerCase()}`)}</span></span></button>`;
};

const renderTickets = (): void => {
  el('sb-b-tickets').textContent = view.loaded && openCount() ? String(openCount()) : '';
  if (!view.loaded) {
    html('l-tickets', view.error ? empty('Could not load tickets', view.error) : empty('Loading tickets…', ''));
    return;
  }
  const uid = me().uid;
  const counts = Object.fromEntries(TICKET_FILTERS.map(({ key }) => [key, view.tickets.filter((t) => inTicketFilter(t, metaOf(t), key, uid)).length]));
  const day = 24 * 3600000;
  const resolvedWeek = view.tickets.filter((t) => t.status === 'Resolved' && Date.now() - serverTime(t.resolved_at) < 7 * day).length;
  html('tk-kpis', [
    ['Open', String(counts.open)], ['Waiting over a day', String(view.tickets.filter((t) => overdue(t)).length)],
    ['Unassigned', String(counts.unassigned)], ['Resolved this week', String(resolvedWeek)],
  ].map(([l, v]) => `<div class="kpi"><span class="kpi-l">${l}</span><b>${v}</b></div>`).join(''));
  html('tk-chips', TICKET_FILTERS.map(({ key, label }) =>
    `<button type="button" class="chip${view.filter === key ? ' active' : ''}" data-action="tkFilter" data-arg="${key}" aria-pressed="${view.filter === key}">${label}<span class="n">${counts[key]}</span></button>`).join(''));
  const q = val('tk-q');
  const rows = view.tickets.filter((t) => inTicketFilter(t, metaOf(t), view.filter, uid) && matchesTicket(t, q)).sort(ticketOrder(view.meta));
  el('c-tickets').textContent = String(rows.length);
  html('l-tickets', rows.length ? rows.map(ticketRow).join('')
    : empty(q ? 'No ticket matches' : view.filter === 'open' ? 'No open tickets' : 'Nothing here', q ? 'Try a firm name, person or ticket number.' : 'New tickets from the Texora app show up here.'));
};

const loadTickets = async (fresh = false): Promise<void> => {
  if (tLevel() < 1) return;
  if (!view.watching) {
    view.watching = true;
    watchTicketMeta((m) => { view.meta = m; renderTickets(); refreshOpen(); }, (e) => console.error('Could not load ticket notes', e));
  }
  try {
    view.tickets = await listTickets(fresh);
    view.loaded = true;
    view.error = '';
  } catch (e) {
    view.error = e instanceof Error ? e.message : 'Try again in a moment.';
  }
  renderTickets();
  refreshOpen();
  refreshCare();
};

/* ---------- One ticket ---------- */

const assignees = () => state.users.filter((u) => u.active && level(u, 'tickets') >= 2).sort((a, b) => a.name.localeCompare(b.name));

function renderTicket(id: number): void {
  const t = view.tickets.find((x) => x.id === id);
  if (!t) return;
  const m = metaOf(t) || {};
  const lv = tLevel();
  const mine = m.assignee === me().uid;
  const phone = (t.mobile || '').trim();
  const notes = (m.notes || []).slice().sort((a, b) => b.t - a.t);
  const pr = m.priority || 'normal';
  const who = m.assignee ? esc(userName(m.assignee)) : '<span class="muted">Unassigned</span>';
  html('tk-body', `
  <div class="d-head"><div class="d-name" id="tk-subject">${esc(t.subject || 'No subject')}</div><div class="d-co">Ticket #${t.id}, ${esc(t.firm_name || t.firm_code)}</div></div>
  <div class="d-tags"><span class="tag ${t.status === 'Resolved' ? 'tone-green' : 'tone-amber'}">${t.status}</span><span class="tag tone-muted">${esc(waitLabel(t))}</span></div>
  <div class="tk-msg">${esc(t.message || '').replace(/\n/g, '<br>') || '<span class="muted">No details given.</span>'}</div>
  ${phone ? `<div class="qa">
    <a class="call" href="tel:${esc(phone)}">Call</a>
    <a class="wa" href="https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(ticketReply(t, me().name))}" target="_blank" rel="noopener">WhatsApp</a>
    <button type="button" data-action="openFirm" data-arg="${esc(t.firm_code)}">Open firm</button>
  </div>` : `<button type="button" class="btn-ghost" data-action="openFirm" data-arg="${esc(t.firm_code)}">Open firm</button>`}
  <div class="info">
    <div class="info-row"><span>Raised by</span><span>${esc(t.username || '—')}${phone ? `, ${esc(phone)}` : ''}</span></div>
    <div class="info-row"><span>Raised</span><span>${t.created_at ? ago(serverTime(t.created_at)) : '—'}</span></div>
    ${lv >= 3 ? '' : `<div class="info-row"><span>Assigned to</span><span>${who}</span></div>`}
  </div>
  ${lv >= 3 ? `<div class="field"><label for="tk-assign">Assigned to</label><select id="tk-assign" data-change="tkAssign"><option value="">Unassigned</option>${assignees().map((u) => `<option value="${esc(u.uid)}">${esc(u.name)}</option>`).join('')}</select></div>` : ''}
  ${lv >= 2 ? `<div class="field"><span class="flabel" id="tk-pr-l">Priority</span><div class="seg" role="group" aria-labelledby="tk-pr-l" id="tk-pr">
    ${(['high', 'normal', 'low'] as const).map((p) => `<button type="button" data-v="${p}" data-action="tkPriority" aria-pressed="${pr === p}">${PRIORITY_LABEL[p]}</button>`).join('')}</div></div>` : ''}
  ${lv >= 2 ? `<div class="row2">
    ${lv < 3 && !mine && t.status !== 'Resolved' ? '<button type="button" class="btn-ghost" data-action="tkTake">Take this ticket</button>' : ''}
    <button type="button" class="${t.status === 'Resolved' ? 'btn-ghost' : 'btn-primary'}" data-action="tkStatus" data-arg="${t.status === 'Resolved' ? 'Open' : 'Resolved'}">${t.status === 'Resolved' ? 'Reopen ticket' : 'Mark resolved'}</button>
  </div>` : ''}
  <div class="sec-label flush">Team notes <small>${notes.length}</small></div>
  <div class="tl">
    ${lv >= 2 ? `<div class="tl-add"><input id="tk-note" type="text" placeholder="What did you find or do?" aria-label="Add a note" data-enter="tkNote"><button type="button" class="btn-sm" data-action="tkNote">Add</button></div>` : ''}
    ${notes.length ? notes.map((n) => `<div class="tl-item"><span class="tl-dot note"></span><div><div class="tl-x">${esc(n.x)}</div><div class="tl-t">${ago(n.t)}${n.by ? ` · ${esc(n.by)}` : ''}</div></div></div>`).join('') : '<div class="lead-sub">Notes stay inside the team. The client does not see them.</div>'}
  </div>`);
  if (lv >= 3) select('tk-assign').value = m.assignee || '';
}

function refreshOpen(): void {
  if (view.openId && el('tkOv').classList.contains('open')) renderTicket(view.openId);
}

const saveMeta = (data: Parameters<typeof saveTicketMeta>[1], ok: string): Promise<void> => {
  const t = view.tickets.find((x) => x.id === view.openId);
  return saveTicketMeta(String(view.openId), { ...data, firm: t?.firm_code })
    .then(() => toast(ok)).catch(fail('Could not save. Check your connection.'));
};

/* ---------- Tickets on a firm's sheet ---------- */

addFirmSection((f) => {
  if (tLevel() < 1) return '';
  return `<div class="sec-label flush">Support tickets <small id="fm-tk-n"></small></div><div class="lead-list fm-list" id="fm-tickets" data-code="${esc(f.firm_code)}"></div>`;
});
onFirmRender((f) => {
  if (tLevel() < 1) return;
  const fill = () => {
    const box = document.getElementById('fm-tickets');
    if (!box || box.dataset.code !== f.firm_code) return;
    const list = view.tickets.filter((t) => t.firm_code === f.firm_code).sort(ticketOrder(view.meta));
    el('fm-tk-n').textContent = list.length ? `${list.filter((t) => t.status !== 'Resolved').length} open of ${list.length}` : '';
    html('fm-tickets', list.length ? list.slice(0, 5).map(ticketRow).join('') : empty('No tickets from this firm', ''));
  };
  if (view.loaded) fill(); else void loadTickets().then(fill);
});

on({
  openTicket: (b) => {
    view.openId = Number(b.dataset.arg);
    renderTicket(view.openId);
    openSheet('tkOv');
  },
  tkFilter: (b) => { view.filter = (b.dataset.arg || 'open') as TicketFilter; renderTickets(); },
  tkSearch: () => renderTickets(),
  tkRefresh: () => loadTickets(true).then(() => { if (view.loaded) toast('Up to date'); }),
  tkPriority: (b) => { setSeg('tk-pr', b.dataset.v || 'normal'); return saveMeta({ priority: segValue('tk-pr') }, 'Priority changed'); },
  tkAssign: () => saveMeta({ assignee: select('tk-assign').value || null }, 'Ticket assigned'),
  tkTake: () => saveMeta({ assignee: me().uid }, 'The ticket is yours'),
  tkNote: () => {
    const x = val('tk-note');
    if (!x) { el('tk-note').focus(); return undefined; }
    return saveMeta({ note: x }, 'Note added').then(() => setVal('tk-note', ''));
  },
  tkStatus: async (b) => {
    const status = b.dataset.arg === 'Open' ? 'Open' : 'Resolved';
    try {
      await setTicketStatus(view.openId, status);
      view.tickets = await listTickets();
      renderTickets();
      renderTicket(view.openId);
      toast(status === 'Resolved' ? 'Ticket resolved. The client sees it in their app.' : 'Ticket reopened');
    } catch (e) { fail(e instanceof Error ? e.message : 'Could not update the ticket')(e); }
  },
});

addCareAlert(() => {
  if (tLevel() < 1 || !view.loaded || !session.user) return '';
  const uid = session.user.uid;
  const mine = view.tickets.filter((t) => inTicketFilter(t, metaOf(t), 'mine', uid));
  const loose = tLevel() >= 3 ? view.tickets.filter((t) => inTicketFilter(t, metaOf(t), 'unassigned', uid)) : [];
  const parts = [mine.length ? `${mine.length} assigned to you` : '', loose.length ? `${loose.length} not assigned to anyone` : ''].filter(Boolean);
  if (!parts.length) return '';
  const late = [...mine, ...loose].filter((t) => overdue(t)).length;
  return careAlert('tickets', `Support tickets: ${parts.join(', ')}`, late ? `${late} waiting more than a day.` : 'Reply before they wait a day.');
});

/** Load tickets the first time Support opens, and keep the open count on the sidebar. */
export const startTickets = (): Promise<void> => loadTickets();
export const careTickets = () => ({ tickets: view.tickets, meta: view.meta });
