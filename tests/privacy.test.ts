import { describe, expect, it } from 'vitest';
import { inlinePrivate, mergeLead, readsContacts, readsDeals, splitWrite } from '../src/domain/privacy';
import { masterId } from '../src/domain/masters';
import type { Lead } from '../src/types';

const lead: Lead = { id: 'a', name: 'Ankit', ph: '9825000000', st: 'call', assignedTo: 's1', val: 50000 };

describe('private fields live apart from the lead', () => {
  it('keeps phone and money off the lead document', () => {
    const w = splitWrite({ name: 'Ankit', ph: '9825000000', email: 'a@b.in', val: 50000, st: 'call', assignedTo: 's1' }, lead);
    expect(w.lead).toEqual({ name: 'Ankit', st: 'call', assignedTo: 's1' });
    expect(w.contact).toEqual({ ph: '9825000000', email: 'a@b.in', assignedTo: 's1', demoBy: null, st: 'call', refUid: null });
    expect(w.deal).toEqual({ val: 50000, assignedTo: 's1', demoBy: null, st: 'call', refUid: null });
  });

  it('copies a scope change to both private documents so their reads follow the lead', () => {
    const w = splitWrite({ assignedTo: 's2' }, { ...lead, assignedTo: 's2' });
    expect(w.contact).toMatchObject({ assignedTo: 's2' });
    expect(w.deal).toMatchObject({ assignedTo: 's2' });
    expect(w.contact).not.toHaveProperty('ph');
  });

  it('skips the private documents for a plain note or name change', () => {
    const w = splitWrite({ name: 'Ankitbhai', touchedAt: 1 }, lead);
    expect(w.contact).toBeNull();
    expect(w.deal).toBeNull();
  });

  it('drops undefined values, which the database rejects', () => {
    expect(splitWrite({ name: 'X', co: undefined, val: undefined }, lead).lead).toEqual({ name: 'X' });
  });

  it('merges what a role can read, and finds old inline fields', () => {
    const viewer = mergeLead({ id: 'a', name: 'A', st: 'call' } as Lead, undefined, { val: 9000, st: 'call' });
    expect(viewer.ph).toBe('');
    expect(viewer.val).toBe(9000);
    expect(viewer).not.toHaveProperty('st', undefined);
    expect(inlinePrivate(lead)).toEqual(['ph', 'val']);
    expect(inlinePrivate({ id: 'b', name: 'B', st: 'call' } as Lead)).toEqual([]);
  });

  it('matches the role rights', () => {
    expect(readsContacts('viewer')).toBe(false);
    expect(readsContacts('demo')).toBe(true);
    expect(readsDeals('demo')).toBe(false);
    expect(readsDeals('partner')).toBe(false);
    expect(readsDeals('viewer')).toBe(true);
  });
});

describe('master ids', () => {
  it('give the same name the same id', () => {
    expect(masterId('acc', ' Pintu  Shah ')).toBe(masterId('acc', 'pintu shah'));
    expect(masterId('acc', 'A/B')).not.toContain('/');
    expect(masterId('ref', 'Pintu')).not.toBe(masterId('acc', 'Pintu'));
  });
});
