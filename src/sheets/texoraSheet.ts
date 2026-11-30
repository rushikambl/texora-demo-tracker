import { createTexoraAccount, firmStates, forgetFirm } from '../data/texora';
import { updateLead } from '../data/firebase';
import { level } from '../domain/access';
import { activity } from '../domain/leads';
import { canCreateTexora, canLinkTexora, cleanFirmCode, DEMO_DAYS, firmLine, firmUrgent, loginMessage } from '../domain/texora';
import { canEditLead } from '../domain/roles';
import { me } from '../session';
import { findLead } from '../state';
import type { AppUser, Lead } from '../types';
import { on } from '../ui/actions';
import { closeSheet, openSheet } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { el, esc, setVal, show } from '../utils/dom';
import { waNumber } from '../utils/format';

/** The "Texora account" part of a lead's details. */
export const texoraSection = (l: Lead, u: AppUser): string => {
  const lid = esc(l.id);
  if (l.texoraFirm) {
    return `<div class="tx-card">
      <div class="tx-top"><span class="tx-label">Texora account</span><span class="tx-code">Firm ${esc(l.texoraFirm)}</span></div>
      <div class="tx-line" id="tx-line" data-code="${esc(l.texoraFirm)}">Checking the Texora server…</div>
      ${level(u, 'clients') >= 1 ? `<button type="button" class="btn-link-plain" data-action="openFirm" data-arg="${esc(cleanFirmCode(l.texoraFirm))}">Open client</button>` : ''}
    </div>`;
  }
  if (u.role === 'partner' || u.role === 'support' || u.role === 'viewer' || u.role === 'demo') return '';
  if (!canEditLead(u.role, u.uid, l)) return '';
  const create = canCreateTexora(u.role)
    ? `<button type="button" class="btn-sm tx-create" data-action="openTexora" data-arg="${lid}">Create demo account</button>` : '';
  const link = canLinkTexora(u.role)
    ? `<button type="button" class="btn-link-plain" data-action="showBox" data-arg="link">Link an existing firm</button>` : '';
  return `<div class="tx-card tx-none">
      <div class="tx-top"><span class="tx-label">Texora account</span>${create}</div>
      <div class="tx-line">No account yet. A demo gives them ${DEMO_DAYS} days free.</div>
      ${link}
    </div>
    <div class="box" id="box-link">
      <div class="field"><label for="tx-link-code">Firm code</label><input id="tx-link-code" type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 1322" data-enter="linkTexora" data-arg="${lid}"></div>
      <div class="err" id="tx-link-err" role="alert"></div>
      <div class="row2"><button type="button" class="btn-ghost" data-action="hideBox" data-arg="link">Cancel</button><button type="button" class="btn-primary" data-action="linkTexora" data-arg="${lid}">Link firm</button></div>
    </div>`;
};

/** After the details render: ask the Texora server how the linked account is doing. */
export const fillTexoraLine = async (): Promise<void> => {
  const line = document.getElementById('tx-line');
  const code = line?.dataset.code;
  if (!line || !code) return;
  try {
    const s = (await firmStates([code])).get(cleanFirmCode(code));
    if (line.dataset.code !== code || !line.isConnected) return;
    line.textContent = `${s?.firm_name ? `${s.firm_name}. ` : ''}${firmLine(s)}`;
    line.classList.toggle('over-text', firmUrgent(s));
  } catch (e) {
    line.textContent = e instanceof Error ? e.message : 'Could not check the Texora server';
  }
};

let current: { leadId: string; sent: boolean; msg: string; ph: string } | null = null;

const step = (done: boolean): void => {
  show('tx-form', !done);
  show('tx-done', done);
};

