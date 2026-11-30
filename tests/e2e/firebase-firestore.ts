// In-memory stand-in for Firestore used by the e2e build. Seeds leads and a team so every screen has data.
type Doc = Record<string, unknown>;
type Snap = { docs: { id: string; data: () => Doc }[] };
type DocSnap = { exists: () => boolean; data: () => Doc | undefined; id: string };
export type FirestoreError = { code: string };
type Where = { field: string; value: unknown };
export type Query = { c: string; w?: Where };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const DAY = 86400000;
const NOW = Date.now();
const O = 'u-owner';
const S = 'u-sales';
const D = 'u-demo';

const db: Record<string, Record<string, Doc>> = {
  leads: {
    a: { name: 'Ankitbhai', co: 'Aarohi Group', ph: '9825351777', accountant: 'Pintu', curSw: 'Equal + Chandni', biz: 'Rapier', src: 'Reference', ref: 'Alpeshbhai', temp: 'hot', val: 60000, st: 'demo', dd: day(0), dt: '11:30', dtype: 'offline', loc: 'Ring Road office', assignedTo: S, demoBy: D, createdAt: NOW - 3 * DAY, touchedAt: NOW - DAY, act: [{ k: 'created', x: 'Lead added from Reference (Alpeshbhai)', t: NOW - 3 * DAY, by: 'Rushi' }] },
    b: { name: 'Vibhorbhai', co: 'Aarvi Group', ph: '9825572748', accountant: 'Hardik', curSw: 'Equal', biz: 'Rapier', src: 'Reference', ref: 'Alpeshbhai', temp: 'warm', st: 'call', fu: day(-2), assignedTo: S, createdAt: NOW - 5 * DAY, touchedAt: NOW - 3 * DAY, act: [] },
    c: { name: 'Satishbhai', co: 'Anjanisuta Creation', ph: '9825111133', accountant: 'Vicky', biz: 'Airjet', src: 'Reference', ref: 'Alpeshbhai', temp: 'warm', st: 'call', fu: day(0), assignedTo: O, createdAt: NOW - 9 * DAY, touchedAt: NOW - 9 * DAY, act: [] },
    d: { name: 'Jitubhai', co: 'ARJ Group', ph: '9227121322', accountant: 'Ankit', curSw: 'Syspro + Empire', biz: 'Rapier', src: 'Exhibition', st: 'given', givenAt: NOW - 2 * DAY, fu: day(2), assignedTo: O, createdAt: NOW - 12 * DAY, touchedAt: NOW - 2 * DAY, act: [] },
    // Already split: phone and money live in contacts/ and deals/ (the others are moved on the owner's first load).
    e: { name: 'Vipul Mehta', co: 'Mehta Jari', src: 'Reference', st: 'closed', cd: day(-345), assignedTo: O, createdAt: NOW - 400 * DAY, act: [] },
    f: { name: 'Raj Gupta', co: 'Gupta Yarns', ph: '9822222222', src: 'Cold call', st: 'rejected', rejectReason: 'Too expensive', lostAt: NOW - 2 * DAY, createdAt: NOW - 6 * DAY, act: [] },
  },
  contacts: { e: { ph: '9427788990', assignedTo: O, demoBy: null, st: 'closed', refUid: null } },
  deals: { e: { pay: 'cash', amt: 25000, assignedTo: O, demoBy: null, st: 'closed', refUid: null } },
  masters: {},
  users: {
    [O]: { name: 'Rushi Kamble', loginId: 'rushi', role: 'owner', active: true },
    [S]: { name: 'Priya Shah', loginId: 'priya', role: 'sales', active: true },
    [D]: { name: 'Karan Mehta', loginId: 'karan', role: 'demo', active: true },
    'u-partner': { name: 'Alpeshbhai', loginId: 'alpesh', role: 'partner', active: true, refName: 'Alpeshbhai' },
    'u-viewer': { name: 'CA Office', loginId: 'ca', role: 'viewer', active: true },
    'u-admin': { name: 'Meera Joshi', loginId: 'meera', role: 'admin', active: true },
    'u-support': { name: 'Dev Patel', loginId: 'dev', role: 'support', active: true },
  },
  meta: { owner: { uid: O } },
};
const listeners: { q: Query; fn: (s: Snap) => void }[] = [];
let counter = 0;

