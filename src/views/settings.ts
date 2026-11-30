import { saveSettings } from '../data/firebase';
import { letterheadLines, normalizeSettings, validGstin, type Settings } from '../domain/settings';
import { can } from '../domain/roles';
import { me, session } from '../session';
import { state } from '../state';
import { on } from '../ui/actions';
import { fail, toast } from '../ui/toast';
import { el, esc, html, setVal } from '../utils/dom';

const KEYS: (keyof Settings)[] = ['company', 'tagline', 'address', 'phone', 'email', 'website', 'gstin'];
const field = (k: keyof Settings): HTMLInputElement => el<HTMLInputElement>(`set-${k}`);

/** What the form currently holds, cleaned the same way stored settings are. */
const fromForm = (): Settings => normalizeSettings(Object.fromEntries(KEYS.map((k) => [k, field(k).value])));

let dirty = false;

const drawPreview = (s: Settings): void => {
  html('set-preview', `<div class="lh-co">${esc(s.company)}</div>${s.tagline ? `<div class="lh-tag">${esc(s.tagline)}</div>` : ''}
    ${letterheadLines(s).map((x) => `<div class="lh-line">${esc(x)}</div>`).join('')}
    <div class="lh-rule"></div><div class="lh-doc">Won deals register. This financial year</div>`);
};

/** Fill the form from saved settings, unless the person is in the middle of editing it. */
export const renderSettings = (): void => {
  if (!session.user || !can(me().role, 'settings') || dirty) return;
  KEYS.forEach((k) => setVal(`set-${k}`, state.settings[k]));
  drawPreview(state.settings);
  el('set-err').textContent = '';
};

/** Put the company details on the printed report header. */
export const applyLetterhead = (): void => {
  const s = state.settings;
  el('rp-print-co').textContent = s.company;
  html('rp-print-lines', letterheadLines(s).map((x) => `<div>${esc(x)}</div>`).join(''));
};

on({
  settingsInput: () => {
    dirty = true;
    drawPreview(fromForm());
  },
  saveSettings: async (b) => {
    const s = fromForm();
    if (!field('company').value.trim()) { el('set-err').textContent = 'Enter the company name'; field('company').focus(); return; }
    if (!validGstin(s.gstin)) { el('set-err').textContent = 'That GSTIN does not look right. It has 15 characters, like 24ABCDE1234F1Z5'; field('gstin').focus(); return; }
    if (s.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email)) { el('set-err').textContent = 'Check the email address'; field('email').focus(); return; }
    el('set-err').textContent = '';
    b.setAttribute('aria-busy', 'true');
    try {
      await saveSettings({ ...s, gstin: s.gstin.toUpperCase() });
      dirty = false;
      toast('Company details saved. Printed reports use them now');
    } catch (e) {
      fail('Could not save. Check your connection.')(e);
    } finally {
      b.removeAttribute('aria-busy');
    }
  },
  resetSettings: () => { dirty = false; renderSettings(); },
});
