// Fake Firebase Auth for the e2e build. Signed in as the uid in localStorage "e2e-uid" (default: the owner).
type FakeUser = { uid: string; email: string };
const uid = localStorage.getItem('e2e-uid') || 'u-owner';
let user: FakeUser | null = uid === 'none' ? null : { uid, email: `${uid}@login.texora-tracker.app` };
const subs: ((u: FakeUser | null) => void)[] = [];

export type User = FakeUser;
export const getAuth = () => ({ get currentUser() { return user ? { ...user, getIdToken: async () => `e2e-token-${user?.uid}` } : null; } });
export const initializeAuth = getAuth;
export const indexedDBLocalPersistence = {};
export const browserLocalPersistence = {};
export const onAuthStateChanged = (_a: unknown, fn: (u: FakeUser | null) => void) => { subs.push(fn); setTimeout(() => fn(user), 5); };
export const signInWithEmailAndPassword = async (_a: unknown, email: string) => {
  user = { uid: `u-${email.split('@')[0]}`, email };
  subs.forEach((f) => f(user));
};
export const signOut = async () => { user = null; subs.forEach((f) => f(null)); };
export const createUserWithEmailAndPassword = async (_a: unknown, email: string) => ({ user: { uid: `u-new-${email.split('@')[0]}`, email } });
export const updatePassword = async () => undefined;
export const reauthenticateWithCredential = async () => undefined;
export const EmailAuthProvider = { credential: (email: string, password: string) => ({ email, password }) };
