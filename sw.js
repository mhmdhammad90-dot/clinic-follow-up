const V = 'clinic-v7', SHELL = ['./', 'index.html', 'app.js', 'supabase.js', 'fonts.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'fonts/arabic-400.woff2','fonts/latin-400.woff2','fonts/arabic-500.woff2','fonts/latin-500.woff2','fonts/arabic-700.woff2','fonts/latin-700.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('clinic-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// opens from the phone's own copy at once; a new version replaces it when V changes
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(async c => (await c.match(e.request.mode === 'navigate' ? 'index.html' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
const docs = () => new Promise((ok, no) => { const q = indexedDB.open('clinic-follow-up', 1); q.onerror = () => no(q.error); q.onupgradeneeded = () => q.transaction.abort(); q.onsuccess = () => { const m = {}, r = q.result.transaction('docs').objectStore('docs').openCursor(); r.onsuccess = () => { const c = r.result; if (!c) { q.result.close(); return ok(m); } m[c.key] = c.value; c.continue(); }; r.onerror = () => no(r.error); }; });
async function check() {
  const m = await docs(), lim = +m['settings/alerts']?.urgent || 30, t = new Date(), t0 = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  const left = s => { const x = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return x ? Math.round((new Date(+x[1], x[2] - 1, +x[3]) - t0) / 864e5) : null; };
  let lic = 0, op = 0;
  for (const [k, v] of Object.entries(m)) { if (k.startsWith('licenses/')) { const n = left(v.expiry); if (n !== null && n <= lim) lic++; } if (k.startsWith('ops/') && v.state !== 'مكتمل') { const n = left(v.due); if (n !== null && n <= 0) op++; } }
  if (lic || op) await self.registration.showNotification('متابعة العيادات', { body: [lic && 'تراخيص منتهية أو عاجلة: ' + lic, op && 'متابعات حلّ موعدها: ' + op].filter(Boolean).join('، '), icon: 'icon-192.png', tag: 'daily', lang: 'ar', dir: 'rtl' });
}
self.addEventListener('periodicsync', e => { if (e.tag === 'check') e.waitUntil(check()); });
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then(w => w[0] ? w[0].focus() : self.clients.openWindow('./'))); });
