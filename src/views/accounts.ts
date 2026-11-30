import { saveAccount, watchAccounts, type Account } from '../data/firebase';
import { level } from '../domain/access';
import type { Firm } from '../domain/clients';
import { me, session } from '../session';
import { state, userName } from '../state';
import { on } from '../ui/actions';
import { fail, toast } from '../ui/toast';
import { ago } from '../utils/dates';
import { el, esc, select, setVal, val } from '../utils/dom';
import { addFirmSection, findFirm, onFirmRender, refreshFirm } from './clients';

/** Onboarding steps the team ticks off for each client. Going live is read from the Texora server. */
const STEPS: { key: string; label: string }[] = [
  { key: 'training', label: 'Training given' },
  { key: 'masters', label: 'Masters set up (parties, designs, yarn)' },
  { key: 'import', label: 'Old data and opening stock entered' },
  { key: 'daily', label: 'Using Texora every day' },
];

const accounts = { map: new Map<string, Account>(), watching: false };
const cLevel = (): number => (session.user ? level(session.user, 'clients') : 0);

const accountOf = (code: string): Account => accounts.map.get(code) || {};
const stepsDone = (f: Firm, a: Account = accountOf(f.firm_code)): number =>
  STEPS.filter((s) => (a.steps?.[s.key] || 0) > 0).length + (f.plan === 'live' ? 1 : 0);

const managers = () => state.users.filter((u) => u.active && level(u, 'clients') >= 2).sort((a, b) => a.name.localeCompare(b.name));

addFirmSection((f) => {
  if (cLevel() < 1) return '';
  const a = accountOf(f.firm_code);
  const lv = cLevel();
  const c = esc(f.firm_code);
  const notes = (a.notes || []).slice().sort((x, y) => y.t - x.t);
  const total = STEPS.length + 1;
  const manager = lv >= 3
    ? `<div class="field"><label for="ac-mgr">Account manager</label><select id="ac-mgr" data-change="acManager" data-arg="${c}"><option value="">Nobody yet</option>${managers().map((u) => `<option value="${esc(u.uid)}">${esc(u.name)}</option>`).join('')}</select></div>`
    : `<div class="info"><div class="info-row"><span>Account manager</span><span>${a.manager ? esc(userName(a.manager)) : '<span class="muted">Nobody yet</span>'}</span></div></div>
       ${lv >= 2 && a.manager !== me().uid ? `<button type="button" class="btn-ghost" data-action="acTake" data-arg="${c}">Look after this client</button>` : ''}`;
  return `<div class="sec-label flush">Onboarding <small>${stepsDone(f, a)} of ${total}</small></div>
  <div class="steps" role="group" aria-label="Onboarding steps">
    ${STEPS.map((s) => {
      const at = a.steps?.[s.key] || 0;
      return `<label class="step${at ? ' done' : ''}"><input type="checkbox" data-change="acStep" data-arg="${c}" data-step="${s.key}"${at ? ' checked' : ''}${lv < 2 ? ' disabled' : ''}><span>${esc(s.label)}</span>${at ? `<small>${ago(at)}</small>` : ''}</label>`;
    }).join('')}
    <label class="step${f.plan === 'live' ? ' done' : ''}"><input type="checkbox" disabled${f.plan === 'live' ? ' checked' : ''}><span>Live client (paid licence)</span></label>
  </div>
  ${manager}
  <div class="sec-label flush">Client notes <small>${notes.length}</small></div>
  <div class="tl">
    ${lv >= 2 ? `<div class="tl-add"><input id="ac-note" type="text" placeholder="Add a note about this client" aria-label="Add a client note" data-enter="acNote" data-arg="${c}"><button type="button" class="btn-sm" data-action="acNote" data-arg="${c}">Add</button></div>` : ''}
    ${notes.length ? notes.map((n) => `<div class="tl-item"><span class="tl-dot note"></span><div><div class="tl-x">${esc(n.x)}</div><div class="tl-t">${ago(n.t)}${n.by ? ` · ${esc(n.by)}` : ''}</div></div></div>`).join('') : '<div class="lead-sub">No notes yet.</div>'}
  </div>`;
});

onFirmRender((f) => {
  if (cLevel() < 1) return;
  if (!accounts.watching) {
    accounts.watching = true;
    watchAccounts((m) => { accounts.map = m; refreshFirm(); }, (e) => console.error('Could not load client accounts', e));
  }
  const m = document.getElementById('ac-mgr') as HTMLSelectElement | null;
  if (m) m.value = accountOf(f.firm_code).manager || '';
});

const save = (code: string, data: Parameters<typeof saveAccount>[1], ok: string): Promise<void> =>
  saveAccount(code, data).then(() => toast(ok)).catch(fail('Could not save. Check your connection.'));

on({
  acStep: (b) => {
    const box = b as HTMLInputElement;
    const label = STEPS.find((s) => s.key === box.dataset.step)?.label || 'Step';
    return save(box.dataset.arg || '', { step: [box.dataset.step || '', box.checked] }, box.checked ? `${label}: done` : `${label}: not done`);
  },
  acManager: (b) => save(b.dataset.arg || '', { manager: select('ac-mgr').value || null }, 'Account manager changed'),
  acTake: (b) => save(b.dataset.arg || '', { manager: me().uid }, `You now look after ${findFirm(b.dataset.arg || '')?.firm_name || 'this client'}`),
  acNote: (b) => {
    const x = val('ac-note');
    if (!x) { el('ac-note').focus(); return undefined; }
    return save(b.dataset.arg || '', { note: x }, 'Note added').then(() => setVal('ac-note', ''));
  },
});
