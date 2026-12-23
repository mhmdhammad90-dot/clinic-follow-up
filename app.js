// Runs the page without a server: everything is kept in this device's IndexedDB.
(() => {
  const open = new Promise((ok, no) => {
    const q = indexedDB.open('clinic-follow-up', 1);
    q.onupgradeneeded = () => { q.result.createObjectStore('docs'); q.result.createObjectStore('blobs'); };
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
  const run = async (store, fn) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction(store, 'readwrite'); fn(t.objectStore(store)); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); }); };
  const all = async store => { const d = await open; return new Promise((ok, no) => { const m = new Map(), q = d.transaction(store).objectStore(store).openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return ok(m); m.set(c.key, c.value); c.continue(); }; q.onerror = () => no(q.error); }); };

  const docs = new Map(), urls = new Map(), subs = new Set();
  const loaded = (async () => { for (const [k, v] of await all('docs')) docs.set(k, v); for (const [k, v] of await all('blobs')) urls.set(k, URL.createObjectURL(v)); })();
  const fire = () => subs.forEach(f => f());
  const col = n => { const P = n + '/'; return { docs: [...docs].filter(([k]) => k.startsWith(P)).map(([k, v]) => ({ id: k.slice(P.length), data: () => v })) }; };
  const watch = (read, next, err) => { const f = () => next(read()); loaded.then(() => { subs.add(f); f(); }, e => err && err(e)); return () => subs.delete(f); };
  const db = {
    collection: n => ({ onSnapshot: (f, e) => watch(() => col(n), f, e) }),
    doc: p => ({
      set: async v => { v = JSON.parse(JSON.stringify(v)); await run('docs', s => s.put(v, p)); docs.set(p, v); fire(); },
      delete: async () => { await run('docs', s => s.delete(p)); docs.delete(p); fire(); },
      onSnapshot: (f, e) => watch(() => ({ exists: docs.has(p), data: () => docs.get(p) }), f, e)
    })
  };
  const TYPES = { json: 'application/json', csv: 'text/csv', ics: 'text/calendar' };
  const downloads = { save: async ({ filename, data }) => {
    const f = new File([data], filename, { type: TYPES[filename.split('.').pop()] || 'application/octet-stream' });
    const phone = matchMedia('(pointer:coarse)').matches;
    if (phone && navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return { status: 'saved' }; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); return { status: 'saved' };
  } };
  const assets = {
    upload: async b => { const id = crypto.randomUUID(); await run('blobs', s => s.put(b, id)); urls.set(id, URL.createObjectURL(b)); return { id, contentType: b.type }; },
    delete: async id => { await run('blobs', s => s.delete(id)); urls.delete(id); return { deleted: true }; }
  };
  window.localBlob = id => urls.get(id) || '';
  const caps = { db, downloads, assets, user: { canEdit: async () => true } };
  window.claude = { use: async n => caps[n] || null };

  // ---- notifications: only counts are shown, never a clinic's name
  let count = 0, told = new Set();
  try { told = new Set(JSON.parse(localStorage.getItem('clinic-told') || '[]')); } catch (e) {}
  const can = () => 'Notification' in window && Notification.permission === 'granted';
  const badge = () => { try { count ? navigator.setAppBadge?.(count)?.catch(() => {}) : navigator.clearAppBadge?.()?.catch(() => {}); } catch (e) {} };
  let wait = 0;
  window.appAlerts = a => {
    clearTimeout(wait); wait = setTimeout(async () => {
      const fresh = a.filter(x => x.fresh); count = fresh.length; badge();
      const add = fresh.filter(x => !told.has(x.u)); if (!add.length || !can()) return;
      add.forEach(x => told.add(x.u)); try { localStorage.setItem('clinic-told', JSON.stringify([...told].slice(-300))); } catch (e) {}
      const reg = await navigator.serviceWorker?.ready;
      reg?.showNotification('متابعة العيادات', { body: 'تنبيهات جديدة تحتاج متابعة: ' + add.length, icon: 'icon-192.png', tag: 'alerts', lang: 'ar', dir: 'rtl' });
    }, 1800);
  };

  const KEY = /^(clinics|licenses|staff|ops|places|crew|settings)\/[A-Za-z0-9_-]{1,80}$/;
  const parse = t => {
    const j = JSON.parse(t); if (j?.app !== 'clinic-follow-up' || !j.docs || typeof j.docs !== 'object') throw 0;
    const e = Object.entries(j.docs); if (!e.length || e.length > 5000 || !e.every(([k, v]) => KEY.test(k) && v && typeof v === 'object' && !Array.isArray(v))) throw 0;
    return e;
  };
  addEventListener('DOMContentLoaded', () => {
    const $ = i => document.getElementById(i), say = m => window.appToast?.(m); let ready = null;
    const pick = () => $('imp').click();
    $('impB').onclick = $('startI').onclick = pick;
    const put = async e => {
      const keep = [...docs.keys()].filter(k => k.startsWith('scans/')), next = new Set(e.map(x => x[0]));
      await run('docs', s => { for (const k of docs.keys()) if (!next.has(k) && !keep.includes(k)) s.delete(k); for (const [k, v] of e) s.put(v, k); });
      for (const k of [...docs.keys()]) if (!next.has(k) && !keep.includes(k)) docs.delete(k); for (const [k, v] of e) docs.set(k, v);
      fire(); $('dD').close(); $('sure').hidden = true; ready = null; say('اكتمل استيراد البيانات.'); navigator.storage?.persist?.();
    };
    $('imp').onchange = async ev => {
      const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
      take(await f.text().catch(() => ''), 'الملف غير صالح. اختر ملف JSON الذي نزّلته من اللوحة أو من هذا التطبيق.');
    };
    const take = async (text, bad) => {
      let e; try { e = parse(text.trim().replace(/^\uFEFF/, '')); } catch (x) { say(bad); return false; }
      try { await loaded; if (![...docs.keys()].some(k => k.startsWith('clinics/'))) return await put(e); ready = e; $('sure').hidden = false; if (!$('dD').open) $('dD').showModal(); $('sure').scrollIntoView(); return true; } catch (x) { say('لم يكتمل الاستيراد. أعد المحاولة.'); return false; }
    };
    const box = () => { if (!$('dD').open) $('dD').showModal(); $('pasBox').hidden = false; $('pasT').value = ''; $('pasT').focus(); };
    $('pasB').onclick = $('startP').onclick = async () => { let t = ''; try { t = await navigator.clipboard.readText(); } catch (x) {} if (!t.includes('clinic-follow-up')) { box(); return say('لم أجد البيانات المنسوخة. انسخها من اللوحة ثم الصقها في المربع.'); } take(t, 'البيانات المنسوخة غير مكتملة. انسخها من اللوحة مرة أخرى.'); };
    $('pasO').onclick = async () => { if (await take($('pasT').value, 'النص غير مكتمل. انسخ البيانات من اللوحة مرة أخرى.') !== false) { $('pasT').value = ''; $('pasBox').hidden = true; } };
    $('sureB').onclick = () => ready && put(ready).catch(() => say('لم يكتمل الاستيراد. أعد المحاولة.'));
    watch(() => col('clinics').docs.length, n => $('start').hidden = n > 0);

    const alone = matchMedia('(display-mode:standalone)').matches || navigator.standalone, ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    $('inst').hidden = !!alone; if (ios) $('instT').textContent = 'افتح الصفحة في Safari، ثم «مشاركة» ← «إضافة إلى الشاشة الرئيسية». بعدها افتح التطبيق من أيقونته واستورد البيانات من داخله.';
    let ask = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; $('instB').hidden = false; });
    $('instB').onclick = async () => { await ask?.prompt(); $('instB').hidden = true; }; addEventListener('appinstalled', () => $('inst').hidden = true);

    const note = () => { const has = 'Notification' in window; $('nB').hidden = !has || Notification.permission !== 'default'; $('nT').textContent = !has ? (ios ? 'أضف التطبيق للشاشة الرئيسية وافتحه منها لتفعيل الإشعارات.' : 'هذا المتصفح لا يدعم الإشعارات.') : Notification.permission === 'granted' ? 'الإشعارات مفعّلة. تصلك عند فتح التطبيق، وللتذكير وهو مغلق استخدم التقويم من الجرس.' : Notification.permission === 'denied' ? 'الإشعارات مرفوضة. فعّلها من إعدادات الجوال.' : 'تظهر عند فتح التطبيق بعدد التنبيهات الجديدة فقط، بدون أسماء.'; };
    const back = async () => { try { const g = await navigator.serviceWorker.ready; if (can() && g.periodicSync && (await navigator.permissions.query({ name: 'periodic-background-sync' })).state === 'granted') await g.periodicSync.register('check', { minInterval: 864e5 }); } catch (e) {} };
    $('nB').onclick = async () => { await Notification.requestPermission(); note(); back(); fire(); }; note();
    if ('serviceWorker' in navigator) { const had = !!navigator.serviceWorker.controller; let once = 0; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once++ && !document.querySelector('dialog[open]')) location.reload(); }); }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(back).catch(() => {});
  });
})();
