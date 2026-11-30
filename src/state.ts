import type { Period } from './domain/reports';
import { DEFAULT_SETTINGS, type Settings } from './domain/settings';
import type { AppUser, CustomRole, Lead, Master, MasterType } from './types';

/** Single in-memory store; Firestore listeners fill it and views read from it. */
export const state = {
  leads: [] as Lead[],
  masters: [] as Master[],
  users: [] as AppUser[],
  roles: [] as CustomRole[],
  settings: { ...DEFAULT_SETTINGS } as Settings,
  leadsLoaded: false,
  mastersLoaded: false,
  statusFilter: 'active',
  query: '',
  period: 'month' as Period,
  masterType: 'acc' as MasterType,
  openLeadId: null as string | null,
};

export const findLead = (id: string): Lead | undefined => state.leads.find((l) => l.id === id);

export const userName = (uid?: string | null): string => (uid ? state.users.find((u) => u.uid === uid)?.name || 'Former teammate' : '');

/** Active teammates with one of the given roles, for "Assigned to" and "Demo by" pickers. */
export const teammates = (roles: AppUser['role'][]): AppUser[] =>
  state.users.filter((u) => u.active && roles.includes(u.role)).sort((a, b) => a.name.localeCompare(b.name));
