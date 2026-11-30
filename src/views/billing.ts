import { deletePayment, savePayment, watchPayments } from '../data/firebase';
import { changeFirm, listFirms, onFirmChange } from '../data/texora';
import { level } from '../domain/access';
import {
  finYear, gstOn, gstSplit, inRange, inWords, KIND_LABEL, MODE_LABEL, nextInvoiceNo, receiptMessage, renewalReminder, renewalsDue, sumTotal, totalOf,
  type PayKind, type PayMode, type Payment,
} from '../domain/billing';
import { licenceDates, licenceError, licenceSpan, type Firm } from '../domain/clients';
import { csvCell } from '../domain/csv';
import { letterheadLines } from '../domain/settings';
import { downloadCsv } from '../utils/download';
import { me, session } from '../session';
import { state } from '../state';
import { on } from '../ui/actions';
import { empty, segValue, setSeg } from '../ui/components';
import { busy, closeSheet, openSheet, validate } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { addDays, fmtY, today } from '../utils/dates';
import { el, esc, html, input, select, setVal, show, val } from '../utils/dom';
import { initials, waNumber } from '../utils/format';
import { addFirmSection, isInactive, onFirmRender } from './clients';
import { addCareAlert, careAlert, refreshCare } from './today';

type Period = 'month' | 'last' | 'fy' | 'all';
const PERIODS: { key: Period; label: string }[] = [
  { key: 'month', label: 'This month' }, { key: 'last', label: 'Last month' }, { key: 'fy', label: 'This financial year' }, { key: 'all', label: 'All' },
];

const view = { payments: [] as Payment[], firms: [] as Firm[], period: 'month' as Period, watching: false, firmsError: '' };

const bLevel = (): number => (session.user ? level(session.user, 'billing') : 0);
const rupees = (n: number): string => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const range = (p: Period, t = today()): [string, string] => {
  const [y, m] = t.split('-').map(Number);
  const first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  if (p === 'month') return [first(y, m), t];
  if (p === 'last') {
    const start = m === 1 ? first(y - 1, 12) : first(y, m - 1);
    return [start, addDays(first(y, m), -1)];
  }
  if (p === 'fy') return [`${finYear(t).slice(0, 4)}-04-01`, t];
  return ['0000-01-01', '9999-12-31'];
};

/* ---------- Page ---------- */

const payRow = (p: Payment): string => `<button type="button" class="lead-row pay-row" data-action="openPayment" data-arg="${esc(p.id)}">
  <span class="av" aria-hidden="true">${esc(initials(p.firmName))}</span>
  <span class="lead-info"><span class="lead-name">${esc(p.firmName)}</span><span class="lead-sub">${esc(`${p.invoiceNo}, ${KIND_LABEL[p.kind]}`)}</span></span>
  <span class="lead-right"><span class="tag t-value pay-amt">${rupees(totalOf(p))}</span><span class="lead-meta">${esc(`${fmtY(p.date)}, ${MODE_LABEL[p.mode]}`)}</span></span></button>`;

const renewRow = (f: Firm): string => {
  const d = f.days_left ?? 0;
  const when = d < 0 ? `Ended ${-d}d ago` : d === 0 ? 'Ends today' : `Ends in ${d}d`;
  const phone = (f.phone || '').trim();
  return `<div class="lead-row renew-row">
    <span class="av" aria-hidden="true">${esc(initials(f.firm_name))}</span>
    <span class="lead-info"><span class="lead-name">${esc(f.firm_name)}</span><span class="lead-sub">${esc(`Code ${f.firm_code}${f.contact_person ? `, ${f.contact_person}` : ''}`)}</span></span>
    <span class="renew-act">
      <span class="tag ${d < 0 ? 'tone-red' : 'tone-amber'}">${when}</span>
      ${phone ? `<a class="btn-sm" href="https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(renewalReminder(f, me().name))}" target="_blank" rel="noopener">Remind</a>` : ''}
      ${bLevel() >= 2 ? `<button type="button" class="btn-sm" data-action="payForFirm" data-arg="${esc(f.firm_code)}" data-kind="renewal">Record payment</button>` : ''}
    </span></div>`;
};

