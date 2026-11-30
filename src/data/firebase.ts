import { deleteApp, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence, createUserWithEmailAndPassword, EmailAuthProvider, getAuth, indexedDBLocalPersistence,
  initializeAuth, onAuthStateChanged, reauthenticateWithCredential, signInWithEmailAndPassword, signOut, updatePassword, type User,
} from 'firebase/auth';
import {
  arrayUnion, collection, deleteDoc, deleteField, doc, getDoc, initializeFirestore, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, query, setDoc, updateDoc, where, writeBatch, type FirestoreError, type Query, type WriteBatch,
} from 'firebase/firestore';
import { firebaseConfig } from '../config';
import { cleanMods, roleFields, type Mods } from '../domain/access';
import type { Payment } from '../domain/billing';
import { masterId } from '../domain/masters';
import { inlinePrivate, readsContacts, readsDeals, splitWrite, type Side } from '../domain/privacy';
import { loginEmail, writableFields } from '../domain/roles';
import { normalizeSettings, type Settings } from '../domain/settings';
import { session } from '../session';
import { findLead } from '../state';
import type { Activity, AppUser, CustomRole, Lead, LeadData, Master, Role } from '../types';

const app = initializeApp(firebaseConfig);
// Login ID and password only. getAuth() would also load Google's sign-in popup scripts and a hidden frame on
// every app open, one after another, which costs seconds on mobile data before anything can load.
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
// Offline cache: the installed app opens with the last known data and syncs changes when back online.
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
const LEADS = 'leads';
const CONTACTS = 'contacts';
const DEALS = 'deals';
const MASTERS = 'masters';
const USERS = 'users';
const ROLES_COL = 'roles';
const OWNER_DOC = doc(db, 'meta', 'owner');
const SETTINGS_DOC = doc(db, 'meta', 'settings');

type ErrorFn = (e: FirestoreError) => void;

/* ---------- Auth ---------- */

export const watchAuth = (fn: (u: User | null) => void): void => { onAuthStateChanged(auth, fn); };

export const signIn = async (loginId: string, password: string): Promise<void> => {
  await signInWithEmailAndPassword(auth, loginEmail(loginId), password);
};

export const signOutNow = async (): Promise<void> => { await signOut(auth); };

/** The signed-in user's current login token, for the Texora server to check who is asking. */
export const idToken = async (): Promise<string | null> => (auth.currentUser ? auth.currentUser.getIdToken() : null);

export const changeMyPassword = async (current: string, next: string): Promise<void> => {
  const u = auth.currentUser;
  if (!u?.email) throw new Error('Not signed in');
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, current));
  await updatePassword(u, next);
};

export const ownerExists = async (): Promise<boolean> => (await getDoc(OWNER_DOC)).exists();

export const loadUser = async (uid: string): Promise<AppUser | null> => {
  const s = await getDoc(doc(db, USERS, uid));
  return s.exists() ? ({ ...(s.data() as Omit<AppUser, 'uid'>), uid }) : null;
};

/** First run only: create the owner login and claim the owner slot in one write. */
export const setUpOwner = async (name: string, loginId: string, password: string): Promise<void> => {
  const cred = await createUserWithEmailAndPassword(auth, loginEmail(loginId), password);
  const uid = cred.user.uid;
  const batch = writeBatch(db);
  batch.set(doc(db, USERS, uid), { name, loginId: loginId.trim().toLowerCase(), role: 'owner', active: true, createdAt: Date.now(), createdBy: uid });
  batch.set(OWNER_DOC, { uid });
  await batch.commit();
};

/**
 * Create a teammate's login without signing the current user out: Firebase signs in whoever it creates,
 * so the account is made on a throwaway second app instance.
 */
export const createTeammate = async (
  data: { name: string; loginId: string; role: Role; refName?: string | null; roleId?: string | null; mods?: Mods | null }, password: string,
): Promise<string> => {
  const temp = initializeApp(firebaseConfig, `create-${Date.now()}`);
  try {
    const cred = await createUserWithEmailAndPassword(getAuth(temp), loginEmail(data.loginId), password);
    const uid = cred.user.uid;
    await setDoc(doc(db, USERS, uid), {
      name: data.name, loginId: data.loginId.trim().toLowerCase(), role: data.role, active: true,
      refName: data.role === 'partner' ? data.refName || null : null,
      roleId: data.roleId || null, mods: data.roleId ? data.mods || null : null,
      createdAt: Date.now(), createdBy: session.user?.uid || null,
    });
    return uid;
  } finally {
    await signOut(getAuth(temp)).catch(() => undefined);
    await deleteApp(temp);
  }
};

