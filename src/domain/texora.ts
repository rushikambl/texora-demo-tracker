import type { Role } from '../types';

/** Where Texora clients sign in, and the bridge on the Texora server that creates their demo firms. */
export const TEXORA_WEB = 'https://texora-cloud.web.app/';
export const TEXORA_APK = 'https://drive.google.com/file/d/1S4LGcN5WvdLaDeX-0fC9c9zPHODpLrjd/view';
export const BRIDGE_URL = 'https://texoratech.in/apis/admin/tracker_bridge.php';
export const DEMO_DAYS = 20;

export const canCreateTexora = (role: Role): boolean => role === 'owner' || role === 'admin' || role === 'sales';
export const canLinkTexora = (role: Role): boolean => role === 'owner' || role === 'admin';

/** Firm codes on the Texora server are 4 digits; older ones may be letters, digits and underscores. */
export const cleanFirmCode = (code: string): string => code.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');

export interface FirmState {
  status: string;
  plan: 'demo' | 'live';
  days_left: number | null;
  firm_name?: string;
}

/** One line for the lead screen, e.g. "Demo, 12 days left" or "Locked". */
export const firmLine = (s: FirmState | undefined): string => {
  if (!s) return 'Not found on the Texora server';
  if (s.status === 'Locked') return 'Locked';
  const d = s.days_left;
  if (s.plan === 'demo') {
    if (d == null) return 'Demo';
    if (d < 0) return 'Demo over';
    return `Demo, ${d === 0 ? 'last day' : `${d} day${d === 1 ? '' : 's'} left`}`;
  }
  if (d == null) return 'Live client';
  return d < 0 ? 'Live, renewal due' : `Live, ${d} days left on the licence`;
};

/** True when the account needs attention: demo ending in 3 days or less, over, locked or renewal due. */
export const firmUrgent = (s: FirmState | undefined): boolean =>
  !!s && (s.status === 'Locked' || (s.days_left != null && s.days_left <= (s.plan === 'demo' ? 3 : 30)));

/** The WhatsApp message with the login, in the same Hinglish as the first-contact message. */
export const loginMessage = (o: { name: string; firmCode: string; password: string; from: string }): string => {
  const first = o.name.trim().split(/\s+/)[0] || '';
  return [
    first ? `Dear ${first},` : 'Hello,',
    '',
    `Your Texora demo account is ready. You can use it free for ${DEMO_DAYS} days.`,
    '',
    '*Login details*',
    `Firm code: ${o.firmCode}`,
    'Username: admin',
    `Password: ${o.password}`,
    '',
    '*Open Texora*',
    `Web: ${TEXORA_WEB}`,
    `Android app: ${TEXORA_APK}`,
    'iPhone app: search "Texora" on the App Store',
    '',
    'Please enter the firm code every time you log in. For any help, reply to this message.',
    '',
    'Regards,',
    o.from,
    'Texora Technologies',
  ].join('\n');
};
