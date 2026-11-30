import { describe, expect, it } from 'vitest';
import { canCreateTexora, canLinkTexora, cleanFirmCode, firmLine, firmUrgent, loginMessage } from '../src/domain/texora';

describe('Texora accounts from the tracker', () => {
  it('lets Owner, Admin and Sales create; only managers link', () => {
    expect(['owner', 'admin', 'sales'].every((r) => canCreateTexora(r as never))).toBe(true);
    expect(['demo', 'support', 'partner', 'viewer'].some((r) => canCreateTexora(r as never))).toBe(false);
    expect(canLinkTexora('sales')).toBe(false);
    expect(canLinkTexora('admin')).toBe(true);
  });

  it('writes the login message with code, user and password', () => {
    const m = loginMessage({ name: 'Vickybhai Shah', firmCode: '1322', password: 'Kmtr@4729', from: 'Rushi' });
    expect(m).toContain('Dear Vickybhai,');
    expect(m).toContain('Firm code: 1322');
    expect(m).toContain('Username: admin');
    expect(m).toContain('Password: Kmtr@4729');
    expect(m).toContain('https://texora-cloud.web.app/');
    expect(m).toContain('drive.google.com/file/d/');
    expect(m).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    expect(m.trim().endsWith('Rushi\nTexora Technologies')).toBe(true);
  });

  it('describes the account state', () => {
    expect(firmLine({ status: 'Active', plan: 'demo', days_left: 12 })).toBe('Demo, 12 days left');
    expect(firmLine({ status: 'Active', plan: 'demo', days_left: 1 })).toBe('Demo, 1 day left');
    expect(firmLine({ status: 'Active', plan: 'demo', days_left: 0 })).toBe('Demo, last day');
    expect(firmLine({ status: 'Active', plan: 'demo', days_left: -2 })).toBe('Demo over');
    expect(firmLine({ status: 'Locked', plan: 'demo', days_left: 5 })).toBe('Locked');
    expect(firmLine({ status: 'Active', plan: 'live', days_left: 200 })).toBe('Live, 200 days left on the licence');
    expect(firmLine(undefined)).toBe('Not found on the Texora server');
    expect(firmUrgent({ status: 'Active', plan: 'demo', days_left: 3 })).toBe(true);
    expect(firmUrgent({ status: 'Active', plan: 'demo', days_left: 9 })).toBe(false);
  });

  it('cleans typed firm codes', () => {
    expect(cleanFirmCode(' 1322 ')).toBe('1322');
    expect(cleanFirmCode('Krishna-Tex')).toBe('krishnatex');
  });
});