const renderBilling = (): void => {
  if (bLevel() < 1) return;
  const [mFrom, mTo] = range('month');
  const [fFrom, fTo] = range('fy');
  const due = renewalsDue(view.firms.filter((f) => !isInactive(f.firm_code)));
  html('bl-kpis', [
    ['Collected this month', rupees(sumTotal(view.payments.filter((p) => inRange(p, mFrom, mTo))))],
    [`Collected FY ${finYear(today())}`, rupees(sumTotal(view.payments.filter((p) => inRange(p, fFrom, fTo))))],
    ['Renewals due in 30 days', String(due.filter((f) => (f.days_left ?? 0) >= 0).length)],
    ['Licences ended', String(due.filter((f) => (f.days_left ?? 0) < 0).length)],
  ].map(([l, v]) => `<div class="kpi"><span class="kpi-l">${l}</span><b>${v}</b></div>`).join(''));
  el('sb-b-billing').textContent = due.length ? String(due.length) : '';
  el('c-renew').textContent = due.length ? String(due.length) : '';
  html('l-renew', view.firmsError ? empty('Could not load Texora clients', view.firmsError)
    : due.length ? due.map(renewRow).join('') : empty('No renewals due', 'Live clients whose licence ends in the next 30 days show up here.'));
  html('bl-chips', PERIODS.map(({ key, label }) =>
    `<button type="button" class="chip${view.period === key ? ' active' : ''}" data-action="payPeriod" data-arg="${key}" aria-pressed="${view.period === key}">${label}</button>`).join(''));
  const [from, to] = range(view.period);
  const rows = view.payments.filter((p) => inRange(p, from, to)).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  el('c-pays').textContent = rows.length ? `${rows.length}, ${rupees(sumTotal(rows))}` : '';
  html('l-pays', rows.length ? rows.map(payRow).join('') : empty('No payments in this period', bLevel() >= 2 ? 'Record one when a client pays.' : ''));
  document.querySelectorAll<HTMLElement>('.bill-add').forEach((b) => { b.hidden = bLevel() < 2; });
};

const loadFirms = async (): Promise<void> => {
  try {
    view.firms = await listFirms();
    view.firmsError = '';
  } catch (e) { view.firmsError = e instanceof Error ? e.message : 'Try again in a moment.'; }
  renderBilling();
  refreshCare();
};

addCareAlert(() => {
  if (bLevel() < 1) return '';
  const due = renewalsDue(view.firms.filter((f) => !isInactive(f.firm_code)), 15);
  if (!due.length) return '';
  const ended = due.filter((f) => (f.days_left ?? 0) < 0).length;
  return careAlert('billing', `${due.length} licence renewal${due.length === 1 ? '' : 's'} due in 15 days`, ended ? `${ended} already ended. Send a reminder from Billing.` : 'Send a reminder from Billing.');
});

export const carePayments = (): Payment[] => view.payments;

export const startBilling = async (): Promise<void> => {
  if (bLevel() < 1) return;
  if (!view.watching) {
    view.watching = true;
    watchPayments((ps) => { view.payments = ps; renderBilling(); refreshFirmPays(); refreshCare(); }, (e) => console.error('Could not load payments', e));
  }
  await loadFirms();
};

onFirmChange((f) => {
  view.firms = view.firms.map((x) => (x.firm_code === f.firm_code ? f : x));
  renderBilling();
  refreshCare();
});

/* ---------- Payment sheet ---------- */

let editing: Payment | null = null;

const calc = (): void => {
  const amt = Number(input('py-amt').value) || 0;
  const gst = gstOn(amt, segValue('py-gst') === 'yes');
  el('py-total').textContent = amt ? `Total ${rupees(amt + gst)}${gst ? ` (GST ${rupees(gst)})` : ''}` : '';
};

