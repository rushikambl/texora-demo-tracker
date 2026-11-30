import { updateLead } from '../data/firebase';
import { activity, STATUS_LABEL } from '../domain/leads';
import { canMove, cardOrder, COLUMNS, columnStats, moveKind, onBoard, targetsFor } from '../domain/pipeline';
import { can } from '../domain/roles';
import { me, session } from '../session';
import { findLead, state, userName } from '../state';
import type { Lead, Status } from '../types';
import { on } from '../ui/actions';
import { nextMeta } from '../ui/components';
import { closeSheet, openSheet } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { el, esc, html, select, show } from '../utils/dom';
import { initials, money } from '../utils/format';
import { addDays, today } from '../utils/dates';
import { openReject } from '../sheets/leadDetail';
import { openStatusFor } from '../sheets/statusSheet';

const MOVE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l-3 3 3 3M19 9l3 3-3 3M2 12h20"/></svg>';

const filters = { owner: '', q: '' };

const visible = (): Lead[] => {
  const q = filters.q.toLowerCase();
  return state.leads.filter((l) => onBoard(l)
    && (!filters.owner || (filters.owner === '__none' ? !l.assignedTo : l.assignedTo === filters.owner))
    && (!q || [l.name, l.co, l.city, l.accountant, l.ref].some((v) => (v || '').toLowerCase().includes(q))));
};

const cardMeta = (l: Lead): string => {
  if (l.st === 'closed') return `<span class="lead-meta">Won ${money(l.amt)}</span>`;
  if (l.st === 'rejected') return `<span class="lead-meta">${esc(l.rejectReason || 'No reason given')}</span>`;
  return nextMeta(l);
};

const card = (l: Lead, mayMove: boolean, showOwner: boolean, seeValue: boolean): string => {
  const sub = [l.co, l.city].filter(Boolean).join(', ');
  const owner = showOwner && l.assignedTo ? `<span class="pc-own" title="${esc(userName(l.assignedTo))}">${esc(initials(userName(l.assignedTo)))}</span>` : '';
  const value = seeValue && l.val && l.st !== 'closed' ? `<span class="pc-val">${money(l.val)}</span>` : '';
  return `<article class="pc${l.temp === 'hot' ? ' hot' : ''}" data-id="${esc(l.id)}"${mayMove ? ' draggable="true"' : ''}>
    <button type="button" class="pc-main" data-action="detail" data-arg="${esc(l.id)}">
      <span class="pc-top"><span class="pc-name">${esc(l.name)}</span>${owner}</span>
      ${sub ? `<span class="pc-sub">${esc(sub)}</span>` : ''}
      <span class="pc-foot">${cardMeta(l)}${value}</span>
    </button>
    ${mayMove ? `<button type="button" class="pc-move" data-action="pipeMove" data-arg="${esc(l.id)}" aria-label="Move ${esc(l.name)} to another stage" title="Move">${MOVE_ICON}</button>` : ''}
  </article>`;
};

