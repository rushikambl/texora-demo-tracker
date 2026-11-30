import type { LeadData, Temperature } from '../types';
import { digits } from '../utils/format';

/** Lead fields a spreadsheet column can fill, with the header names people usually give them. */
export type Field = 'name' | 'ph' | 'co' | 'city' | 'email' | 'sw' | 'src' | 'ref' | 'accountant' | 'curSw' | 'biz' | 'temp' | 'val' | 'fu' | 'note' | 'owner';

export const FIELDS: { key: Field; label: string; aliases: string[] }[] = [
  { key: 'name', label: 'Name', aliases: ['name', 'contact', 'contact name', 'person', 'party', 'customer', 'lead'] },
  { key: 'ph', label: 'Phone', aliases: ['phone', 'mobile', 'mobile no', 'phone no', 'contact no', 'number', 'whatsapp', 'mob'] },
  { key: 'co', label: 'Company', aliases: ['company', 'firm', 'firm name', 'business name', 'company name', 'organisation', 'organization'] },
  { key: 'city', label: 'City', aliases: ['city', 'area', 'location', 'town'] },
  { key: 'email', label: 'Email', aliases: ['email', 'e-mail', 'mail', 'email id'] },
  { key: 'accountant', label: 'Accountant', aliases: ['accountant', 'ca', 'acct'] },
  { key: 'curSw', label: 'Current software', aliases: ['current software', 'software used', 'existing software', 'using'] },
  { key: 'biz', label: 'Business type', aliases: ['business', 'business type', 'machine', 'machines', 'type'] },
  { key: 'sw', label: 'Interested in', aliases: ['interested in', 'product', 'requirement', 'interest'] },
  { key: 'src', label: 'Source', aliases: ['source', 'lead source', 'channel'] },
  { key: 'ref', label: 'Referred by', aliases: ['reference', 'referred by', 'ref', 'referral'] },
  { key: 'temp', label: 'Temperature', aliases: ['temperature', 'temp', 'priority', 'hot/warm/cold'] },
  { key: 'val', label: 'Expected value', aliases: ['value', 'expected value', 'deal value', 'amount', 'budget'] },
  { key: 'fu', label: 'Follow-up date', aliases: ['follow up', 'follow-up', 'followup', 'next call', 'follow up date'] },
  { key: 'note', label: 'Note', aliases: ['note', 'notes', 'remark', 'remarks', 'comment', 'comments'] },
  { key: 'owner', label: 'Assigned to', aliases: ['assigned to', 'owner', 'salesperson', 'sales person', 'executive'] },
];

export type Mapping = Partial<Record<Field, number>>;

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9/]+/g, ' ').trim();

/** Match file headers to fields by name. Each header is used once; exact names win over partial ones. */
export const guessMapping = (headers: string[]): Mapping => {
  const h = headers.map(norm);
  const used = new Set<number>();
  const out: Mapping = {};
  for (const pass of ['exact', 'partial'] as const) {
    FIELDS.forEach((f) => {
      if (out[f.key] !== undefined) return;
      const i = h.findIndex((x, idx) => !used.has(idx) && x && f.aliases.some((a) =>
        pass === 'exact' ? x === a : (x.includes(a) && a.length > 3) || (a.includes(x) && x.length > 3)));
      if (i >= 0) { out[f.key] = i; used.add(i); }
    });
  }
  return out;
};

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. Also accepts ; and tab. */
export const parseCsv = (text: string): string[][] => {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
};

/** Excel stores dates as days since 1899-12-30. Accepts that, yyyy-mm-dd and dd/mm/yyyy (Indian order). */
export const toDate = (v: string): string | null => {
  const s = v.trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mo = Number(m[2]);
    const d = Number(m[1]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
};

const toTemp = (v: string): Temperature => {
  const s = v.trim().toLowerCase();
  if (s.startsWith('hot') || s === 'high') return 'hot';
  if (s.startsWith('warm') || s === 'medium') return 'warm';
  if (s.startsWith('cold') || s === 'low') return 'cold';
  return '';
};

const toMoney = (v: string): number | null => {
  const n = Number(v.replace(/[₹,\s]|rs\.?|inr/gi, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export type SkipReason = 'no name' | 'no phone' | 'already a lead' | 'repeated in file';

export interface ImportRow {
  line: number;
  data: Partial<LeadData>;
  /** First note for the lead's timeline, and the teammate named in the file. */
  note: string;
  owner: string;
  skip?: SkipReason;
  dupOf?: string;
}

/**
 * Turn sheet rows into lead data and mark the rows that will be skipped. A lead needs a name (or company)
 * and a 10-digit phone; phones already in the tracker or earlier in the file are skipped.
 */
export const prepareRows = (rows: string[][], map: Mapping, existing: { ph: string; name: string }[]): ImportRow[] => {
  const known = new Map(existing.map((l) => [digits(l.ph), l.name] as const).filter(([d]) => d.length === 10));
  const seen = new Set<string>();
  const get = (r: string[], f: Field): string => {
    const i = map[f];
    return i === undefined ? '' : String(r[i] ?? '').trim();
  };
  return rows.map((r, idx) => {
    const ph = digits(get(r, 'ph'));
    const data: ImportRow['data'] = {
      name: get(r, 'name') || get(r, 'co'), ph, co: get(r, 'co'), city: get(r, 'city'), email: get(r, 'email'),
      sw: get(r, 'sw'), src: get(r, 'src'), ref: get(r, 'ref'), accountant: get(r, 'accountant'), curSw: get(r, 'curSw'),
      biz: get(r, 'biz'), temp: toTemp(get(r, 'temp')), val: toMoney(get(r, 'val')), fu: toDate(get(r, 'fu')),
    };
    const row: ImportRow = { line: idx + 2, data, note: get(r, 'note'), owner: get(r, 'owner') };
    if (!data.name) row.skip = 'no name';
    else if (ph.length !== 10) row.skip = 'no phone';
    else if (known.has(ph)) { row.skip = 'already a lead'; row.dupOf = known.get(ph); }
    else if (seen.has(ph)) row.skip = 'repeated in file';
    if (!row.skip) seen.add(ph);
    return row;
  });
};

export const IMPORT_TEMPLATE = 'Name,Phone,Company,City,Accountant,Current software,Business type,Source,Referred by,Temperature,Expected value,Follow-up date,Note\n'
  + 'Rameshbhai Patel,9825000000,Patel Fabrics,Surat,Pintu,Equal,Rapier,Exhibition,,warm,50000,15/12/2026,Met at the expo\n';