/** Licence dates for the chosen firm: a renewal carries on from the current end date, a new licence starts on the payment date. */
const fillLicence = (): void => {
  const f = view.firms.find((x) => x.firm_code === select('py-firm').value);
  const d = licenceDates(f, val('py-date') || today(), select('py-kind').value === 'renewal');
  setVal('py-ls', d.start);
  setVal('py-le', d.end);
  licLine();
};

const licLine = (): void => {
  const on = input('py-renew').checked && el('py-renew-wrap').style.display !== 'none';
  show('py-lic', on);
  if (!on) return;
  const err = licenceError(val('py-ls'), val('py-le'), today());
  el('py-lic-help').textContent = err || `${licenceSpan(val('py-ls'), val('py-le'))}, ending ${fmtY(val('py-le'))}`;
  el('py-lic-help').classList.toggle('bad', !!err);
};

const kindChanged = (): void => {
  const k = select('py-kind').value as PayKind;
  const canRenew = !!session.user && level(session.user, 'clients') >= 3 && !editing;
  show('py-renew-wrap', canRenew && (k === 'licence' || k === 'renewal'), 'flex');
  input('py-renew').checked = canRenew && (k === 'licence' || k === 'renewal');
  fillLicence();
};

const openPayment = (id?: string, firmCode?: string, kind?: PayKind): void => {
  const p = id ? view.payments.find((x) => x.id === id) : undefined;
  if (id && !p) return;
  editing = p || null;
  el('py-form').hidden = false;
  el('py-done').hidden = true;
  show('py-print', !!p);
  const full = bLevel() >= 3;
  el('py-title').textContent = p ? `Invoice ${p.invoiceNo}` : 'Record payment';
  setVal('py-id', p?.id || '');
  const firms = view.firms.slice().sort((a, b) => a.firm_name.localeCompare(b.firm_name));
  const code = p?.firm || firmCode || '';
  if (code && !firms.some((f) => f.firm_code === code)) firms.unshift({ firm_code: code, firm_name: p?.firmName || code, status: '', plan: 'live', days_left: null });
  html('py-firm', `<option value="">Choose a firm</option>${firms.map((f) => `<option value="${esc(f.firm_code)}">${esc(`${f.firm_name} (${f.firm_code})`)}</option>`).join('')}`);
  select('py-firm').value = code;
  html('py-kind', (Object.keys(KIND_LABEL) as PayKind[]).map((k) => `<option value="${k}">${KIND_LABEL[k]}</option>`).join(''));
  select('py-kind').value = p?.kind || kind || 'licence';
  html('py-mode', (Object.keys(MODE_LABEL) as PayMode[]).map((k) => `<option value="${k}">${MODE_LABEL[k]}</option>`).join(''));
  select('py-mode').value = p?.mode || 'upi';
  setVal('py-amt', p ? String(p.amount) : '');
  setVal('py-date', p?.date || today());
  setVal('py-ref', p?.ref || '');
  setVal('py-note', p?.note || '');
  setSeg('py-gst', p ? (p.gst ? 'yes' : 'no') : state.settings.gstin ? 'yes' : 'no');
  ['py-firm', 'py-kind', 'py-mode', 'py-amt', 'py-date', 'py-ref', 'py-note'].forEach((x) => { (el(x) as HTMLInputElement).disabled = !!p && !full; });
  el('py-gst').querySelectorAll('button').forEach((b) => { b.disabled = !!p && !full; });
  show('py-del', !!p && full);
  show('py-save', !p || full);
  el('py-save').textContent = p ? 'Save changes' : 'Save payment';
  kindChanged();
  calc();
  openSheet('payOv');
};