const matches = (q: Query, d: Doc) => !q.w || d[q.w.field] === q.w.value;
const snapOf = (q: Query): Snap => ({
  docs: Object.entries(db[q.c] || {}).filter(([, d]) => matches(q, d)).map(([id, d]) => ({ id, data: () => structuredClone(d) })),
});
const emit = (c: string) => {
  listeners.filter((l) => l.q.c === c).forEach((l) => setTimeout(() => l.fn(snapOf(l.q)), 5));
  docListeners.filter((l) => l.ref[0] === c).forEach((l) => setTimeout(() => l.fn(docSnap(l.ref)), 5));
};
const asQuery = (x: string | Query): Query => (typeof x === 'string' ? { c: x } : x);

const DELETE = { __delete: true };
const apply = (c: string, id: string, data: Doc) => {
  const d = ((db[c] ||= {})[id] ||= {});
  Object.entries(data).forEach(([k, v]) => {
    const u = v as { __union?: unknown } | null;
    if (v === DELETE) delete d[k];
    else d[k] = u && typeof u === 'object' && '__union' in u ? [...((d[k] as unknown[]) || []), structuredClone(u.__union)] : structuredClone(v);
  });
};
export const deleteField = () => DELETE;
type Ref = [string, string] & { id: string };

export const getFirestore = (): object => ({});
export const initializeFirestore = (): object => ({});
export const persistentLocalCache = (o?: unknown): unknown => o;
export const persistentMultipleTabManager = (): object => ({});
export const collection = (_db: unknown, name: string): string => name;
/** doc(db, 'leads', id), or doc(collection(db, 'leads')) for a new id. */
export const doc = (a: unknown, c?: string, id?: string): Ref => {
  const [col, key] = c === undefined ? [a as string, `n${++counter}`] : [c, id as string];
  return Object.assign([col, key] as [string, string], { id: key });
};
export const where = (field: string, _op: string, value: unknown): Where => ({ field, value });
export const query = (c: string, w?: Where): Query => ({ c, w });
export const arrayUnion = (x: unknown) => ({ __union: x });
const docListeners: { ref: [string, string]; fn: (s: DocSnap) => void }[] = [];
const docSnap = ([c, id]: [string, string]): DocSnap => ({
  id, exists: () => !!db[c]?.[id], data: () => (db[c]?.[id] ? structuredClone(db[c][id]) : undefined),
});
export const onSnapshot = (q: string | Query | [string, string], fn: (s: never) => void): void => {
  if (Array.isArray(q)) {
    const ref = q;
    docListeners.push({ ref, fn: fn as (s: DocSnap) => void });
    setTimeout(() => (fn as (s: DocSnap) => void)(docSnap(ref)), 5);
    return;
  }
  const qq = asQuery(q);
  listeners.push({ q: qq, fn: fn as (s: Snap) => void });
  setTimeout(() => (fn as (s: Snap) => void)(snapOf(qq)), 5);
};
export const getDoc = async (ref: [string, string]): Promise<DocSnap> => docSnap(ref);
export const setDoc = async ([c, id]: [string, string], data: Doc, o?: { merge?: boolean }): Promise<void> => {
  if (o?.merge) apply(c, id, data); else (db[c] ||= {})[id] = structuredClone(data);
  emit(c);
};
export const addDoc = async (c: string, data: Doc): Promise<void> => { db[c][`n${++counter}`] = structuredClone(data); emit(c); };
export const updateDoc = async ([c, id]: [string, string], data: Doc): Promise<void> => { apply(c, id, data); emit(c); };
export const deleteDoc = async ([c, id]: [string, string]): Promise<void> => { delete db[c][id]; emit(c); };
export const writeBatch = () => {
  const ops: (() => void)[] = [];
  const touched = new Set<string>();
  return {
    set: ([c, id]: [string, string], data: Doc, o?: { merge?: boolean }) => {
      ops.push(() => { if (o?.merge) apply(c, id, data); else (db[c] ||= {})[id] = structuredClone(data); });
      touched.add(c);
    },
    delete: ([c, id]: [string, string]) => { ops.push(() => { delete db[c]?.[id]; }); touched.add(c); },
    update: ([c, id]: [string, string], data: Doc) => { ops.push(() => apply(c, id, data)); touched.add(c); },
    commit: async () => { ops.forEach((o) => o()); touched.forEach(emit); },
  };
};