export const updateTeammate = async (uid: string, data: Partial<Omit<AppUser, 'uid'>>): Promise<void> => {
  await updateDoc(doc(db, USERS, uid), data);
};

/* ---------- Custom roles ---------- */

export const watchRoles = (onData: (r: CustomRole[]) => void, onError: ErrorFn): void => {
  onSnapshot(collection(db, ROLES_COL), (snap) => onData(snap.docs.map((d) => ({ ...(d.data() as Omit<CustomRole, 'id'>), id: d.id }))), onError);
};

/**
 * Create or change a custom role. Everyone who has it gets the new base and levels in the same write,
 * so nobody is ever left between the old role and the new one.
 */
export const saveRole = async (r: { id?: string; name: string; base: Role; mods: Mods }, holders: AppUser[]): Promise<string> => {
  const ref = r.id ? doc(db, ROLES_COL, r.id) : doc(collection(db, ROLES_COL));
  const mods = cleanMods(r.base, r.mods);
  const now = Date.now();
  const batch = writeBatch(db);
  batch.set(ref, r.id ? { name: r.name.trim(), base: r.base, mods, updatedAt: now } : { name: r.name.trim(), base: r.base, mods, createdAt: now }, { merge: true });
  const saved: CustomRole = { id: ref.id, name: r.name.trim(), base: r.base, mods };
  holders.forEach((u) => batch.update(doc(db, USERS, u.uid), { role: r.base, ...roleFields(saved) }));
  await batch.commit();
  return ref.id;
};

/** Only a role nobody has can be deleted; the screen moves people off it first. */
export const deleteRole = async (id: string): Promise<void> => { await deleteDoc(doc(db, ROLES_COL, id)); };

/* ---------- Support ticket notes ---------- */

export interface TicketMeta {
  assignee?: string | null;
  priority?: 'high' | 'normal' | 'low';
  notes?: { x: string; t: number; by: string }[];
  firm?: string;
}

export const watchTicketMeta = (onData: (m: Map<string, TicketMeta>) => void, onError: ErrorFn): void => {
  onSnapshot(collection(db, 'tickets'), (snap) => onData(new Map(snap.docs.map((d) => [d.id, d.data() as TicketMeta]))), onError);
};

/** Change a ticket's owner or priority, or add a note. Notes are only ever added, never edited. */
export const saveTicketMeta = async (id: string, data: { assignee?: string | null; priority?: string; firm?: string; note?: string }): Promise<void> => {
  const { note, ...rest } = data;
  const by = session.user?.name || '';
  await setDoc(doc(db, 'tickets', id), {
    ...rest,
    ...(note ? { notes: arrayUnion({ x: note, t: Date.now(), by }) } : {}),
    updatedAt: Date.now(), updatedBy: session.user?.uid || null,
  }, { merge: true });
};

/* ---------- Client accounts (manager, onboarding, notes) ---------- */

export interface Account {
  manager?: string | null;
  /** Hidden from the tracker's lists. The firm on the Texora server is not changed. */
  inactive?: boolean;
  steps?: Partial<Record<string, number>>;
  notes?: { x: string; t: number; by: string }[];
}

export const watchAccounts = (onData: (a: Map<string, Account>) => void, onError: ErrorFn): void => {
  onSnapshot(collection(db, 'accounts'), (snap) => onData(new Map(snap.docs.map((d) => [d.id, d.data() as Account]))), onError);
};

/** Tick or untick an onboarding step (stored as the time it was done, or 0), change the manager, or add a note. */
export const saveAccount = async (code: string, data: { manager?: string | null; inactive?: boolean; step?: [string, boolean]; note?: string }): Promise<void> => {
  const out: Record<string, unknown> = { updatedAt: Date.now(), updatedBy: session.user?.uid || null };
  if (data.manager !== undefined) out.manager = data.manager;
  if (data.inactive !== undefined) out.inactive = data.inactive;
  if (data.step) out.steps = { [data.step[0]]: data.step[1] ? Date.now() : 0 };
  if (data.note) out.notes = arrayUnion({ x: data.note, t: Date.now(), by: session.user?.name || '' });
  await setDoc(doc(db, 'accounts', code), out, { merge: true });
};