const savePaymentNow = async (): Promise<void> => {
  if (!validate('payOv')) return;
  const firm = view.firms.find((f) => f.firm_code === select('py-firm').value);
  const amount = Math.round((Number(input('py-amt').value) || 0) * 100) / 100;
  if (amount <= 0) { input('py-amt').focus(); return; }
  const date = val('py-date') || today();
  const data = {
    firm: select('py-firm').value,
    firmName: firm?.firm_name || editing?.firmName || select('py-firm').value,
    kind: select('py-kind').value as PayKind,
    amount,
    gst: gstOn(amount, segValue('py-gst') === 'yes'),
    date,
    mode: select('py-mode').value as PayMode,
    ref: val('py-ref'),
    note: val('py-note'),
    invoiceNo: editing?.invoiceNo || nextInvoiceNo(view.payments, date),
  };
  const renew = !editing && input('py-renew').checked && el('py-renew-wrap').style.display !== 'none';
  const lic = { start: val('py-ls'), end: val('py-le') };
  if (renew && licenceError(lic.start, lic.end, today())) { licLine(); input('py-ls').focus(); return; }
  busy('payOv');
  try {
    const id = await savePayment(data, editing?.id);
    if (editing) { closeSheet('payOv'); toast('Payment updated'); } else showDone({ ...data, id });
    if (renew) {
      try {
        await changeFirm(data.firm, 'live', lic);
        toast(`${data.firmName} licence: ${fmtY(lic.start)} to ${fmtY(lic.end)}`);
      } catch (e) { fail(`Payment saved, but the licence was not started: ${e instanceof Error ? e.message : 'try again from Clients'}`)(e); }
    }
  } catch (e) { fail('Could not save the payment. Check your connection.')(e); }
};

/** After a new payment: the invoice number, with print and WhatsApp receipt one tap away. */
const showDone = (p: Payment): void => {
  editing = p;
  el('py-form').hidden = true;
  el('py-done').hidden = false;
  el('py-title').textContent = 'Payment saved';
  el('py-done-t').textContent = `${rupees(totalOf(p))} from ${p.firmName}. Invoice ${p.invoiceNo}.`;
  const phone = view.firms.find((f) => f.firm_code === p.firm)?.phone?.trim();
  const wa = el<HTMLAnchorElement>('py-wa');
  wa.hidden = !phone;
  if (phone) wa.href = `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(receiptMessage(p, me().name))}`;
};

/* ---------- Invoice ---------- */