export const renderPipeline = (): void => {
  if (!session.user || !state.leadsLoaded) return;
  const u = me();
  const seeValue = can(u.role, 'seeValue');
  const mgr = u.role === 'owner' || u.role === 'admin' || u.role === 'viewer';

  const people = state.users.filter((x) => ['owner', 'admin', 'sales'].includes(x.role)).sort((a, b) => a.name.localeCompare(b.name));
  const markup = `<option value="">Everyone</option>${people.map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}</option>`).join('')}<option value="__none">Unassigned</option>`;
  const sel = select('pl-owner');
  if (sel.dataset.h !== markup) { html('pl-owner', markup); sel.dataset.h = markup; }
  sel.value = filters.owner;
  show('pl-owner-wrap', mgr, 'flex');

  const leads = visible();
  const open = leads.filter((l) => l.st !== 'closed' && l.st !== 'rejected');
  const openStats = columnStats(open);
  el('pl-sum').textContent = `${openStats.count} open${seeValue && openStats.value ? `, ${money(openStats.value)} expected` : ''}`;

  html('pl-stages', COLUMNS.map((c) => {
    const n = leads.filter((l) => l.st === c.st).length;
    return `<button type="button" class="chip" data-action="pipeJump" data-arg="${c.st}">${esc(c.label)}<span class="n">${n}</span></button>`;
  }).join(''));

  const column = (c: (typeof COLUMNS)[number]): string => {
    const inCol = leads.filter((l) => l.st === c.st).sort(cardOrder);
    const st = columnStats(inCol);
    const recent = c.st === 'closed' || c.st === 'rejected';
    const sub = [recent ? 'Last 30 days' : '', seeValue && st.value ? money(st.value) : ''].filter(Boolean).join(', ');
    return `<section class="pcol" data-st="${c.st}" id="pcol-${c.st}" aria-labelledby="pcol-t-${c.st}">
      <header class="pcol-h"><h3 id="pcol-t-${c.st}">${esc(c.label)}</h3><span class="pcol-n">${st.count}</span><span class="pcol-sub">${sub}</span></header>
      <div class="pcol-b">${inCol.length
    ? inCol.map((l) => card(l, targetsFor(u.role, u.uid, l).length > 0, mgr && u.role !== 'viewer', seeValue)).join('')
    : `<p class="pcol-empty">${recent ? 'None in the last 30 days' : 'No leads here'}</p>`}</div>
    </section>`;
  };
  // Won and Lost share the last column, one above the other, so all stages fit on a laptop screen.
  const open_ = COLUMNS.filter((c) => c.st !== 'closed' && c.st !== 'rejected');
  const done = COLUMNS.filter((c) => c.st === 'closed' || c.st === 'rejected');
  html('board', `${open_.map(column).join('')}<div class="pcol-stack">${done.map(column).join('')}</div>`);
};

/** Change a lead's stage. Stages that need more detail open the right form instead of saving straight away. */
const moveTo = async (id: string, to: Status): Promise<void> => {
  const l = findLead(id);
  const u = me();
  if (!l || !canMove(u.role, u.uid, l, to)) { toast('You cannot move this lead there'); return; }
  const kind = moveKind(to);
  if (kind === 'sheet') { openStatusFor(id, to); return; }
  if (kind === 'reject') { openReject(id); return; }
  const data: Partial<Lead> = { st: to };
  // Same follow-ups as the lead's own buttons: call back two days after a demo, and today when reopening.
  if (to === 'given') Object.assign(data, { givenAt: Date.now(), fu: addDays(today(), 2) });
  if (l.st === 'rejected') Object.assign(data, { rejectReason: null, rejectNotes: null, fu: today() });
  try {
    await updateLead(id, data, activity('status', `Status changed to ${STATUS_LABEL[to]} on the pipeline board`));
    toast(`${l.name} moved to ${STATUS_LABEL[to]}`);
  } catch (e) {
    fail('Could not move the lead. Check your connection.')(e);
  }
};

/* ---------- Drag and drop (mouse); the Move button does the same for touch and keyboard ---------- */

let dragId = '';

const clearDrag = (): void => {
  dragId = '';
  document.body.classList.remove('dragging');
  document.querySelectorAll('.pcol').forEach((c) => c.classList.remove('can-drop', 'over'));
  document.querySelectorAll('.pc.lifted').forEach((c) => c.classList.remove('lifted'));
};

export const startPipeline = (): void => {
  const board = el('board');
  board.addEventListener('dragstart', (e) => {
    const c = (e.target as HTMLElement).closest<HTMLElement>('.pc');
    const l = c ? findLead(c.dataset.id || '') : undefined;
    if (!c || !l || !e.dataTransfer) return;
    dragId = l.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', l.id);
    c.classList.add('lifted');
    document.body.classList.add('dragging');
    const u = me();
    document.querySelectorAll<HTMLElement>('.pcol').forEach((col) => {
      col.classList.toggle('can-drop', canMove(u.role, u.uid, l, col.dataset.st as Status));
    });
  });
  board.addEventListener('dragover', (e) => {
    const col = (e.target as HTMLElement).closest<HTMLElement>('.pcol');
    if (!dragId || !col?.classList.contains('can-drop')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    document.querySelectorAll('.pcol.over').forEach((c) => { if (c !== col) c.classList.remove('over'); });
    col.classList.add('over');
  });
  board.addEventListener('dragleave', (e) => {
    const col = (e.target as HTMLElement).closest<HTMLElement>('.pcol');
    if (col && !col.contains(e.relatedTarget as Node | null)) col.classList.remove('over');
  });
  board.addEventListener('drop', (e) => {
    const col = (e.target as HTMLElement).closest<HTMLElement>('.pcol');
    const id = dragId;
    clearDrag();
    if (!id || !col) return;
    e.preventDefault();
    void moveTo(id, col.dataset.st as Status);
  });
  board.addEventListener('dragend', clearDrag);
};

on({
  renderPipeline: () => { filters.owner = select('pl-owner').value; renderPipeline(); },
  pipeSearch: (i) => { filters.q = (i as HTMLInputElement).value.trim(); renderPipeline(); },
  pipeJump: (b) => el(`pcol-${b.dataset.arg}`).scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' }),
  pipeMove: (b) => {
    const l = findLead(b.dataset.arg || '');
    if (!l) return;
    const u = me();
    el('mv-title').textContent = `Move ${l.name}`;
    el('mv-now').textContent = `Now: ${STATUS_LABEL[l.st]}`;
    html('mv-list', targetsFor(u.role, u.uid, l).map((c) => {
      const kind = moveKind(c.st);
      const hint = kind === 'sheet' ? (c.st === 'closed' ? 'Asks for the deal amount' : 'Asks for the demo date') : kind === 'reject' ? 'Asks for the reason' : '';
      return `<button type="button" class="menu-row" data-action="pipeMoveTo" data-arg="${esc(l.id)}" data-st="${c.st}"><span>${esc(c.label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></button>`;
    }).join(''));
    openSheet('mvOv');
  },
  pipeMoveTo: (b) => {
    closeSheet('mvOv');
    const id = b.dataset.arg || '';
    const st = b.dataset.st as Status;
    // Let the menu slide away before another sheet opens.
    window.setTimeout(() => { void moveTo(id, st); }, 160);
  },
});
