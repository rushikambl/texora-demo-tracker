import { describe, expect, it } from 'vitest';
import { ceiling, cleanMods, defaultMods, hasModule, level, MODULES, roleFields, roleName, tabsOf } from '../src/domain/access';
import { tabsFor } from '../src/domain/roles';
import type { CustomRole, Role } from '../src/types';

const ROLES: Role[] = ['owner', 'admin', 'sales', 'demo', 'support', 'partner', 'viewer'];

describe('custom roles', () => {
  it('keeps every built-in page, adding only the client-care pages its defaults allow', () => {
    ROLES.forEach((role) => {
      const tabs = tabsOf({ role, mods: null });
      expect(tabs).toEqual(expect.arrayContaining(tabsFor(role)));
      tabs.filter((t) => !tabsFor(role).includes(t)).forEach((t) => expect(['clients', 'tickets', 'billing']).toContain(t));
    });
    expect(tabsOf({ role: 'sales', mods: null })).not.toContain('tickets');
    expect(tabsOf({ role: 'support', mods: null })).toEqual(expect.arrayContaining(['tickets', 'billing']));
  });

  it('gives the owner everything, whatever the profile says', () => {
    expect(level({ role: 'owner', mods: { tickets: 0 } }, 'tickets')).toBe(3);
    expect(tabsOf({ role: 'owner', mods: { leads: 0 } })).toContain('leads');
  });

  it('never lets a custom role go beyond what its base can reach', () => {
    const m = cleanMods('sales', { masters: 3, team: 3, settings: 3, leads: 3, tickets: 2 });
    expect(m.masters).toBe(0);
    expect(m.team).toBe(0);
    expect(m.settings).toBe(0);
    expect(m.leads).toBe(3);
    expect(m.tickets).toBe(2);
    expect(level({ role: 'sales', mods: { team: 3 } }, 'team')).toBe(0);
  });

  it('turns on/off modules into 0 or 3 and drops junk values', () => {
    const m = cleanMods('support', { reports: 1, clients: 7 as never, billing: -1 as never });
    expect(m.reports).toBe(3);
    expect(m.clients).toBe(3);
    expect(m.billing).toBe(0);
    expect(Object.keys(m).sort()).toEqual(MODULES.map((x) => x.key).sort());
  });

  it('partners can never be given client-care modules', () => {
    expect(ceiling('partner', 'tickets')).toBe(0);
    expect(cleanMods('partner', { tickets: 3, billing: 3, clients: 3 })).toMatchObject({ tickets: 0, billing: 0, clients: 0 });
  });

  it('opens the Clients page for any base when the role allows it', () => {
    const tabs = tabsOf({ role: 'sales', mods: cleanMods('sales', { ...defaultMods('sales'), clients: 1 }) });
    expect(tabs).toContain('clients');
    expect(hasModule({ role: 'sales', mods: null }, 'clients')).toBe(false);
  });

  it('can hide a lead module from a role', () => {
    const tabs = tabsOf({ role: 'sales', mods: cleanMods('sales', { ...defaultMods('sales'), pipeline: 0, dashboard: 0 }) });
    expect(tabs).not.toContain('pipeline');
    expect(tabs).not.toContain('dashboard');
    expect(tabs).toContain('leads');
  });

  it('writes the role and its cleaned levels together, or clears both', () => {
    const r: CustomRole = { id: 'r1', name: 'Support lead', base: 'support', mods: { tickets: 3, team: 3 } };
    const f = roleFields(r);
    expect(f.roleId).toBe('r1');
    expect(f.mods?.team).toBe(0);
    expect(f.mods?.tickets).toBe(3);
    expect(roleFields(null)).toEqual({ roleId: null, mods: null });
  });

  it('shows the custom role name, falling back to the built-in label', () => {
    const roles: CustomRole[] = [{ id: 'r1', name: 'Trainer', base: 'demo', mods: {} }];
    expect(roleName({ roleId: 'r1' }, roles, 'Demo specialist')).toBe('Trainer');
    expect(roleName({ roleId: 'gone' }, roles, 'Demo specialist')).toBe('Demo specialist');
    expect(roleName({ roleId: null }, roles, 'Sales executive')).toBe('Sales executive');
  });
});
