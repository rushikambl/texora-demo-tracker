import type { Lead, Role, Status } from '../types';
import { allowedStatuses, canEditLead } from './roles';

export interface Column {
  st: Status;
  label: string;
}

/** Board columns, left to right. Won and Lost show only recent moves so the board stays about open work. */
export const COLUMNS: Column[] = [
  { st: 'call', label: 'To call' },
  { st: 'demo', label: 'Demo scheduled' },
  { st: 'given', label: 'Demo given' },
  { st: 'changes', label: 'Changes' },
  { st: 'redemo', label: 'Re-demo' },
  { st: 'closed', label: 'Won' },
  { st: 'rejected', label: 'Lost' },
];

export const RECENT_DAYS = 30;

/** Won and Lost leads count on the board only if they got there in the last 30 days. */
export const onBoard = (l: Lead, now: number = Date.now()): boolean => {
  if (l.st === 'closed') return now - (l.wonAt || l.touchedAt || 0) <= RECENT_DAYS * 86400000;
  if (l.st === 'rejected') return now - (l.lostAt || l.touchedAt || 0) <= RECENT_DAYS * 86400000;
  return true;
};

/**
 * What moving a lead into a column needs: a plain status change, the status sheet (demo date, deal amount),
 * or the rejection reason.
 */
export type MoveKind = 'direct' | 'sheet' | 'reject';
export const moveKind = (to: Status): MoveKind => {
  if (to === 'rejected') return 'reject';
  if (to === 'demo' || to === 'redemo' || to === 'closed') return 'sheet';
  return 'direct';
};

/** Whether this user may move this lead into a column. Mirrors the status rules in firestore.rules. */
export const canMove = (role: Role, uid: string, l: Lead, to: Status): boolean =>
  l.st !== to && canEditLead(role, uid, l) && allowedStatuses(role).includes(to);

/** Columns a lead may move to, for the tap-to-move menu. */
export const targetsFor = (role: Role, uid: string, l: Lead): Column[] => COLUMNS.filter((c) => canMove(role, uid, l, c.st));

export interface ColumnStats {
  count: number;
  value: number;
}

/** Count and money for a column: deal amount for Won, expected value otherwise. */
export const columnStats = (leads: Lead[]): ColumnStats => ({
  count: leads.length,
  value: leads.reduce((s, l) => s + (Number(l.st === 'closed' ? l.amt ?? l.val : l.val) || 0), 0),
});

/** Cards inside a column: what needs doing soonest first, then the biggest deals. */
export const cardOrder = (a: Lead, b: Lead): number => {
  const na = a.dd && (a.st === 'demo' || a.st === 'redemo') ? a.dd : a.fu || '';
  const nb = b.dd && (b.st === 'demo' || b.st === 'redemo') ? b.dd : b.fu || '';
  if (na !== nb) return (na || '9999').localeCompare(nb || '9999');
  return (Number(b.val) || 0) - (Number(a.val) || 0);
};
