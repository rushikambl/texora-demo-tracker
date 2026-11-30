import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword, EmailAuthProvider, getAuth, onAuthStateChanged, reauthenticateWithCredential,
  signInWithEmailAndPassword, signOut, updatePassword, type User,
} from 'firebase/auth';
import {
  addDoc, arrayUnion, collection, deleteDoc, doc, getDoc, initializeFirestore, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, query, setDoc, updateDoc, where, writeBatch, type FirestoreError, type Query,
} from 'firebase/firestore';
import { firebaseConfig } from '../config';
import { loginEmail, writableFields } from '../domain/roles';
import { normalizeSettings, type Settings } from '../domain/settings';
import { session } from '../session';
import type { Activity, AppUser, Lead, LeadData, Master, Role } from '../types';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// Offline cache: the installed app opens with the last known data and syncs changes when back online.
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
const LEADS = 'leads';
const MASTERS = 'masters';
const USERS = 'users';
const OWNER_DOC = doc(db, 'meta', 'owner');
const SETTINGS_DOC = doc(db, 'meta', 'settings');

type ErrorFn = (e: FirestoreError) => void;

/* ---------- Auth ---------- */

export const watchAuth = (fn: (u: User | null) => void): void => { onAuthStateChanged(auth, fn); };

export const signIn = async (loginId: string, password: string): Promise<void> => {
  await signInWithEmailAndPassword(auth, loginEmail(loginId), password);
};

export const signOutNow = async (): Promise<void> => { await signOut(auth); };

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
  data: { name: string; loginId: string; role: Role; refName?: string | null }, password: string,
): Promise<string> => {
  const temp = initializeApp(firebaseConfig, `create-${Date.now()}`);
  try {
    const cred = await createUserWithEmailAndPassword(getAuth(temp), loginEmail(data.loginId), password);
    const uid = cred.user.uid;
    await setDoc(doc(db, USERS, uid), {
      name: data.name, loginId: data.loginId.trim().toLowerCase(), role: data.role, active: true,
      refName: data.role === 'partner' ? data.refName || null : null,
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

/* ---------- Live data ---------- */

/** Each role reads only what the database rules let it read, so the query must match those rules. */
const leadsQuery = (u: AppUser): Query => {
  const c = collection(db, LEADS);
  switch (u.role) {
    case 'sales': return query(c, where('assignedTo', '==', u.uid));
    case 'demo': return query(c, where('demoBy', '==', u.uid));
    case 'support': return query(c, where('st', '==', 'closed'));
    case 'partner': return query(c, where('refUid', '==', u.uid));
    default: return query(c);
  }
};

export const watchLeads = (u: AppUser, onData: (leads: Lead[]) => void, onError: ErrorFn): void => {
  onSnapshot(leadsQuery(u), (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as LeadData) }))), onError);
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

export const createLead = async (data: LeadData): Promise<void> => {
  await addDoc(collection(db, LEADS), { ...data, act: (data.act || []).map(stamp) });
};

/** Update a lead, mark it as touched, and optionally append one activity entry signed with the user's name. */
export const updateLead = async (id: string, data: Partial<LeadData>, entry?: Activity): Promise<void> => {
  const allowed = session.user ? writableFields(session.user.role, data as Record<string, unknown>) : data;
  const patch: Record<string, unknown> = { ...allowed, touchedAt: Date.now() };
  if (entry) patch.act = arrayUnion(stamp(entry));
  await updateDoc(doc(db, LEADS, id), patch);
};

/** Owner/Admin housekeeping writes that should not count as touching the lead. */
export const patchLeads = async (patches: { id: string; data: Partial<LeadData> }[]): Promise<void> => {
  for (let i = 0; i < patches.length; i += 400) {
    const batch = writeBatch(db);
    patches.slice(i, i + 400).forEach((p) => batch.update(doc(db, LEADS, p.id), p.data));
    await batch.commit();
  }
};

/** Add many leads at once, in batches the database accepts. Reports progress after each batch. */
export const importLeads = async (leads: LeadData[], onProgress?: (done: number) => void): Promise<void> => {
  for (let i = 0; i < leads.length; i += 400) {
    const batch = writeBatch(db);
    leads.slice(i, i + 400).forEach((l) => batch.set(doc(collection(db, LEADS)), { ...l, act: (l.act || []).map(stamp) }));
    await batch.commit();
    onProgress?.(Math.min(leads.length, i + 400));
  }
};

export const removeLead = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, LEADS, id));
};

export const createMaster = async (m: Omit<Master, 'id'>): Promise<void> => {
  await addDoc(collection(db, MASTERS), { ...m, createdAt: Date.now() });
};

export const updateMaster = async (id: string, data: Partial<Master>): Promise<void> => {
  await updateDoc(doc(db, MASTERS, id), data);
};

export const removeMaster = async (id: string): Promise<void> => {
  await deleteDoc(doc(db, MASTERS, id));
};

export type { User };