/* ---------- Payments ---------- */

export const watchPayments = (onData: (p: Payment[]) => void, onError: ErrorFn): void => {
  onSnapshot(collection(db, 'payments'), (snap) => onData(snap.docs.map((d) => ({ ...(d.data() as Omit<Payment, 'id'>), id: d.id }))), onError);
};

export const savePayment = async (p: Omit<Payment, 'id' | 'createdAt' | 'by' | 'byName'>, id?: string): Promise<string> => {
  if (id) {
    // A cleared note or reference is removed rather than kept from before.
    await updateDoc(doc(db, 'payments', id), Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === '' || v === undefined ? deleteField() : v])));
    return id;
  }
  const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== ''));
  const ref = doc(collection(db, 'payments'));
  await setDoc(ref, { ...clean, createdAt: Date.now(), by: session.user?.uid || '', byName: session.user?.name || '' });
  return ref.id;
};

export const deletePayment = async (id: string): Promise<void> => { await deleteDoc(doc(db, 'payments', id)); };

/* ---------- Live data ---------- */

/** Each role reads only what the database rules let it read, so every query must match those rules. */
const scoped = (name: string, u: AppUser): Query => {
  const c = collection(db, name);
  switch (u.role) {
    case 'sales': return query(c, where('assignedTo', '==', u.uid));
    case 'demo': return query(c, where('demoBy', '==', u.uid));
    case 'support': return query(c, where('st', '==', 'closed'));
    case 'partner': return query(c, where('refUid', '==', u.uid));
    default: return query(c);
  }
};

export interface LeadParts {
  leads: Lead[];
  contacts: Map<string, Side>;
  deals: Map<string, Side>;
}

/**
 * Live leads plus the private copies (phone and email, money) this role may read. Calls back with all three
 * every time any of them changes; until a copy's first answer arrives, its map is empty.
 */
export const watchLeads = (u: AppUser, onData: (p: LeadParts) => void, onError: ErrorFn): void => {
  const parts: LeadParts = { leads: [], contacts: new Map(), deals: new Map() };
  let leadsIn = false;
  const emit = () => { if (leadsIn) onData(parts); };
  const side = (name: string, into: Map<string, Side>) => onSnapshot(scoped(name, u), (snap) => {
    into.clear();
    snap.docs.forEach((d) => into.set(d.id, d.data()));
    emit();
  }, onError);
  if (readsContacts(u.role)) side(CONTACTS, parts.contacts);
  if (readsDeals(u.role)) side(DEALS, parts.deals);
  onSnapshot(scoped(LEADS, u), (snap) => {
    parts.leads = snap.docs.map((d) => ({ id: d.id, ...(d.data() as LeadData) }));
    leadsIn = true;
    emit();
  }, onError);
};

export const watchMasters = (onData: (m: Master[]) => void, onError: ErrorFn): void => {
  onSnapshot(collection(db, MASTERS), (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Master) }))), onError);
};

/** Everyone except partners can see the team list (for names on leads); partners only see themselves. */
export const watchUsers = (u: AppUser, onData: (users: AppUser[]) => void, onError: ErrorFn): void => {
  if (u.role === 'partner') { onData([u]); return; }
  onSnapshot(collection(db, USERS), (snap) => onData(snap.docs.map((d) => ({ ...(d.data() as Omit<AppUser, 'uid'>), uid: d.id }))), onError);
};

/** Company details for the letterhead. Missing document means defaults. */
export const watchSettings = (onData: (s: Settings) => void, onError: ErrorFn): void => {
  onSnapshot(SETTINGS_DOC, (snap) => onData(normalizeSettings(snap.exists() ? snap.data() : null)), onError);
};

export const saveSettings = async (s: Settings): Promise<void> => {
  await setDoc(SETTINGS_DOC, { ...s, updatedAt: Date.now(), updatedBy: session.user?.uid || null });
};

/* ---------- Writes ---------- */

const stamp = (entry: Activity): Activity => ({ ...entry, by: session.user?.name || '' });

