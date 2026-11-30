import { describe, expect, it } from 'vitest';
import { assignmentPatches } from '../src/data/teamSync';
import { allowedStatuses, can, canEditLead, loginEmail, manageableRoles, tabsFor, validLoginId, writableFields } from '../src/domain/roles';
import type { AppUser, Lead } from '../src/types';

const lead = (over: Partial<Lead> = {}): Lead => ({ id: 'x', name: 'A', ph: '1', st: 'call', ...over });
const user = (uid: string, role: AppUser['role'], extra: Partial<AppUser> = {}): AppUser =>
  ({ uid, name: uid, loginId: uid, role, active: true, ...extra });

describe('roles', () => {
  it('only the owner can delete leads', () => {
    expect(can('owner', 'deleteLead')).toBe(true);
    expect(can('admin', 'deleteLead')).toBe(false);
    expect(can('sales', 'deleteLead')).toBe(false);
  });

  it('hides money and phones from the right roles', () => {
    expect(can('demo', 'seeValue')).toBe(false);
    expect(can('partner', 'seeValue')).toBe(false);
    expect(can('viewer', 'seePhone')).toBe(false);
    expect(can('sales', 'seePhone')).toBe(true);
  });

  it('nobody can create another owner, and admins cannot create admins or viewers', () => {
    expect(manageableRoles('owner')).not.toContain('owner');
    expect(manageableRoles('admin')).toEqual(['sales', 'demo', 'support', 'partner']);
    expect(manageableRoles('sales')).toEqual([]);
  });

  it('sales can book demos and reject, but not mark won', () => {
    expect(allowedStatuses('sales')).toEqual(['call', 'demo', 'rejected']);
    expect(allowedStatuses('sales')).not.toContain('closed');
    expect(allowedStatuses('demo')).toContain('given');
    expect(allowedStatuses('viewer')).toEqual([]);
  });

  it('edit rights follow assignment', () => {
    expect(canEditLead('sales', 's1', lead({ assignedTo: 's1' }))).toBe(true);
    expect(canEditLead('sales', 's1', lead({ assignedTo: 's2' }))).toBe(false);
    expect(canEditLead('demo', 'd1', lead({ demoBy: 'd1' }))).toBe(true);
    expect(canEditLead('support', 'x', lead({ st: 'closed' }))).toBe(true);
    expect(canEditLead('support', 'x', lead({ st: 'call' }))).toBe(false);
    expect(canEditLead('partner', 'p', lead({ refUid: 'p' }))).toBe(false);
  });

  it('strips fields a role may not write', () => {
    const out = writableFields('sales', { st: 'demo', assignedTo: 'other', amt: 5, fu: '2026-12-01' });
    expect(out).toEqual({ st: 'demo', fu: '2026-12-01' });
    expect(writableFields('support', { st: 'call', cd: '2026-01-01' })).toEqual({ cd: '2026-01-01' });
    expect(writableFields('owner', { assignedTo: 'a' })).toEqual({ assignedTo: 'a' });
  });

  it('gives each role the right pages', () => {
    expect(tabsFor('owner')).toContain('team');
    expect(tabsFor('sales')).not.toContain('team');
    expect(tabsFor('partner')).toEqual(['leads']);
    expect(tabsFor('support')).toEqual(['clients', 'reports']);
  });

  it('turns login IDs into private emails and validates them', () => {
    expect(loginEmail(' Priya ')).toBe('priya@login.texora-tracker.app');
    expect(validLoginId('priya.s')).toBe(true);
    expect(validLoginId('ab')).toBe(false);
    expect(validLoginId('has space')).toBe(false);
  });
});

describe('assignmentPatches', () => {
  const users = [user('o', 'owner'), user('p', 'partner', { refName: 'Alpeshbhai' })];

  it('gives old unassigned leads to the owner and links partner referrals', () => {
    const leads = [lead({ id: '1', ref: 'alpeshbhai' }), lead({ id: '2' }), lead({ id: '3', assignedTo: null })];
    expect(assignmentPatches(leads, users, 'o')).toEqual([
      { id: '1', data: { assignedTo: 'o', refUid: 'p' } },
      { id: '2', data: { assignedTo: 'o' } },
    ]);
  });

  it('leaves partner-submitted leads unassigned for a manager to pick up', () => {
    expect(assignmentPatches([lead({ id: '1', ref: 'Alpeshbhai', refUid: 'p' })], users, 'o')).toEqual([]);
  });

  it('unlinks leads from a partner who was deactivated', () => {
    const off = [user('o', 'owner'), user('p', 'partner', { refName: 'Alpeshbhai', active: false })];
    expect(assignmentPatches([lead({ id: '1', ref: 'Alpeshbhai', refUid: 'p', assignedTo: 'o' })], off, 'o'))
      .toEqual([{ id: '1', data: { refUid: null } }]);
  });

  it('writes nothing when everything is in place', () => {
    expect(assignmentPatches([lead({ id: '1', ref: 'Alpeshbhai', refUid: 'p', assignedTo: 'o' })], users, 'o')).toEqual([]);
  });
});