/** A tax invoice on the company letterhead, printed (or saved as PDF) from a hidden frame. */
const printInvoice = (p: Payment): void => {
  const s = state.settings;
  const firm = view.firms.find((f) => f.firm_code === p.firm);
  const split = gstSplit(p.gst, s.gstin, firm?.gstin);
  const line = (k: string, v: number) => (v ? `<tr><td>${k}</td><td class="r">${rupees(v)}</td></tr>` : '');
  const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.invoiceNo)}</title><style>
    body{font:13px/1.5 'IBM Plex Sans',Arial,sans-serif;color:#111;margin:32px}
    h1{font-size:20px;margin:0}.lh{color:#444;font-size:12px}.t{font-size:15px;font-weight:600;margin:24px 0 12px;letter-spacing:.02em}
    .grid{display:flex;justify-content:space-between;gap:24px;margin-bottom:20px}.grid div{flex:1}.muted{color:#666}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:8px;text-align:left}th{background:#f2f2f2}.r{text-align:right}
    .tot td{font-weight:600}.words{margin-top:12px}.sign{margin-top:48px;text-align:right}
  </style></head><body>
    <h1>${esc(s.company)}</h1><div class="lh">${letterheadLines(s).map(esc).join('<br>')}</div>
    <div class="t">${p.gst ? 'TAX INVOICE' : 'INVOICE'}</div>
    <div class="grid"><div><div class="muted">Billed to</div><b>${esc(p.firmName)}</b><br>${esc([firm?.contact_person, firm?.city, firm?.state].filter(Boolean).join(', '))}${firm?.gstin ? `<br>GSTIN ${esc(firm.gstin)}` : ''}</div>
      <div><div class="muted">Invoice no.</div><b>${esc(p.invoiceNo)}</b><br><span class="muted">Date</span> ${esc(fmtY(p.date))}<br><span class="muted">Texora firm code</span> ${esc(p.firm)}</div></div>
    <table><tr><th>Description</th><th class="r">Amount</th></tr>
      <tr><td>Texora ERP: ${esc(KIND_LABEL[p.kind])}${p.note ? `<br><span class="muted">${esc(p.note)}</span>` : ''}</td><td class="r">${rupees(p.amount)}</td></tr>
      ${line('CGST 9%', split.cgst)}${line('SGST 9%', split.sgst)}${line('IGST 18%', split.igst)}
      <tr class="tot"><td>Total</td><td class="r">${rupees(totalOf(p))}</td></tr></table>
    <div class="words">${esc(inWords(totalOf(p)))}</div>
    <div class="muted">Paid by ${esc(MODE_LABEL[p.mode])}${p.ref ? `, reference ${esc(p.ref)}` : ''}.</div>
    <div class="sign">For ${esc(s.company)}<br><br><br>Authorised signatory</div>
  </body></html>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(frame);
  const w = frame.contentWindow;
  if (!w) return;
  w.document.open();
  w.document.write(doc);
  w.document.close();
  window.setTimeout(() => { w.focus(); w.print(); window.setTimeout(() => frame.remove(), 1000); }, 250);
};

/* ---------- Payments on a firm's sheet ---------- */

addFirmSection((f) => {
  if (bLevel() < 1) return '';
  return `<div class="sec-label flush">Payments <small id="fm-pay-n"></small>${bLevel() >= 2 ? `<button type="button" class="btn-link-plain" data-action="payForFirm" data-arg="${esc(f.firm_code)}" data-kind="${f.plan === 'live' ? 'renewal' : 'licence'}">Record payment</button>` : ''}</div><div class="lead-list fm-list" id="fm-pays" data-code="${esc(f.firm_code)}"></div>`;
});
function refreshFirmPays(): void {
  const box = document.getElementById('fm-pays');
  if (!box) return;
  const list = view.payments.filter((p) => p.firm === box.dataset.code).sort((a, b) => b.date.localeCompare(a.date));
  el('fm-pay-n').textContent = list.length ? rupees(sumTotal(list)) : '';
  html('fm-pays', list.length ? list.map(payRow).join('') : empty('No payments recorded', ''));
}
onFirmRender(() => { if (bLevel() >= 1) { void startBilling(); refreshFirmPays(); } });

on({
  openPayment: (b) => openPayment(b.dataset.arg),
  payLic: () => licLine(),
  payLicFill: () => fillLicence(),
  payForFirm: (b) => openPayment(undefined, b.dataset.arg, (b.dataset.kind || 'renewal') as PayKind),
  payPeriod: (b) => { view.period = (b.dataset.arg || 'month') as Period; renderBilling(); },
  payGst: (b) => { setSeg('py-gst', b.dataset.v || 'yes'); calc(); },
  payCalc: () => calc(),
  payKind: () => kindChanged(),
  printPayment: () => { if (editing) printInvoice(editing); },
  payExport: () => {
    const [from, to] = range(view.period);
    const rows = view.payments.filter((p) => inRange(p, from, to)).sort((a, b) => a.date.localeCompare(b.date));
    const head = ['Invoice', 'Date', 'Firm', 'Firm code', 'For', 'Amount', 'GST', 'Total', 'Paid by', 'Reference', 'Note', 'Recorded by'];
    const body = rows.map((p) => [p.invoiceNo, p.date, p.firmName, p.firm, KIND_LABEL[p.kind], p.amount, p.gst, totalOf(p), MODE_LABEL[p.mode], p.ref, p.note, p.byName].map(csvCell).join(','));
    downloadCsv(`texora-payments-${view.period}-${today()}.csv`, [head.join(','), ...body].join('\n'));
  },
  savePayment: savePaymentNow,
  deletePayment: async () => {
    if (!editing || bLevel() < 3) return;
    busy('payOv');
    try { await deletePayment(editing.id); closeSheet('payOv'); toast(`Payment ${editing.invoiceNo} deleted`); } catch (e) { fail('Could not delete. Check your connection.')(e); }
  },
});