on({
  openTexora: (b) => {
    const l = findLead(b.dataset.arg || '');
    if (!l || !canCreateTexora(me().role)) return;
    current = { leadId: l.id, sent: false, msg: '', ph: l.ph };
    setVal('tx-firm', l.co || l.name);
    setVal('tx-contact', l.name);
    setVal('tx-phone', l.ph || '');
    setVal('tx-city', l.city || '');
    el('tx-err').textContent = '';
    el('tx-sub').textContent = `Sets up a ${DEMO_DAYS}-day free Texora demo for ${l.co || l.name} and gives you the login to send them on WhatsApp.`;
    step(false);
    openSheet('txOv');
  },

  txCreate: async () => {
    const b = el<HTMLButtonElement>('tx-go');
    const l = current && findLead(current.leadId);
    if (!current || !l) return;
    const firmName = el<HTMLInputElement>('tx-firm').value.trim();
    if (!firmName) { el('tx-err').textContent = 'Enter the firm name'; el('tx-firm').focus(); return; }
    el('tx-err').textContent = '';
    b.setAttribute('aria-busy', 'true');
    b.disabled = true;
    b.textContent = 'Creating the account…';
    try {
      const acc = await createTexoraAccount({
        leadId: l.id, firmName,
        contact: el<HTMLInputElement>('tx-contact').value, phone: el<HTMLInputElement>('tx-phone').value,
        city: el<HTMLInputElement>('tx-city').value, refName: l.ref || '',
      });
      forgetFirm(acc.firm_code);
      // Record it on the lead (the server links it too; this also writes the timeline entry). Never the password.
      await updateLead(l.id, { texoraFirm: acc.firm_code, texoraAt: Date.now() },
        activity('note', `Texora demo account created: firm ${acc.firm_code}, ${acc.demo_days} days`))
        .catch((e) => console.error('Could not note the new account on the lead', e));
      const ph = el<HTMLInputElement>('tx-phone').value || l.ph;
      current.ph = ph;
      current.msg = loginMessage({ name: el<HTMLInputElement>('tx-contact').value || l.name, firmCode: acc.firm_code, password: acc.password, from: me().name });
      el('tx-r-code').textContent = acc.firm_code;
      el('tx-r-user').textContent = acc.username;
      el('tx-r-pass').textContent = acc.password;
      el<HTMLAnchorElement>('tx-wa').href = `https://wa.me/${waNumber(ph)}?text=${encodeURIComponent(current.msg)}`;
      step(true);
      el('tx-wa').focus();
    } catch (e) {
      el('tx-err').textContent = e instanceof Error ? e.message : 'Could not create the account';
    } finally {
      b.removeAttribute('aria-busy');
      b.disabled = false;
      b.textContent = 'Create account';
    }
  },

  // The link opens WhatsApp in a new tab; this only notes it on the lead.
  txSent: async () => {
    if (!current || current.sent) return;
    current.sent = true;
    const code = el('tx-r-code').textContent || '';
    await updateLead(current.leadId, {}, activity('note', `Texora login sent on WhatsApp (firm ${code})`))
      .catch((e) => console.error('Could not note the WhatsApp send', e));
    toast('Login noted on the lead');
  },

  txCopy: async () => {
    if (!current?.msg) return;
    try {
      await navigator.clipboard.writeText(current.msg);
      toast('Login copied');
    } catch {
      toast('Copy is blocked here. Use Send on WhatsApp');
    }
  },

  linkTexora: async (b) => {
    const l = findLead(b.dataset.arg || '');
    if (!l || !canLinkTexora(me().role)) return;
    const code = cleanFirmCode(el<HTMLInputElement>('tx-link-code').value);
    const err = el('tx-link-err');
    if (!code) { err.textContent = 'Enter the firm code'; return; }
    err.textContent = '';
    try {
      forgetFirm(code);
      const s = (await firmStates([code])).get(code);
      if (!s) { err.textContent = `No firm ${code} on the Texora server`; return; }
      await updateLead(l.id, { texoraFirm: code, texoraAt: Date.now() }, activity('note', `Linked to Texora firm ${code}${s.firm_name ? ` (${s.firm_name})` : ''}`));
      toast(`Linked to firm ${code}`);
    } catch (e) {
      fail('Could not link the firm')(e);
      err.textContent = e instanceof Error ? e.message : 'Could not link the firm';
    }
  },

  closeTexora: () => closeSheet('txOv'),
});
