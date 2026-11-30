import { describe, expect, it } from 'vitest';
import { addYears, byUrgency, demoEnd, filterCounts, firmOps, inFilter, leadsByFirm, licenceDates, licenceError, matchesFirm, planLabel, planTone, type Firm } from '../src/domain/clients';
import type { Lead } from '../src/types';

const f = (o: Partial<Firm>): Firm => ({ firm_code: '1', firm_name: 'A', status: 'Active', plan: 'demo', days_left: 10, ...o });

describe('Texora clients', () => {
  it('sorts firms into the right groups', () => {
    const firms = [
      f({ firm_code: 'a', days_left: 2 }),
      f({ firm_code: 'b', days_left: -1, status: 'Locked' }),
      f({ firm_code: 'c', plan: 'live', days_left: 20 }),
      f({ firm_code: 'd', plan: 'live', days_left: 200 }),
      f({ firm_code: 'e', plan: 'live', days_left: null }),
    ];
    const n = filterCounts(firms);
    expect(n).toEqual({ all: 5, demo: 1, ending: 1, over: 0, live: 3, renewal: 1, locked: 1 });
    // A demo that ran out is "Demo over", not "On demo" or "Demo ending".
    const over = f({ days_left: -2 });
    expect([inFilter(over, 'demo'), inFilter(over, 'ending'), inFilter(over, 'over')]).toEqual([false, false, true]);
    expect(demoEnd(f({ demo_start: '2026-11-12', demo_days: 20 }))).toBe('2026-12-02');
    expect(inFilter(firms[1], 'demo')).toBe(false);
  });

  it('puts the most urgent first and firms without an end date last', () => {
    const list = [f({ firm_name: 'Z', days_left: null }), f({ firm_name: 'B', days_left: 5 }), f({ firm_name: 'A', days_left: -3 })];
    expect(list.sort(byUrgency).map((x) => x.firm_name)).toEqual(['A', 'B', 'Z']);
  });

  it('labels and colours the state', () => {
    expect(planLabel(f({ days_left: 0 }))).toBe('Demo, last day');
    expect(planLabel(f({ days_left: -2 }))).toBe('Demo over');
    expect(planLabel(f({ plan: 'live', days_left: -1 }))).toBe('Renewal overdue');
    expect(planLabel(f({ status: 'Locked' }))).toBe('Locked');
    expect(planTone(f({ days_left: 3 }))).toBe('amber');
    expect(planTone(f({ plan: 'live', days_left: 100 }))).toBe('green');
    expect(planTone(f({ plan: 'live', days_left: -1 }))).toBe('red');
  });

  it('searches name, code, city, contact and phone', () => {
    const x = f({ firm_name: 'Khushboo Tex Fab', firm_code: '1322', city: 'Surat', contact_person: 'Vickybhai', phone: '9998405340' });
    ['khush', '1322', 'surat', 'vicky', '99984'].forEach((q) => expect(matchesFirm(x, q)).toBe(true));
    expect(matchesFirm(x, 'mumbai')).toBe(false);
  });

  it('offers only the changes the level allows', () => {
    expect(firmOps(1, f({}))).toEqual([]);
    expect(firmOps(2, f({}))).toEqual(['extend']);
    expect(firmOps(2, f({ plan: 'live' }))).toEqual([]);
    expect(firmOps(3, f({ status: 'Locked' }))).toEqual(['extend', 'unlock', 'live']);
    // A live client never sees "Make live" again: it changes its licence dates instead.
    const live = f({ plan: 'live', licence_start: '2026-01-01', licence_end: '2027-01-01' });
    expect(firmOps(3, live)).toEqual(['lock', 'dates']);
    expect(firmOps(3, f({ plan: 'live' }))).toEqual(['lock', 'live']);
  });

  it('fills licence dates: today for a new licence, current dates to edit, carry on for a renewal', () => {
    expect(addYears('2026-12-01')).toBe('2027-12-01');
    expect(addYears('2028-02-29')).toBe('2029-02-28');
    expect(licenceDates(undefined, '2026-12-01')).toEqual({ start: '2026-12-01', end: '2027-12-01' });
    const live = f({ plan: 'live', licence_start: '2026-03-01', licence_end: '2027-03-01' });
    expect(licenceDates(live, '2026-12-01')).toEqual({ start: '2026-03-01', end: '2027-03-01' });
    expect(licenceDates(live, '2026-12-01', true)).toEqual({ start: '2027-03-01', end: '2028-03-01' });
    const ended = f({ plan: 'live', licence_start: '2025-01-01', licence_end: '2026-01-01' });
    expect(licenceDates(ended, '2026-12-01', true)).toEqual({ start: '2026-12-01', end: '2027-12-01' });
  });

  it('checks licence dates like the server does', () => {
    expect(licenceError('2026-12-01', '2027-12-01', '2026-12-01')).toBe('');
    expect(licenceError('2026-12-01', '2026-12-01', '2026-12-01')).toMatch(/after/);
    expect(licenceError('2026-12-01', '2032-12-01', '2026-12-01')).toMatch(/5 years/);
    expect(licenceError('2020-01-01', '2021-01-01', '2026-12-01')).toMatch(/2 years/);
    expect(licenceError('', '2027-01-01', '2026-12-01')).toMatch(/both/);
  });

  it('finds the lead a firm came from', () => {
    const m = leadsByFirm([{ id: 'L1', name: 'Vicky', st: 'demo', texoraFirm: ' 1322 ' } as Lead]);
    expect(m.get('1322')?.id).toBe('L1');
  });
});
