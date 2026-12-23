// Connects the page to its private database and keeps a copy on this device for offline reading.
(() => {
  const open = new Promise((ok, no) => {
    const q = indexedDB.open('clinic-follow-up', 1);
    q.onupgradeneeded = () => { q.result.createObjectStore('docs'); q.result.createObjectStore('blobs'); };
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
  const run = async (store, fn) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction(store, 'readwrite'); fn(t.objectStore(store)); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); }); };
  const all = async store => { const d = await open; return new Promise((ok, no) => { const m = new Map(), q = d.transaction(store).objectStore(store).openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return ok(m); m.set(c.key, c.value); c.continue(); }; q.onerror = () => no(q.error); }); };

  // The key below is Supabase's public key: it opens nothing by itself. The database returns rows only to a signed-in account listed in clinic_members.
  const URL_ = 'https://gmzdlnapsgxidxotdazp.supabase.co', KEY_ = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdtemRsbmFwc2d4aWR4b3RkYXpwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQzMTE5NjQsImV4cCI6MjEwOTg4Nzk2NH0.CSg-c-mKWB13NF5R_aqVmHt-WSvFoEQJiZ3evtn6M2I';
  const sb = window.supabase.createClient(URL_, KEY_, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'clinic-auth' } });
  const docs = new Map(), subs = new Set(); let go, loaded = new Promise(r => go = r), user = null, live = null, busy = null;
  const fire = () => subs.forEach(f => f());
  const col = n => { const P = n + '/'; return { docs: [...docs].filter(([k]) => k.startsWith(P)).map(([k, v]) => ({ id: k.slice(P.length), data: () => v })) }; };
  const watch = (read, next) => { const f = () => next(read()); loaded.then(() => { subs.add(f); f(); }); return () => subs.delete(f); };
  const cache = () => run('docs', s => { s.clear(); for (const [k, v] of docs) s.put(v, k); }).catch(() => {});
  const sync = () => busy ||= (async () => {
    try { const { data, error } = await sb.from('clinic_records').select('path,data').limit(5000); if (error) throw error;
      docs.clear(); for (const r of data) docs.set(r.path, r.data); await cache(); go(); fire(); return true;
    } catch (e) { return false; } finally { busy = null; }
  })();
  const db = {
    collection: n => ({ onSnapshot: f => watch(() => col(n), f) }),
    doc: p => ({
      set: async v => { v = JSON.parse(JSON.stringify(v)); const { error } = await sb.from('clinic_records').upsert({ path: p, data: v, updated_at: new Date().toISOString() }); if (error) throw error; docs.set(p, v); run('docs', s => s.put(v, p)).catch(() => {}); fire(); },
      delete: async () => { const { error } = await sb.from('clinic_records').delete().eq('path', p); if (error) throw error; docs.delete(p); run('docs', s => s.delete(p)).catch(() => {}); fire(); },
      onSnapshot: f => watch(() => ({ exists: docs.has(p), data: () => docs.get(p) }), f)
    })
  };
  const TYPES = { json: 'application/json', csv: 'text/csv', ics: 'text/calendar' };
  const downloads = { save: async ({ filename, data }) => {
    const f = new File([data], filename, { type: TYPES[filename.split('.').pop()] || 'application/octet-stream' });
    const phone = matchMedia('(pointer:coarse)').matches;
    if (phone && navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return { status: 'saved' }; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); return { status: 'saved' };
  } };
  const caps = { db, downloads, user: { canEdit: async () => true } };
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
    // ---- sign-in
    const note1 = (m, bad) => { $('lgM').textContent = m; $('lgM').className = bad ? 'err' : 'small'; };
    const show = on => { $('login').hidden = !on; document.body.style.overflow = on ? 'hidden' : ''; };
    try { $('lg-email').value = localStorage.getItem('clinic-email') || ''; } catch (e) {}
    const net = e => /fetch|network|load failed/i.test(e?.message || '') ? 'تعذّر الاتصال. تأكد من الإنترنت.' : null;
    const enter = async s => {
      if (user === s.user.id) return; user = s.user.id;
      const { data, error } = await sb.rpc('clinic_access');
      if (!error && !data) { user = null; await run('docs', x => x.clear()).catch(() => {}); await sb.auth.signOut({ scope: 'local' }); show(true); return note1('هذا الحساب غير مصرّح له بفتح الموقع.', true); }
      show(false); $('who').textContent = s.user.email; try { localStorage.setItem('clinic-in', '1'); localStorage.setItem('clinic-email', s.user.email); } catch (e) {} navigator.storage?.persist?.();
      if (!docs.size) { for (const [k, v] of await all('docs').catch(() => new Map())) docs.set(k, v); if (docs.size) { go(); fire(); } }
      if (!await sync()) say('تعذّر تحديث البيانات. المعروض آخر نسخة محفوظة على هذا الجهاز.');
      live ||= sb.channel('clinic-live').on('postgres_changes', { event: '*', schema: 'public', table: 'clinic_records' }, () => { clearTimeout(live.t); live.t = setTimeout(sync, 500); }).subscribe();
    };
    sb.auth.onAuthStateChange((ev, s) => setTimeout(() => { if (s) enter(s).catch(() => {}); else if (ev === 'SIGNED_OUT') { user = null; show(true); } }, 0));
    sb.auth.getSession().then(async ({ data }) => {
      if (data.session) return;
      let was = false; try { was = !!localStorage.getItem('clinic-in'); } catch (e) {}
      if (!navigator.onLine && was) { for (const [k, v] of await all('docs').catch(() => new Map())) docs.set(k, v); if (docs.size) { go(); fire(); return say('أنت بدون إنترنت. المعروض آخر نسخة محفوظة، والتعديل غير متاح.'); } }
      show(true);
    });
    $('lgF').onsubmit = async e => { e.preventDefault(); const email = $('lg-email').value.trim(), password = $('lg-pass').value; if (!email || !password) return note1('اكتب البريد وكلمة المرور.', true);
      note1('جارٍ الدخول…'); const { error } = await sb.auth.signInWithPassword({ email, password }); $('lg-pass').value = ''; note1(error ? net(error) || 'البريد أو كلمة المرور غير صحيحة. إذا لم تنشئ كلمة مرور بعد، اطلب رابط الدخول.' : '', !!error); };
    $('lgL').onclick = async () => { const email = $('lg-email').value.trim(); if (!email) return note1('اكتب بريدك أولاً.', true); $('lgL').disabled = true; note1('جارٍ الإرسال…');
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } }); $('lgL').disabled = false;
      note1(error ? net(error) || (/rate|seconds/i.test(error.message) ? 'أُرسل رابط قبل قليل. انتظر دقيقة ثم حاول مرة أخرى.' : 'لم يُرسل الرابط. تأكد من البريد.') : 'أُرسل الرابط. افتح رسالة Gmail من هذا الجهاز واضغط الرابط.', !!error); if (!error) $('lgP').hidden = false; };
    $('lgP').style.display = ''; $('lgP').hidden = true;
    $('lgV').onclick = async () => { let h = '', ty = 'email'; try { let u = new URL($('lg-link').value.trim()); const q = u.searchParams.get('q') || u.searchParams.get('url'); if (/google\.com$/.test(u.hostname) && q) u = new URL(q); h = u.searchParams.get('token_hash') || u.searchParams.get('token') || ''; ty = u.searchParams.get('type') || 'email'; } catch (e) {} if (!h) return note1('الصق رابط الدخول كاملاً كما وصلك في الرسالة.', true);
      note1('جارٍ الدخول…'); const { error } = await sb.auth.verifyOtp({ token_hash: h, type: ty }); $('lg-link').value = ''; note1(error ? net(error) || 'الرابط منتهٍ أو استُخدم من قبل. اطلب رابطاً جديداً.' : '', !!error); };
    $('lgG').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    fetch(URL_ + '/auth/v1/settings', { headers: { apikey: KEY_ } }).then(r => r.json()).then(j => $('lgG').hidden = !j.external?.google).catch(() => {});
    $('pwB').onclick = async () => { const p = $('pw-new').value; if (p.length < 10) return say('اختر كلمة مرور من 10 أحرف على الأقل.'); const { error } = await sb.auth.updateUser({ password: p }); $('pw-new').value = ''; say(error ? 'لم تُحفظ كلمة المرور. اخرج وادخل من جديد برابط البريد ثم أعد المحاولة.' : 'حُفظت كلمة المرور. استخدمها للدخول من التطبيق.'); };
    $('outB').onclick = async () => { await run('docs', s => s.clear()).catch(() => {}); try { localStorage.removeItem('clinic-in'); } catch (e) {} await sb.auth.signOut({ scope: 'local' }).catch(() => {}); location.reload(); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && user) sync(); });
    // ---- restore from a backup file
    $('impB').onclick = () => $('imp').click();
    $('imp').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { ready = parse((await f.text()).trim()); } catch (x) { return say('الملف غير صالح. اختر ملف نسخة احتياطية من هذا الموقع.'); } $('sure').hidden = false; $('sure').scrollIntoView(); };
    $('sureB').onclick = async () => { if (!ready) return; const keep = new Set(ready.map(x => x[0])), gone = [...docs.keys()].filter(k => !keep.has(k));
      const a = await sb.from('clinic_records').upsert(ready.map(([path, data]) => ({ path, data }))); if (a.error) return say('لم تكتمل الاستعادة. أعد المحاولة.');
      if (gone.length) { const d = await sb.from('clinic_records').delete().in('path', gone); if (d.error) return say('لم تكتمل الاستعادة. أعد المحاولة.'); }
      ready = null; $('sure').hidden = true; $('dD').close(); await sync(); say('اكتملت استعادة البيانات.'); };

    const alone = matchMedia('(display-mode:standalone)').matches || navigator.standalone, ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    $('inst').hidden = !!alone; if (ios) $('instT').textContent = 'افتح الصفحة في Safari، ثم «مشاركة» ← «إضافة إلى الشاشة الرئيسية». بعدها افتح التطبيق من أيقونته واطلب رابط الدخول، ثم انسخه من Gmail والصقه في التطبيق.';
    let ask = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; $('instB').hidden = false; });
    $('instB').onclick = async () => { await ask?.prompt(); $('instB').hidden = true; }; addEventListener('appinstalled', () => $('inst').hidden = true);

    const note = () => { const has = 'Notification' in window; $('nB').hidden = !has || Notification.permission !== 'default'; $('nT').textContent = !has ? (ios ? 'أضف التطبيق للشاشة الرئيسية وافتحه منها لتفعيل الإشعارات.' : 'هذا المتصفح لا يدعم الإشعارات.') : Notification.permission === 'granted' ? 'الإشعارات مفعّلة. تصلك عند فتح التطبيق، وللتذكير وهو مغلق استخدم التقويم من الجرس.' : Notification.permission === 'denied' ? 'الإشعارات مرفوضة. فعّلها من إعدادات الجوال.' : 'تظهر عند فتح التطبيق بعدد التنبيهات الجديدة فقط، بدون أسماء.'; };
    const back = async () => { try { const g = await navigator.serviceWorker.ready; if (can() && g.periodicSync && (await navigator.permissions.query({ name: 'periodic-background-sync' })).state === 'granted') await g.periodicSync.register('check', { minInterval: 864e5 }); } catch (e) {} };
    $('nB').onclick = async () => { await Notification.requestPermission(); note(); back(); fire(); }; note();
    if ('serviceWorker' in navigator) { const had = !!navigator.serviceWorker.controller; let once = 0; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once++ && !document.querySelector('dialog[open]')) location.reload(); }); }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(back).catch(() => {});
  });
})();
