import type { AppUser } from './types';

/** The signed-in teammate. Set once after login; the app reloads on sign-out. */
export const session: { user: AppUser | null } = { user: null };

export const me = (): AppUser => {
  if (!session.user) throw new Error('Not signed in');
  return session.user;
};
