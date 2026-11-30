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
  return `<article class="pc${l.temp === 'hot' ? ' hot' : ''}${mayMove ? ' can-drag' : ''}" data-id="${esc(l.id)}"${mayMove ? ' data-drag="1"' : ''}>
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

/* ---------- Dragging cards (mouse and pen); touch and keyboard use the Move button ---------- */

type Drag = {
  id: string; card: HTMLElement; ghost: HTMLElement | null; pointer: number;
  x0: number; y0: number; dx: number; dy: number; over: HTMLElement | null; scroll: number;
};
let drag: Drag | null = null;
let justDragged = false;

const columnAt = (x: number, y: number): HTMLElement | null =>
  (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.pcol') || null;

const lift = (d: Drag): void => {
  const l = findLead(d.id);
  if (!l) return;
  const r = d.card.getBoundingClientRect();
  const g = d.card.cloneNode(true) as HTMLElement;
  g.classList.add('pc-ghost');
  g.removeAttribute('data-drag');
  Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  // Scale from the point that was grabbed, so the card stays under the pointer.
  g.style.setProperty('--ox', `${d.x0 - r.left}px`);
  g.style.setProperty('--oy', `${d.y0 - r.top}px`);
  document.body.appendChild(g);
  d.ghost = g;
  d.card.classList.add('lifted');
  document.body.classList.add('dragging');
  const u = me();
  document.querySelectorAll<HTMLElement>('.pcol').forEach((col) => {
    col.classList.toggle('can-drop', canMove(u.role, u.uid, l, col.dataset.st as Status));
  });
};

/** Near the board's edges, scroll it sideways so every stage can be reached while dragging. */
const edgeScroll = (): void => {
  if (!drag?.ghost) return;
  const board = el('board');
  const r = board.getBoundingClientRect();
  const x = drag.x0 + drag.dx;
  const step = x < r.left + 48 ? -12 : x > r.right - 48 ? 12 : 0;
  if (step) board.scrollLeft += step;
  drag.scroll = requestAnimationFrame(edgeScroll);
};

const finish = (d: Drag, dropOn: HTMLElement | null): void => {
  cancelAnimationFrame(d.scroll);
  const target = dropOn?.classList.contains('can-drop') ? dropOn.dataset.st as Status : null;
  document.body.classList.remove('dragging');
  document.querySelectorAll('.pcol').forEach((c) => c.classList.remove('can-drop', 'over'));
  const g = d.ghost;
  if (target) {
    g?.remove();
    d.card.classList.remove('lifted');
    void moveTo(d.id, target);
    return;
  }
  // Not dropped on a stage it can go to: glide back to where it came from, from where it is now.
  if (!g) return;
  g.classList.add('back');
  requestAnimationFrame(() => { g.style.transform = 'translate(0px, 0px) scale(1)'; });
  window.setTimeout(() => { g.remove(); d.card.classList.remove('lifted'); }, 270);
};

export const startPipeline = (): void => {
  const board = el('board');
  board.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.pc[data-drag]');
    if (!card || (e.target as HTMLElement).closest('.pc-move')) return;
    drag = { id: card.dataset.id || '', card, ghost: null, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, over: null, scroll: 0 };
  });
  document.addEventListener('pointermove', (e) => {
    const d = drag;
    if (!d || e.pointerId !== d.pointer) return;
    d.dx = e.clientX - d.x0;
    d.dy = e.clientY - d.y0;
    // A small threshold separates a click from a drag.
    if (!d.ghost) {
      if (Math.hypot(d.dx, d.dy) < 6) return;
      lift(d);
      d.scroll = requestAnimationFrame(edgeScroll);
    }
    e.preventDefault();
    if (d.ghost) d.ghost.style.transform = `translate(${d.dx}px, ${d.dy}px) scale(1.03) rotate(1deg)`;
    const col = columnAt(e.clientX, e.clientY);
    if (col !== d.over) {
      d.over?.classList.remove('over');
      if (col?.classList.contains('can-drop')) col.classList.add('over');
      d.over = col;
    }
  });
  const up = (e: PointerEvent): void => {
    const d = drag;
    if (!d || e.pointerId !== d.pointer) return;
    drag = null;
    if (!d.ghost) return; // a plain click: the card opens as usual
    justDragged = true;
    window.setTimeout(() => { justDragged = false; }, 0);
    finish(d, e.type === 'pointerup' ? columnAt(e.clientX, e.clientY) : null);
  };
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  // The click that ends a drag must not also open the card.
  board.addEventListener('click', (e) => { if (justDragged) { e.stopPropagation(); e.preventDefault(); } }, true);
};

/** Desktop: show the move menu as a small popover beside the card's button; phones keep the bottom sheet. */
const placeMenu = (trigger: HTMLElement): void => {
  const ov = el('mvOv');
  const desk = matchMedia('(min-width: 1024px)').matches;
  ov.classList.toggle('popover', desk);
  const sheet = ov.querySelector<HTMLElement>('.sheet');
  if (!sheet) return;
  if (!desk) { sheet.style.left = ''; sheet.style.top = ''; sheet.style.bottom = ''; sheet.style.transformOrigin = ''; return; }
  const r = trigger.getBoundingClientRect();
  const w = 280;
  const left = Math.max(16, Math.min(r.right - w, window.innerWidth - w - 16));
  const below = window.innerHeight - r.bottom > 320;
  sheet.style.left = `${left}px`;
  sheet.style.top = below ? `${r.bottom + 6}px` : '';
  sheet.style.bottom = below ? '' : `${window.innerHeight - r.top + 6}px`;
  // Grow out of the button that opened it.
  sheet.style.transformOrigin = `${r.right - left - r.width / 2}px ${below ? '0' : '100%'}`;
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
    placeMenu(b);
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
