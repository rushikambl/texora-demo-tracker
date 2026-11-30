import { isActive } from '../domain/leads';
import { dateInRange, inRange, lastMonths, previousRange, rangeFor, type PeriodKey, type Range } from '../domain/periods';
import { can } from '../domain/roles';
import { session } from '../session';
import { state } from '../state';
import type { Lead } from '../types';
import { on } from '../ui/actions';
import { empty } from '../ui/components';
import { esc, html } from '../utils/dom';
import { money } from '../utils/format';

let period: PeriodKey = 'month';
export const DASH_PERIODS: PeriodKey[] = ['month', 'last', 'quarter', 'fy'];

const SERIES = { added: '#4C8DF0', won: '#4CA654' };

interface Numbers { added: number; given: number; won: number; revenue: number; lost: number; winRate: number }

const numbers = (leads: Lead[], r: Range): Numbers => {
  const won = leads.filter((l) => l.st === 'closed' && dateInRange(r, l.cd));
  const lost = leads.filter((l) => l.st === 'rejected' && inRange(r, l.lostAt)).length;
  return {
    added: leads.filter((l) => inRange(r, l.createdAt)).length,
    given: leads.filter((l) => inRange(r, l.givenAt)).length,
    won: won.length,
    revenue: won.reduce((s, l) => s + (Number(l.amt) || 0), 0),
    lost,
    winRate: won.length + lost ? Math.round((won.length * 100) / (won.length + lost)) : 0,
  };
};

const delta = (now: number, before: number, unit: 'n' | 'pp' | 'money'): string => {
  const d = now - before;
  if (!d) return '<span class="kpi-d">Same as previous period</span>';
  const txt = unit === 'money' ? money(Math.abs(d)) : unit === 'pp' ? `${Math.abs(d)} pts` : String(Math.abs(d));
  return `<span class="kpi-d ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${txt} vs previous period</span>`;
};

/** Grouped bars, one pair per month: leads added and deals won. One axis, both are counts. */
const trendChart = (leads: Lead[]): string => {
  const months = lastMonths(6);
  const data = months.map((m) => {
    const r = { from: m.from, to: m.to, label: m.label };
    return { label: m.label, added: leads.filter((l) => inRange(r, l.createdAt)).length, won: leads.filter((l) => l.st === 'closed' && dateInRange(r, l.cd)).length };
  });
  const max = Math.max(4, ...data.map((d) => Math.max(d.added, d.won)));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  // Draw at the real width on phones so axis labels stay readable instead of being scaled down.
  const W = window.innerWidth < 640 ? 360 : 640; const H = window.innerWidth < 640 ? 200 : 220; const L = 32; const B = 28; const T = 8;
  const plotW = W - L - 8; const plotH = H - B - T;
  const slot = plotW / data.length; const bw = Math.min(22, slot / 3.2);
  const y = (v: number) => T + plotH - (v / top) * plotH;
  const grid = [0, 1, 2, 3, 4].map((i) => {
    const v = step * i;
    return `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" class="ch-grid"/><text x="${L - 8}" y="${y(v) + 4}" class="ch-ax" text-anchor="end">${v}</text>`;
  }).join('');
  const bar = (x: number, v: number, color: string, what: string, m: string) => {
    const h = Math.max(v ? 2 : 0, (v / top) * plotH);
    return `<rect x="${x}" y="${T + plotH - h}" width="${bw}" height="${h}" rx="3" fill="${color}"><title>${esc(m)}: ${v} ${what}</title></rect>`;
  };
  const bars = data.map((d, i) => {
    const cx = L + slot * i + slot / 2;
    return bar(cx - bw - 1, d.added, SERIES.added, 'leads added', d.label) + bar(cx + 1, d.won, SERIES.won, 'deals won', d.label)
      + `<text x="${cx}" y="${H - 8}" class="ch-ax" text-anchor="middle">${esc(d.label)}</text>`;
  }).join('');
  const table = `<table class="sr-only"><caption>Leads added and deals won by month</caption><tr><th>Month</th><th>Leads added</th><th>Deals won</th></tr>${data.map((d) => `<tr><td>${esc(d.label)}</td><td>${d.added}</td><td>${d.won}</td></tr>`).join('')}</table>`;
  return `<div class="legend"><span><i style="background:${SERIES.added}"></i>Leads added</span><span><i style="background:${SERIES.won}"></i>Deals won</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Leads added and deals won, last 6 months">${grid}${bars}</svg>${table}`;
};

const rankRows = (rows: { name: string; value: number; sub: string }[], fmt: (n: number) => string): string => {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return rows.map((r) => `<div class="rank"><div class="rank-top"><span class="rank-n">${esc(r.name)}</span><span class="rank-v">${esc(fmt(r.value))}</span></div>
    <div class="rank-bar"><i style="width:${(r.value * 100) / max}%"></i></div><div class="rank-sub">${esc(r.sub)}</div></div>`).join('');
};

