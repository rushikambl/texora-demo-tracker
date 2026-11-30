import { importLeads } from '../data/firebase';
import { ensureMaster } from '../data/masterSync';
import { activity, STATUS_LABEL } from '../domain/leads';
import { FIELDS, guessMapping, IMPORT_TEMPLATE, parseCsv, prepareRows, type Field, type ImportRow, type Mapping } from '../domain/importer';
import { can } from '../domain/roles';
import { me } from '../session';
import { state, teammates } from '../state';
import type { LeadData, MasterType } from '../types';
import { on } from '../ui/actions';
import { closeSheet, openSheet } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { fmtY, today } from '../utils/dates';
import { el, esc, html, select, show } from '../utils/dom';
import { money, same, splitList } from '../utils/format';
import { readXlsx } from '../utils/xlsx';

const job = { file: '', headers: [] as string[], rows: [] as string[][], map: {} as Mapping, prepared: [] as ImportRow[] };

const step = (n: 1 | 2): void => {
  show('imp-s1', n === 1);
  show('imp-s2', n === 2);
  show('imp-foot', n === 2, 'flex');
};

const setError = (msg: string): void => {
  el('imp-err').textContent = msg;
  show('imp-err', !!msg);
};

export const openImport = (): void => {
  if (!can(me().role, 'import')) return;
  el<HTMLInputElement>('imp-file').value = '';
  setError('');
  step(1);
  openSheet('impOv');
};

const readFile = async (f: File): Promise<string[][]> => {
  if (/\.xlsx$/i.test(f.name)) return readXlsx(await f.arrayBuffer());
  if (/\.(csv|txt|tsv)$/i.test(f.name)) return parseCsv(await f.text());
  throw new Error('Choose an Excel (.xlsx) or CSV file. For old .xls files, open them in Excel and save as .xlsx first.');
};

const ownerFor = (r: ImportRow): string | null => {
  const named = r.owner ? state.users.find((x) => x.active && same(x.name, r.owner)) : undefined;
  if (named && ['owner', 'admin', 'sales'].includes(named.role)) return named.uid;
  return select('imp-as').value || null;
};

const SKIP_LABEL: Record<string, string> = {
  'no name': 'No name or company', 'no phone': 'No 10-digit phone', 'already a lead': 'Already in the tracker', 'repeated in file': 'Same phone earlier in the file',
};