/** Queue one lead write: the lead itself plus its private copies when the write touches them. */
const queueLead = (batch: WriteBatch, id: string, patch: Partial<LeadData>, before: Partial<LeadData> | undefined, extra: Record<string, unknown> = {}): void => {
  const parts = splitWrite(patch, { ...before, ...patch });
  const leadRef = doc(db, LEADS, id);
  if (before) batch.update(leadRef, { ...parts.lead, ...extra });
  else batch.set(leadRef, { ...parts.lead, ...extra });
  if (parts.contact) batch.set(doc(db, CONTACTS, id), parts.contact, { merge: true });
  if (parts.deal) batch.set(doc(db, DEALS, id), parts.deal, { merge: true });
};

export const createLead = async (data: LeadData): Promise<void> => {
  const batch = writeBatch(db);
  queueLead(batch, doc(collection(db, LEADS)).id, data, undefined, { act: (data.act || []).map(stamp) });
  await batch.commit();
};

/** Update a lead, mark it as touched, and optionally append one activity entry signed with the user's name. */
export const updateLead = async (id: string, data: Partial<LeadData>, entry?: Activity): Promise<void> => {
  const allowed = session.user ? writableFields(session.user.role, data as Record<string, unknown>) : data;
  const extra: Record<string, unknown> = { touchedAt: Date.now() };
  if (entry) extra.act = arrayUnion(stamp(entry));
  const batch = writeBatch(db);
  queueLead(batch, id, allowed, findLead(id) || {}, extra);
  await batch.commit();
};

/** Owner/Admin housekeeping writes that should not count as touching the lead. */
export const patchLeads = async (patches: { id: string; data: Partial<LeadData> }[]): Promise<void> => {
  // Each lead can take three writes; a batch holds at most 500.
  for (let i = 0; i < patches.length; i += 150) {
    const batch = writeBatch(db);
    patches.slice(i, i + 150).forEach((p) => queueLead(batch, p.id, p.data, findLead(p.id) || {}));
    await batch.commit();
  }
};

/** Add many leads at once, in batches the database accepts. Reports progress after each batch. */
export const importLeads = async (leads: LeadData[], onProgress?: (done: number) => void): Promise<void> => {
  for (let i = 0; i < leads.length; i += 150) {
    const batch = writeBatch(db);
    leads.slice(i, i + 150).forEach((l) => queueLead(batch, doc(collection(db, LEADS)).id, l, undefined, { act: (l.act || []).map(stamp) }));
    await batch.commit();
    onProgress?.(Math.min(leads.length, i + 150));
  }
};

/**
 * Leads saved before phone and money moved to their own documents still carry them inline, where every role
 * that reads the lead can see them. Owner/Admin move them across once; safe to run again.
 */
export const movePrivateFields = async (leads: Lead[]): Promise<number> => {
  const todo = leads.filter((l) => inlinePrivate(l).length);
  for (let i = 0; i < todo.length; i += 150) {
    const batch = writeBatch(db);
    todo.slice(i, i + 150).forEach((l) => {
      const parts = splitWrite({ ph: l.ph, email: l.email, val: l.val, amt: l.amt, pay: l.pay, st: l.st }, l);
      if (parts.contact) batch.set(doc(db, CONTACTS, l.id), parts.contact, { merge: true });
      if (parts.deal) batch.set(doc(db, DEALS, l.id), parts.deal, { merge: true });
      batch.update(doc(db, LEADS, l.id), Object.fromEntries(inlinePrivate(l).map((k) => [k, deleteField()])));
    });
    await batch.commit();
  }
  return todo.length;
};

export const removeLead = async (id: string): Promise<void> => {
  const batch = writeBatch(db);
  [LEADS, CONTACTS, DEALS].forEach((c) => batch.delete(doc(db, c, id)));
  await batch.commit();
};

export const createMaster = async (m: Omit<Master, 'id'>): Promise<void> => {
  await setDoc(doc(db, MASTERS, masterId(m.t, m.name)), { ...m, createdAt: Date.now() }, { merge: true });
};

export const updateMaster = async (id: string, data: Partial<Master>): Promise<void> => {
  await updateDoc(doc(db, MASTERS, id), data);
};

export const removeMaster = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, MASTERS, id));
};

export type { User };