export const renderDashboard = (): void => {
  const u = session.user;
  if (!u || !state.leadsLoaded) return;
  const showMoney = can(u.role, 'seeValue');
  const mgr = ['owner', 'admin', 'viewer'].includes(u.role);
  const r = rangeFor(period);
  const now = numbers(state.leads, r);
  const before = numbers(state.leads, previousRange(r));
  const pipeline = state.leads.filter(isActive).reduce((s, l) => s + (Number(l.val) || 0), 0);

  document.querySelectorAll<HTMLElement>('#dash-periods .chip').forEach((c) => {
    const on_ = c.dataset.arg === period;
    c.classList.toggle('active', on_);
    c.setAttribute('aria-pressed', String(on_));
  });

  const kpis: [string, string, string][] = [
    ['Leads added', String(now.added), delta(now.added, before.added, 'n')],
    ['Demos given', String(now.given), delta(now.given, before.given, 'n')],
    ['Deals won', String(now.won), delta(now.won, before.won, 'n')],
    ...(showMoney ? [['Revenue', money(now.revenue), delta(now.revenue, before.revenue, 'money')] as [string, string, string]] : []),
    ['Win rate', `${now.winRate}%`, delta(now.winRate, before.winRate, 'pp')],
    ...(showMoney ? [['Open pipeline', money(pipeline), `<span class="kpi-d">${state.leads.filter(isActive).length} open leads</span>`] as [string, string, string]] : []),
  ];
  html('dash-kpis', kpis.map(([l, v, d]) => `<div class="kpi"><span class="kpi-l">${l}</span><b>${v}</b>${d}</div>`).join(''));
  html('dash-trend', trendChart(state.leads));

  // Funnel: leads added in the period and how far they got.
  const added = state.leads.filter((l) => inRange(r, l.createdAt));
  const steps: [string, number][] = [
    ['Leads added', added.length],
    ['Demo booked', added.filter((l) => !!l.demoAt || ['demo', 'given', 'changes', 'redemo', 'closed'].includes(l.st)).length],
    ['Demo given', added.filter((l) => !!l.givenAt || ['given', 'changes', 'redemo', 'closed'].includes(l.st)).length],
    ['Won', added.filter((l) => l.st === 'closed').length],
  ];
  const top = Math.max(1, steps[0][1]);
  html('dash-funnel', steps.map(([l, v], i) => `<div class="fun-row"><span class="fun-l">${l}</span><span class="fun-track"><i style="width:${(v * 100) / top}%"></i></span><span class="fun-v">${v}${i ? `<small>${steps[0][1] ? Math.round((v * 100) / steps[0][1]) : 0}%</small>` : ''}</span></div>`).join(''));

  // Leaderboard: deals won by owner in the period (managers only).
  const team = state.users.filter((x) => ['owner', 'admin', 'sales'].includes(x.role)).map((x) => {
    const w = state.leads.filter((l) => l.assignedTo === x.uid && l.st === 'closed' && dateInRange(r, l.cd));
    return { name: x.name, won: w.length, rev: w.reduce((s, l) => s + (Number(l.amt) || 0), 0), open: state.leads.filter((l) => l.assignedTo === x.uid && isActive(l)).length };
  }).sort((a, b) => b.rev - a.rev || b.won - a.won).slice(0, 6);
  html('dash-team', mgr && team.length
    ? rankRows(team.map((t) => ({ name: t.name, value: showMoney ? t.rev : t.won, sub: `${t.won} won, ${t.open} open` })), (n) => (showMoney ? money(n) : String(n)))
    : empty('No team yet', 'Add teammates from the Team page.'));
  el_show('dash-team-card', mgr);

  const src = new Map<string, { n: number; w: number }>();
  added.forEach((l) => { const k = l.src || 'Not set'; const x = src.get(k) || { n: 0, w: 0 }; x.n += 1; if (l.st === 'closed') x.w += 1; src.set(k, x); });
  const srcRows = [...src.entries()].map(([name, x]) => ({ name, value: x.n, sub: `${x.w} won` })).sort((a, b) => b.value - a.value).slice(0, 6);
  html('dash-sources', srcRows.length ? rankRows(srcRows, String) : empty('No leads in this period', ''));

  const reasons = new Map<string, number>();
  state.leads.filter((l) => l.st === 'rejected' && inRange(r, l.lostAt)).forEach((l) => reasons.set(l.rejectReason || 'Other', (reasons.get(l.rejectReason || 'Other') || 0) + 1));
  const rs = [...reasons.entries()].map(([name, n]) => ({ name, value: n, sub: '' })).sort((a, b) => b.value - a.value).slice(0, 6);
  html('dash-lost', rs.length ? rankRows(rs, String) : empty('No lost leads', 'Nobody said no in this period.'));
};

const el_show = (id: string, on_: boolean): void => {
  const n = document.getElementById(id);
  if (n) n.hidden = !on_;
};

export const setDashPeriod = (p: PeriodKey): void => { period = p; renderDashboard(); };

let resizeTimer = 0;
window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(renderDashboard, 200);
});

on({ dashPeriod: (b) => setDashPeriod((b.dataset.arg || 'month') as PeriodKey) });
