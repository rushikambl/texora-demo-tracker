// Service worker: makes the tracker installable and opens it instantly / offline.
// Page loads: network first (always the newest version), falling back to the cached copy offline.
// Built assets (hashed names) and icons: cache first. Firebase traffic is never touched.
const CACHE = 'texora-tracker-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './manifest.webmanifest', './icon-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Newest page from the network, but on slow mobile data don't wait more than 2.5s: open the saved copy.
    const network = fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put('./', copy));
      return res;
    });
    const slow = new Promise((resolve) => { setTimeout(() => caches.match('./').then((hit) => hit && resolve(hit)), 2500); });
    event.respondWith(Promise.race([network, slow]).catch(() => caches.match('./')));
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(async (c) => {
          await c.put(req, copy);
          // Each deploy brings a new hashed bundle; drop the copies of older ones so phones don't fill up.
          const ext = url.pathname.split('.').pop();
          if (!url.pathname.includes('/assets/')) return;
          const old = (await c.keys()).filter((k) => {
            const p = new URL(k.url).pathname;
            return p.includes('/assets/') && p.endsWith(`.${ext}`) && p !== url.pathname;
          });
          await Promise.all(old.map((k) => c.delete(k)));
        });
      }
      return res;
    })),
  );
});
