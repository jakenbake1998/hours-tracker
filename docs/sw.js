// Keeps the app opening with no signal. Data goes straight to Supabase and is never cached here.
const V = 'hours-v15';
const SHELL = ['./', 'index.html', 'styles.css?v=15', 'supabase.js', 'importer.js?v=15', 'store.js?v=15', 'app.js?v=15', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // network first so updates arrive; cached copy when offline
  // only good responses are kept, and only a page load falls back to the app page (never a script)
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: false }).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
