import { el } from '../utils/dom';
import { on } from './actions';

const FOCUSABLE = 'input:not([type=hidden]),select,textarea,button,a[href]';
let opener: Element | null = null;

const sheetOf = (id: string): HTMLElement => el(id).querySelector<HTMLElement>('.sheet') as HTMLElement;

/** The open sheet on top (the one Escape and Tab act on). */
const topSheet = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('.overlay.open')]
  .sort((a, b) => (Number(a.style.zIndex) || 0) - (Number(b.style.zIndex) || 0)).pop();

/** Each sheet opens above whatever is already open (a firm opened from a ticket sits on top of it). */
let top = 200;

export const openSheet = (id: string): void => {
  const ov = el(id);
  if (ov.classList.contains('open')) return;
  top = document.querySelector('.overlay.open') ? top + 1 : 200;
  ov.style.zIndex = String(top);
  opener = document.activeElement;
  const sheet = sheetOf(id);
  sheet.classList.remove('tried');
  sheet.scrollTop = 0;
  ov.classList.add('open');
  window.setTimeout(() => {
    if (!ov.classList.contains('open')) return;
    const first = sheet.querySelector<HTMLElement>(FOCUSABLE);
    (first || sheet).focus({ preventScroll: true });
  }, 300);
};

export const closeSheet = (id: string): void => {
  const ov = el(id);
  if (!ov.classList.contains('open')) return;
  ov.classList.remove('open');
  const sheet = sheetOf(id);
  sheet.classList.remove('tried');
  sheet.querySelectorAll('[aria-busy]').forEach((b) => b.removeAttribute('aria-busy'));
  if (opener instanceof HTMLElement && document.contains(opener) && !document.querySelector('.overlay.open')) {
    opener.focus({ preventScroll: true });
  }
  // If the opener was inside another (now hidden) sheet, focus would stay trapped in this one; release it.
  const active = document.activeElement;
  if (active instanceof HTMLElement && ov.contains(active)) active.blur();
};

/** Switch from one sheet to another after the first has slid away. */
export const swapSheet = (from: string, to: string, prepare?: () => void): void => {
  closeSheet(from);
  window.setTimeout(() => {
    prepare?.();
    openSheet(to);
  }, 150);
};

/** Mark a form as submitted so invalid fields show their messages; returns false if any are invalid. */
export const validate = (id: string): boolean => {
  const sheet = sheetOf(id);
  sheet.classList.add('tried');
  const bad = sheet.querySelector<HTMLInputElement>('input:invalid');
  if (bad) {
    bad.focus();
    return false;
  }
  return true;
};

/** Block double taps on the primary button while a save is in flight. */
export const busy = (id: string): void => {
  const b = sheetOf(id).querySelector('.btn-primary');
  if (!b) return;
  b.setAttribute('aria-busy', 'true');
  window.setTimeout(() => b.removeAttribute('aria-busy'), 4000);
};

/* ---------- Pull a sheet down to close it (phones) ---------- */

const PHONE = '(max-width: 1023px)';
// Apple's scroll projection: where a flick would come to rest.
const project = (v: number, d = 0.998): number => (v / 1000) * d / (1 - d);
const currentY = (el: HTMLElement): number => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;

const startSheetDrag = (): void => {
  let drag: { sheet: HTMLElement; ov: HTMLElement; id: number; y0: number; from: number; h: number; trail: { y: number; t: number }[] } | null = null;

  document.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement;
    const sheet = t.closest<HTMLElement>('.sheet');
    const ov = sheet?.closest<HTMLElement>('.overlay.open');
    if (!sheet || !ov || ov.classList.contains('popover') || !matchMedia(PHONE).matches) return;
    if (!t.closest('.handle, .sheet-title') || t.closest('button, a, input, select, textarea')) return;
    // Start from where the sheet is now, so grabbing it mid-animation doesn't jump.
    const from = Math.max(0, currentY(sheet));
    sheet.setPointerCapture(e.pointerId);
    drag = { sheet, ov, id: e.pointerId, y0: e.clientY, from, h: sheet.offsetHeight, trail: [{ y: e.clientY, t: e.timeStamp }] };
    sheet.classList.add('dragging');
    ov.classList.add('dragging');
    sheet.style.transform = `translateY(${from}px)`;
  });

  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const raw = drag.from + e.clientY - drag.y0;
    // Pulling up past the top resists instead of stopping dead.
    const y = raw >= 0 ? raw : (raw * drag.h * 0.55) / (drag.h + 0.55 * Math.abs(raw));
    drag.sheet.style.transform = `translateY(${y}px)`;
    drag.ov.style.backgroundColor = `rgba(0,0,0,${0.65 * (1 - Math.max(0, y) / drag.h)})`;
    drag.trail.push({ y: e.clientY, t: e.timeStamp });
    if (drag.trail.length > 6) drag.trail.shift();
  });

  const end = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const { sheet, ov, trail, h } = drag;
    drag = null;
    // Speed at release, from the last few moves. A finger that paused before letting go has no speed left,
    // and moves that arrive bunched together are spread over at least two frames so they can't fake a flick.
    const first = trail[0];
    const last = trail[trail.length - 1];
    const v = e.timeStamp - last.t > 80 ? 0 : ((last.y - first.y) / Math.max(32, last.t - first.t)) * 1000; // px/s
    const y = currentY(sheet);
    const close = y + project(v) > h * 0.5 && v > -200;
    // Hand the finger's speed to the release: faster flicks finish sooner.
    const left = close ? h - y : Math.abs(y);
    const ms = Math.round(Math.min(320, Math.max(140, (left / Math.max(Math.abs(v), 600)) * 1000 * 1.6)));
    sheet.classList.remove('dragging');
    ov.classList.remove('dragging');
    sheet.style.transition = `transform ${ms}ms cubic-bezier(.32,.72,0,1)`;
    ov.style.transition = `background-color ${ms}ms ease-out`;
    sheet.style.transform = close ? `translateY(${h}px)` : 'translateY(0)';
    ov.style.backgroundColor = close ? 'rgba(0,0,0,0)' : '';
    window.setTimeout(() => {
      if (close) closeSheet(ov.id);
      // Hand control back to the stylesheet once the overlay has faded.
      window.setTimeout(() => { sheet.style.transform = ''; sheet.style.transition = ''; ov.style.transition = ''; ov.style.backgroundColor = ''; }, close ? 220 : 0);
    }, ms);
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
};

export const startSheets = (): void => {
  startSheetDrag();
  // iOS Safari only shows :active press states once a touch listener exists.
  document.addEventListener('touchstart', () => undefined, { passive: true });
  document.querySelectorAll<HTMLElement>('.overlay').forEach((ov) => {
    ov.addEventListener('click', (e) => {
      if (e.target === ov) closeSheet(ov.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    const open = topSheet();
    if (!open) return;
    if (e.key === 'Escape') {
      closeSheet(open.id);
      return;
    }
    if (e.key !== 'Tab') return;
    const f = [...open.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
  on({ close: (b) => closeSheet(b.dataset.arg || '') });
};
