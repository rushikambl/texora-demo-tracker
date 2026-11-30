import { csvCell } from '../domain/csv';
import { PERIODS, rangeFor, type PeriodKey } from '../domain/periods';
import { fileSlug } from '../domain/settings';
import { level } from '../domain/access';
import { CARE_REPORTS } from '../domain/careReports';
import { reportsFor, totalsOf, type Cell, type CareData, type Col, type Group, type ReportDef, type ReportResult } from '../domain/reportDefs';
import { can } from '../domain/roles';
import { me, session } from '../session';
import { state } from '../state';
import { on } from '../ui/actions';
import { empty } from '../ui/components';
import { toast } from '../ui/toast';
import { fmtY, today } from '../utils/dates';
import { el, esc, html, input, select, setVal, show } from '../utils/dom';
import { money } from '../utils/format';
import { downloadCsv } from '../utils/download';
import { openDetail } from '../sheets/leadDetail';
import { careAccounts, startAccounts } from './accounts';
import { carePayments, startBilling } from './billing';
import { careFirms, startClients } from './clients';
import { careTickets, startTickets } from './tickets';
import { onCareChange } from './today';

const GROUPS: Group[] = ['Client care', 'Pipeline', 'Demos', 'Team & sources', 'Revenue', 'Lost & market', 'Activity'];

const view = {
  id: '' as string,
  period: 'month' as PeriodKey,
  from: '',
  to: '',
  owner: '',
  source: '',
  sortKey: '',
  sortDir: 1,
  result: null as ReportResult | null,
};

const defs = (): ReportDef[] => {
  const u = me();
  return reportsFor(u.role, can(u.role, 'seeValue'), CARE_REPORTS, (m) => level(u, m) >= 1);
};

/** Client-care data as the other pages have it loaded. */
const careData = (): CareData => {
  const t = careTickets();
  return { firms: careFirms(), tickets: t.tickets, ticketMeta: t.meta, payments: carePayments(), accounts: careAccounts(), ourGstin: state.settings.gstin };
};

/** Load what a client-care report needs; each page redraws an open report when its data arrives. */
const loadCare = (def: ReportDef): void => {
  if (!def.needs) return;
  void startClients();
  startAccounts();
  if (def.needs === 'tickets') void startTickets();
  if (def.needs === 'billing') void startBilling();
};

const fmtCell = (c: Col, v: Cell): string => {
  if (v == null || v === '') return '<span class="muted">—</span>';
  switch (c.kind) {
    case 'money': return esc(money(v));
    case 'pct': return `${esc(v)}%`;
    case 'date': return esc(fmtY(String(v)));
    case 'days': return Number(v) < 0 ? `<span class="over-text">${esc(v)}</span>` : esc(v);
    case 'num': return esc(Number(v).toLocaleString('en-IN'));
    default: return esc(v);
  }
};

const isNum = (c: Col): boolean => c.kind !== 'text' && c.kind !== 'date';

/* ---------- Catalog ---------- */

export const renderReportList = (): void => {
  if (!session.user) return;
  const list = defs();
  html('rp-list', GROUPS.map((g) => {
    const items = list.filter((r) => r.group === g);
    if (!items.length) return '';
    return `<section class="rp-group"><h3 class="rp-group-t">${esc(g)}</h3><div class="rp-grid">${items.map((r) =>
      `<button type="button" class="rp-card" data-action="openReport" data-arg="${esc(r.id)}"><span class="rp-card-t">${esc(r.title)}</span><span class="rp-card-d">${esc(r.desc)}</span></button>`).join('')}</div></section>`;
  }).join(''));
  el('rp-count').textContent = `${list.length} reports`;
};

/* ---------- One report ---------- */

const filteredLeads = () => state.leads.filter((l) =>
  (!view.owner || (view.owner === '__none' ? !l.assignedTo : l.assignedTo === view.owner))
  && (!view.source || (l.src || 'Not set') === view.source));