const drawPreview = (): void => {
  job.prepared = prepareRows(job.rows, job.map, state.leads);
  const ready = job.prepared.filter((r) => !r.skip);
  const skipped = job.prepared.filter((r) => r.skip);
  const counts = skipped.reduce<Record<string, number>>((m, r) => { m[r.skip as string] = (m[r.skip as string] || 0) + 1; return m; }, {});

  html('imp-sum', `<b>${ready.length}</b> of ${job.prepared.length} rows ready to import${skipped.length
    ? `. Skipping ${Object.entries(counts).map(([k, n]) => `${n} ${SKIP_LABEL[k].toLowerCase()}`).join(', ')}` : ''}.`);

  const cols: Field[] = ['name', 'ph', 'co', 'city', 'accountant', 'src', 'fu'];
  const label = (f: Field) => FIELDS.find((x) => x.key === f)?.label || f;
  html('imp-preview', ready.length ? `<table class="rtable"><thead><tr>${cols.map((c) => `<th><span class="th-s">${esc(label(c))}</span></th>`).join('')}</tr></thead>
    <tbody>${ready.slice(0, 5).map((r) => `<tr>${cols.map((c) => {
    const v = (r.data as Record<string, unknown>)[c];
    return `<td>${v ? esc(c === 'fu' ? fmtY(String(v)) : v) : '<span class="muted">—</span>'}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table>${ready.length > 5 ? `<p class="imp-more">and ${ready.length - 5} more</p>` : ''}` : '');

  html('imp-skipped', skipped.length ? `<details><summary>See the ${skipped.length} skipped row${skipped.length === 1 ? '' : 's'}</summary><ul>${skipped.slice(0, 200).map((r) =>
    `<li>Row ${r.line}: ${esc(r.data.name || '(no name)')}. ${esc(SKIP_LABEL[r.skip as string])}${r.dupOf ? ` (${esc(r.dupOf)})` : ''}</li>`).join('')}</ul></details>` : '');

  const btn = el<HTMLButtonElement>('imp-go');
  btn.disabled = !ready.length;
  btn.textContent = ready.length ? `Import ${ready.length} lead${ready.length === 1 ? '' : 's'}` : 'Nothing to import';
};

const drawMapping = (): void => {
  const opts = (f: Field) => `<option value="">Not in the file</option>${job.headers.map((h, i) =>
    `<option value="${i}"${job.map[f] === i ? ' selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`).join('')}`;
  html('imp-map', FIELDS.map((f) => `<label class="imp-row"><span>${esc(f.label)}${f.key === 'name' || f.key === 'ph' ? ' <i class="req">required</i>' : ''}</span>
    <select data-change="impMap" data-arg="${f.key}">${opts(f.key)}</select></label>`).join(''));
};

const fillAssign = (): void => {
  const u = me();
  const people = teammates(['owner', 'admin', 'sales']);
  html('imp-as', `<option value="">Leave unassigned</option>${people.map((p) => `<option value="${esc(p.uid)}">${esc(p.name)}${p.uid === u.uid ? ' (you)' : ''}</option>`).join('')}`);
  select('imp-as').value = u.uid;
};

/** Firestore rejects undefined, and empty strings would only clutter the lead; leave both out. */
const withoutBlanks = (l: LeadData): LeadData => {
  const out = { ...l };
  (Object.keys(out) as (keyof LeadData)[]).forEach((k) => { if (out[k] === '' || out[k] === undefined) delete out[k]; });
  return out;
};

const MASTER_FIELDS: [MasterType, keyof LeadData][] = [['acc', 'accountant'], ['ref', 'ref'], ['sw', 'curSw'], ['biz', 'biz']];

const runImport = async (b: HTMLElement): Promise<void> => {
  const ready = job.prepared.filter((r) => !r.skip);
  if (!ready.length) return;
  const u = me();
  const now = Date.now();
  const leads: LeadData[] = ready.map((r, i) => {
    const d = r.data;
    const { note } = r;
    const created = activity('created', `Imported from ${job.file}`);
    const act = note ? [{ ...created, t: now + i }, { ...activity('note', note), t: now + i + 1 }] : [{ ...created, t: now + i }];
    const lead: LeadData = {
      ...d, name: d.name || '', ph: d.ph || '', st: 'call', src: d.src || 'Imported',
      createdAt: now + i, touchedAt: now + i, createdBy: u.uid, assignedTo: ownerFor(r), act,
    };
    return withoutBlanks(lead);
  });
  b.setAttribute('aria-busy', 'true');
  (b as HTMLButtonElement).disabled = true;
  try {
    await importLeads(leads, (done) => { b.textContent = `Imported ${done} of ${leads.length}`; });
    // New accountants, reference givers, software and business types go into Masters.
    const names = new Set<string>();
    for (const l of leads) {
      for (const [t, f] of MASTER_FIELDS) {
        for (const n of t === 'sw' ? splitList(l.curSw) : [String(l[f] || '')]) {
          const key = `${t}:${n.toLowerCase()}`;
          if (n && !names.has(key)) { names.add(key); await ensureMaster(t, n).catch((e) => console.error('Could not add master', e)); }
        }
      }
    }
    closeSheet('impOv');
    const total = leads.reduce((s, l) => s + (Number(l.val) || 0), 0);
    toast(`${leads.length} lead${leads.length === 1 ? '' : 's'} imported as ${STATUS_LABEL.call}${total ? `, ${money(total)} expected` : ''}`);
  } catch (e) {
    fail('The import stopped part way. Leads saved so far are in the tracker; import the file again to add the rest.')(e);
    drawPreview();
  } finally {
    b.removeAttribute('aria-busy');
  }
};

on({
  openImport: () => openImport(),
  impFile: async (inp) => {
    const f = (inp as HTMLInputElement).files?.[0];
    if (!f) return;
    setError('');
    try {
      const rows = await readFile(f);
      if (rows.length < 2) throw new Error('The file needs a header row and at least one lead.');
      job.file = f.name;
      job.headers = rows[0].map((h) => String(h).trim());
      job.rows = rows.slice(1);
      job.map = guessMapping(job.headers);
      el('imp-name').textContent = `${f.name}, ${job.rows.length} row${job.rows.length === 1 ? '' : 's'}`;
      fillAssign();
      drawMapping();
      drawPreview();
      step(2);
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : 'Could not read that file');
    }
  },
  impMap: (s) => {
    const f = s.dataset.arg as Field;
    const v = (s as HTMLSelectElement).value;
    if (v === '') delete job.map[f]; else job.map[f] = Number(v);
    drawPreview();
  },
  impBack: () => { el<HTMLInputElement>('imp-file').value = ''; step(1); },
  impGo: (b) => runImport(b),
  impTemplate: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${IMPORT_TEMPLATE}`], { type: 'text/csv' }));
    a.download = `lead-import-template-${today()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
});
