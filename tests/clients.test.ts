import { describe, expect, it } from 'vitest';
import { byUrgency, deleteWord, filterCounts, firmOps, inFilter, leadsByFirm, matchesFirm, planLabel, planTone, type Firm } from '../src/domain/clients';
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
    expect(n).toEqual({ all: 5, demo: 1, ending: 2, live: 3, renewal: 1, locked: 1 });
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
    expect(firmOps(3, f({ status: 'Locked' }))).toEqual(['extend', 'unlock', 'live', 'delete']);
  });

  it('lets only the Owner delete a live client', () => {
    const live = f({ plan: 'live', days_left: 200 });
    expect(firmOps(3, live)).not.toContain('delete');
    expect(firmOps(3, live, true)).toContain('delete');
    expect(firmOps(3, f({ plan: 'live', status: 'Locked' }))).toContain('delete');
    expect(firmOps(2, f({}), true)).not.toContain('delete');
    expect(deleteWord(live)).toBe('DELETE 1');
  });

  it('finds the lead a firm came from', () => {
    const m = leadsByFirm([{ id: 'L1', name: 'Vicky', st: 'demo', texoraFirm: ' 1322 ' } as Lead]);
    expect(m.get('1322')?.id).toBe('L1');
  });
});
