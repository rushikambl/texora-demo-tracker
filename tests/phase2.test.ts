import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canMove, columnStats, moveKind, onBoard, targetsFor } from '../src/domain/pipeline';
import { guessMapping, parseCsv, prepareRows, toDate } from '../src/domain/importer';
import { fileSlug, letterheadLines, normalizeSettings, validGstin } from '../src/domain/settings';
import { tabsFor } from '../src/domain/roles';
import { readXlsx } from '../src/utils/xlsx';
import type { Lead } from '../src/types';

const lead = (over: Partial<Lead> = {}): Lead => ({ id: 'x', name: 'A', ph: '9825000000', st: 'call', ...over });

describe('pipeline board', () => {
  it('sends stages that need details to a form', () => {
    expect(moveKind('given')).toBe('direct');
    expect(moveKind('call')).toBe('direct');
    expect(moveKind('demo')).toBe('sheet');
    expect(moveKind('closed')).toBe('sheet');
    expect(moveKind('rejected')).toBe('reject');
  });

  it('follows each role\'s status rights', () => {
    const mine = lead({ assignedTo: 's1', demoBy: 'd1' });
    expect(targetsFor('owner', 'o', mine).map((c) => c.st)).toEqual(['demo', 'given', 'changes', 'redemo', 'closed', 'rejected']);
    expect(targetsFor('sales', 's1', mine).map((c) => c.st)).toEqual(['demo', 'rejected']);
    expect(targetsFor('sales', 's2', mine)).toEqual([]); // someone else's lead
    expect(canMove('demo', 'd1', lead({ st: 'demo', demoBy: 'd1' }), 'given')).toBe(true);
    expect(canMove('demo', 'd1', lead({ st: 'demo', demoBy: 'd1' }), 'closed')).toBe(false);
    expect(targetsFor('viewer', 'v', mine)).toEqual([]);
    expect(targetsFor('support', 'su', lead({ st: 'closed' }))).toEqual([]);
  });

  it('keeps only recent won and lost cards', () => {
    const now = Date.now();
    expect(onBoard(lead({ st: 'closed', wonAt: now - 5 * 86400000 }), now)).toBe(true);
    expect(onBoard(lead({ st: 'closed', wonAt: now - 45 * 86400000 }), now)).toBe(false);
    expect(onBoard(lead({ st: 'rejected', lostAt: now - 40 * 86400000 }), now)).toBe(false);
    expect(onBoard(lead({ st: 'given', touchedAt: 0 }), now)).toBe(true);
  });

  it('sums expected value, and deal amount for won', () => {
    expect(columnStats([lead({ val: 10000 }), lead({ val: null })])).toEqual({ count: 2, value: 10000 });
    expect(columnStats([lead({ st: 'closed', val: 10000, amt: 8000 })]).value).toBe(8000);
  });

  it('is on the menu for the roles that work leads, and for viewers', () => {
    expect(tabsFor('sales')).toContain('pipeline');
    expect(tabsFor('viewer')).toContain('pipeline');
    expect(tabsFor('partner')).not.toContain('pipeline');
    expect(tabsFor('support')).not.toContain('pipeline');
    expect(tabsFor('admin')).toContain('settings');
    expect(tabsFor('sales')).not.toContain('settings');
  });
});

describe('import', () => {
  it('parses quoted CSV, semicolons and BOM', () => {
    expect(parseCsv('﻿Name,Note\n"Shah, Ramesh","said ""yes""\nlater"\n')).toEqual([['Name', 'Note'], ['Shah, Ramesh', 'said "yes"\nlater']]);
    expect(parseCsv('a;b\r\n1;2\r\n\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('matches common header names', () => {
    const m = guessMapping(['Sr', 'Party Name', 'Mobile No.', 'Firm Name', 'CA', 'Remarks', 'Contact Person']);
    expect(m).toMatchObject({ name: 1, ph: 2, co: 3, accountant: 4, note: 5 });
  });

  it('reads Excel and Indian dates', () => {
    expect(toDate('46371')).toBe('2026-12-15');
    expect(toDate('15/12/2026')).toBe('2026-12-15');
    expect(toDate('5-1-27')).toBe('2027-01-05');
    expect(toDate('2026-12-15')).toBe('2026-12-15');
    expect(toDate('31/31/2026')).toBeNull();
  });

  it('skips rows without phone, duplicates in the tracker and in the file', () => {
    const rows = [
      ['Ramesh', '98250 00000', 'hot', '₹50,000'],
      ['', '9825011111', '', ''],
      ['Suresh', '12345', '', ''],
      ['Mahesh', '+91 9825022222', 'Warm', ''],
      ['Mahesh again', '9825022222', '', ''],
      ['Old lead', '09825033333', '', ''],
    ];
    const out = prepareRows(rows, { name: 0, ph: 1, temp: 2, val: 3 }, [{ ph: '9825033333', name: 'Jitubhai' }]);
    expect(out.map((r) => r.skip || 'ok')).toEqual(['ok', 'no name', 'no phone', 'ok', 'repeated in file', 'already a lead']);
    expect(out[0].data).toMatchObject({ ph: '9825000000', temp: 'hot', val: 50000 });
    expect(out[3].data.ph).toBe('9825022222');
    expect(out[5].dupOf).toBe('Jitubhai');
    expect(out[0].line).toBe(2);
  });

  describe('xlsx', () => {
    it('reads the first sheet with shared, inline and rich text', async () => {
      const buf = readFileSync('tests/fixtures/leads.xlsx');
      const rows = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      expect(rows).toEqual([
        ['Party Name', 'Mobile No', 'Firm', 'Follow up'],
        ['Rameshbhai', '9825000000', '', '46371'],
        ['Mukeshbhai', '+91 98250 11111', 'Patel & Sons'],
      ]);
    });
  });
});

describe('company details', () => {
  it('fills gaps and builds letterhead lines', () => {
    const s = normalizeSettings({ company: '  ', address: 'Ring Road\nSurat 395002', phone: '98250 00000', gstin: '24abcde1234f1z5' });
    expect(s.company).toBe('Texora Technologies');
    expect(letterheadLines(s)).toEqual(['Ring Road, Surat 395002', '98250 00000', 'GSTIN 24ABCDE1234F1Z5']);
    expect(fileSlug(normalizeSettings({ company: 'Texora Technologies Pvt. Ltd.' }))).toBe('texora-technologies-pvt-ltd');
  });
  it('checks GSTIN shape', () => {
    expect(validGstin('')).toBe(true);
    expect(validGstin('24ABCDE1234F1Z5')).toBe(true);
    expect(validGstin('24ABCDE1234F1X5')).toBe(false);
    expect(validGstin('GST123')).toBe(false);
  });
});