const fillFilters = (def: ReportDef): void => {
  const u = me();
  html('rp-period', PERIODS.map((p) => `<option value="${p.key}">${p.label}</option>`).join(''));
  select('rp-period').value = view.period;
  show('rp-period-wrap', def.dated, 'flex');
  show('rp-custom', def.dated && view.period === 'custom', 'flex');
  const mgr = u.role === 'owner' || u.role === 'admin' || u.role === 'viewer';
  const people = state.users.filter((x) => ['owner', 'admin', 'sales'].includes(x.role)).sort((a, b) => a.name.localeCompare(b.name));
  html('rp-owner', `<option value="">Everyone</option>${people.map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}</option>`).join('')}<option value="__none">Unassigned</option>`);
  select('rp-owner').value = view.owner;
  // Assigned-to and source filter leads; client-care reports have neither.
  show('rp-owner-wrap', mgr && !def.needs, 'flex');
  show('rp-source-wrap', !def.needs, 'flex');
  const sources = [...new Set(state.leads.map((l) => l.src || 'Not set'))].sort();
  html('rp-source', `<option value="">All sources</option>${sources.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}`);
  select('rp-source').value = view.source;
};

const draw = (): void => {
  const def = defs().find((r) => r.id === view.id);
  if (!def) return;
  const u = me();
  const range = rangeFor(view.period, new Date(), { from: view.from, to: view.to });
  const res = def.build({
    leads: filteredLeads(), users: state.users, range, now: new Date(),
    seeValue: can(u.role, 'seeValue'), seePhone: can(u.role, 'seePhone'), care: def.needs ? careData() : undefined,
  });
  if (view.sortKey && res.cols.some((c) => c.key === view.sortKey)) {
    const col = res.cols.find((c) => c.key === view.sortKey) as Col;
    res.rows.sort((a, b) => {
      const x = a.cells[col.key];
      const y = b.cells[col.key];
      if (x == null || x === '') return 1;
      if (y == null || y === '') return -1;
      return (isNum(col) ? Number(x) - Number(y) : String(x).localeCompare(String(y))) * view.sortDir;
    });
  }
  view.result = res;

  const period = def.dated ? range.label : 'As of today';
  const filters = [view.owner ? `Assigned to: ${view.owner === '__none' ? 'Unassigned' : state.users.find((x) => x.uid === view.owner)?.name || ''}` : '',
    view.source ? `Source: ${view.source}` : ''].filter(Boolean).join(', ');
  el('rp-meta').textContent = `${period}${filters ? `. ${filters}` : ''}. ${res.rows.length} row${res.rows.length === 1 ? '' : 's'}`;
  el('rp-print-sub').textContent = `${def.title}. ${period}${filters ? `. ${filters}` : ''}`;
  el('rp-print-meta').textContent = `Generated ${new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })} by ${u.name}`;

  const tot = totalsOf(res);
  html('rp-table', res.rows.length ? `<table class="rtable">
    <thead><tr>${res.cols.map((c) => {
      const sorted = view.sortKey === c.key;
      return `<th class="${isNum(c) ? 'n' : ''}" aria-sort="${sorted ? (view.sortDir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-action="sortReport" data-arg="${esc(c.key)}">${esc(c.label)}${sorted ? `<span aria-hidden="true">${view.sortDir > 0 ? ' ↑' : ' ↓'}</span>` : ''}</button></th>`;
    }).join('')}</tr></thead>
    <tbody>${res.rows.map((r) => `<tr${r.leadId ? ` class="link" data-action="detail" data-arg="${esc(r.leadId)}" tabindex="0"`
      : r.firm ? ` class="link" data-action="openFirm" data-arg="${esc(r.firm)}" tabindex="0"` : ''}>${res.cols.map((c) =>
      `<td class="${isNum(c) ? 'n' : ''}">${fmtCell(c, r.cells[c.key])}</td>`).join('')}</tr>`).join('')}</tbody>
    ${tot ? `<tfoot><tr>${res.cols.map((c, i) => `<td class="${isNum(c) ? 'n' : ''}">${i === 0 ? 'Total' : c.key in tot ? fmtCell(c, tot[c.key]) : ''}</td>`).join('')}</tr></tfoot>` : ''}
  </table>` : empty('Nothing to show', def.dated ? 'Try a longer date range or clear the filters.' : 'There is no data for this report yet.'));
  el('rp-note').textContent = res.note || '';
};

const openReport = (id: string): void => {
  const def = defs().find((r) => r.id === id);
  if (!def) return;
  view.id = id;
  view.sortKey = '';
  view.sortDir = 1;
  el('rp-title').textContent = def.title;
  el('rp-desc').textContent = def.desc;
  fillFilters(def);
  loadCare(def);
  el('rp-home').hidden = true;
  el('rp-view').hidden = false;
  draw();
  window.scrollTo({ top: 0 });
};

onCareChange(() => {
  if (view.id && !el('rp-view').hidden && defs().find((r) => r.id === view.id)?.needs) draw();
});

/** Re-run the open report when live data changes. */
export const refreshReport = (): void => {
  if (view.id && !el('rp-view').hidden) draw();
};

const exportCsv = (): void => {
  const res = view.result;
  const def = defs().find((r) => r.id === view.id);
  if (!res || !def) return;
  const tot = totalsOf(res);
  const lines = [
    csvCell(`${state.settings.company}: ${def.title}`), csvCell(el('rp-meta').textContent || ''), '',
    res.cols.map((c) => csvCell(c.label)).join(','),
    ...res.rows.map((r) => res.cols.map((c) => csvCell(r.cells[c.key] ?? '')).join(',')),
  ];
  if (tot) lines.push(res.cols.map((c, i) => csvCell(i === 0 ? 'Total' : c.key in tot ? String(tot[c.key]) : '')).join(','));
  downloadCsv(`${fileSlug(state.settings)}-${def.id}-${today()}.csv`, lines.join('\n'));
  toast('Report exported. It opens in Excel');
};

on({
  openReport: (b) => openReport(b.dataset.arg || ''),
  closeReport: () => {
    view.id = '';
    el('rp-view').hidden = true;
    el('rp-home').hidden = false;
  },
  reportPeriod: () => {
    view.period = select('rp-period').value as PeriodKey;
    show('rp-custom', view.period === 'custom', 'flex');
    if (view.period === 'custom' && !view.from) {
      const d = new Date();
      view.from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
      view.to = today();
      setVal('rp-from', view.from);
      setVal('rp-to', view.to);
    }
    draw();
  },
  reportDates: () => { view.from = input('rp-from').value; view.to = input('rp-to').value; draw(); },
  reportFilter: () => { view.owner = select('rp-owner').value; view.source = select('rp-source').value; draw(); },
  sortReport: (b) => {
    const k = b.dataset.arg || '';
    view.sortDir = view.sortKey === k ? -view.sortDir : 1;
    view.sortKey = k;
    draw();
  },
  exportReport: exportCsv,
  printReport: () => window.print(),
});

// Rows open the lead; keyboard users press Enter on a focused row.
document.addEventListener('keydown', (e) => {
  const row = (e.target as HTMLElement).closest?.('tr.link') as HTMLElement | null;
  if (row && e.key === 'Enter') openDetail(row.dataset.arg || '');
});
