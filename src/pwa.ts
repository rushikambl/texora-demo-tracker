import { can } from './domain/roles';
import { session } from './session';
import { openLeadForm } from './sheets/leadForm';
import { canOpen, go, type Tab } from './views/nav';

/** Register the service worker (production only) so the site can be installed as an app. */
export const startPwa = (): void => {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((e) => console.error('Service worker failed', e));
    });
  }
};

/** Home-screen shortcuts open with ?action=new or ?tab=agenda. */
export const handleLaunchParams = (): void => {
  const p = new URLSearchParams(location.search);
  const tab = p.get('tab') as Tab | null;
  if (tab && canOpen(tab)) go(tab);
  if (p.get('action') === 'new' && session.user && can(session.user.role, 'addLead')) openLeadForm();
  if (tab || p.get('action')) history.replaceState(null, '', location.pathname);
};
