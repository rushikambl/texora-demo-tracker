import { setUpOwner, signIn } from '../data/firebase';
import { validLoginId } from '../domain/roles';
import { on } from '../ui/actions';
import { el, input, setVal, show, val } from '../utils/dom';

type Mode = 'signin' | 'setup';
let mode: Mode = 'signin';

const MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'That login ID or password is wrong',
  'auth/wrong-password': 'That login ID or password is wrong',
  'auth/user-not-found': 'That login ID or password is wrong',
  'auth/invalid-email': 'That login ID or password is wrong',
  'auth/too-many-requests': 'Too many tries. Wait a minute, then try again',
  'auth/network-request-failed': 'No internet connection. Check it and try again',
  'auth/email-already-in-use': 'That login ID is already taken',
  'auth/weak-password': 'Use a password of at least 6 characters',
  'auth/operation-not-allowed': 'Logins are not switched on for this app yet',
};

export const authMessage = (e: unknown): string => {
  const code = (e as { code?: string })?.code || '';
  return MESSAGES[code] || 'Something went wrong. Try again';
};

const setError = (msg: string): void => {
  el('auth-err').textContent = msg;
};

/** Show the sign-in page, or the one-time owner setup page when nobody owns the app yet. */
export const showAuth = (m: Mode, msg = ''): void => {
  mode = m;
  document.body.classList.remove('booting');
  document.body.classList.add('signed-out');
  show('auth-wait', false);
  el('auth-body').hidden = false;
  const setup = m === 'setup';
  el('auth-title').textContent = setup ? 'Set up your owner login' : 'Sign in';
  el('auth-sub').textContent = setup
    ? 'This is the first sign-in. The login you create here becomes the Owner, with full control over the team.'
    : 'Use the login ID and password your manager gave you.';
  show('a-name-wrap', setup);
  show('a-pass2-wrap', setup);
  input('a-pass').autocomplete = setup ? 'new-password' : 'current-password';
  el('auth-btn').textContent = setup ? 'Create owner login' : 'Sign in';
  setError(msg);
  (setup ? input('a-name') : input('a-id')).focus();
};

/** While the app checks for a saved login. */
export const showAuthWait = (text: string): void => {
  show('auth-wait', true);
  el('auth-wait').textContent = text;
  el('auth-body').hidden = true;
};

const validate = (): string => {
  const id = val('a-id');
  const pass = input('a-pass').value;
  if (mode === 'setup' && !val('a-name')) return 'Enter your name';
  if (!id) return 'Enter your login ID';
  if (mode === 'setup' && !validLoginId(id)) return 'Login ID: 3–30 letters, numbers, dots, dashes or underscores';
  if (!pass) return 'Enter your password';
  if (mode === 'setup' && pass.length < 6) return 'Use a password of at least 6 characters';
  if (mode === 'setup' && pass !== input('a-pass2').value) return "The two passwords don't match";
  return '';
};

on({
  authSubmit: async () => {
    const problem = validate();
    if (problem) { setError(problem); return; }
    const btn = el<HTMLButtonElement>('auth-btn');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = mode === 'setup' ? 'Creating…' : 'Signing in…';
    setError('');
    try {
      if (mode === 'setup') await setUpOwner(val('a-name'), val('a-id'), input('a-pass').value);
      else await signIn(val('a-id'), input('a-pass').value);
      setVal('a-pass', '');
      setVal('a-pass2', '');
      showAuthWait('Opening your workspace…');
    } catch (e) {
      console.error(e);
      setError(authMessage(e));
      btn.disabled = false;
      btn.textContent = label;
      input('a-pass').focus();
    }
  },
});
