/* ==========================================================================
   NARA — from naram: soft, smooth.
   A static, on-device skin care prototype. No backend, no analytics, no
   third-party scripts. All data lives in localStorage (nara:*) and IndexedDB.
   ========================================================================== */
'use strict';

const APP_VERSION = '1.24.1';
const LAUNCH_LOADER = true; // the thin loading bar on the start-up animation; set to false to hide it

/* ---------- Small helpers ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const todayKey = () => dkey(new Date());
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtDate = (k, opts = { day: 'numeric', month: 'short' }) => parseKey(k).toLocaleDateString('en-GB', opts);

/* ---------- Storage (everything namespaced under nara:) ---------- */
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem('nara:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('nara:' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('nara:' + k); },
};
const uid = () => LS.get('session');
// Someone without an account takes the quiz as a guest; signing up moves it into their account.
const GUEST = 'guest';
const who = () => uid() || GUEST;
const U = { // per-user keys: nara:u:<id>:<key>
  get(k, d = null) { return LS.get(`u:${who()}:${k}`, d); },
  set(k, v) { LS.set(`u:${who()}:${k}`, v); window.NaraSync?.touch(k); },
  del(k) { LS.del(`u:${who()}:${k}`); window.NaraSync?.touch(k); },
};
const guestKeys = () => {
  const prefix = `nara:u:${GUEST}:`; const out = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(prefix)) out.push(k.slice(prefix.length)); }
  return out;
};
const guestResults = () => LS.get(`u:${GUEST}:results`);
/* After sign-up or log-in: move a quiz taken before the account into it. An account that already
   has results keeps its own. Returns true when guest results were moved in. */
function adoptGuest() {
  const keys = guestKeys();
  if (!keys.length || !uid()) return false;
  const moved = !!guestResults() && !U.get('results');
  if (moved) {
    for (const k of keys) if (k !== 'syncMeta') U.set(k, LS.get(`u:${GUEST}:${k}`));
    U.set('introSeen', true);
  }
  for (const k of keys) LS.del(`u:${GUEST}:${k}`);
  return moved;
}
const accounts = () => LS.get('accounts', {});
const me = () => accounts()[uid()] || null;

/* ---------- Password hashing (Web Crypto: PBKDF2 / SHA-256 + random salt) ---------- */
const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));
async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(saltHex), iterations: 150000, hash: 'SHA-256' }, key, 256);
  return toHex(bits);
}
const newSalt = () => toHex(crypto.getRandomValues(new Uint8Array(16)));

/* ---------- Supabase (sign-up, log-in, reminders) ----------
 * Talks to Supabase's REST endpoints with fetch: no third-party script is loaded.
 * Only account details (email, password, first name) and, if you opt in, reminder settings go to Supabase.
 * Quiz answers, skin conditions, photos and check-ins never leave the device.
 * If config.js is empty, Nara falls back to on-device accounts.
 */
const CFG = window.NARA_CONFIG || {};
const SB = {
  on: !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY),
  url: String(CFG.SUPABASE_URL || '').replace(/\/+$/, ''),
  redirectTo() { return location.origin + location.pathname; },
  async req(path, { method = 'POST', body, token, query = '', headers = {} } = {}) {
    const res = await fetch(`${this.url}${path}${query}`, {
      method,
      headers: { apikey: CFG.SUPABASE_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const err = new Error((data && (data.msg || data.error_description || data.message || data.error)) || `Request failed (${res.status})`);
      err.status = res.status; err.code = data && (data.error_code || data.code);
      throw err;
    }
    return data;
  },
  session() { return LS.get('auth'); },
  saveSession(s) {
    const expires_at = s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600);
    LS.set('auth', { access_token: s.access_token, refresh_token: s.refresh_token, expires_at, user: { id: s.user.id, email: s.user.email } });
  },
  async token() {
    const s = this.session();
    if (!s) throw new Error('You are signed out. Please log in again.');
    if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
    const fresh = await this.req('/auth/v1/token', { query: '?grant_type=refresh_token', body: { refresh_token: s.refresh_token } });
    this.saveSession(fresh);
    return fresh.access_token;
  },
  signUp(email, password, data) { return this.req('/auth/v1/signup', { query: `?redirect_to=${encodeURIComponent(this.redirectTo())}`, body: { email, password, data } }); },
  signIn(email, password) { return this.req('/auth/v1/token', { query: '?grant_type=password', body: { email, password } }); },
  recover(email) { return this.req('/auth/v1/recover', { query: `?redirect_to=${encodeURIComponent(this.redirectTo())}`, body: { email } }); },
  getUser(token) { return this.req('/auth/v1/user', { method: 'GET', token }); },
  async updateData(data) { return this.req('/auth/v1/user', { method: 'PUT', token: await this.token(), body: { data } }); },
  async updatePassword(password) { return this.req('/auth/v1/user', { method: 'PUT', token: await this.token(), body: { password } }); },
  async signOut() { try { await this.req('/auth/v1/logout', { token: await this.token() }); } catch {} LS.del('auth'); },
  async deleteAccount() { return this.req('/rest/v1/rpc/delete_user', { token: await this.token(), body: {} }); },
};

function authMessage(e) {
  if (e instanceof TypeError) return "Couldn't reach the server. Check your connection and try again.";
  const c = e.code || ''; const m = e.message || '';
  if (c === 'user_already_exists' || /already registered/i.test(m)) return 'An account with this email already exists. Try logging in.';
  if (c === 'invalid_credentials' || /invalid login/i.test(m)) return 'That email and password do not match.';
  if (c === 'email_not_confirmed' || /not confirmed/i.test(m)) return 'Please confirm your email first: open the link we sent you.';
  if (c === 'over_email_send_rate_limit' || /rate limit/i.test(m)) return 'Too many emails have been sent recently. Please try again in a little while.';
  return m || 'Something went wrong. Please try again.';
}

/* Local profile for a Supabase user (goals, date of birth etc. stay on the device). */
function ensureLocalProfile(user) {
  const all = accounts();
  const email = String(user.email || '').toLowerCase();
  const pending = LS.get(`pending:${email}`);
  const cur = all[user.id] || {};
  all[user.id] = {
    id: user.id, email, remote: true, ageConfirmed13: true,
    firstName: pending?.firstName || cur.firstName || user.user_metadata?.first_name || 'there',
    launchEmail: !!user.user_metadata?.launch_email,
    dob: pending?.dob || cur.dob || null,
    goals: pending?.goals || cur.goals || [],
    createdAt: cur.createdAt || user.created_at || new Date().toISOString(),
  };
  LS.set('accounts', all);
  if (pending) LS.del(`pending:${email}`);
  LS.set('session', user.id);
}
const privacyLine = (cls) => SB.on ? '' : `<p class="privacy-line ${cls}">${SB.on
  ? ''
  : 'Prototype: your data stays on this device only.'}</p>`;

/* ---------- Push reminders ---------- */
const b64urlToBytes = (s) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
// In the iPhone app, reminders use Apple's push service through the Capacitor plugin.
/* Native plugins (iPhone app only). The app build loads Capacitor's core script (capacitor.js), whose
   registerPlugin() connects a name to the native code; plain Capacitor.Plugins is empty without it. */
const capPlugin = (name) => {
  const C = window.Capacitor;
  if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return null;
  if (C.Plugins && C.Plugins[name]) return C.Plugins[name];
  if (typeof C.registerPlugin === 'function' && (C.PluginHeaders || []).some((h) => h.name === name)) return C.registerPlugin(name);
  return null;
};
const PN = () => capPlugin('PushNotifications');
const Push = {
  native() { return isNative() && !!PN(); },
  supported() { return this.native() || ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window); },
  available() { return SB.on && (this.native() || !!CFG.VAPID_PUBLIC_KEY); },
  _perm: 'default',
  /* 'granted' | 'denied' | 'default', synchronous for rendering. Native state is refreshed by checkPerm(). */
  perm() { return this.native() ? this._perm : (window.Notification ? Notification.permission : 'denied'); },
  async checkPerm() {
    if (!this.native()) return this.perm();
    try { const r = await PN().checkPermissions(); this._perm = r.receive === 'granted' ? 'granted' : r.receive === 'denied' ? 'denied' : 'default'; } catch {}
    return this._perm;
  },
  /* Ask Apple for this phone's push token. */
  nativeToken() {
    return new Promise((resolve, reject) => {
      const hs = [];
      const done = (fn, v) => { hs.forEach((h) => h.remove && h.remove()); clearTimeout(t); fn(v); };
      const t = setTimeout(() => done(reject, new Error("Apple didn't answer. Check your connection and try again.")), 15000);
      Promise.all([
        PN().addListener('registration', (tok) => { LS.set('apnsToken', tok.value); done(resolve, tok.value); }),
        PN().addListener('registrationError', (e) => done(reject, new Error('This phone could not register for notifications' + (e?.error ? `: ${e.error}` : '.')))),
      ]).then((h) => { hs.push(...h); return PN().register(); }).catch((e) => done(reject, e));
    });
  },
  async endpointBody(create) {
    if (this.native()) {
      const tok = (!create && LS.get('apnsToken')) || await this.nativeToken();
      return { endpoint: `apns:${tok}`, p256dh: '', auth: '', platform: 'ios' };
    }
    const j = (await this.subscription(true)).toJSON();
    return { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, platform: 'web' };
  },
  prefs() { return { enabled: false, amOn: true, am: '08:00', pmOn: true, pm: '21:30', ...(U.get('reminders') || {}) }; },
  async subscription(create) {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(CFG.VAPID_PUBLIC_KEY) });
    return sub;
  },
  async enable(prefs) {
    if (this.native()) {
      const r = await PN().requestPermissions();
      this._perm = r.receive === 'granted' ? 'granted' : r.receive === 'denied' ? 'denied' : 'default';
      if (this._perm !== 'granted') throw new Error(this._perm === 'denied'
        ? 'Notifications are off for Nara. Turn them on in Settings → Notifications → Nara, then try again.'
        : 'Notifications were not allowed.');
      await this.save({ ...prefs, enabled: true }, null, true);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied'
      ? 'Notifications are blocked for Nara. Allow them in your browser or phone settings, then try again.'
      : 'Notifications were not allowed.');
    await this.save({ ...prefs, enabled: true });
  },
  async save(prefs, _unused, fresh = false) {
    const ep = await this.endpointBody(fresh);
    await SB.req('/rest/v1/push_subscriptions', {
      query: '?on_conflict=endpoint', token: await SB.token(),
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        user_id: SB.session().user.id, ...ep,
        am_enabled: prefs.amOn, am_time: prefs.am, pm_enabled: prefs.pmOn, pm_time: prefs.pm,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', updated_at: new Date().toISOString(),
      },
    });
    U.set('reminders', prefs);
    U.set('pushSyncedOn', todayKey());
  },
  async disable() {
    U.set('reminders', { ...this.prefs(), enabled: false });
    if (this.native()) {
      const tok = LS.get('apnsToken');
      if (tok && SB.on && SB.session()) {
        await SB.req('/rest/v1/push_subscriptions', { method: 'DELETE', query: `?endpoint=eq.${encodeURIComponent('apns:' + tok)}`, token: await SB.token(), headers: { Prefer: 'return=minimal' } });
      }
      return;
    }
    if (!this.supported()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (!sub) return;
    if (SB.on && SB.session()) {
      await SB.req('/rest/v1/push_subscriptions', { method: 'DELETE', query: `?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, token: await SB.token(), headers: { Prefer: 'return=minimal' } });
    }
    await sub.unsubscribe();
  },
  async test(delay = 15) { return SB.req('/functions/v1/send-reminders', { token: await SB.token(), body: { test: true, delay, wait: true } }); },
  /* Once a day: refresh the time zone and re-create the subscription if the browser dropped it. */
  async sync() {
    const p = this.prefs();
    if (!p.enabled || !this.available() || !this.supported()) return;
    if (this.native()) await this.checkPerm();
    if (this.perm() !== 'granted') return;
    if (U.get('pushSyncedOn') === todayKey()) return;
    try { await this.save(p); } catch (e) { console.warn('Reminder sync failed', e); }
  },
};

/* ---------- IndexedDB photo store ---------- */
const Photos = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('nara', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ['photos', 'products']) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' }).createIndex('uid', 'uid');
        }
      };
      req.onsuccess = () => { this._db = req.result; this._db.onversionchange = () => { this._db.close(); this._db = null; }; resolve(this._db); };
      req.onerror = () => reject(req.error);
    });
  },
  async tx(mode, fn, store = 'photos') {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const result = fn(t.objectStore(store));
      t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      t.onerror = () => reject(t.error);
    });
  },
  put(date, blob) { return this.tx('readwrite', (s) => s.put({ id: `${uid()}:${date}`, uid: uid(), date, blob, savedAt: Date.now() })); },
  del(date) { return this.tx('readwrite', (s) => s.delete(`${uid()}:${date}`)); },
  async list() {
    const all = await this.tx('readonly', (s) => s.index('uid').getAll(uid()));
    return (all || []).sort((a, b) => a.date.localeCompare(b.date));
  },
  async clearUser(id) {
    for (const store of ['photos', 'products']) {
      const all = await this.tx('readonly', (s) => s.index('uid').getAllKeys(id), store);
      await this.tx('readwrite', (s) => (all || []).forEach((k) => s.delete(k)), store);
    }
  },
  // Product photos (Plus): same database, own store, keyed by product id
  putProduct(id, blob) { return this.tx('readwrite', (s) => s.put({ id: `${uid()}:${id}`, uid: uid(), blob }), 'products'); },
  delProduct(id) { return this.tx('readwrite', (s) => s.delete(`${uid()}:${id}`), 'products'); },
  async productBlobs() {
    const all = await this.tx('readonly', (s) => s.index('uid').getAll(uid()), 'products');
    return Object.fromEntries((all || []).map((r) => [r.id.slice(r.id.indexOf(':') + 1), r.blob]));
  },
  deleteAll() {
    if (this._db) { this._db.close(); this._db = null; }
    return new Promise((resolve) => { const r = indexedDB.deleteDatabase('nara'); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
  },
};

async function compressImage(file) {
  const MAX = 1080;
  let source;
  try { source = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    source = await new Promise((resolve, reject) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image')); };
      img.src = url;
    });
  }
  const w = source.width, h = source.height;
  const scale = Math.min(1, MAX / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source.close) source.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Compression failed'))), 'image/jpeg', 0.8));
}

/* ==========================================================================
   Content
   ========================================================================== */
const TYPES = ['Oily', 'Dry', 'Combination', 'Normal', 'Sensitive'];
/* The quiz reads three things: the base type (how much oil), how sensitive the skin is, and the
 * concerns layered on top (dehydration, breakouts, texture, dullness, dark marks, a damaged barrier).
 * Answers score points: Oily/Dry/Combination/Normal for the type, and sens, dehyd, acne, texture,
 * dull, pigment and barrier for the rest. Habit questions (id bedtime, spf, sleep, hands) hold up a
 * mirror. Firm and honest, never shaming, and no medical claims.
 * QUIZ_VERSION stays 2: older app builds clear people's results when it changes. QUIZ_FORMAT marks
 * this question set. */
const QUIZ_VERSION = 2;
const QUIZ_FORMAT = 3;
const QUESTIONS = [
  { id: 'bare', q: 'Be honest: when did you last see your skin with nothing on it? Wash your face, wait 30 minutes, apply nothing. How does it feel?',
    r: 'Many of us cover our skin before it ever gets a say. You may not actually know what yours is doing.',
    o: [['Tight and dry all over', { Dry: 2 }], ['Shiny all over', { Oily: 2 }], ['Shiny on my forehead and nose, fine elsewhere', { Combination: 2 }],
      ['Shiny, but tight underneath', { Oily: 1, Combination: 1, dehyd: 2 }], ['Comfortable, nothing to report', { Normal: 2 }], ['Itchy, stinging or red', { sens: 2, barrier: 1 }]] },
  { id: 'tissue', q: 'Around midday, press a tissue to your forehead, nose and cheeks. What would it pick up?',
    r: 'Whatever ends up on that tissue has been sitting on your face all morning.',
    o: [['Oil from everywhere it touched', { Oily: 2 }], ['Oil from my forehead and nose only', { Combination: 2 }], ['Nothing, maybe a few dry flakes', { Dry: 2 }], ['Barely a trace', { Normal: 2 }]] },
  { id: 'pinch', q: 'Gently push one cheek upward with a finger. Do fine, crinkly lines appear across it?',
    r: 'Those lines are thirst, not age. Any skin type can be short on water, even oily skin.',
    o: [['Yes, lots of fine lines', { dehyd: 2 }], ['A few', { dehyd: 1 }], ['No, it stays smooth', { Normal: 1 }]] },
  { id: 'moist', q: 'Ten minutes after your moisturizer goes on, how does your skin feel?',
    r: "If your skin drinks everything you give it and still asks for more, it's telling you something.",
    o: [['Tight again, like it drank it all', { dehyd: 2, Dry: 1 }], ['Comfortable', { Normal: 1 }], ['Greasy or heavy', { Oily: 1 }], ['It stings or itches', { sens: 2, barrier: 1 }], ["I don't use moisturizer", { dehyd: 1 }]] },
  { id: 'pores', q: 'Lean into a mirror in daylight. How visible are your pores, especially around your nose?',
    r: 'Daylight is less forgiving than bathroom lighting. That is exactly why it is worth looking.',
    o: [['Barely visible', { Dry: 1, Normal: 1 }], ['Visible on my nose and forehead', { Combination: 1 }], ['Large across most of my face', { Oily: 1 }], ["Clogged, with blackheads that won't shift", { Oily: 1, texture: 1, acne: 1 }]] },
  { id: 'breakouts', q: 'In a normal month, how many breakouts do you actually get?',
    r: "Spots you've stopped counting still count.",
    o: [['Hardly any', {}], ['A few, around my period or stressful weeks', { acne: 1 }], ['Some most weeks', { acne: 3, Oily: 1 }], ['Lots, including deep or painful ones', { acne: 4, Oily: 1 }]] },
  { id: 'feel', multi: true, none: [4], q: 'Run your fingertips across your cheeks and around your nose. What do you feel?',
    r: 'Texture builds so slowly that it is easy to stop seeing it. Your fingertips have not stopped noticing.',
    o: [['Rough or flaky patches', { Dry: 2, texture: 1 }], ["Tiny bumps that aren't spots", { texture: 2 }], ['Smooth in some places, rough in others', { Combination: 1, Dry: 1, texture: 1 }],
      ['Smooth, a little slick', { Oily: 1 }], ['Smooth and even', { Normal: 1 }]] },
  { id: 'glow', multi: true, none: [0], q: 'Look at your face in daylight, late in the day. What is the honest description?',
    r: 'Tired skin is easy to stop noticing when you see it every day.',
    o: [['Even and bright', {}], ['Flat, grey or tired', { dull: 2 }], ['Marks or dark spots that linger long after spots heal', { pigment: 2 }], ['Patches of redness', { sens: 1 }]] },
  { id: 'react', multi: true, none: [0, 4], q: 'Think about the last new product you tried. What did your skin do?',
    r: "If you've been brushing off a reaction, your skin has been telling you something for a while.",
    o: [['Nothing at all', { Normal: 1 }], ['Stung, burned or went red', { sens: 2 }], ['Broke out within a week or two', { acne: 1 }], ["I've reacted to several products", { sens: 3, barrier: 1 }], ["I haven't tried anything new in ages", {}]] },
  { id: 'weather', multi: true, none: [0], q: 'How does your skin react to hot showers, wind, cold air or heat?',
    r: "Small reactions you've learned to live with still count.",
    o: [['It barely notices', { Normal: 1 }], ['Feels tight and dry afterwards', { Dry: 1, dehyd: 1 }], ['Flushes, stings or itches', { sens: 2 }], ['Gets shinier and oilier', { Oily: 1 }]] },
  { id: 'load', q: 'In the last month, how hard have you been working your skin?',
    r: 'Scrubs, acids and retinoids all wear down your skin\u2019s protective layer when they\u2019re used too often. More is not better.',
    o: [['Gently: cleanser, moisturizer, SPF', {}], ['An acid or retinoid a couple of times a week', {}], ['Acids, retinoids or scrubs most days', { barrier: 1 }],
      ['A lot, and now it stings, looks tight and shiny, or red', { barrier: 3, sens: 1 }], ["I don't really have a routine", {}]] },
  { id: 'sting', q: "Does your skin ever sting from things that shouldn't hurt, like water, a plain moisturizer or sunscreen?",
    r: "Stinging from gentle products usually means the skin's protective layer is thin right now.",
    o: [['Never', {}], ['Sometimes, in certain spots', { sens: 1, barrier: 1 }], ['Often', { sens: 2, barrier: 2 }]] },
  { id: 'bedtime', q: 'How many nights a week do you go to bed without washing your face?',
    r: "Everything your skin collected today (oil, sweat, sunscreen, city air) ends up on your pillow tonight if you don't.",
    o: [['None. Every night, without fail', {}], ['One or two', {}], ['Three or more', { acne: 1 }], ["Honestly, I don't keep track", {}]] },
  { id: 'spf', q: 'Did you put on sunscreen today?',
    r: 'UV reaches you through clouds and windows. Sun exposure is one of the biggest drivers of visible skin aging, and it adds up quietly over years of \u201cit\u2019s only cloudy\u201d days.',
    o: [['Yes, I wear it every day', {}], ['Only because it was sunny', {}], ['No, not today', {}], ["I don't own any", {}]] },
  { id: 'sleep', q: 'Last night: how long did you sleep, and how much water did you drink yesterday?',
    r: 'Your skin does much of its repair work overnight. Short nights and too little water tend to show.',
    o: [['7+ hours and plenty of water', {}], ['Somewhere in between', {}], ['Under 6 hours, and barely any water', { dehyd: 1, dull: 1 }]] },
  { id: 'hands', q: 'How often do your hands, or your phone, end up on your face?',
    r: 'Your phone goes everywhere you do: the bathroom, the bus, the table. Then it goes against your cheek.',
    o: [['Constantly. I rest my face on my hands', { acne: 1 }], ['Sometimes', {}], ["Rarely. I'm careful about it", {}]] },
];
const qNum = (id) => QUESTIONS.findIndex((q) => q.id === id) + 1;
const NUM_WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];
const TOTAL_Q = QUESTIONS.length + 1; // + optional conditions question

const CONDITIONS = [
  ['eczema', 'Eczema / atopic dermatitis'],
  ['rosacea', 'Rosacea'],
  ['psoriasis', 'Psoriasis'],
  ['acne', 'Acne'],
  ['pigment', 'Hyperpigmentation or melasma'],
  ['allergy', 'Contact allergies'],
  ['other', 'Other'],
];
const NOT_MEDICAL = "Nara is not a medical service. For diagnosed conditions, follow your dermatologist's advice.";

const TYPE_INFO = {
  Oily: {
    summary: "Your skin makes more oil than it needs. That isn't a flaw: it's active, resilient skin that wants balance, not punishment.",
    facts: [
      'Oily skin often shows fine lines later, because the extra oil helps keep it supple.',
      'Stripping oil with harsh cleansers can push skin to produce even more to compensate.',
      'Oily skin can still be dehydrated. Oil and water are not the same thing.',
      'Heat, humidity and hormones all tend to raise oil production.',
    ],
    principles: [
      ['Cleanse gently, twice a day.', 'A gel or foaming cleanser, never squeaky-clean.'],
      ['Hydrate anyway.', 'Light gels and lotions help keep oil in balance.'],
      ['Exfoliate with intention.', 'A BHA 2–3 times a week keeps pores clear.'],
      ['Choose non-comedogenic textures.', 'Oil-free, lightweight, layered thin.'],
      ['Wear SPF daily.', 'Matte finishes exist; find one you like.'],
    ],
  },
  Dry: {
    summary: "Your skin makes less oil than it needs to hold moisture in. The goal is to protect and replenish its barrier.",
    facts: [
      'Dry skin has fewer natural lipids, so water escapes from it more easily.',
      'Hot showers and foaming cleansers can make tightness worse, fast.',
      'Dry skin can show fine lines earlier, because it has less natural cushioning.',
      'Cold air, wind and indoor heating all pull moisture from the skin.',
    ],
    principles: [
      ['Cleanse softly.', 'A cream or milk cleanser; water alone is fine some mornings.'],
      ['Layer hydration.', 'Serum on damp skin, then a richer cream to seal it in.'],
      ['Feed the barrier.', 'Look for ceramides, glycerin, hyaluronic acid and squalane.'],
      ['Exfoliate rarely.', 'Once a week at most, with a gentle acid.'],
      ['Protect daily.', 'A moisturizing SPF that will not emphasize flakes.'],
    ],
  },
  Combination: {
    summary: "Your skin runs oilier through the T-zone and drier on the cheeks. It's the most common type, and it rewards a balanced approach.",
    facts: [
      'The T-zone has more oil glands than the cheeks, which is why the two behave differently.',
      'Combination skin often shifts with the seasons: oilier in summer, drier in winter.',
      'Treating your whole face as oily can leave your cheeks tight and irritated.',
      'Many people with combination skin assume they are oily, and over-cleanse.',
    ],
    principles: [
      ['Use one gentle cleanser.', 'Low-foam, respectful of both zones.'],
      ['Moisturize everywhere.', 'Light all over; a little more on the cheeks if needed.'],
      ['Target your treatments.', 'BHA on the T-zone only, not the whole face.'],
      ['Lean on niacinamide.', 'It helps balance oil and support the barrier at once.'],
      ['SPF every day.', 'In a light, non-greasy texture.'],
    ],
  },
  Normal: {
    summary: "Your skin is well balanced: not too oily, not too dry, rarely reactive. The work here is protection and consistency.",
    facts: [
      '“Normal” skin still ages, still burns and still benefits from daily care.',
      'Balanced skin is often the easiest to disrupt with too many new products.',
      'Most visible aging comes from cumulative sun exposure, whatever your type.',
      'Skin type can shift with age, stress, climate and hormones. Re-check yearly.',
    ],
    principles: [
      ['Keep it simple.', 'Gentle cleanse, moisturize, protect.'],
      ['Make SPF non-negotiable.', 'It is the most effective long-term step there is.'],
      ['Add one active at a time.', 'Vitamin C in the morning, or a low-strength retinoid at night.'],
      ['Go slowly with new products.', 'One every two weeks, so you can tell what works.'],
      ['Adjust with the seasons.', 'Lighter in summer, richer in winter.'],
    ],
  },
  Sensitive: {
    summary: "Your skin reacts easily, with stinging, redness or itching. It does best with fewer, gentler products and a strong barrier.",
    facts: [
      'Sensitive skin usually has a weaker barrier, which lets irritants in more easily.',
      'Fragrance is one of the most common causes of skin reactions.',
      'Fewer products often means fewer reactions. Simplicity is a strategy.',
      'Stress, heat and sudden temperature changes can all trigger flare-ups.',
    ],
    principles: [
      ['Patch test everything.', 'Inner arm or jawline, for a few days, before your whole face.'],
      ['Choose fragrance-free.', 'Minimal, short ingredient lists.'],
      ['Skip scrubs and strong acids.', 'Let the barrier recover first.'],
      ['Be gentle with water.', 'Lukewarm, and pat dry; never rub.'],
      ['Favor mineral SPF.', 'Zinc oxide tends to be gentler on reactive skin.'],
    ],
  },
};

const TYPE_LINE = {
  Oily: 'Oil across your whole face by midday.',
  Dry: 'Makes too little oil, so it feels tight and loses water easily.',
  Combination: 'An oilier T-zone with drier cheeks.',
  Normal: 'Balanced oil and comfortable most days.',
  Sensitive: 'Reacts easily to products and weather.',
};
const SENSITIVITY = {
  low: { name: 'Not sensitive', line: 'Tolerates most products and weather without fuss.' },
  moderate: { name: 'Mildly sensitive', line: 'Some products and some weather set it off.',
    fact: 'Mildly sensitive skin does best when new products go in one at a time, so you can tell what caused a reaction.',
    principle: ['Introduce slowly.', 'One new product every two weeks, patch tested first.'] },
  high: { name: 'Sensitive', line: 'Reacts easily: stinging, redness or itching.',
    fact: 'Sensitive skin usually has a weaker barrier, which lets irritants in more easily. Fragrance is one of the most common triggers.',
    principle: ['Keep it short and fragrance-free.', 'Fewer products, gentle formulas and a mineral SPF.'] },
};
const CONCERNS = {
  barrier: { name: 'Damaged barrier', line: 'Stinging, tight-shiny or red right now.',
    fact: 'A damaged barrier lets water out and irritants in, which is why even gentle products can sting.',
    principle: ['Pause the strong stuff.', 'Two to four weeks of gentle cleanser, a ceramide moisturizer and SPF before any acids or retinoids again.'] },
  dehydrated: { name: 'Dehydrated', line: 'Short on water, whatever its oil level.',
    fact: 'Dehydration is a lack of water, not oil, so even oily skin can feel tight and show fine lines.',
    principle: ['Hydrate in layers.', 'A hydrating toner or hyaluronic acid on damp skin, then moisturizer to hold the water in.'] },
  acne: { name: 'Acne-prone', line: 'Pores clog and break out easily.',
    fact: 'Breakouts start in pores clogged with oil and dead skin. Picking spreads the inflammation and leaves marks behind.',
    principle: ['Keep pores clear, gently.', 'Salicylic or azelaic acid a few nights a week, and non-comedogenic products.'] },
  texture: { name: 'Textured', line: 'Rough patches or small bumps.',
    fact: 'Most texture is built-up dead skin and clogged pores. It responds to steady, gentle exfoliation, slowly.',
    principle: ['Exfoliate steadily, not hard.', 'A chemical exfoliant two or three nights a week does more than any scrub.'] },
  dull: { name: 'Dull', line: 'Looks flat or tired more often than it should.',
    fact: 'Dullness usually comes from dead skin sitting on the surface and too little water. Both are fixable.',
    principle: ['Bring the glow back.', 'Vitamin C in the morning, and a gentle exfoliant once or twice a week.'] },
  pigment: { name: 'Dark marks', line: 'Marks linger after spots or sun.',
    fact: 'Marks left by breakouts can take months to fade, and each day of unprotected sun darkens them again.',
    principle: ['Protect first, then fade.', 'Daily SPF, then niacinamide, vitamin C or azelaic acid.'] },
};
const CONCERN_ORDER = ['barrier', 'dehydrated', 'acne', 'texture', 'dull', 'pigment'];

/* Everyday signs: the things people notice without knowing why. [sign, why it happens] */
const TYPE_SIGNS = {
  Oily: [
    ['Shine by lunchtime, even after washing', 'Your oil glands are simply more active, so oil is back within hours.'],
    ['Makeup or sunscreen sliding off by afternoon', 'Oil breaks down products sitting on top of it.'],
    ['Blackheads around your nose and chin', 'Extra oil mixes with dead skin and settles in pores.'],
  ],
  Dry: [
    ['Tight right after washing your face', 'Your skin makes less oil to hold water in, so cleansing leaves it bare.'],
    ['Flaky patches around your nose or eyebrows', 'Without enough oil, dead skin dries out and lifts instead of shedding.'],
    ['Foundation that clings to dry spots', 'Makeup settles into rough, dry areas.'],
  ],
  Combination: [
    ['A shiny forehead and nose with tight cheeks', 'Your T-zone has more oil glands than your cheeks.'],
    ['Products that suit one part of your face but not the other', 'A rich cream can clog your T-zone, while a light gel leaves cheeks thirsty.'],
    ['Blackheads on your nose, but dry patches elsewhere', 'Two skin types on one face.'],
  ],
  Normal: [
    ['Skin that mostly behaves', 'Oil and water are in balance, which is why it rarely surprises you.'],
    ['An occasional spot around your period or a stressful week', 'Hormones and stress affect every skin type.'],
    ['Small changes with the seasons', 'A bit drier in winter, a bit shinier in summer.'],
  ],
};
const SENS_SIGNS = {
  moderate: [['New products sometimes sting or turn you pink', 'Your skin reacts to some ingredients, often fragrance or strong acids.']],
  high: [
    ['Stinging or redness from products other people love', 'Your skin barrier lets irritants in more easily.'],
    ['Flushing with heat, wind or spicy food', 'Reactive skin responds quickly to temperature and blood-flow changes.'],
  ],
};
const CONCERN_SIGNS = {
  barrier: [
    ['Even your usual moisturizer stings', 'A damaged barrier has gaps, so ingredients reach nerves they normally wouldn\'t.'],
    ['Shiny but tight at the same time', 'The skin makes oil to make up for the water it is losing.'],
  ],
  dehydrated: [
    ['Fine lines that come and go through the day', 'They are water lines, not wrinkles. They fade once skin is hydrated.'],
    ['Skin that drinks up moisturizer and still feels thirsty', 'It needs water-binding ingredients, not just oil.'],
  ],
  acne: [
    ['Spots in the same places again and again', 'The same pores keep clogging with oil and dead skin.'],
    ['Marks that stay long after a spot heals', 'Inflammation leaves color behind, especially if spots are picked.'],
  ],
  texture: [
    ['Small bumps you can feel more than see', 'Built-up dead skin and lightly clogged pores.'],
    ['Makeup that looks patchy or uneven', 'Products catch on rough areas.'],
  ],
  dull: [
    ['Looking tired even after a good night\'s sleep', 'Dead skin on the surface scatters light instead of reflecting it.'],
    ['A complexion that looks flat in photos', 'Low water and old surface skin both dim your natural glow.'],
  ],
  pigment: [
    ['Dark marks that take months to fade', 'Skin makes extra pigment after inflammation or sun.'],
    ['Spots that darken again after a sunny day', 'UV keeps restarting pigment production.'],
  ],
};
function skinSigns(p) {
  const out = [];
  (p.concerns || []).forEach((c) => (CONCERN_SIGNS[c] || []).forEach((x) => out.push(x)));
  (SENS_SIGNS[p.sensitivity] || []).forEach((x) => out.push(x));
  (TYPE_SIGNS[p.type] || []).forEach((x) => out.push(x));
  return out.slice(0, 7);
}

/* Routine copy per type: [why, product category] or [name, why, product] */
const ROUTINE = {
  Oily: {
    cleanse: ['Clears overnight oil without stripping.', 'Gel or foaming cleanser'],
    tone: ['A light balancing toner on the T-zone.', 'Niacinamide or BHA toner'],
    serumAm: ['Niacinamide helps balance shine through the day.', 'Niacinamide serum'],
    moist: ['Hydration keeps oil production in check.', 'Oil-free gel moisturizer'],
    spf: ['UV is the main cause of visible aging.', 'Matte SPF 30+'],
    pmCleanse: ['Double cleanse', 'Lifts SPF and oil first, then cleans the skin.', 'Cleansing oil or balm, then gel cleanser'],
    treat: ['Treat', 'Exfoliate with BHA 2–3 nights a week to keep pores clear.', 'Salicylic acid (BHA) exfoliant'],
    serumPm: ['Light hydration supports overnight repair.', 'Hyaluronic acid serum'],
    moistPm: ['Seals in hydration without heaviness.', 'Lightweight gel cream'],
  },
  Dry: {
    cleanse: ['Cleans gently and keeps natural oils in place.', 'Cream or milk cleanser'],
    tone: ['A hydrating essence pressed into damp skin.', 'Alcohol-free hydrating toner'],
    serumAm: ['Draws water into the skin before you seal it in.', 'Hyaluronic acid serum'],
    moist: ['Rebuilds the barrier and holds moisture in.', 'Rich cream with ceramides'],
    spf: ['Daily protection, without drying.', 'Moisturizing SPF 30+'],
    pmCleanse: ['Cleanse', 'One gentle cleanse; skip the squeaky-clean feeling.', 'Cream cleanser or cleansing balm'],
    treat: ['Treat', 'Gentle lactic acid once a week for dullness, or skip.', 'Low-strength lactic acid (AHA)'],
    serumPm: ['Replenishes moisture lost during the day.', 'Hyaluronic acid or peptide serum'],
    moistPm: ['Locks in hydration overnight.', 'Rich cream or sleeping balm'],
  },
  Combination: {
    cleanse: ['Balances the T-zone without tightening the cheeks.', 'Gentle low-foam cleanser'],
    tone: ['A balancing toner, T-zone only.', 'Alcohol-free toner'],
    serumAm: ['Balances oil and supports the barrier.', 'Niacinamide serum'],
    moist: ['Light everywhere; a little more on the cheeks.', 'Lightweight lotion'],
    spf: ['Daily UV protection: the step that matters most.', 'Light, non-greasy SPF 30+'],
    pmCleanse: ['Double cleanse', 'Lifts sunscreen first, then cleans the skin.', 'Cleansing balm, then gentle cleanser'],
    treat: ['Treat', 'BHA on the T-zone, 2–3 nights a week.', 'Salicylic acid (BHA), T-zone only'],
    serumPm: ['Hydrates without adding shine.', 'Hyaluronic acid serum'],
    moistPm: ['Seals in hydration; richer on dry areas.', 'Gel-cream moisturizer'],
  },
  Normal: {
    cleanse: ['A gentle start; nothing harsh needed.', 'Gentle gel or cream cleanser'],
    tone: ['A hydrating toner, if you enjoy one.', 'Hydrating toner'],
    serumAm: ['Antioxidants help defend against daily stressors.', 'Vitamin C serum'],
    moist: ['Keeps a balanced barrier balanced.', 'Light daily moisturizer'],
    spf: ['The most effective long-term step for any skin.', 'Broad-spectrum SPF 30+'],
    pmCleanse: ['Cleanse', 'Removes the day: SPF, sweat and pollution.', 'Gentle cleanser'],
    treat: ['Treat', 'A low-strength retinoid 2–3 nights a week, if you want one.', 'Retinol, low strength'],
    serumPm: ['Hydrates while skin repairs overnight.', 'Hyaluronic acid serum'],
    moistPm: ['Comfort and barrier support overnight.', 'Daily moisturizer or light cream'],
  },
  Sensitive: {
    cleanse: ['Lukewarm water and a fragrance-free cleanser.', 'Fragrance-free gentle cleanser'],
    tone: ['Optional, and often best skipped.', 'Soothing, alcohol-free mist'],
    serumAm: ['Calms and supports a fragile barrier.', 'Panthenol or centella serum'],
    moist: ['A strong barrier means fewer reactions.', 'Minimal, fragrance-free cream'],
    spf: ['Mineral filters tend to be gentler on reactive skin.', 'Mineral SPF 30+ (zinc oxide)'],
    pmCleanse: ['Cleanse', 'One gentle cleanse. Pat dry; never rub.', 'Fragrance-free gentle cleanser'],
    treat: ['Calm', 'Skip strong actives and let the barrier recover.', 'Barrier balm or soothing serum'],
    serumPm: ['Soothes and hydrates overnight.', 'Panthenol or ceramide serum'],
    moistPm: ['Seals and protects while you sleep.', 'Fragrance-free barrier cream'],
  },
};
const CORE_STEPS = ['am-cleanse', 'am-moisturize', 'am-spf'];

/* ==========================================================================
   Quiz state & scoring
   ========================================================================== */
const getAnswers = () => U.get('answers', {});
/* The questions changed in 1.2.0 and again in 1.15.0. Answers to an older set no longer line up, so
   they are cleared once. Results from the 1.2.0 quiz are kept: they still work, and the person is
   invited to retake the deeper quiz. */
function migrateQuiz() {
  if (U.get('quizVersion') !== QUIZ_VERSION) {
    if (U.get('answers') || U.get('results')) { U.del('answers'); U.del('results'); U.del('q10'); U.del('quizPos'); }
    U.set('quizVersion', QUIZ_VERSION);
  }
  if (U.get('quizFormat') === QUIZ_FORMAT) return;
  const r = U.get('results');
  if (U.get('answers') && !(r && r.v === QUIZ_FORMAT)) { U.del('answers'); U.del('quizPos'); }
  U.set('quizFormat', QUIZ_FORMAT);
}
const oldResults = () => { const r = getResults(); return !!(r && r.v !== QUIZ_FORMAT); };
function firstUnanswered() {
  const a = getAnswers();
  for (let i = 1; i <= QUESTIONS.length; i++) if (a[i] === undefined) return i;
  return TOTAL_Q;
}
const quizComplete = () => firstUnanswered() > QUESTIONS.length;

/* The options picked for question n, as a list. Older answers were single numbers; the old
   "A bit of all of these" glow answer (index 4) becomes the three it stood for. */
function picksFor(n, v = getAnswers()[n]) {
  if (v === undefined || v === null) return [];
  if (QUESTIONS[n - 1]?.id === 'glow' && v === 4) return [1, 2, 3];
  return Array.isArray(v) ? v : [v];
}

function computeResults() {
  const a = getAnswers();
  const pts = {};
  QUESTIONS.forEach((q, i) => {
    // Several picks on one question: each score counts once, at its highest, so ticking more
    // boxes can't inflate a result.
    const best = {};
    for (const pick of picksFor(i + 1, a[i + 1])) for (const [k, v] of Object.entries(q.o[pick]?.[1] || {})) best[k] = Math.max(best[k] || 0, v);
    for (const [k, v] of Object.entries(best)) pts[k] = (pts[k] || 0) + v;
  });
  const P = (k) => pts[k] || 0;
  // Base type: most points wins; ties go to what the bare-skin and tissue tests said, then a fixed order.
  const BASE = ['Oily', 'Dry', 'Combination', 'Normal'];
  const hint = (id) => Object.keys(QUESTIONS[qNum(id) - 1].o[picksFor(qNum(id), a[qNum(id)])[0]]?.[1] || {}).find((k) => BASE.includes(k));
  const order = [hint('bare'), hint('tissue'), 'Combination', 'Normal', 'Oily', 'Dry'].filter(Boolean);
  const max = Math.max(...BASE.map(P));
  let type = order.find((t) => P(t) === max) || 'Normal';
  // Clear signs of both oil and dryness, in different places: that is combination skin.
  if ((type === 'Oily' && P('Dry') >= 2) || (type === 'Dry' && P('Oily') >= 2)) type = 'Combination';
  const sensitivity = P('sens') >= 5 ? 'high' : P('sens') >= 2 ? 'moderate' : 'low';
  const need = { barrier: 4, dehydrated: 2, acne: 3, texture: 2, dull: 2, pigment: 2 };
  const key = { dehydrated: 'dehyd' };
  const concerns = CONCERN_ORDER.filter((c) => P(key[c] || c) >= need[c]);
  const label = sensitivity === 'low' ? type : `${type}, ${SENSITIVITY[sensitivity].name.toLowerCase()}`;
  return { v: QUIZ_FORMAT, type, sensitivity, sensitive: sensitivity !== 'low', concerns, label, scores: pts, at: new Date().toISOString() };
}
function finalizeQuiz() {
  if (!quizComplete()) return false;
  U.set('results', computeResults());
  return true;
}
const getResults = () => U.get('results');
const getConditions = () => U.get('conditions'); // { items: [], other: '', consentAt }

/* Effective profile used to tailor everything */
function skinProfile() {
  const r = getResults();
  const c = getConditions();
  const items = c?.items || [];
  const sensitivity = r?.sensitivity || (r && r.type === 'Sensitive' ? 'high' : r?.sensitive ? 'moderate' : 'low');
  return {
    personalized: !!r,
    type: r?.type || 'Normal',
    sensitivity,
    sensitive: sensitivity !== 'low',
    concerns: r?.concerns || [],
    label: r?.label || null,
    conditions: items,
    other: c?.other || '',
  };
}

function conditionNotes(p) {
  const notes = [];
  const has = (k) => p.conditions.includes(k);
  if (has('eczema')) notes.push(['Eczema', 'Fragrance-free products only, with a focus on barrier repair: ceramides and creamy, gentle textures. Exfoliating acids are removed from your routine.']);
  if (has('rosacea')) notes.push(['Rosacea', 'Avoid harsh exfoliants, scrubs and alcohol-heavy toners. Mineral sunscreen tends to be gentler; lukewarm water only.']);
  if (has('psoriasis')) notes.push(['Psoriasis', 'Keep skin well moisturized with thick, fragrance-free creams, and never scrub patches.']);
  if (has('acne')) notes.push(['Acne', 'Choose non-comedogenic products. Salicylic acid or benzoyl peroxide can be added to the Treat step. Try not to pick.']);
  if (has('pigment')) notes.push(['Hyperpigmentation', 'Daily SPF matters even more. Vitamin C, niacinamide or azelaic acid can help even out tone over time.']);
  if (has('allergy')) notes.push(['Contact allergies', 'Patch test every new product and favor fragrance-free formulas with short ingredient lists.']);
  if (has('other') && p.other) notes.push(['Also noted', `You mentioned “${p.other}”. Introduce new products slowly and patch test each one.`]);
  return notes;
}

function excludedFlags(p) {
  const f = new Set();
  const has = (k) => p.conditions.includes(k);
  if (p.sensitive) f.add('fragrance');
  if ((p.concerns || []).includes('barrier')) ['fragrance', 'acid', 'retinoid'].forEach((x) => f.add(x));
  if (has('eczema')) ['fragrance', 'acid', 'retinoid'].forEach((x) => f.add(x));
  if (has('rosacea')) ['fragrance', 'acid', 'alcohol', 'retinoid'].forEach((x) => f.add(x));
  if (has('psoriasis') || has('allergy')) f.add('fragrance');
  return f;
}

/* Sensitive or barrier-damaged skin starts from the gentle routine, whatever its oil level. */
const routineBase = (p) => (p.sensitivity === 'high' || (p.concerns || []).includes('barrier') ? 'Sensitive' : p.type);
function buildRoutine(p) {
  const R = ROUTINE[routineBase(p)];
  const has = (k) => p.conditions.includes(k);
  const hasC = (k) => (p.concerns || []).includes(k);
  const am = [
    { id: 'am-cleanse', name: 'Cleanse', why: R.cleanse[0], prod: R.cleanse[1], core: true },
    { id: 'am-tone', name: 'Tone', why: R.tone[0], prod: R.tone[1], optional: true },
    { id: 'am-serum', name: 'Serum', why: R.serumAm[0], prod: R.serumAm[1] },
    { id: 'am-moisturize', name: 'Moisturize', why: R.moist[0], prod: R.moist[1], core: true },
    { id: 'am-spf', name: 'SPF', why: R.spf[0], prod: R.spf[1], core: true },
  ];
  const pm = [
    { id: 'pm-cleanse', name: R.pmCleanse[0], why: R.pmCleanse[1], prod: R.pmCleanse[2] },
    { id: 'pm-treat', name: R.treat[0], why: R.treat[1], prod: R.treat[2] },
    { id: 'pm-serum', name: 'Serum', why: R.serumPm[0], prod: R.serumPm[1] },
    { id: 'pm-moisturize', name: 'Moisturize', why: R.moistPm[0], prod: R.moistPm[1] },
  ];
  const step = (list, id) => list.find((s) => s.id === id);
  // Concerns from the quiz. Skin conditions below come last, so they win.
  const gentle = p.sensitivity === 'high';
  const treat = step(pm, 'pm-treat');
  if (hasC('dehydrated')) {
    Object.assign(step(am, 'am-tone'), { why: 'Pressed into damp skin, it gives your moisturizer water to hold.', prod: 'Hydrating toner or essence' });
    Object.assign(step(pm, 'pm-serum'), { why: 'Pulls water into the skin. Apply to damp skin, then seal it in.', prod: 'Hyaluronic acid serum' });
    if (!hasC('dull') && !hasC('pigment')) Object.assign(step(am, 'am-serum'), { why: 'Your skin is short on water: give it some before you seal it in.', prod: 'Hyaluronic acid serum' });
  }
  if (hasC('dull') && !hasC('barrier')) Object.assign(step(am, 'am-serum'), { why: 'Brightens and helps defend against daily UV and pollution.', prod: gentle ? 'Gentle vitamin C (low strength or a derivative)' : 'Vitamin C serum' });
  if (hasC('pigment')) Object.assign(step(am, 'am-spf'), { why: 'Essential for dark marks: every day of sun deepens them.' });
  if (hasC('barrier')) {
    Object.assign(treat, { name: 'Barrier repair', why: 'Pause acids and retinoids for 2–4 weeks and let your barrier rebuild.', prod: 'Ceramide or panthenol cream' });
    Object.assign(step(am, 'am-tone'), { why: 'Skip it while your barrier recovers.', prod: 'Skip for now' });
    Object.assign(step(am, 'am-moisturize'), { why: 'Ceramides help rebuild the barrier that keeps water in.', prod: 'Fragrance-free ceramide cream' });
  } else if (hasC('acne')) {
    Object.assign(treat, gentle
      ? { name: 'Treat', why: 'Azelaic acid calms breakouts and redness, and is gentle enough for sensitive skin.', prod: 'Azelaic acid 10%' }
      : { name: 'Treat', why: 'Salicylic acid 2–3 nights a week keeps pores clear. Start slowly.', prod: 'Salicylic acid (BHA) or azelaic acid' });
  } else if (gentle) {
    // the gentle routine's Calm step stays
  } else if (hasC('texture')) {
    Object.assign(treat, ['Oily', 'Combination'].includes(p.type)
      ? { name: 'Treat', why: 'BHA 2–3 nights a week clears clogged pores and smooths bumps.', prod: 'Salicylic acid (BHA)' }
      : { name: 'Treat', why: 'A gentle acid 2 nights a week smooths rough patches.', prod: 'Lactic acid or PHA' });
  } else if (hasC('dull') || hasC('pigment')) {
    Object.assign(treat, { name: 'Treat', why: 'A mild acid once or twice a week lifts dull surface skin and helps marks fade.', prod: hasC('pigment') ? 'Azelaic acid or a gentle AHA' : 'Lactic acid or PHA' });
  }
  if (p.sensitive && routineBase(p) !== 'Sensitive') {
    step(pm, 'pm-treat').why += ' Patch test first and start once a week.';
    step(am, 'am-moisturize').prod = 'Fragrance-free ' + step(am, 'am-moisturize').prod.toLowerCase();
  }
  if (has('acne')) Object.assign(step(pm, 'pm-treat'), { name: 'Treat', why: 'Salicylic acid or benzoyl peroxide a few nights a week. Start slowly.', prod: 'BHA or benzoyl peroxide (low %)' });
  if (has('pigment')) {
    Object.assign(step(am, 'am-serum'), { why: 'Helps even out the look of dark spots over time.', prod: 'Vitamin C or niacinamide serum' });
    step(am, 'am-spf').why = 'Essential for uneven tone: UV deepens dark spots.';
  }
  if (has('rosacea')) {
    Object.assign(step(pm, 'pm-treat'), { name: 'Calm', why: 'Skip scrubs and strong acids; a soothing serum instead.', prod: 'Azelaic acid or soothing serum' });
    Object.assign(step(am, 'am-tone'), { why: 'Skip astringent or alcohol toners.', prod: 'Soothing mist, or skip' });
    step(am, 'am-spf').prod = 'Mineral SPF 30+ (zinc oxide)';
  }
  if (has('eczema')) {
    Object.assign(step(pm, 'pm-treat'), { name: 'Barrier repair', why: 'Skip exfoliating acids; rebuild the barrier instead.', prod: 'Ceramide or colloidal-oat balm' });
    am.concat(pm).filter((s) => /cleanse|moisturize/.test(s.id)).forEach((s) => { if (!/fragrance-free/i.test(s.prod)) s.prod = 'Fragrance-free ' + s.prod.charAt(0).toLowerCase() + s.prod.slice(1); });
  }
  if (has('psoriasis')) step(pm, 'pm-moisturize').why = 'Thick, fragrance-free cream; never scrub patches.';
  return { am, pm };
}

/* ---- Plus: a routine adopted from a routine analysis replaces Nara's suggested one ---- */
const PLAN_IDS = { am: { cleanse: 'am-cleanse', tone: 'am-tone', serum: 'am-serum', moisturize: 'am-moisturize', spf: 'am-spf' },
  pm: { cleanse: 'pm-cleanse', treat: 'pm-treat', serum: 'pm-serum', moisturize: 'pm-moisturize' } };
const planWait = (w) => (w && !/^none$/i.test(w) ? `Wait ${String(w).replace(/^wait\s*/i, '')}` : '');
function planToRoutine(plan, p) {
  const base = buildRoutine(p);
  const out = {};
  for (const slot of ['am', 'pm']) {
    const used = new Set();
    out[slot] = (plan[slot] || []).map((st, i) => {
      let id = PLAN_IDS[slot][st.kind];
      if (!id || used.has(id)) id = `${slot}-p${i + 1}`;
      used.add(id);
      const product = String(st.product || '');
      const meta = [st.frequency && !/^daily$/i.test(st.frequency) ? st.frequency : '', planWait(st.wait)].filter(Boolean).join(' · ');
      return { id, name: st.name, why: st.how, prod: product.replace(/^\[|\]$/g, ''), need: /^\[.*\]$/.test(product), meta, core: CORE_STEPS.includes(id), fromPlan: true };
    });
  }
  // A day only counts with the core steps, so make sure they are always there
  for (const id of CORE_STEPS) {
    if (out.am.some((x) => x.id === id)) continue;
    const d = base.am.find((x) => x.id === id);
    const at = id === 'am-cleanse' ? 0 : out.am.length;
    out.am.splice(at, 0, { ...d });
  }
  return out;
}
/* ---------- Routines: up to 3 with Plus, 1 on the free plan ----------
   Each routine is Nara's suggested routine for the person's skin ('nara') or a plan from a routine
   analysis ('plan'), plus the person's own products (myProducts carry a routineId). One routine is
   the default; Home can switch to another for the current day only. */
const MAX_ROUTINES = 3;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function getRoutines() {
  let list = U.get('routines');
  if (Array.isArray(list) && list.length) return list;
  // First run on this version: keep Nara's routine, and the routine adopted from an analysis if any.
  list = [{ id: 'r1', name: "Nara's routine", source: 'nara' }];
  const c = U.get('customRoutine');
  if (c?.plan) list.push({ id: 'r2', name: 'From my analysis', source: 'plan', plan: c.plan, analysisId: c.id, date: c.date });
  const def = list[list.length - 1].id;
  U.set('routines', list);
  U.set('defaultRoutine', def);
  const mine = U.get('myProducts', []);
  if (mine.some((x) => !x.routineId)) U.set('myProducts', mine.map((x) => (x.routineId ? x : { ...x, routineId: def })));
  return list;
}
const saveRoutines = (list) => U.set('routines', list);
// The free plan uses one routine: the default if it is Nara's own, otherwise the first one.
function usableRoutines() {
  const list = getRoutines();
  if (isPlus()) return list.slice(0, MAX_ROUTINES);
  const def = list.find((r) => r.id === U.get('defaultRoutine'));
  return [def || list.find((r) => r.source === 'nara') || list[0]];
}
function defaultRoutineId() {
  const u = usableRoutines(), def = U.get('defaultRoutine');
  return u.some((r) => r.id === def) ? def : u[0].id;
}
function todayRoutineId() {
  const u = usableRoutines(), t = U.get('routineToday');
  if (isPlus() && t && t.date === todayKey() && u.some((r) => r.id === t.id)) return t.id;
  return defaultRoutineId();
}
const routineMeta = (id) => getRoutines().find((r) => r.id === id) || usableRoutines()[0];
function routineSteps(meta, p = skinProfile()) {
  const r = meta.source === 'plan' && meta.plan ? planToRoutine(meta.plan, p) : buildRoutine(p);
  const hidden = new Set((meta.hidden || []).filter((id) => !CORE_STEPS.includes(id)));
  const keep = (list) => list.filter((st) => st.core || !hidden.has(st.id));
  return { am: keep(r.am), pm: keep(r.pm), rid: meta.id, name: meta.name, hiddenCount: [...r.am, ...r.pm].filter((st) => !st.core && hidden.has(st.id)).length };
}
function setHiddenSteps(rid, fn) {
  saveRoutines(getRoutines().map((r) => (r.id === rid ? { ...r, hidden: fn(r.hidden || []) } : r)));
}
function activeRoutine(p = skinProfile()) { return routineSteps(routineMeta(todayRoutineId()), p); }
function setTodayRoutine(id) { U.set('routineToday', { date: todayKey(), id }); if ((getChecks()[todayKey()] || []).length) logDay(id, routineSteps(routineMeta(id), skinProfile())); }

function habitNotes() {
  const a = getAnswers();
  if (oldResults()) return [];
  const ans = (id) => a[qNum(id)];
  const out = [];
  if (ans('bedtime') === 1 || ans('bedtime') === 2) out.push(['Evening cleansing', "Going to bed without washing leaves a full day of oil, sunscreen and pollution on your skin until morning. Sixty seconds tonight is the easiest upgrade you'll ever make."]);
  if (ans('bedtime') === 3) out.push(['Evening cleansing', "If you aren't keeping track, it's probably happening more than you think. Tonight, notice."]);
  if (ans('spf') !== undefined && ans('spf') !== 0) out.push(['Daily SPF', 'Sunscreen only works on the days you wear it. Put it next to your toothbrush so it stops being a decision.']);
  if (ans('sleep') === 1 || ans('sleep') === 2) out.push(['Rest and water', 'No product makes up for short nights. Even an extra hour of sleep and a glass of water tend to show.']);
  if (ans('hands') === 0 || ans('hands') === 1) out.push(['Hands and phone', 'Wipe your phone screen tonight, and every week after. Then catch yourself the next time your hand drifts to your face.']);
  if (picksFor(qNum('react'), ans('react')).includes(4)) out.push(['Your products', "Skin changes with age, seasons and stress. If you've used the same thing for years, check it still suits the skin you have now."]);
  if (ans('load') === 2 || ans('load') === 3) out.push(['Easing off', 'Strong products most days wear your skin down faster than it can repair. Two or three nights a week is plenty.']);
  return out;
}

/* ==========================================================================
   Check-ins & streaks
   ========================================================================== */
const getChecks = () => U.get('checks', {});
const isDayDone = (ids) => CORE_STEPS.every((id) => (ids || []).includes(id));
function doneSet() {
  const c = getChecks();
  return new Set(Object.keys(c).filter((k) => isDayDone(c[k])));
}
function streakInfo() {
  const done = doneSet();
  const frozen = getFrozen(); // Plus streak freezes: count for the streak, not for consistency
  const counts = new Set([...done, ...frozen]);
  let d = new Date();
  if (!counts.has(dkey(d))) d = addDays(d, -1);
  let current = 0;
  while (counts.has(dkey(d))) { current++; d = addDays(d, -1); }
  let best = 0, run = 0, prev = null;
  [...counts].sort().forEach((k) => {
    const day = parseKey(k);
    run = prev && dkey(addDays(prev, 1)) === k ? run + 1 : 1;
    best = Math.max(best, run); prev = day;
  });
  best = Math.max(best, current);
  if (best !== U.get('streakBest', 0)) U.set('streakBest', best);
  return { current, best, done, frozen };
}
function toggleStep(id, on) {
  const c = getChecks(); const k = todayKey();
  const set = new Set(c[k] || []);
  on ? set.add(id) : set.delete(id);
  c[k] = [...set];
  if (!c[k].length) delete c[k];
  U.set('checks', c);
}

/* ==========================================================================
   UI helpers
   ========================================================================== */
const ICON = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V21H3z"/><path d="M9.5 21v-6h5v6"/></svg>',
  routine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17"/><path d="M8 12.5l2.5 2.5L16 9"/></svg>',
  progress: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="7" width="18" height="13"/><circle cx="12" cy="13.5" r="3.5"/><path d="M8.5 7l1.5-3h4l1.5 3"/></svg>',
  learn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 5.5c3-1.2 6-1.2 9 .6v14c-3-1.8-6-1.8-9-.6z"/><path d="M21 5.5c-3-1.2-6-1.2-9 .6v14c3-1.8 6-1.8 9-.6z"/></svg>',
  profile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.4-4 4.4-6 8-6s6.6 2 8 6"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 6h11M18 6h3M3 12h4M11 12h10M3 18h13M20 18h1"/><rect x="14" y="4" width="4" height="4"/><rect x="7" y="10" width="4" height="4"/><rect x="16" y="16" width="4" height="4"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17.5l5-5 3.5 3.5 2.5-2.5 5 5"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="7" width="18" height="13"/><circle cx="12" cy="13.5" r="3.5"/><path d="M8.5 7l1.5-3h4l1.5 3"/></svg>',
  ask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3.5 4.5h17v12h-9l-5 4v-4h-3z"/><path d="M12 7.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 7l3 3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>',
};
// Top-right of every tab screen: the person icon opens Profile (Settings lives inside it).
const profileBtn = () => `<a class="icon-btn" href="#/profile" aria-label="Profile and settings">${ICON.profile}</a>`;
const topbar = () => `<div class="topbar"><span class="wordmark sm" aria-hidden="true">NARA</span>${profileBtn()}</div>`;

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

const main = () => $('#main');
let cleanupFns = [];
const onCleanup = (fn) => cleanupFns.push(fn);
let objectUrls = [];
const blobUrl = (blob) => { const u = URL.createObjectURL(blob); objectUrls.push(u); return u; };

function render(html, { tabbar = null, full = false } = {}) {
  const m = main();
  m.className = full ? 'full' : (tabbar ? 'with-tabbar' : '');
  document.documentElement.classList.toggle('canvas', !!tabbar);
  m.innerHTML = full ? html : `<div class="screen">${html}</div>`;
  const nav = $('#tabbar');
  if (tabbar) {
    const items = [['home', 'Home'], ['routine', 'Routine'], ['ask', 'Ask'], ['learn', 'Learn'], ['progress', 'Progress']];
    nav.innerHTML = `<ul>${items.map(([k, l]) => `<li><a href="#/${k}" ${tabbar === k ? 'aria-current="page"' : ''}>${ICON[k]}<span>${l}</span></a></li>`).join('')}</ul>`;
    nav.hidden = false;
  } else { nav.hidden = true; nav.innerHTML = ''; }
  window.scrollTo(0, 0); m.scrollTop = 0; const sc = document.getElementById('scroll'); if (sc) sc.scrollTop = 0;
  const h = m.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  else m.focus({ preventScroll: true });
  return m;
}

function go(hash, replace = false) {
  if (replace) location.replace(hash); else location.hash = hash;
}

async function fadeThen(fn) {
  const s = $('.screen', main());
  if (s && !reduceMotion()) { s.classList.add('fade-out'); await wait(300); }
  fn();
}

/* ==========================================================================
   Screens
   ========================================================================== */

/* ---- Splash ---- */
function viewSplash() {
  render(`
    <section class="splash">
      <div class="hero">
        <h1 class="wordmark xl" aria-label="Nara">NARA</h1>
        <div class="rule-short" aria-hidden="true"></div>
        <p class="subtitle">from naram — soft, smooth.</p>
      </div>
      <div class="actions">
        ${guestResults()
          ? '<a class="btn primary block" href="#/results">See my results</a>'
          : `<a class="btn primary block" href="${Object.keys(getAnswers()).length ? `#/quiz/${firstUnanswered()}` : '#/intro'}">${Object.keys(getAnswers()).length ? 'Continue the skin quiz' : 'Find my skin type'}</a>`}
        <a class="btn block" href="#/login">Log in</a>
        ${privacyLine('mt1')}
      </div>
    </section>`);
}

/* ---- Sign up ---- */
let signupDraft = { firstName: '', email: '', dob: '', goals: [], agree: false, launchEmail: false };
const GOALS = ['Clearer skin', 'Hydration', 'Even tone', 'Anti-aging', 'Calm sensitivity'];

function ageFrom(dob) {
  const d = new Date(dob + 'T00:00:00'); const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}

function viewSignup() {
  const gr = guestResults();
  if (!gr) return go(Object.keys(getAnswers()).length ? `#/quiz/${firstUnanswered()}` : '#/intro', true); // the quiz comes first
  const d = signupDraft;
  render(`
    <div class="topbar"><a class="icon-btn" href="#/results" aria-label="Back">${ICON.back}</a><span class="wordmark sm" aria-hidden="true">NARA</span><span style="width:44px"></span></div>
    <header class="stack-sm">
      <p class="label">Your skin type: ${esc(gr.label)}</p>
      <h1 class="h1">Save your results</h1>
      <p class="lede">Create a free account to keep your results and get a daily routine made for your skin.</p>
    </header>
    <form id="f" class="mt4" novalidate>
      ${launchBanner('signup')}
      <div id="formErr" class="form-error" role="alert" hidden></div>
      <label class="field"><span class="label">First name</span>
        <input class="input" name="firstName" autocomplete="given-name" required maxlength="40" value="${esc(d.firstName)}"></label>
      <label class="field"><span class="label">Email</span>
        <input class="input" name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(d.email)}" aria-describedby="emailHint">
        <p class="hint" id="emailHint">To sign in and for account emails like password resets. No marketing unless you ask for it.</p></label>
      <label class="field"><span class="label">Password</span>
        <input class="input" name="password" type="password" autocomplete="new-password" required minlength="8" aria-describedby="pwHint">
        <p class="hint" id="pwHint">At least 8 characters.</p></label>
      <label class="field"><span class="label">Date of birth</span>
        <input class="input" name="dob" type="date" required max="${todayKey()}" value="${esc(d.dob)}" aria-describedby="dobHint">
        <p class="hint" id="dobHint">Used only to confirm you are 13 or older.</p></label>
      <fieldset class="field">
        <legend class="label">Skin goals <span style="text-transform:none;letter-spacing:0;font-weight:400">(optional)</span></legend>
        <div class="chips mt1">
          ${GOALS.map((g) => `<label class="chip"><input type="checkbox" name="goals" value="${esc(g)}" ${d.goals.includes(g) ? 'checked' : ''}><span>${g}</span></label>`).join('')}
        </div>
      </fieldset>
      <label class="check mt3">
        <input type="checkbox" name="agree" required ${d.agree ? 'checked' : ''}><span class="box" aria-hidden="true"></span>
        <span>I agree to the <a href="${pageUrl('terms.html')}" target="_blank" rel="noopener">Terms of Use</a> and <a href="${pageUrl('privacy.html')}" target="_blank" rel="noopener">Privacy Policy</a>.</span>
      </label>
      <button class="btn primary block mt3" type="submit">Create account</button>
      ${privacyLine('mt2')}
      <p class="center mt2 small">Already have an account? <a href="#/login">Log in</a></p>
    </form>`);

  const f = $('#f');
  const saveDraft = () => {
    signupDraft = {
      firstName: f.firstName.value, email: f.email.value, dob: f.dob.value, agree: f.agree.checked,
      goals: $$('input[name=goals]:checked', f).map((i) => i.value),
      launchEmail: !!f.launchEmail?.checked,
    };
  };
  f.addEventListener('input', saveDraft);
  f.addEventListener('change', saveDraft);
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); saveDraft();
    const err = $('#formErr');
    const fail = (msg, field) => {
      err.textContent = msg; err.hidden = false;
      $$('[aria-invalid]', f).forEach((x) => x.removeAttribute('aria-invalid'));
      if (field) { f[field].setAttribute('aria-invalid', 'true'); f[field].focus(); }
    };
    const firstName = f.firstName.value.trim();
    const email = f.email.value.trim().toLowerCase();
    const pw = f.password.value;
    const dob = f.dob.value;
    if (!firstName) return fail('Please enter your first name.', 'firstName');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Please enter a valid email address.', 'email');
    if (pw.length < 8) return fail('Your password needs at least 8 characters.', 'password');
    if (!dob) return fail('Please enter your date of birth.', 'dob');
    const age = ageFrom(dob);
    if (isNaN(age) || age > 120 || new Date(dob) > new Date()) return fail('Please enter a valid date of birth.', 'dob');
    if (age < 13) return fail('Sorry — you need to be 13 or older to use Nara.', 'dob');
    if (!f.agree.checked) return fail('Please agree to the Terms of Use and Privacy Policy to continue.', 'agree');
    const goals = signupDraft.goals;
    const launchEmail = !!signupDraft.launchEmail;
    const btn = $('button[type=submit]', f);
    const busy = (on) => { btn.disabled = on; btn.textContent = on ? 'Creating…' : 'Create account'; };
    busy(true);
    try {
      if (SB.on) {
        // Only the first name and an "is 13+" flag go to Supabase. Date of birth and goals stay on this device.
        const res = await SB.signUp(email, pw, { first_name: firstName, age_confirmed_13: true, ...(launchEmail ? { launch_email: true } : {}) });
        const user = res.user || res;
        if (!res.access_token && Array.isArray(user.identities) && user.identities.length === 0) {
          busy(false); return fail('An account with this email already exists. Try logging in.', 'email');
        }
        LS.set(`pending:${email}`, { firstName, dob, goals });
        signupDraft = { firstName: '', email: '', dob: '', goals: [], agree: false, launchEmail: false };
        if (!res.access_token) return viewCheckEmail(email); // email confirmation is switched on
        SB.saveSession(res);
        ensureLocalProfile(user);
        adoptGuest();
        if (launchEmail) U.set('launchEmail', true);
      } else {
        const all = accounts();
        if (Object.values(all).some((a) => a.email === email)) { busy(false); return fail('An account with this email already exists on this device. Try logging in.', 'email'); }
        if (!window.crypto?.subtle) { busy(false); return fail('This browser cannot hash passwords securely here. Open Nara over https.'); }
        const salt = newSalt();
        const hash = await hashPassword(pw, salt);
        const id = toHex(crypto.getRandomValues(new Uint8Array(8)));
        all[id] = { id, firstName, email, salt, hash, ageConfirmed13: true, dob, goals, createdAt: new Date().toISOString(), agreedAt: new Date().toISOString() };
        LS.set('accounts', all);
        LS.set('session', id);
        adoptGuest();
      }
    } catch (e2) { busy(false); return fail(authMessage(e2)); }
    signupDraft = { firstName: '', email: '', dob: '', goals: [], agree: false, launchEmail: false };
    go(U.get('results') ? '#/nudge' : '#/intro', true);
  });
}

/* ---- Before the App Store launch: the website says the app is coming ----
   Web only. Once CFG.APP_STORE_URL is set, the banner becomes a "Get the app" link instead.
   "Email me when it launches" is opt-in, saved on the Supabase account (user metadata
   launch_email), so the list can be exported with one query. */
const launchMode = () => !isNative() && SB.on;
const launchOptedIn = () => { const v = U.get('launchEmail'); return v === undefined || v === null ? !!me()?.launchEmail : !!v; };
async function setLaunchOptIn(on) {
  U.set('launchEmail', on);
  try { await SB.updateData({ launch_email: on }); }
  catch { U.set('launchEmail', !on); toast("Couldn't save that. Check your connection and try again."); return false; }
  return true;
}
function launchBanner(where) {
  if (!launchMode()) return '';
  const appUrl = CFG.APP_STORE_URL;
  if (appUrl) return isIOS() ? `
    <a class="panel launch" href="${esc(appUrl)}" target="_blank" rel="noopener">
      <span class="label">Now on the App Store</span>
      <span class="launch-title">Get the Nara app</span>
      <span class="small">Log in with this account. Everything you saved here is waiting.</span>
    </a>` : '';
  if (where === 'home' && U.get('launchHidden')) return '';
  const opt = where === 'signup'
    ? `<label class="check mt2"><input type="checkbox" name="launchEmail" ${signupDraft.launchEmail ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Email me when the app is live</span></label>`
    : launchOptedIn()
      ? `<p class="small mt2 launch-ok">We'll email you when it's live.</p>`
      : `<label class="check mt2"><input type="checkbox" id="launchOpt"><span class="box" aria-hidden="true"></span><span>Email me when the app is live</span></label>`;
  return `
    <section class="panel launch" aria-label="The Nara app">
      ${where === 'home' ? '<button type="button" class="launch-x" id="launchX" aria-label="Hide this">×</button>' : ''}
      <p class="label">Coming soon</p>
      <h2 class="launch-title">Nara is coming to the App Store</h2>
      <p class="small mt1">Your account and everything you save here carry over to the app.</p>
      ${opt}
      ${where === 'home' && isIOS() && !isStandalone() ? '<p class="small muted mt2">Until then, tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>, to open Nara full-screen and get reminders.</p>' : ''}
    </section>`;
}
function bindLaunchBanner() {
  $('#launchX')?.addEventListener('click', () => { U.set('launchHidden', true); $('.panel.launch')?.remove(); });
  $('#launchOpt')?.addEventListener('change', async (e) => {
    e.target.disabled = true;
    if (await setLaunchOptIn(true)) {
      toast("Done. We'll email you when the app is live.");
      const el = $('.panel.launch'); if (el) { el.outerHTML = launchBanner('home'); bindLaunchBanner(); }
      return;
    }
    else e.target.checked = false;
    e.target.disabled = false;
  });
}

/* ---- Check your email (Supabase email confirmation) ---- */
function viewCheckEmail(email) {
  render(`
    <div class="topbar"><a class="icon-btn" href="#/" aria-label="Back">${ICON.back}</a><span class="wordmark sm" aria-hidden="true">NARA</span><span style="width:44px"></span></div>
    <p class="label">One more step</p>
    <h1 class="h1 mt1">Check your inbox</h1>
    <p class="lede mt3">We sent a confirmation link to <b>${esc(email)}</b>. Open it on this device to finish setting up Nara.</p>
    <p class="small muted mt2">Nothing there after a few minutes? Check your spam folder.</p>
    <a class="btn block mt6" href="#/login">Go to log in</a>`);
}

/* ---- Reset password (from an emailed link) ---- */
function viewReset() {
  render(`
    <h1 class="h1">Choose a new password</h1>
    <form id="f" class="mt4" novalidate>
      <div id="formErr" class="form-error" role="alert" hidden></div>
      <label class="field"><span class="label">New password</span>
        <input class="input" name="password" type="password" autocomplete="new-password" minlength="8" required>
        <p class="hint">At least 8 characters.</p></label>
      <button class="btn primary block mt4" type="submit">Save password</button>
    </form>`);
  const f = $('#f');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#formErr');
    if (f.password.value.length < 8) { err.textContent = 'Your password needs at least 8 characters.'; err.hidden = false; return; }
    try { await SB.updatePassword(f.password.value); toast('Password updated.'); go('#/home', true); }
    catch (e2) { err.textContent = authMessage(e2); err.hidden = false; }
  });
}

/* ---- Supabase email links land here: #access_token=...&type=signup|recovery|magiclink ---- */
let authFlash = '';
async function handleAuthRedirect() {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search + '#/'); // never leave tokens in the URL
  if (params.get('error_description') || params.get('error')) {
    const msg = 'That link has expired or was already used. Please log in, or request a new link.';
    if (isLoggedIn()) { toast(msg); return go('#/home', true); }
    authFlash = msg;
    return go('#/login', true);
  }
  render('<p class="label">Signing you in…</p>');
  try {
    const access_token = params.get('access_token');
    const user = await SB.getUser(access_token);
    SB.saveSession({ access_token, refresh_token: params.get('refresh_token'), expires_at: Number(params.get('expires_at')) || 0, expires_in: Number(params.get('expires_in')) || 3600, user });
    ensureLocalProfile(user);
    await Sync.pull(); Sync._started = user.id;
    const adopted = adoptGuest();
    if (params.get('type') === 'recovery') return go('#/reset', true);
    if (params.get('type') === 'signup') toast('Email confirmed. Welcome to Nara.');
    go(adopted ? '#/nudge' : U.get('introSeen') ? '#/home' : '#/intro', true);
  } catch (e) {
    authFlash = authMessage(e);
    go('#/login', true);
  }
}

/* ---- Log in ---- */
function viewLogin() {
  render(`
    <div class="topbar"><a class="icon-btn" href="#/" aria-label="Back">${ICON.back}</a><span class="wordmark sm" aria-hidden="true">NARA</span><span style="width:44px"></span></div>
    <header class="stack-sm">
      <p class="subtitle">from naram — soft, smooth.</p>
      <h1 class="h1">Welcome back</h1>
    </header>
    <form id="f" class="mt4" novalidate>
      <div id="formErr" class="form-error" role="alert" hidden></div>
      <label class="field"><span class="label">Email</span>
        <input class="input" name="email" type="email" autocomplete="email" inputmode="email" required></label>
      <label class="field"><span class="label">Password</span>
        <input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn primary block mt4" type="submit">Log in</button>
      ${SB.on ? '<p class="center mt1"><button type="button" class="link-btn underline" id="forgot">Forgot password?</button></p>' : ''}
      ${privacyLine('mt2')}
      <p class="center mt2 small">New to Nara? <a href="#/signup">Create an account</a></p>
    </form>`);
  const f = $('#f');
  const err = $('#formErr');
  const show = (msg) => { err.textContent = msg; err.hidden = false; };
  if (authFlash) { show(authFlash); authFlash = ''; }
  const forgot = $('#forgot');
  if (forgot) forgot.addEventListener('click', async () => {
    const email = f.email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { show('Enter your email above, then tap "Forgot password?" again.'); f.email.focus(); return; }
    try { await SB.recover(email); err.hidden = true; toast('If that account exists, a reset link is on its way.'); }
    catch (e2) { show(authMessage(e2)); }
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = f.email.value.trim().toLowerCase();
    const btn = $('button[type=submit]', f); btn.disabled = true;
    try {
      if (SB.on) {
        const s = await SB.signIn(email, f.password.value);
        SB.saveSession(s);
        ensureLocalProfile(s.user);
        await Sync.pull();
        Sync._started = s.user.id;
        adoptGuest();
      } else {
        const acct = Object.values(accounts()).find((a) => a.email === email && a.hash);
        const ok = acct && (await hashPassword(f.password.value, acct.salt)) === acct.hash;
        if (!ok) throw Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials' });
        LS.set('session', acct.id);
        adoptGuest();
      }
    } catch (e2) {
      btn.disabled = false; show(authMessage(e2)); f.password.value = ''; f.password.focus(); return;
    }
    go(U.get('introSeen') ? '#/home' : '#/intro', true);
  });
}

/* ---- Privacy notice ---- */
function viewPrivacy() {
  const back = uid() ? '#/settings' : guestResults() ? '#/signup' : '#/';
  const local = !SB.on;
  render(`
    <div class="topbar"><a class="icon-btn" href="${back}" aria-label="Back" id="back">${ICON.back}</a><span class="label">Privacy Notice</span><span style="width:44px"></span></div>
    <article class="prose">
      <h1 class="h1">Privacy at a glance</h1>
      ${local ? `
      <p class="lede mt2">Everything you share stays on this device, in your browser's storage. Nara has no server, no analytics and no trackers.</p>` : `
      <p class="lede mt2">A short summary. The <a href="${pageUrl('privacy.html')}" target="_blank" rel="noopener">Privacy Policy</a> and <a href="${pageUrl('terms.html')}" target="_blank" rel="noopener">Terms of Use</a> are the full versions.</p>
      <h2>Saved to your account</h2>
      <p>So you can log in on any device: your email, first name, skin goals, quiz answers and skin profile, check-ins and streaks, the names of products you add, saved scans and analyses, Ask Nara chats (cleared after 24 hours) and your settings. Only you can read them.</p>
      <h2>Kept on this device only</h2>
      <p>Your skin conditions (health information, only with your consent), your date of birth, and your daily skin photos.</p>
      <h2>Sent to our AI provider, only when you use it</h2>
      <p>When you use Ask Nara, a product scan or a routine analysis, your message or the photos and list you add, with your skin type, goals and routine, go to Anthropic (the maker of Claude) to write the answer. Nara doesn't keep the photos. Anthropic doesn't use them to train its models and keeps them only for a limited time under its business terms. Your skin conditions are never sent.</p>
      <h2>Payments</h2>
      <p>Apple, or RevenueCat and Stripe for card payments, handle Nara Plus. Nara never sees your card details.</p>
      <h2>Cookies</h2>
      <p>Nara doesn't use cookies, ads, analytics or tracking. It keeps your sign-in and progress in your browser's storage so the app works.</p>
      <h2>Why</h2>
      <p>Only to run Nara: sign you in, personalize your routine, send reminders you turn on, provide Nara Plus and, if you ticked the box, email you once when the app launches. Nothing is sold or shared for advertising.</p>`}
      <h2>How to delete it</h2>
      <ul>
        <li><b>Settings → Privacy → Withdraw consent and delete health info</b> removes your skin conditions only.</li>
        <li><b>Settings → Privacy → Delete all my data</b> removes your profile, answers, check-ins and photos${SB.on ? ' and deletes your account and everything saved to it' : ''}, then logs you out.</li>
        <li>Individual photos can be deleted from the Progress tab.</li>
      </ul>
      <h2>Not medical advice</h2>
      <p>${NOT_MEDICAL}</p>
    </article>
    <button class="btn block mt4" id="done">Back</button>`);
  const back2 = (e) => { e.preventDefault(); history.length > 1 ? history.back() : go(back); };
  $('#back').addEventListener('click', back2);
  $('#done').addEventListener('click', back2);
}

/* ---- Intro animation ---- */
const INTRO_CARDS = [
  'Your skin is your largest organ.',
  'It changes with weather, sleep, stress, and age.',
  'Many people have never identified their actual skin type.',
  'Using products made for the wrong type can quietly work against you.',
  "Let's find out what your skin really needs.",
];
function viewIntro() {
  render(`
    <section class="intro" id="intro" aria-roledescription="slideshow" aria-label="Why the quiz matters">
      <button class="link-btn skip" id="skip">Skip</button>
      <p class="card-text" id="card" aria-live="polite"></p>
      <p class="tap-hint" aria-hidden="true">Tap to continue</p>
      <div class="dots" aria-hidden="true">${INTRO_CARDS.map(() => '<i></i>').join('')}</div>
    </section>`, { full: true });
  let i = -1, timer, busy = false, alive = true;
  const card = $('#card');
  const dots = $$('.dots i');
  const finish = () => { if (!alive) return; alive = false; clearTimeout(timer); U.set('introSeen', true); go('#/start'); };
  const show = async (n) => {
    if (!alive || busy) return;
    busy = true; clearTimeout(timer);
    if (i >= 0) { card.classList.remove('show'); await wait(reduceMotion() ? 0 : 600); }
    if (!alive) return;
    if (n >= INTRO_CARDS.length) { busy = false; return finish(); }
    i = n; card.textContent = INTRO_CARDS[i];
    dots.forEach((d, k) => d.classList.toggle('on', k <= i));
    requestAnimationFrame(() => card.classList.add('show'));
    await wait(reduceMotion() ? 0 : 600);
    busy = false;
    timer = setTimeout(() => show(i + 1), 2500);
  };
  $('#intro').addEventListener('click', (e) => { if (e.target.id !== 'skip') show(i + 1); });
  $('#skip').addEventListener('click', (e) => { e.stopPropagation(); finish(); });
  const key = (e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') { if (document.activeElement?.id !== 'skip') { e.preventDefault(); show(i + 1); } } };
  document.addEventListener('keydown', key);
  onCleanup(() => { alive = false; clearTimeout(timer); document.removeEventListener('keydown', key); });
  show(0);
}

/* ---- Choice ---- */
function viewChoice() {
  U.set('introSeen', true);
  const started = Object.keys(getAnswers()).length > 0;
  render(`
    <section class="choice">
      <p class="label">Before we begin</p>
      <h1 class="display mt2">${NUM_WORDS[TOTAL_Q]} questions.<br>About three minutes.<br><span class="italic">A clearer picture.</span></h1>
      <p class="lede mt3">Answer honestly, not how you wish things were. Your results are only as good as your answers. ${uid() ? 'You can skip any question, and everything' : 'Everything'} saves as you go.</p>
      <div class="stack mt6">
        <a class="btn primary block" href="#/quiz/${firstUnanswered()}">${started ? 'Continue the quiz' : 'Begin the quiz'}</a>
        ${uid() ? '<a class="btn block" href="#/home">Skip — explore Nara</a>' : '<a class="btn block" href="#/">Not now</a>'}
      </div>
    </section>`);
}

/* ---- Quiz ---- */
function quizHeader(n) {
  const back = n > 1 ? `#/quiz/${n - 1}` : '#/start';
  return `
    <div class="quiz-head">
      <a class="quiz-back" href="${back}" aria-label="${n > 1 ? 'Back to the previous question' : 'Back'}">${ICON.back}<span aria-hidden="true">Back</span></a>
      <span class="label" aria-hidden="true">${pad(n)} / ${TOTAL_Q}</span>
      ${uid() || n === TOTAL_Q ? '<button class="link-btn" id="skip">Skip</button>' : '<span style="width:44px"></span>'}
    </div>
    <div class="progress" role="progressbar" aria-label="Quiz progress" aria-valuemin="0" aria-valuemax="${TOTAL_Q}" aria-valuenow="${n}"><i style="width:${((n - 1) / TOTAL_Q) * 100}%"></i></div>`;
}

function viewQuiz(n) {
  if (!(n >= 1 && n <= TOTAL_Q)) return go('#/quiz/1', true);
  U.set('quizPos', n);
  if (n === TOTAL_Q) return viewConditions();
  const q = QUESTIONS[n - 1];
  let picked = picksFor(n);
  // A question answered before waits for Next, so a mis-tap while changing an answer can't skip ahead.
  const revisit = picked.length > 0;
  render(`
    ${quizHeader(n)}
    <p class="label">Question ${n} of ${TOTAL_Q}${q.multi ? ' · Pick all that apply' : ''}</p>
    <h1 class="q-title mt2">${esc(q.q)}</h1>
    ${q.r ? `<p class="reflection">${esc(q.r)}</p>` : ''}
    <div class="options${q.multi ? ' multi' : ''}" role="group" aria-label="Answers">
      ${q.o.map(([label], i) => `<button class="option" data-i="${i}" aria-pressed="${picked.includes(i)}"><span>${esc(label)}</span><span class="tick" aria-hidden="true"></span></button>`).join('')}
    </div>
    ${q.multi || revisit ? `<button class="btn primary block mt3" id="next" ${picked.length ? '' : 'disabled'}>Next</button>` : ''}
    ${n > 1 ? `<a class="btn block mt2 prev-q" href="#/quiz/${n - 1}">${ICON.back}<span>Previous question</span></a>` : ''}`);
  requestAnimationFrame(() => { const bar = $('.progress i'); if (bar) bar.style.width = `${(n / TOTAL_Q) * 100}%`; });

  const save = () => {
    const a = getAnswers();
    if (!picked.length) delete a[n];
    else a[n] = q.multi ? [...picked].sort((x, y) => x - y) : picked[0];
    U.set('answers', a);
    U.del('results'); // answers changed: results recalculated at the end
    $$('.option').forEach((x) => x.setAttribute('aria-pressed', String(picked.includes(Number(x.dataset.i)))));
    const nb = $('#next'); if (nb) nb.disabled = !picked.length;
  };
  const advance = () => fadeThen(() => {
    const next = firstUnanswered();
    const target = revisit || q.multi ? n + 1
      : n < QUESTIONS.length && getAnswers()[n + 1] === undefined ? n + 1 : (next <= QUESTIONS.length ? next : n + 1);
    go(`#/quiz/${Math.min(target, TOTAL_Q)}`);
  });
  let locked = false;
  $$('.option').forEach((b) => b.addEventListener('click', () => {
    if (locked) return;
    const i = Number(b.dataset.i);
    if (q.multi) {
      if (picked.includes(i)) picked = picked.filter((x) => x !== i);
      else if (q.none?.includes(i)) picked = [i];          // "nothing" answers stand alone
      else picked = [...picked.filter((x) => !q.none?.includes(x)), i];
      return save();
    }
    picked = [i];
    save();
    if (revisit) return;                                     // wait for Next
    locked = true;
    setTimeout(advance, reduceMotion() ? 0 : 320);
  }));
  $('#next')?.addEventListener('click', () => { if (picked.length && !locked) { locked = true; advance(); } });
  $('#skip')?.addEventListener('click', () => { toast('Saved. You can finish any time.'); go('#/home'); });
}

function viewConditions() {
  const n = TOTAL_Q;
  const existing = getConditions();
  const consent = !!existing;
  const items = existing?.items || [];
  render(`
    ${quizHeader(n)}
    <p class="label">Question ${n} of ${TOTAL_Q} · Optional</p>
    <h1 class="q-title mt2">Do you live with any skin conditions?</h1>
    <p class="reflection">Entirely optional. Your results never depend on it.</p>

    <div class="consent-box mt4">
      <p class="label ink">Your consent first</p>
      <p class="mt1">Sharing a skin condition helps us tailor your routine. This is health information. It's stored only on this device, never sent anywhere, and you can delete it any time in Settings.</p>
      <label class="check mt2"><input type="checkbox" id="consent" ${consent ? 'checked' : ''}><span class="box" aria-hidden="true"></span>
        <span>I agree to Nara storing my skin condition information on this device.</span></label>
    </div>

    <fieldset id="opts" class="mt3 ${consent ? '' : ''}" ${consent ? '' : 'hidden'}>
      <legend class="label">Select any that apply</legend>
      <div class="mt2">
        ${CONDITIONS.map(([k, l]) => `<label class="check option-check"><input type="checkbox" name="cond" value="${k}" ${items.includes(k) ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>${l}</span></label>`).join('')}
      </div>
      <label class="field mt2" id="otherWrap" ${items.includes('other') ? '' : 'hidden'}><span class="label">Other (max 100 characters)</span>
        <input class="input" id="other" maxlength="100" autocomplete="off" value="${esc(existing?.other || '')}"></label>
      <button class="btn primary block mt3" id="save" disabled>Save and see my results</button>
    </fieldset>

    <button class="btn block mt2" id="pnts">Prefer not to say</button>
    <a class="btn block mt2 prev-q" href="#/quiz/${n - 1}">${ICON.back}<span>Previous question</span></a>
    <p class="note mt3">${NOT_MEDICAL}</p>`);
  requestAnimationFrame(() => { const bar = $('.progress i'); if (bar) bar.style.width = '100%'; });

  const opts = $('#opts'), saveBtn = $('#save'), otherWrap = $('#otherWrap'), other = $('#other');
  const selected = () => $$('input[name=cond]:checked').map((i) => i.value);
  const sync = () => {
    const sel = selected();
    otherWrap.hidden = !sel.includes('other');
    saveBtn.disabled = !(sel.length && (!sel.includes('other') || sel.length > 1 || other.value.trim()));
  };
  $('#consent').addEventListener('change', (e) => {
    opts.hidden = !e.target.checked;
    if (e.target.checked) { opts.classList.remove('reveal'); void opts.offsetWidth; opts.classList.add('reveal'); }
    sync();
  });
  opts.addEventListener('change', sync); other.addEventListener('input', sync); sync();

  const toResults = () => {
    if (finalizeQuiz()) fadeThen(() => go('#/results', true));
    else { toast('A few questions are still open. Finish them for your results.'); go(`#/quiz/${firstUnanswered()}`); }
  };
  saveBtn.addEventListener('click', () => {
    if (!$('#consent').checked) return;
    const sel = selected();
    U.set('conditions', { items: sel, other: sel.includes('other') ? other.value.trim().slice(0, 100) : '', consentAt: new Date().toISOString() });
    U.set('q10', 'answered');
    toResults();
  });
  $('#pnts').addEventListener('click', () => { U.del('conditions'); U.set('q10', 'declined'); toResults(); });
  $('#skip').addEventListener('click', () => { U.set('q10', U.get('q10') || 'skipped'); toResults(); });
}

function retakeQuiz() {
  if (!confirm('Retake the quiz? Your previous answers will be cleared.')) return;
  U.del('answers'); U.del('results'); U.del('q10'); U.set('quizPos', 1);
  go('#/quiz/1');
}

/* ---- Results ---- */
function viewResults({ review = false } = {}) {
  let r = getResults();
  if (!r && quizComplete()) { finalizeQuiz(); r = getResults(); }
  if (!r) return go(`#/quiz/${firstUnanswered()}`, true);
  const p = skinProfile();
  const info = TYPE_INFO[r.type];
  let facts = [...info.facts];
  let principles = [...info.principles];
  const deep = r.v === QUIZ_FORMAT;
  const sens = SENSITIVITY[p.sensitivity];
  const cs = p.concerns.map((c) => CONCERNS[c]).filter(Boolean);
  if (deep) {
    // What matters most for this skin first: its concerns, then its sensitivity, then the type.
    facts = [...cs.map((c) => c.fact), sens.fact, ...facts].filter(Boolean).slice(0, 4);
    principles = [...cs.map((c) => c.principle), sens.principle, ...principles].filter(Boolean).slice(0, 6);
  } else if (r.sensitive) {
    facts.splice(3, 1, 'Your skin also shows signs of sensitivity, so gentleness matters as much as type.');
    principles.push(['Because you are also sensitive:', 'patch test new products and favor fragrance-free formulas.']);
  }
  const profileRows = deep ? [
    ['Skin type', r.type, TYPE_LINE[r.type]],
    ['Sensitivity', sens.name, sens.line],
    ...(cs.length ? cs.map((c, i) => [i ? '' : (cs.length > 1 ? 'Concerns' : 'Concern'), c.name, c.line]) : [['Concerns', 'None stood out', 'Keep doing what you are doing, and protect it.']]),
  ] : [];
  const notes = conditionNotes(p);
  const habits = habitNotes();
  render(`
    <div class="topbar"><a class="icon-btn" href="${review ? '#/profile' : uid() ? '#/home' : '#/'}" id="resBack" aria-label="Back">${ICON.back}</a><span class="wordmark sm" aria-hidden="true">NARA</span><span style="width:44px"></span></div>
    <section class="reveal">
      <p class="label">Your skin type</p>
      <h1 class="result-type mt2">${esc(deep ? r.type : r.label)}</h1>
      ${deep ? `<p class="result-tags mt2">${[sens.name, ...cs.map((c) => c.name)].map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
      <p class="lede mt3">${esc(info.summary)}</p>
    </section>

    ${deep ? `
    <section class="section">
      <div class="section-head"><h2 class="h2">What this means day to day</h2></div>
      <p class="muted small" style="margin-bottom:16px">People with skin like yours often notice some of these.</p>
      <ul class="signs">${skinSigns(p).map(([a, b]) => `<li><b>${esc(a)}</b><span>${esc(b)}</span></li>`).join('')}</ul>
    </section>
` : `
    <section class="section">
      <a class="banner panel" href="#/quiz/1" id="retakeDeep"><span><strong>Nara's quiz now goes deeper</strong><br><span class="small muted">Retake it to see your sensitivity and concerns like dehydration, texture and breakouts.</span></span><span class="arrow" aria-hidden="true">→</span></a>
    </section>`}

    <section class="section">
      <div class="section-head"><h2 class="h2">How to approach your care</h2></div>
      <ol class="principles">
        ${principles.map(([a, b], i) => `<li><span class="n">${pad(i + 1)}</span><span><b>${esc(a)}</b>${esc(b)}</span></li>`).join('')}
      </ol>
    </section>

    ${habits.length ? `
    <section class="section">
      <div class="section-head"><h2 class="h2">Worth a second look</h2></div>
      <p class="muted small" style="margin-bottom:16px">Based on your answers. Small habits, quietly adding up.</p>
      <ol class="principles">${habits.map(([a, b], i) => `<li><span class="n">${pad(i + 1)}</span><span><b>${esc(a)}</b>${esc(b)}</span></li>`).join('')}</ol>
    </section>` : ''}

    ${deep ? resultsRoutine(p) : ''}

    ${deep ? productMatchesSection(p) + ingredientPeek(p) : ''}

    ${notes.length ? `
    <section class="section">
      <div class="section-head"><h2 class="h2">Adjusted for you</h2></div>
      <ol class="principles">${notes.map(([a, b], i) => `<li><span class="n">${pad(i + 1)}</span><span><b>${esc(a)}</b>${esc(b)}</span></li>`).join('')}</ol>
      <p class="note mt3">${NOT_MEDICAL}</p>
    </section>` : ''}

    <div class="section">
      ${uid()
        ? '<a class="btn primary block" href="#/home" id="toDash">Go to my dashboard</a>'
        : `<p class="lede">Next: a morning and evening routine built for ${esc(r.label.toLowerCase())} skin, with reminders and a streak to keep you on track.</p>
      <a class="btn primary block mt3" href="#/signup">Continue</a>
      <p class="center mt2 small">Already have an account? <a href="#/login">Log in</a></p>`}
    </div>`);
  if (uid()) bindToDashboard();
  $('#retakeDeep')?.addEventListener('click', (e) => { e.preventDefault(); retakeQuiz(); });
  if (review) $('#resBack').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/profile'); });
  else if (uid()) $('#resBack').addEventListener('click', (e) => { if (nudgeMode()) { e.preventDefault(); go('#/nudge'); } });
}

/* The routine built from their results, shown on the results page before they sign up. */
function resultsRoutine(p) {
  const r = buildRoutine(p);
  const col = (title, list) => `
    <div class="rr-col">
      <h3 class="label">${title}</h3>
      <ol class="rr">${list.map((st) => `<li><b>${esc(st.name)}</b>${st.optional ? '<span class="small muted"> optional</span>' : ''}<span>${esc(st.prod)}</span><span class="muted">${esc(st.why)}</span></li>`).join('')}</ol>
    </div>`;
  return `
    <section class="section">
      <div class="section-head"><h2 class="h2">Your routine</h2></div>
      <p class="muted small" style="margin-bottom:16px">Built to work on what you'd notice above, and keep the rest of your skin healthy.</p>
      <div class="rr-wrap">${col('Morning', r.am)}${col('Evening', r.pm)}</div>
    </section>`;
}

function bindToDashboard() {
  const a = $('#toDash');
  if (a) a.addEventListener('click', (e) => { if (nudgeMode()) { e.preventDefault(); go('#/nudge'); } });
}

/* ---- Reminder prompt, shown once right after the first quiz ---- */
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function nudgeMode() {
  if (U.get('nudgeShown') || !SB.on || !CFG.VAPID_PUBLIC_KEY) return null;
  if (Push.supported()) return Push.perm() !== 'denied' && !Push.prefs().enabled ? 'ask' : null;
  return isIOS() && !isStandalone() ? 'ios' : null;
}
function viewNudge() {
  const mode = nudgeMode();
  U.set('nudgeShown', true);
  if (!mode) return go('#/home', true);
  if (mode === 'ios') {
    render(`
      <section class="choice">
        <p class="label">One more thing</p>
        <h1 class="display mt2">Knowing isn't<br><span class="italic">doing.</span></h1>
        <p class="lede mt3">You know your skin type now. What changes your skin is the routine you actually keep. Nara can nudge you each morning and evening.</p>
        <div class="card quiet mt4">
          <p class="label ink">To get reminders on iPhone</p>
          <ol class="small mt1" style="padding-left:18px;margin-bottom:0">
            <li>Tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.</li>
            <li>Open Nara from the new icon on your Home Screen.</li>
            <li>Go to <b>Routine</b> and turn on reminders.</li>
          </ol>
        </div>
        <a class="btn primary block mt6" href="#/home">Got it</a>
      </section>`);
    return;
  }
  const p = Push.prefs();
  render(`
    <section class="choice">
      <p class="label">One more thing</p>
      <h1 class="display mt2">Knowing isn't<br><span class="italic">doing.</span></h1>
      <p class="lede mt3">You know your skin type now. What actually changes your skin is the routine you keep, every day. Let Nara nudge you so it doesn't slip.</p>
      <div class="card quiet mt4">
        <div class="row between">
          <label class="check grow"><input type="checkbox" id="amOn" ${p.amOn ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Morning</span></label>
          <input class="input" type="time" id="amTime" value="${esc(p.am)}" aria-label="Morning reminder time" style="width:168px;padding:0 12px">
        </div>
        <div class="row between mt1">
          <label class="check grow"><input type="checkbox" id="pmOn" ${p.pmOn ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Evening</span></label>
          <input class="input" type="time" id="pmTime" value="${esc(p.pm)}" aria-label="Evening reminder time" style="width:168px;padding:0 12px">
        </div>
        <p class="small muted mt2">Messages never include personal or health details. Change or turn them off any time in Routine.</p>
      </div>
      <div class="stack mt4">
        <button class="btn primary block" id="yes">Turn on reminders</button>
        <a class="btn block" href="#/home" id="no">Not now</a>
      </div>
    </section>`);
  $('#no').addEventListener('click', (e) => { e.preventDefault(); go('#/home', true); });
  $('#yes').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Turning on…';
    const prefs = { enabled: true, amOn: $('#amOn').checked, am: $('#amTime').value || '08:00', pmOn: $('#pmOn').checked, pm: $('#pmTime').value || '21:30' };
    try { await Push.enable(prefs); toast('Reminders on. See you tomorrow morning.'); go('#/home', true); }
    catch (err) {
      btn.disabled = false; btn.textContent = 'Turn on reminders';
      toast(err instanceof TypeError ? "Couldn't reach the server. You can turn reminders on later in Routine." : err.message);
    }
  });
}

/* ---- Day log: what was done each day, for the calendar ---- */
function logDay(rid, routine) {
  const ids = new Set(getChecks()[todayKey()] || []);
  const slot = (sl) => { const st = routineWithProducts(routine, sl); return [st.filter((x) => ids.has(x.id)).length, st.length]; };
  const log = U.get('dayLog', {});
  if (!ids.size) delete log[todayKey()];
  else log[todayKey()] = { r: routineMeta(rid)?.name || '', am: slot('am'), pm: slot('pm') };
  const keys = Object.keys(log).sort();
  keys.slice(0, Math.max(0, keys.length - 400)).forEach((k) => delete log[k]); // keep about a year
  U.set('dayLog', log);
}
function daySummary(k) {
  const ids = getChecks()[k] || [];
  // Today: always the routine you're on now
  if (k === todayKey() && ids.length) logDay(todayRoutineId(), activeRoutine());
  const log = U.get('dayLog', {})[k];
  const part = (sl) => {
    if (log) { const [d, t] = log[sl] || [0, 0]; return { d, t, ok: t > 0 && d >= t, some: d > 0 }; }
    const d = ids.filter((id) => id.startsWith(sl + '-')).length;
    return { d, t: 0, ok: sl === 'am' ? isDayDone(ids) : d > 0, some: d > 0 };
  };
  return { routine: log?.r || '', am: part('am'), pm: part('pm'), counted: isDayDone(ids), frozen: getFrozen().has(k) };
}

/* ---- Shared: routine block ---- */
let routineTab = new Date().getHours() < 15 ? 'am' : 'pm';
function mountRoutine(container, onChange, rid, { edit = false } = {}) {
  const p = skinProfile();
  let routine;
  tidyProducts();
  const draw = () => {
    routine = rid ? routineSteps(routineMeta(rid), p) : activeRoutine(p);
    const today = getChecks()[todayKey()] || [];
    const steps = routineWithProducts(routine, routineTab);
    const coreDone = isDayDone(today);
    container.innerHTML = `
      <div class="tabs" role="tablist" aria-label="Routine time">
        <button class="tab" role="tab" id="tab-am" aria-controls="steps-panel" aria-selected="${routineTab === 'am'}" data-t="am">AM</button>
        <button class="tab" role="tab" id="tab-pm" aria-controls="steps-panel" aria-selected="${routineTab === 'pm'}" data-t="pm">PM</button>
      </div>
      <div id="steps-panel" role="tabpanel" aria-labelledby="tab-${routineTab}"><ul class="steps mt2" id="steps">
        ${steps.map((s) => `
          <li class="step${edit ? ' swipe' : ''}" data-step="${s.id}"${s.custom ? ` data-prod="${s.mine[0]?.id || ''}"` : ''}${s.core ? ' data-core="1"' : ''}>${edit ? `<div class="swipe-content">` : ''}<label>
            <input type="checkbox" data-id="${s.id}" ${today.includes(s.id) ? 'checked' : ''}>
            <span class="box" aria-hidden="true"></span>
            <span class="txt">
              <span class="name">${esc(s.name)}${s.core ? ' <span class="tag core">Core</span>' : ''}${s.optional ? ' <span class="tag">Optional</span>' : ''}</span>
              ${s.custom ? '' : `<span class="why" style="display:block">${esc(s.why)}</span>`}
              ${s.custom ? `<a class="step-meta mine-link" href="#/edit-product/${s.mine[0].id}" style="display:block">Your step · Edit<span class="visually-hidden"> ${esc(s.name)}</span></a>`
                : s.mine.length ? s.mine.map((x) => `<a class="prod mine-link" href="#/edit-product/${x.id}" style="display:block">${esc(x.name)}<span class="visually-hidden">, your product, edit</span></a>`).join('')
                : `<span class="prod" style="display:block">${s.need ? 'Look for: ' : ''}${esc(s.prod)}</span>`}
              ${s.meta ? `<span class="step-meta" style="display:block">${esc(s.meta)}</span>` : ''}
            </span>
          </label>
          ${edit ? `</div>${s.core ? '' : `<button type="button" class="swipe-del" tabindex="-1" aria-label="Remove ${esc(s.name)} from this routine">Remove</button>`}` : ''}
          </li>`).join('')}
      </ul></div>
      ${edit ? `<p class="small muted swipe-hint">${routine.hiddenCount ? `${routine.hiddenCount} step${routine.hiddenCount === 1 ? '' : 's'} removed · <button type="button" class="link-btn underline small" id="restoreSteps">Restore</button>` : 'Swipe a step left to remove it.'}</p>` : ''}
      <a class="add-product" href="#/add-product/${routineTab}${routine.rid ? `?r=${routine.rid}` : ''}">
        <span class="add-icon" aria-hidden="true">+</span>
        <span class="grow"><b>Add a step</b><span>A product or step you use, and when</span></span>
      </a>
      <p class="routine-status ${coreDone ? 'ok' : ''}" role="status">${coreStatus(today)}</p>`;
    if (edit) bindSwipes(container, (li) => removeStep(li), draw);
    $('#restoreSteps', container)?.addEventListener('click', () => {
      setHiddenSteps(routine.rid, () => []);
      toast('Steps restored.'); draw();
    });
    $$('.tab', container).forEach((t) => t.addEventListener('click', () => { routineTab = t.dataset.t; draw(); $(`#tab-${routineTab}`, container).focus(); }));
    $$('.tab', container).forEach((t) => t.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { routineTab = routineTab === 'am' ? 'pm' : 'am'; draw(); $(`#tab-${routineTab}`, container).focus(); } }));
    $$('.mine-del', container).forEach((b) => b.addEventListener('click', async () => {
      const x = getMyProducts().find((y) => y.id === b.dataset.del);
      if (!x || !confirm(`Remove ${x.name} from your routine?`)) return;
      saveMyProducts(getMyProducts().filter((y) => y.id !== x.id));
      await Photos.delProduct(x.id).catch(() => {});
      toast(`${x.name} removed.`); draw();
    }));
    $$('input[type=checkbox]', container).forEach((cb) => cb.addEventListener('change', () => {
      if (checkNewDay()) return;
      const wasDone = isDayDone(getChecks()[todayKey()]);
      toggleStep(cb.dataset.id, cb.checked);
      logDay(rid || todayRoutineId(), routine);
      const nowDone = isDayDone(getChecks()[todayKey()]);
      const status = $('.routine-status', container);
      status.className = 'routine-status' + (nowDone ? ' ok' : '');
      status.textContent = coreStatus(getChecks()[todayKey()] || []);
      if (nowDone && !wasDone) toast(`Today counted. ${streakInfo().current} day streak.`);
      onChange && onChange();
    }));
  };
  // Remove a step from this routine, or a product's own step (the product leaves this time of day)
  function removeStep(li) {
    const id = li.dataset.step, prodId = li.dataset.prod;
    if (prodId) {
      const x = getMyProducts().find((y) => y.id === prodId);
      if (!x) return draw();
      const places = productPlaces(x).filter((pl) => placeSlot(pl) !== routineTab);
      saveMyProducts(places.length ? getMyProducts().map((y) => (y.id === x.id ? { ...y, places, slot: placeSlot(places[0]) } : y)) : getMyProducts().filter((y) => y.id !== x.id));
      if (!places.length) Photos.delProduct(x.id).catch(() => {});
      toast(`${x.name} removed.`);
    } else {
      setHiddenSteps(routine.rid, (h) => [...new Set([...h, id])]);
      toggleStep(id, false);
      toast(`${li.querySelector('.name')?.firstChild?.textContent?.trim() || 'Step'} removed. Restore it below.`);
    }
    draw();
    onChange && onChange();
  }
  draw();
}

/* ---- Swipe left on a routine step to remove it (Routine tab) ---- */
function bindSwipes(container, onRemove) {
  const OPEN = 96, FULL = 0.55;
  const closeAll = (except) => $$('.swipe.open', container).forEach((li) => { if (li !== except) { li.classList.remove('open'); $('.swipe-content', li).style.transform = ''; const b = $('.swipe-del', li); if (b) b.tabIndex = -1; } });
  $$('.swipe', container).forEach((li) => {
    const content = $('.swipe-content', li), del = $('.swipe-del', li);
    let x0 = 0, y0 = 0, dx = 0, dragging = false, decided = false, moved = false;
    li.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; dragging = true; decided = false; moved = false;
    });
    li.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!decided) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        decided = true;
        if (Math.abs(my) > Math.abs(mx)) { dragging = false; return; } // a scroll, not a swipe
        closeAll(li);
        content.style.transition = 'none';
        li.setPointerCapture?.(e.pointerId);
      }
      moved = true;
      const base = li.classList.contains('open') ? -OPEN : 0;
      dx = Math.min(0, base + mx);
      if (li.dataset.core) dx = Math.max(dx, -24); // core steps only give a little
      content.style.transform = `translateX(${dx}px)`;
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      content.style.transition = '';
      if (!moved) return;
      if (li.dataset.core) {
        content.style.transform = '';
        if (dx < -16) toast('Cleanse, moisturize and SPF stay: they count your day.');
        return;
      }
      if (dx < -li.offsetWidth * FULL) { content.style.transform = 'translateX(-100%)'; setTimeout(() => onRemove(li), reduceMotion() ? 0 : 180); return; }
      const open = dx < -OPEN / 2;
      li.classList.toggle('open', open);
      content.style.transform = open ? `translateX(${-OPEN}px)` : '';
      if (del) del.tabIndex = open ? 0 : -1;
    };
    li.addEventListener('pointerup', end);
    li.addEventListener('pointercancel', end);
    // A swipe is not a tap: don't tick the checkbox or follow a link after dragging
    li.addEventListener('click', (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    del?.addEventListener('click', () => onRemove(li));
  });
  // Keyboard: Delete or Backspace on a focused step's checkbox removes it (core steps stay)
  $$('.swipe input[type=checkbox]', container).forEach((cb) => cb.addEventListener('keydown', (e) => {
    const li = cb.closest('.swipe');
    if ((e.key === 'Delete' || e.key === 'Backspace') && !li.dataset.core) { e.preventDefault(); onRemove(li); }
  }));
  const outside = (e) => { if (!container.isConnected) return document.removeEventListener('pointerdown', outside); if (!e.target.closest('.swipe.open')) closeAll(); };
  document.addEventListener('pointerdown', outside);
}

/* ---- My products (Plus): photos of the user's own products, placed in their routine ---- */
const getMyProducts = () => U.get('myProducts', []);
const saveMyProducts = (list) => U.set('myProducts', list);
// Where a product sits: step ids ('am-cleanse') and/or its own step ('new:am'). Older items had one place.
const productPlaces = (x) => x.places || (x.step ? [x.step] : [`new:${x.slot || 'am'}`]);
const placeSlot = (pl) => (pl.startsWith('new:') ? pl.slice(4) : pl.slice(0, 2));
const productSlots = (x) => [...new Set(productPlaces(x).map(placeSlot))];
const productRoutine = (x) => x.routineId || getRoutines()[0].id;
function routineWithProducts(routine, slot) {
  const mine = getMyProducts().filter((x) => !routine.rid || productRoutine(x) === routine.rid);
  const ids = new Set(routine[slot].map((st) => st.id));
  const steps = routine[slot].map((st) => ({ ...st, mine: mine.filter((x) => productPlaces(x).includes(st.id)) }));
  mine.forEach((x) => {
    // Its own step here, or a step this routine doesn't have (e.g. after switching routines)
    const own = productPlaces(x).some((pl) => pl === `new:${slot}` || (!pl.startsWith('new:') && placeSlot(pl) === slot && !ids.has(pl)));
    if (own) steps.push({ id: x.places ? `my-${x.id}-${slot}` : `my-${x.id}`, name: x.name, why: 'Your product', custom: true, mine: [x] });
  });
  return steps;
}

function coreStatus(today) {
  const n = CORE_STEPS.filter((c) => today.includes(c)).length;
  return n === CORE_STEPS.length ? 'Today counted ✓' : `${n} of ${CORE_STEPS.length} core steps`;
}

/* ---- Shared: streak + calendar ---- */
let calMonth = null;
let openDay = null;
function dayPop(k) {
  const s = daySummary(k);
  const title = esc(fmtDate(k, { weekday: 'long', day: 'numeric', month: 'long' }));
  const yes = '<span class="dp-mark ok" aria-hidden="true">✓</span>', no = '<span class="dp-mark no" aria-hidden="true">✕</span>';
  const row = (lab, x) => `<li>${x.ok ? yes : no}<b>${lab}</b><span>${x.ok ? (x.t ? `Done · ${x.d} of ${x.t} steps` : 'Done') : x.some ? `Partly · ${x.d}${x.t ? ` of ${x.t}` : ''} ${x.d === 1 && !x.t ? 'step' : 'steps'}` : 'Not done'}</span></li>`;
  return `<div class="day-pop" role="region" aria-label="${title}">
    <div class="dp-head"><p class="dp-date">${title}</p>
      <button type="button" class="icon-btn dp-x" id="dayClose" aria-label="Close">✕</button></div>
    ${s.routine ? `<p class="dp-routine">${esc(s.routine)}</p>` : ''}
    <ul class="dp-list">${row('AM', s.am)}${row('PM', s.pm)}</ul>
    <p class="dp-note">${s.counted ? 'Core steps done: this day counted.' : s.frozen ? 'Streak freeze used.' : k === todayKey() ? 'Check off cleanse, moisturize and SPF to count today.' : "Core steps weren't all done."}</p>
  </div>`;
}
function mountStreak(container, photoDates, { calendarOnly = false, streakOnly = false } = {}) {
  const now = new Date();
  if (!calMonth) calMonth = { y: now.getFullYear(), m: now.getMonth() };
  const draw = () => {
    const { current, best, done, frozen } = streakInfo();
    const { y, m } = calMonth;
    const first = new Date(y, m, 1);
    const days = new Date(y, m + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7; // Monday first
    const isCurrent = y === now.getFullYear() && m === now.getMonth();
    const isFuture = new Date(y, m, 1) > now;
    // Denominator: days elapsed this month, counted from whichever came first: account creation or first check-in.
    const created = me()?.createdAt ? new Date(me().createdAt) : now;
    const firstCheck = [...done].sort()[0];
    const start = firstCheck && parseKey(firstCheck) < created ? parseKey(firstCheck) : new Date(created.getFullYear(), created.getMonth(), created.getDate());
    let elapsed = 0, hit = 0;
    for (let d = 1; d <= days; d++) {
      const dt = new Date(y, m, d);
      if (dt > now || dt < start) continue;
      elapsed++;
      if (done.has(dkey(dt))) hit++;
    }
    const pct = elapsed ? Math.round((hit / elapsed) * 100) : 0;
    const monthName = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    let cells = '';
    for (let i = 0; i < offset; i++) cells += '<span class="d empty" aria-hidden="true"></span>';
    for (let d = 1; d <= days; d++) {
      const dt = new Date(y, m, d); const k = dkey(dt);
      const cls = ['d'];
      const isDone = done.has(k), isToday = k === todayKey(), hasPhoto = photoDates.has(k), fut = dt > now && !isToday, isFrozen = !isDone && frozen.has(k);
      if (isDone) cls.push('done'); if (isFrozen) cls.push('frozen'); if (isToday) cls.push('today'); if (hasPhoto) cls.push('photo'); if (fut) cls.push('future');
      const lab = `${dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}${isToday ? ', today' : ''}: ${isDone ? 'routine completed' : isFrozen ? 'streak freeze used' : fut ? 'upcoming' : 'not completed'}${hasPhoto ? ', photo saved' : ''}`;
      cells += fut ? `<span class="${cls.join(' ')}" role="listitem" aria-label="${lab}">${d}</span>`
        : `<span role="listitem" class="dwrap"><button type="button" class="${cls.join(' ')}${k === openDay ? ' open' : ''}" data-k="${k}" aria-label="${lab}. Show details" aria-expanded="${k === openDay}">${d}</button></span>`;
    }
    container.innerHTML = `
      <div class="streak-grid ${calendarOnly ? 'cal-only' : ''}">
        ${calendarOnly ? '' : `<div class="streak-num">
          <span class="big" aria-hidden="true">${current}</span>
          <div class="meta">
            <p class="label ink what">${current === 1 ? 'day streak' : 'day streak'}</p>
            <p class="best">Best: ${best}</p>
          </div>
          <span class="visually-hidden">Current streak ${current} days. Best ${best} days.</span>
        </div>`}
        ${streakOnly ? `<a class="streak-more" href="#/progress">See your history<span class="arrow" aria-hidden="true">→</span></a>` : `<div>
          <div class="cal-head">
            <button class="icon-btn" id="prevM" aria-label="Previous month">${ICON.back}</button>
            <span class="month" aria-live="polite">${monthName}</span>
            <button class="icon-btn" id="nextM" aria-label="Next month" ${isCurrent || isFuture ? 'disabled style="opacity:.3"' : ''}>${ICON.next}</button>
          </div>
          <p class="cal-stat">Consistency this month: <b>${hit} / ${elapsed} days (${pct}%)</b></p>
          <div class="cal" role="list" aria-label="Consistency calendar, ${monthName}">
            ${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span class="dow" aria-hidden="true">${d}</span>`).join('')}
            ${cells}
          </div>
          ${openDay && openDay.slice(0, 7) === dkey(first).slice(0, 7) ? dayPop(openDay) : ''}
          <div class="legend" aria-hidden="true"><span><i class="done"></i>Completed</span><span><i class="today"></i>Today</span><span><i class="dot"></i>Photo</span>${frozen.size ? '<span><i class="frz"></i>Freeze</span>' : ''}</div>
        </div>`}
      </div>`;
    $$('.cal button.d', container).forEach((b) => b.addEventListener('click', () => {
      openDay = openDay === b.dataset.k ? null : b.dataset.k; draw();
      $(`.cal button[data-k="${b.dataset.k}"]`, container)?.focus();
    }));
    $('#dayClose', container)?.addEventListener('click', () => { const k = openDay; openDay = null; draw(); $(`.cal button[data-k="${k}"]`, container)?.focus(); });
    $('#prevM', container)?.addEventListener('click', () => { calMonth = m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 }; draw(); $('#prevM', container).focus(); });
    $('#nextM', container)?.addEventListener('click', () => { if (isCurrent) return; calMonth = m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }; draw(); $('#nextM', container).focus(); });
  };
  draw();
  return draw;
}

/* ---- Shared: photo capture ---- */
function captureCard(onSaved) {
  return `
    <label class="capture card" for="photoIn">
      <span class="cam">${ICON.camera}</span>
      <span class="grow">
        <span class="h3 serif" style="display:block">Capture today's skin</span>
        <span class="small muted" style="display:block">Optional · stays on this device</span>
      </span>
      <input type="file" id="photoIn" accept="image/*" capture="user" aria-label="Capture today's skin photo">
    </label>`;
}
function bindCapture(onSaved) {
  const input = $('#photoIn');
  if (!input) return;
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      toast('Saving…');
      const blob = await compressImage(file);
      const existed = (await Photos.list()).some((p) => p.date === todayKey());
      await Photos.put(todayKey(), blob);
      toast(existed ? "Today's photo replaced. Saved on this device." : 'Photo saved on this device.');
      onSaved && onSaved();
    } catch (e) {
      console.error(e); toast('Sorry, that photo could not be saved.');
    } finally { input.value = ''; }
  });
}

const productUrl = (x) => `https://www.amazon.com/s?k=${encodeURIComponent(x.name)}`;
/* Illustrated packshot drawn per category. A product can instead set `image` (a file in /images) to show a real photo. */
function productArt(x) {
  if (x.image) return `<img class="pack-img" src="${esc(x.image)}" alt="${esc(x.name)}" loading="lazy">`;
  const brand = esc((x.brand || x.name.split(' ').slice(0, x.name.startsWith('The ') || x.name.startsWith('La ') ? 2 : 1).join(' ')).toUpperCase());
  const ink = '#1C1C1C', egg = '#F0EAD6', acc = 'var(--accent)';
  const text = (y, size = 9) => `<text x="60" y="${y}" text-anchor="middle" font-family="Inter, sans-serif" font-size="${size}" font-weight="600" letter-spacing="1.6" fill="${ink}">${brand.length > 14 ? brand.slice(0, 13) + '…' : brand}</text>`;
  const shapes = {
    Cleanser: `<rect x="38" y="20" width="44" height="98" fill="${egg}" stroke="${ink}"/><rect x="44" y="118" width="32" height="14" fill="${ink}"/><line x1="38" y1="34" x2="82" y2="34" stroke="${ink}"/>${text(78)}<rect x="52" y="88" width="16" height="2" fill="${acc}"/>`,
    Serum: `<rect x="40" y="48" width="40" height="84" fill="${egg}" stroke="${ink}"/><rect x="50" y="30" width="20" height="18" fill="${ink}"/><rect x="56" y="12" width="8" height="18" fill="${ink}"/>${text(94)}<rect x="52" y="104" width="16" height="2" fill="${acc}"/>`,
    Moisturizer: `<rect x="26" y="58" width="68" height="16" fill="${ink}"/><rect x="28" y="74" width="64" height="58" fill="${egg}" stroke="${ink}"/>${text(104)}<rect x="52" y="114" width="16" height="2" fill="${acc}"/>`,
    SPF: `<rect x="36" y="14" width="48" height="22" fill="${ink}"/><rect x="34" y="36" width="52" height="96" fill="${egg}" stroke="${ink}"/>${text(78)}<text x="60" y="100" text-anchor="middle" font-family="Cormorant Garamond, serif" font-size="18" fill="${acc}">SPF</text>`,
    Treatment: `<rect x="40" y="42" width="40" height="90" fill="${egg}" stroke="${ink}"/><rect x="48" y="16" width="24" height="26" fill="${ink}"/>${text(90)}<rect x="52" y="100" width="16" height="2" fill="${acc}"/>`,
  };
  return `<svg class="pack" viewBox="0 0 120 140" role="img" aria-label="Illustration of ${esc(x.name)}">${shapes[x.category] || shapes.Treatment}</svg>`;
}
function productsFor(p) {
  const { picks, more } = productMatches(p);
  return [...picks, ...more].slice(0, 8);
}
/* ---------- Ingredient matching ----------
   Works from the person's whole profile rather than one list per skin type, so any mix of traits
   (say sensitive + dry + eczema, or combination + dehydrated + acne-prone) gets its own guide and
   product ranking. Runs on the device: skin conditions are used here and never sent anywhere. */
const GOAL_NEEDS = { 'Clearer skin': { acne: 1 }, Hydration: { dehydrated: 1 }, 'Even tone': { pigment: 1 }, 'Anti-aging': { aging: 2.5 }, 'Calm sensitivity': { sensitive: 1 } };
function skinNeeds(p) {
  const n = { protect: 3 };
  const add = (k, w) => { n[k] = (n[k] || 0) + w; };
  if (p.type === 'Oily') add('oil', 3);
  else if (p.type === 'Combination') { add('oil', 2); add('dry', 1.5); }
  else if (p.type === 'Dry') add('dry', 3);
  else if (p.type === 'Sensitive') add('sensitive', 2);
  else add('balance', 2);
  if (p.sensitivity === 'moderate') add('sensitive', 1.5);
  if (p.sensitivity === 'high') add('sensitive', 3);
  (p.concerns || []).forEach((c) => add(c, 2.5));
  const has = (k) => (p.conditions || []).includes(k);
  if (has('eczema')) add('eczema', 3);
  if (has('rosacea')) add('rosacea', 3);
  if (has('psoriasis')) add('psoriasis', 2);
  if (has('allergy')) add('allergy', 2);
  if (has('acne')) add('acne', 2);
  if (has('pigment')) add('pigment', 2);
  (me()?.goals || []).forEach((g) => Object.entries(GOAL_NEEDS[g] || {}).forEach(([k, w]) => add(k, w)));
  return n;
}
function needLabel(k, p, care) {
  const combo = p.type === 'Combination';
  const L = {
    protect: 'daily protection', oil: combo ? 'your oily T-zone' : 'excess oil', dry: combo ? 'your drier cheeks' : 'dryness',
    balance: 'everyday balance', sensitive: 'sensitivity', barrier: care ? 'a stressed barrier' : 'your barrier', dehydrated: 'dehydration',
    acne: 'breakouts', texture: 'texture', dull: 'dullness', pigment: 'dark marks', aging: 'fine lines',
    eczema: 'eczema', rosacea: 'rosacea', psoriasis: 'psoriasis', allergy: 'allergy-prone skin',
  };
  if (care) Object.assign(L, { sensitive: 'sensitive skin', dry: combo ? 'your drier cheeks' : 'dry skin', oil: combo ? 'your T-zone' : 'oily skin', acne: 'breakout-prone skin' });
  return L[k] || k;
}
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
function ingredientGuide(p) {
  const needs = skinNeeds(p);
  const hard = excludedFlags(p);
  const I = window.NARA_INGREDIENTS || {};
  const out = { look: [], careful: [], avoid: [], score: {} };
  for (const [id, ing] of Object.entries(I)) {
    const parts = (obj) => Object.entries(obj).map(([k, w]) => [k, w * (needs[k] || 0)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const helps = parts(ing.helps || {}), cares = parts(ing.care || {});
    const help = helps.reduce((t, [, v]) => t + v, 0), care = cares.reduce((t, [, v]) => t + v, 0);
    const blocked = (ing.kind && hard.has(ing.kind)) || (ing.flag && hard.has(ing.flag));
    out.score[id] = blocked ? -10 : help - care;
    const helpFor = andList(helps.slice(0, 2).map(([k]) => needLabel(k, p)));
    const careFor = andList(cares.slice(0, 2).map(([k]) => needLabel(k, p, true)));
    let zone = '';
    if (p.type === 'Combination' && helps[0]) zone = helps[0][0] === 'oil' ? ' Use it mainly on your T-zone.' : helps[0][0] === 'dry' ? ' Best on your cheeks.' : '';
    const item = { id, name: ing.name, learn: ing.learn || null, does: ing.does, help, care };
    if (ing.hidden) continue;
    if (blocked || (care >= 4 && help < 5)) {
      if (!care && !blocked) continue;
      item.reason = blocked
        ? `Leave it out for now: it can bother ${careFor || 'your skin'}.`
        : `Can bother ${careFor || 'your skin'}.${ing.careNote ? ` ${ing.careNote}` : ''}`;
      out.avoid.push(item);
    } else if (care >= 4) {
      item.reason = `Helps ${helpFor}, but go gently with ${careFor}. ${ing.careNote || ''}`.trim();
      out.careful.push(item);
    } else if (help >= 4) {
      item.reason = `For ${helpFor}.${zone}`;
      out.look.push(item);
    }
  }
  out.look.sort((a, b) => b.help - a.help);
  out.careful.sort((a, b) => b.help - a.help);
  out.avoid.sort((a, b) => b.care - a.care);
  // One sunscreen entry is enough: keep whichever filter type suits this person better.
  const sun = out.look.filter((x) => x.id === 'sunscreen' || x.id === 'zinc');
  if (sun.length > 1) out.look = out.look.filter((x) => x !== sun[1]);
  out.look = out.look.slice(0, 7);
  return out;
}
/* Which ingredients a product contains, from its headline ingredient list and flags. */
function productIngredientIds(x) {
  const I = window.NARA_INGREDIENTS || {};
  const ids = new Set();
  for (const raw of x.ingredients || []) {
    const t = raw.toLowerCase();
    for (const [id, ing] of Object.entries(I)) if ((ing.match || []).some((m) => new RegExp(`(^|[^a-z])${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(t))) ids.add(id);
  }
  (x.flags || []).forEach((f) => { for (const [id, ing] of Object.entries(I)) if (ing.flag === f) ids.add(id); });
  if (x.category === 'SPF' && !ids.has('zinc')) ids.add('sunscreen');
  return [...ids];
}
const productKinds = (x, ids) => new Set([...(x.flags || []), ...ids.map((id) => window.NARA_INGREDIENTS[id]?.kind).filter(Boolean)]);
function productCatalog() {
  const seen = new Set();
  const all = [...Object.values(window.NARA_CONCERN_PRODUCTS || {}).flat(), ...Object.values(window.NARA_PRODUCTS || {}).flat(), ...(window.NARA_EXTRA_PRODUCTS || [])];
  return all.filter((x) => !seen.has(x.name) && seen.add(x.name));
}
/* Every product scored for this person: the sum of its ingredients' scores. Products with an
   ingredient that this person should leave out (e.g. acids with eczema) are dropped. */
function rankProducts(p, guide = ingredientGuide(p)) {
  const hard = excludedFlags(p);
  return productCatalog().map((x) => {
    const ids = productIngredientIds(x);
    const kinds = productKinds(x, ids);
    if ([...kinds].some((k) => hard.has(k))) return null;
    const score = ids.reduce((t, id) => t + (guide.score[id] || 0), 0);
    const good = ids.filter((id) => (guide.score[id] || 0) > 2 && !window.NARA_INGREDIENTS[id]?.hidden).sort((a, b) => guide.score[b] - guide.score[a]);
    const gentle = ids.filter((id) => guide.careful.some((c) => c.id === id) || guide.avoid.some((c) => c.id === id));
    return { ...x, score, ids, kinds, good, gentle };
  }).filter((x) => x && x.score > 0).sort((a, b) => b.score - a.score);
}
const ingName = (id) => (window.NARA_INGREDIENTS[id]?.name || id).replace(/ \(.*\)$/, '');
const ingLower = (id) => ingName(id).split(' ').map((w) => (w.length <= 2 || /[A-Z].*[A-Z0-9]/.test(w) ? w : w.toLowerCase())).join(' ');
function matchLine(x, p) {
  const I = window.NARA_INGREDIENTS;
  if (!x.good.length) return '';
  const names = x.good.slice(0, 2).map(ingLower);
  const needs = skinNeeds(p);
  const fors = [...new Set(x.good.slice(0, 2).map((id) => Object.entries(I[id].helps).map(([k, w]) => [k, w * (needs[k] || 0)]).sort((a, b) => b[1] - a[1])[0]?.[0]).filter(Boolean))].map((k) => needLabel(k, p));
  return `Has ${andList(names)}, for ${andList(fors)}.${x.gentle.length ? ` Go slowly with the ${ingLower(x.gentle[0])}.` : ''}`;
}
/* "What you need": the best product for each step, with at most one strong active so two acids or
   an acid and a retinoid are never suggested together. */
const MATCH_STEPS = [['Cleanse', ['Cleanser']], ['Treat', ['Serum', 'Treatment']], ['Treat', ['Serum', 'Treatment']], ['Moisturize', ['Moisturizer']], ['Protect', ['SPF']]];
function productMatches(p) {
  const guide = ingredientGuide(p);
  const ranked = rankProducts(p, guide);
  const picks = [], used = new Set();
  let strong = false;
  for (const [step, cats] of MATCH_STEPS) {
    const x = ranked.find((r) => cats.includes(r.category) && !used.has(r.name) && !(strong && (r.kinds.has('acid') || r.kinds.has('retinoid'))));
    if (!x) continue;
    used.add(x.name);
    if (x.kinds.has('acid') || x.kinds.has('retinoid')) strong = true;
    picks.push({ ...x, step });
  }
  const more = ranked.filter((r) => !used.has(r.name)).slice(0, 6);
  return { guide, picks, more };
}
function productCard(x, p, label) {
  const line = matchLine(x, p);
  return `
          <div class="product" role="listitem">
            <a class="pack-link" href="${productUrl(x)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true">${productArt(x)}</a>
            <span class="cat">${esc(label || x.category)}</span>
            <h3>${esc(x.name)}</h3>
            <p class="ing">${x.ingredients.map(esc).join(' · ')}</p>
            ${line ? `<p class="match">${esc(line)}</p>` : `<p class="why">${esc(x.why)}</p>`}
            <a class="shop" href="${productUrl(x)}" target="_blank" rel="noopener noreferrer">View on Amazon <span aria-hidden="true">↗</span><span class="visually-hidden"> (${esc(x.name)}, opens in a new tab)</span></a>
          </div>`;
}
/* Results page: the products first ("here's what you need"), then a peek at the ingredient guide
   ("here's why"). */
function productMatchesSection(p) {
  const { picks, more } = productMatches(p);
  return `
    <section class="section">
      <div class="section-head"><h2 class="h2">Your product matches</h2><span class="chip">Not sponsored</span></div>
      <p class="muted small" style="margin-bottom:16px">Ranked for your mix of skin traits by what's inside each one. Examples to start from.</p>
      <div class="products" role="list">${picks.map((x) => productCard(x, p, `${x.step} · ${x.category}`)).join('')}</div>
      ${more.length ? `<details class="acc mt2"><summary><span><span class="acc-title">More good matches</span><span class="acc-meta">${more.length} more products</span></span></summary>
        <div class="acc-body"><div class="products" role="list">${more.map((x) => productCard(x, p)).join('')}</div></div></details>` : ''}
    </section>`;
}
function ingredientPeek(p) {
  const g = ingredientGuide(p);
  const row = (kind, label, x) => `<li class="ip ${kind}"><span class="ip-k">${label}</span><b>${esc(x.name)}</b><span>${esc(x.reason)}</span></li>`;
  const rows = [...g.look.slice(0, 3).map((x) => row('look', 'Look for', x)), ...g.careful.slice(0, 1).map((x) => row('careful', 'Go slowly', x)), ...g.avoid.slice(0, 1).map((x) => row('avoid', 'Go easy on', x))];
  return `
    <section class="section">
      <div class="section-head"><h2 class="h2">Why these work for you</h2></div>
      <p class="muted small" style="margin-bottom:16px">The ingredients your skin needs most, and the ones to be careful with.</p>
      <ul class="ipeek">${rows.join('')}</ul>
      ${uid() ? '<a class="btn block mt2" href="#/learn/ingredients">See your full ingredient guide</a>' : '<p class="small muted mt2">Your full ingredient guide is in Learn once you save your results.</p>'}
    </section>`;
}
/* Learn → Ingredients: the full personal guide. */
function ingredientGuideSection(p) {
  const g = ingredientGuide(p);
  const { picks, more } = productMatches(p);
  const pool = [...picks, ...more];
  const inProducts = (id) => pool.filter((x) => x.ids.includes(id)).slice(0, 2).map((x) => x.name);
  const item = (x) => {
    const prods = inProducts(x.id);
    return `<li><b>${esc(x.name)}</b><span>${esc(x.reason)}</span>${x.does ? `<span class="muted small">${esc(x.does)}</span>` : ''}${prods.length ? `<span class="small ip-in">In your matches: ${esc(prods.join(', '))}</span>` : ''}${x.learn ? `<button type="button" class="link-btn underline small ip-more" data-learn="${esc(x.learn)}">How it works</button>` : ''}</li>`;
  };
  const group = (title, cls, list, lede) => list.length ? `<div class="ig ${cls}"><h3 class="label ink">${title}</h3><p class="small muted">${lede}</p><ul>${list.map(item).join('')}</ul></div>` : '';
  return `
      <div class="ig-wrap">
        <h2 class="ig-title">Your ingredient guide</h2>
        <p class="small muted">Built from your skin type${p.type === 'Combination' ? ' (T-zone and cheeks)' : ''}, sensitivity, concerns${(p.conditions || []).length ? ', the conditions you shared' : ''} and goals.</p>
        ${group('Look for', 'look', g.look, 'These do the most for your skin.')}
        ${group('Use carefully', 'careful', g.careful, 'Helpful for you, but start slowly.')}
        ${group('Go easy on', 'avoid', g.avoid, 'More likely to cause trouble for your skin.')}
      </div>`;
}

function productsSection(p, { title } = {}) {
  const list = productsFor(p);
  return `
    <section class="panel">
      <div class="panel-head"><h2>${title ? esc(title) : `Products for ${p.personalized ? `${esc(p.label.toLowerCase())} skin` : 'balanced skin'}`}</h2><span class="chip">Not sponsored</span></div>
      <div class="products" role="list">${list.map((x) => productCard(x, p)).join('')}</div>
    </section>`;
}

/* ---- Home ---- */
async function viewHome(token) {
  const user = me();
  const photos = await Photos.list().catch(() => []);
  if (token !== routeToken) return;
  const photoDates = new Set(photos.map((p) => p.date));
  applyStreakFreeze();
  const p = skinProfile();
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const dateStr = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const recent = photos.slice(-10).reverse();
  render(`
    <header class="greet">
      <div>
        <h1>${greet}, ${esc(user.firstName)}</h1>
        <p class="date-caps">${esc(dateStr)}${p.personalized ? ` · <span class="accent">${esc(p.label)}</span>` : ''}</p>
      </div>
      ${profileBtn()}
    </header>

    ${!p.personalized ? `
    <a class="banner panel" href="#/quiz/${firstUnanswered()}">
      <span><strong>Finish your skin quiz to personalize your routine</strong><br><span class="small muted">${Object.keys(getAnswers()).length ? `Pick up at question ${firstUnanswered()} of ${TOTAL_Q}.` : `${NUM_WORDS[TOTAL_Q]} questions, about three minutes.`}</span></span>
      <span class="arrow" aria-hidden="true">→</span>
    </a>` : ''}

    ${p.personalized && oldResults() ? `
    <a class="banner panel" href="#/results/view">
      <span><strong>Nara's skin quiz now goes deeper</strong><br><span class="small muted">See your sensitivity and concerns like dehydration, texture and breakouts.</span></span>
      <span class="arrow" aria-hidden="true">→</span>
    </a>` : ''}

    ${launchBanner('home')}
    ${scanCard()}

    <section class="panel streak" id="streak" aria-label="Streak and consistency"></section>

    <section class="panel">
      <div class="panel-head"><h2>Today's routine</h2></div>
      ${todaySwitch()}
      <div id="routine"></div>
    </section>

    ${analysisCard(true)}

    ${productsSection(p)}
  `, { tabbar: 'home' });
  const redrawStreak = mountStreak($('#streak'), photoDates);
  mountRoutine($('#routine'), redrawStreak);
  $$('.rday').forEach((b) => b.addEventListener('click', () => {
    if (b.getAttribute('aria-pressed') === 'true') return;
    setTodayRoutine(b.dataset.r);
    $$('.rday').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    mountRoutine($('#routine'), redrawStreak);
    toast(`Today: ${routineMeta(b.dataset.r).name}.`);
  }));
  bindLaunchBanner();
  Push.sync();
}

/* ---- Routine tab ---- */
function viewRoutine() {
  const p = skinProfile();
  const info = TYPE_INFO[p.type];
  const notes = conditionNotes(p);
  render(`
    ${topbar()}
    <header class="page-head">
      <h1 class="h1">Your routine</h1>
      <p class="sub">${p.personalized ? `Tailored for ${esc(p.label.toLowerCase())} skin` : 'A gentle starter routine'}</p>
    </header>
    ${analysisCard(true)}
    ${!p.personalized ? `<a class="banner panel" href="#/quiz/${firstUnanswered()}"><span><strong>Finish your skin quiz to personalize your routine</strong></span><span class="arrow" aria-hidden="true">→</span></a>` : ''}
    <section class="panel" aria-label="Routine steps">${routinePicker()}<div id="routine"></div></section>
    ${routinesPanel()}
    <section class="panel" id="reminders">
      <div class="panel-head"><h2>Reminders</h2></div>
      ${reminderBody()}
    </section>
`, { tabbar: 'routine' });
  mountRoutine($('#routine'), null, routineView, { edit: true });
  $$('.rpick').forEach((b) => b.addEventListener('click', () => { routineView = b.dataset.r; viewRoutine(); $(`.rpick[data-r="${routineView}"]`)?.focus(); }));
  bindReminders();
  if (sessionStorage.getItem('nara:toReminders')) { sessionStorage.removeItem('nara:toReminders'); setTimeout(() => $('#reminders')?.scrollIntoView({ block: 'start' }), 60); }
}

/* ---- Home: switch which routine you follow today (Plus, 2+ routines) ---- */
function todaySwitch() {
  const u = usableRoutines();
  if (u.length < 2) return '';
  const t = todayRoutineId();
  return `<div class="rswitch" role="group" aria-label="Routine for today">${u.map((r) => `<button type="button" class="rday" data-r="${r.id}" aria-pressed="${r.id === t}">${esc(r.name)}</button>`).join('')}</div>`;
}

/* ---- Routine tab: which routine is shown, and the list of routines ---- */
let routineView = null;
function routinePicker() {
  const u = usableRoutines(), today = todayRoutineId();
  if (!u.some((r) => r.id === routineView)) routineView = today;
  if (u.length < 2) return '';
  return `
      <div class="rswitch" role="group" aria-label="Routine shown">
        ${u.map((r) => `<button type="button" class="rpick" data-r="${r.id}" aria-pressed="${r.id === routineView}">${esc(r.name)}</button>`).join('')}
      </div>`;
}
function routineSub(r) {
  const n = getMyProducts().filter((x) => productRoutine(x) === r.id).length;
  const src = r.source === 'plan' ? `From your analysis${r.date ? ` on ${fmtDate(r.date, { day: 'numeric', month: 'short' })}` : ''}` : 'The steps from your skin results';
  return `${src}${n ? ` · ${n} product${n === 1 ? '' : 's'}` : ''}`;
}
function routinesPanel() {
  const list = getRoutines(), usable = new Set(usableRoutines().map((r) => r.id));
  const def = defaultRoutineId(), today = todayRoutineId();
  const shown = isPlus() ? list.slice(0, MAX_ROUTINES) : list.filter((r) => usable.has(r.id) || r.source !== 'nara');
  const full = isPlus() && list.length >= MAX_ROUTINES;
  return `
    <section class="panel" id="routines">
      <div class="panel-head"><h2>Your routines</h2>${isPlus() ? `<span class="small muted">${list.length} of ${MAX_ROUTINES}</span>` : ''}</div>
      <ul class="rlist">${shown.map((r) => `
        <li><a href="#/routine/edit/${r.id}" class="rrow">
          <span class="grow"><b>${esc(r.name)}</b><span>${esc(routineSub(r))}</span></span>
          ${!usable.has(r.id) ? '<span class="tag">Plus</span>' : r.id === def ? '<span class="tag core">Default</span>' : ''}
          <span class="chev" aria-hidden="true">→</span>
          <span class="visually-hidden">, edit</span>
        </a></li>`).join('')}
      </ul>
      ${full ? '<p class="small muted mt2">You have 3 routines, the most you can keep. Delete one to add another.</p>' : `
      <a class="add-product" href="#/routine/new">
        <span class="add-icon" aria-hidden="true">+</span>
        <span class="grow"><b>Add a routine</b><span>A weekend, travel or treatment-night version</span></span>
      </a>`}
    </section>`;
}

/* Routine names: 1-30 characters, and no two routines with the same name (Home shows them side by side). */
const cleanName = (v) => v.trim().replace(/\s+/g, ' ').slice(0, 30);
function routineNameError(name, exceptId) {
  if (!name) return 'Give the routine a name.';
  if (getRoutines().some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase())) return `You already have a routine called ${name}.`;
  return '';
}

/* The products an analysis plan names (not "look for" suggestions) become the routine's own products,
   so they can be renamed, given a photo, moved or removed like any other. */
function addPlanProducts() {
  // Products named in an analysis show as each step's product line; nothing to copy.
}
// Once: remove product entries earlier versions made from an analysis plan, and stored product photos
function tidyProducts() {
  if (U.get('productsTidy')) return;
  const list = getMyProducts();
  const routines = getRoutines();
  const planNames = new Map(routines.filter((r) => r.source === 'plan' && r.plan).map((r) => {
    const st = planToRoutine(r.plan, skinProfile());
    return [r.id, new Set([...st.am, ...st.pm].filter((x) => x.fromPlan && !x.need).map((x) => String(x.prod || '').trim().slice(0, 60).toLowerCase()))];
  }));
  const keep = list.filter((x) => !(planNames.get(x.routineId)?.has(String(x.name).toLowerCase()) && !x.photo));
  list.filter((x) => x.photo).forEach((x) => Photos.delProduct(x.id).catch(() => {}));
  saveMyProducts(keep.map((x) => ({ ...x, photo: false })));
  U.set('productsTidy', true);
}
// A name no other routine has: "From my analysis", then "From my analysis 2" ...
function freeRoutineName(base) {
  const list = getRoutines();
  let name = base, n = 2;
  while (list.some((x) => x.name.toLowerCase() === name.toLowerCase())) name = `${base} ${n++}`;
  return name;
}

/* Delete a routine with its products and their photos. Always leaves at least one routine. */
async function deleteRoutine(meta) {
  const free = !isPlus();
  if (getRoutines().length < 2 && !(free && meta.source === 'plan')) return;
  if (!confirm(free ? `Delete ${meta.name}? You'll go back to Nara's routine for your skin.` : `Delete ${meta.name}? Its steps are removed too.`)) return;
  const gone = getMyProducts().filter((x) => productRoutine(x) === meta.id);
  for (const x of gone) await Photos.delProduct(x.id).catch(() => {});
  saveMyProducts(getMyProducts().filter((x) => productRoutine(x) !== meta.id));
  let rest = getRoutines().filter((r) => r.id !== meta.id);
  if (free && !rest.some((r) => r.source === 'nara')) rest = [{ id: newId(), name: "Nara's routine", source: 'nara' }, ...rest];
  saveRoutines(rest);
  if (U.get('defaultRoutine') === meta.id) U.set('defaultRoutine', (free && rest.find((r) => r.source === 'nara')) ? rest.find((r) => r.source === 'nara').id : rest[0].id);
  if (U.get('routineToday')?.id === meta.id) U.del('routineToday');
  toast(free ? `${meta.name} deleted. You're back on Nara's routine.` : `${meta.name} deleted.`);
  go('#/routine', true);
}

/* ---- Add or edit a routine ---- */
async function copyProducts(fromId, toId) {
  const src = getMyProducts().filter((x) => productRoutine(x) === fromId);
  if (!src.length) return;
  const blobs = await Photos.productBlobs().catch(() => ({}));
  const copies = [];
  for (const x of src) {
    const id = newId();
    if (x.photo && blobs[x.id]) await Photos.putProduct(id, blobs[x.id]).catch(() => {});
    copies.push({ ...x, id, routineId: toId, addedAt: Date.now(), photo: !!(x.photo && blobs[x.id]) });
  }
  saveMyProducts([...getMyProducts(), ...copies]);
}
function viewRoutineForm(editId) {
  const list = getRoutines();
  const meta = editId ? list.find((r) => r.id === editId) : null;
  if (editId && !meta) return go('#/routine', true);
  const backBar = (label) => `<div class="topbar"><a class="icon-btn" href="#/routine" id="back" aria-label="Back">${ICON.back}</a><span class="label">${label}</span><span style="width:44px"></span></div>`;
  const bindBack = () => $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/routine'); });
  // Free plan, or a routine kept from Plus: explain on tap, like the other Plus features
  const locked = !isPlus() && (!editId ? true : !usableRoutines().some((r) => r.id === editId));
  if (locked) {
    render(`${backBar('Routines')}
      <section class="panel dark score-card mt3">
        <p class="label">Nara Plus</p>
        <p class="verdict-big">Keep up to three routines</p>
        <p class="mt2">A weekday routine, a gentler weekend one, a treatment night. Switch between them from Home whenever your day calls for it.</p>
      </section>
      <a class="btn primary block mt3" href="#/plus">See Nara Plus</a>
      <a class="btn block mt2" href="#/routine" id="notNow">Not now</a>
      ${meta ? `<p class="center mt3"><button type="button" class="link-btn underline small" id="rDelete">Delete ${esc(meta.name)}</button></p>` : ''}`, { tabbar: 'routine' });
    bindBack(); $('#notNow').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/routine'); });
    $('#rDelete')?.addEventListener('click', () => deleteRoutine(meta));
    return;
  }
  if (!editId && list.length >= MAX_ROUTINES) { toast('You have 3 routines already. Delete one to add another.'); return go('#/routine', true); }
  const plans = analysisHistory().filter((h) => h.r?.plan && (h.r.plan.am?.length || h.r.plan.pm?.length)).slice(0, 5);
  const opt = (val, label, sub, on) => `<label class="check radio-row"><input type="radio" name="from" value="${val}" ${on ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span class="grow"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</span></label>`;
  const isDef = meta && meta.id === defaultRoutineId();
  const copyChoices = [...list.map((r) => [r.id, r.name]), ...(list.some((r) => r.source === 'nara') ? [] : [['nara', "Nara's routine for your skin"]])];
  render(`${backBar(meta ? 'Edit routine' : 'New routine')}
    <header class="page-head">
      <div class="rtitle" id="rTitle">
        <h1 class="h1">${meta ? esc(meta.name) : 'New routine'}</h1>
        ${meta ? `<button type="button" class="icon-btn rename-pen" id="rRename" aria-label="Rename ${esc(meta.name)}">${ICON.pencil}</button>` : ''}
      </div>
      <p class="sub">${meta ? esc(routineSub(meta)) : 'Start from one you have, then add your own products'}</p>
    </header>
    <form id="rForm" novalidate>
      ${meta ? '' : `<section class="panel">
        <label class="field"><span class="label">Name</span>
          <input class="input mt1" id="rName" maxlength="30" autocomplete="off" required value="${esc((() => { let n = list.length + 1; while (list.some((r) => r.name === `Routine ${n}`)) n++; return `Routine ${n}`; })())}"></label>
        <p class="small muted mt1">For example Weekdays, Weekends or Retinol night.</p>
      </section>`}
      ${meta ? '' : `<section class="panel">
        <fieldset class="place-group"><legend class="label">Start from</legend>
          ${opt('copy', copyChoices.length > 1 ? 'A copy of a routine you have' : `A copy of ${esc(copyChoices[0][1])}`, 'Same steps and your products', true)}
          ${copyChoices.length > 1 ? `<div class="from-pick"><label class="visually-hidden" for="copyFrom">Routine to copy</label>
            <select class="input" id="copyFrom">${copyChoices.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>` : ''}
          ${opt('analyze', 'A new routine analysis', 'Show Nara what you use. Its adjusted routine becomes this one', false)}
          ${plans.length ? `${opt('plan', 'A past routine analysis', 'Its adjusted routine, with its products', false)}
          <div class="from-pick"><label class="visually-hidden" for="planFrom">Analysis date</label>
            <select class="input" id="planFrom">${plans.map((h) => `<option value="${h.id}">${esc(fmtDate(String(h.r.date).slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' }))}</option>`).join('')}</select></div>` : ''}
        </fieldset>
      </section>`}
      ${meta && isPlus() ? `<section class="panel"><label class="check"><input type="checkbox" id="rDefault" ${isDef ? 'checked disabled' : ''}><span class="box" aria-hidden="true"></span><span>Use this routine every day unless I switch on Home</span></label></section>` : ''}
      ${meta ? '' : '<button class="btn primary block mt3" type="submit">Add routine</button>'}
      ${meta && list.length > 1 && isPlus() ? '<button class="btn block mt2" type="button" id="rDelete">Delete this routine</button>' : ''}
      ${meta && !isPlus() && meta.source === 'plan' ? `<button class="btn block mt3" type="button" id="rDelete">Delete this routine</button><p class="small muted center mt2">You'll go back to Nara's routine for your skin.</p>` : ''}
    </form>`, { tabbar: 'routine' });
  bindBack();
  $('#rForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (meta) return;
    const name = cleanName($('#rName').value), err = routineNameError(name);
    if (err) { $('#rName').setAttribute('aria-invalid', 'true'); $('#rName').focus(); return toast(err); }
    const kind = $$('input[name=from]').find((x) => x.checked)?.value || 'copy';
    const from = kind === 'analyze' ? 'analyze'
      : kind === 'plan' ? `plan:${$('#planFrom')?.value}`
      : (() => { const v = $('#copyFrom')?.value || copyChoices[0][0]; return v === 'nara' ? 'nara' : `copy:${v}`; })();
    if (from === 'analyze') {
      // The routine is made when the analysis is done and they tap "Add as ..." on its result
      U.set('pendingRoutine', { name, at: Date.now() });
      return go('#/analysis');
    }
    const id = newId();
    let r = { id, name, source: 'nara' };
    if (from.startsWith('copy:')) {
      const src = list.find((x) => x.id === from.slice(5));
      if (src) r = { ...src, id, name };
    } else if (from.startsWith('plan:')) {
      const h = plans.find((x) => String(x.id) === from.slice(5));
      if (h) r = { id, name, source: 'plan', plan: h.r.plan, analysisId: h.r.id || h.id, date: String(h.r.date).slice(0, 10) };
    }
    saveRoutines([...getRoutines(), r]);
    if (from.startsWith('copy:')) await copyProducts(from.slice(5), id);
    if (from.startsWith('plan:') && r.plan) addPlanProducts(r.plan, id);
    routineView = id;
    toast(`${name} added. Switch to it on Home any day.`);
    go('#/routine', true);
  });
  [['#copyFrom', 'copy'], ['#planFrom', 'plan']].forEach(([sel, v]) => $(sel)?.addEventListener('change', () => { const r = $(`input[name=from][value="${v}"]`); if (r) r.checked = true; }));
  $('#rDefault')?.addEventListener('change', (e) => {
    if (!e.target.checked) return;
    U.set('defaultRoutine', meta.id);
    e.target.disabled = true;
    toast(`${meta.name} is now your default.`);
  });
  // Rename: the pencil turns the title into a small field, saved in place
  $('#rRename')?.addEventListener('click', () => {
    const box = $('#rTitle'), cur = routineMeta(meta.id).name;
    box.innerHTML = `<form class="rename-form" id="renameForm" novalidate>
        <label class="visually-hidden" for="renameInput">Routine name</label>
        <input class="input rename-input" id="renameInput" maxlength="30" autocomplete="off" required value="${esc(cur)}">
        <div class="row rename-btns"><button class="btn primary sm" type="submit">Save</button><button class="btn sm" type="button" id="renameCancel">Cancel</button></div>
        <p class="small rename-err" id="renameErr" role="alert"></p>
      </form>`;
    const input = $('#renameInput');
    input.focus(); input.select();
    $('#renameCancel').addEventListener('click', () => viewRoutineForm(meta.id));
    $('#renameForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = cleanName(input.value), err = routineNameError(name, meta.id);
      if (err) { input.setAttribute('aria-invalid', 'true'); $('#renameErr').textContent = err; input.focus(); return; }
      saveRoutines(getRoutines().map((r) => (r.id === meta.id ? { ...r, name } : r)));
      toast(`Renamed to ${name}.`);
      viewRoutineForm(meta.id);
      $('#rRename')?.focus();
    });
  });
  $('#rDelete')?.addEventListener('click', () => deleteRoutine(meta));
}

/* ---- Learn ---- */
const LEARN_TABS = [['research', 'Research'], ['habits', 'Habits'], ['ingredients', 'Ingredients']];
function viewLearn(section) {
  const L = window.NARA_LEARN;
  const sec = LEARN_TABS.some(([k]) => k === section) ? section : 'research';
  const p = skinProfile();
  const forYou = (t) => p.personalized && Array.isArray(t) && t.includes(p.type);
  // Each Learn card is tagged from the personal guide: Look for, Use carefully or Go easy.
  const guide = p.personalized && sec === 'ingredients' ? ingredientGuide(p) : null;
  const ingTag = (i) => {
    if (!guide) return forYou(i.types) ? ' <span class="tag core">For your skin</span>' : '';
    const inG = (list) => list.some((x) => x.learn === i.name);
    return inG(guide.look) ? ' <span class="tag core">Look for</span>' : inG(guide.careful) ? ' <span class="tag careful">Use carefully</span>' : inG(guide.avoid) ? ' <span class="tag avoid">Go easy</span>' : '';
  };
  let body = '';
  if (sec === 'research') {
    body = `
      <p class="panel-lede">Real studies in plain language. Tap through to read each one.</p>
      <div class="accs">${L.research.map((r) => `
        <details class="acc">
          <summary><span><span class="acc-title">${esc(r.title)}</span><span class="acc-meta">${esc(r.source)}</span></span></summary>
          <div class="acc-body"><p>${esc(r.summary)}</p><p class="note mt2">${esc(r.takeaway)}</p>${/^https:\/\//.test(r.url || '') ? `<p class="mt2"><a class="study-link" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Read the study <span aria-hidden="true">↗</span><span class="visually-hidden"> (opens in a new tab)</span></a></p>` : ''}</div>
        </details>`).join('')}
      </div>`;
  } else if (sec === 'habits') {
    body = `
      <p class="panel-lede">Everyday habits that show up on your face, for better or worse.</p>
      <div class="accs">${L.habits.map((h) => `
        <details class="acc">
          <summary><span><span class="acc-title">${esc(h.title)}</span></span></summary>
          <div class="acc-body"><p class="label ink">Why it matters</p><p class="mt1">${esc(h.why)}</p><p class="label ink mt2">Do this</p><p class="mt1">${esc(h.doThis)}</p></div>
        </details>`).join('')}
      </div>`;
  } else {
    body = `
      ${p.personalized ? ingredientGuideSection(p) : ''}
      <p class="panel-lede">What's in the bottle, down to the molecule.</p>
      <div class="accs">
        <details class="acc">
          <summary><span><span class="acc-title">The basics</span><span class="acc-meta">Actives, pH, percentages and patch tests</span></span></summary>
          <div class="acc-body"><ul class="basics">${L.basics.map(([a, b]) => `<li><b>${esc(a)}</b> ${esc(b)}</li>`).join('')}</ul></div>
        </details>${L.ingredients.map((i) => `
        <details class="acc" data-ing="${esc(i.name)}">
          <summary><span>
            <span class="acc-title">${esc(i.name)}${ingTag(i)}</span>
            <span class="acc-meta">${esc(i.kind)}${i.aka ? ` · ${esc(i.aka)}` : ''}</span>
          </span></summary>
          <div class="acc-body">
            <p class="label ink">The molecule</p><p class="mt1">${esc(i.chem)}</p>
            <p class="label ink mt2">How it works</p><p class="mt1">${esc(i.how)}</p>
            <p class="label ink mt2">Watch out</p><p class="mt1">${esc(i.caution)}</p>
          </div>
        </details>`).join('')}
      </div>`;
  }
  render(`
    ${topbar()}
    <header class="page-head">
      <h1 class="h1">Learn</h1>
      <p class="sub">The science behind your skin</p>
    </header>
    <nav class="seg" aria-label="Learn sections">
      ${LEARN_TABS.map(([k, l]) => `<a href="#/learn/${k}" ${k === sec ? 'aria-current="page"' : ''}>${l}</a>`).join('')}
    </nav>
    <section class="panel" data-sec="${sec}">${body}</section>
    <p class="fine">General education, not medical advice. Reviewed ${esc(L.reviewed)}.</p>`, { tabbar: 'learn' });
  $$('.seg a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go(a.getAttribute('href'), true); }));
  $$('.ip-more').forEach((b) => b.addEventListener('click', () => {
    const d = $$('details[data-ing]').find((x) => x.dataset.ing === b.dataset.learn);
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
    d.querySelector('summary')?.focus({ preventScroll: true });
  }));
}

/* ---- Progress (photos) ---- */
async function viewProgress(token) {
  const photos = await Photos.list().catch(() => []);
  if (token !== routeToken) return;
  const list = photos.slice().reverse();
  const photoDates = new Set(photos.map((p) => p.date));
  const st = streakInfo();
  const days30 = [...Array(30)].map((_, i) => dkey(addDays(new Date(), -i)));
  const rate30 = Math.round((days30.filter((k) => st.done.has(k)).length / 30) * 100);
  render(`
    ${topbar()}
    <header class="page-head">
      <h1 class="h1">Progress</h1>
      <p class="sub">Your consistency and your skin, over time</p>
    </header>
    <div class="stats">
      <div class="stat"><b>${st.current}</b><span>Day streak</span></div>
      <div class="stat"><b>${st.best}</b><span>Best streak</span></div>
      <div class="stat"><b>${st.done.size}</b><span>Days done</span></div>
      <div class="stat"><b>${rate30}%</b><span>Last 30 days</span></div>
    </div>
    <section class="panel" aria-label="Consistency calendar">
      <div class="panel-head"><h2>History</h2></div>
      <div id="history"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Photos</h2>${list.length > 1 ? '<span class="chip">Tap to compare</span>' : ''}</div>
      ${captureCard()}
      ${list.length ? `<div class="photo-grid mt2">${list.map((ph) => `<a href="#/compare/${ph.date}"><img src="${blobUrl(ph.blob)}" alt="Skin photo from ${fmtDate(ph.date, { day: 'numeric', month: 'long', year: 'numeric' })}"><span>${fmtDate(ph.date, { day: 'numeric', month: 'short', year: 'numeric' })}</span></a>`).join('')}</div>`
        : '<p class="small muted mt2">Same light, same angle, no makeup. Your first photo becomes the baseline.</p>'}
    </section>`, { tabbar: 'progress' });
  mountStreak($('#history'), photoDates, { calendarOnly: true });
  bindCapture(() => route());
}

/* ---- Compare ---- */
async function viewCompare(date, token) {
  const photos = await Photos.list().catch(() => []);
  if (token !== routeToken) return;
  const cur = photos.find((p) => p.date === date);
  if (!cur) return go('#/progress', true);
  const earlier = photos.filter((p) => p.date < date);
  const pick = earlier[0];
  render(`
    <div class="topbar"><a class="icon-btn" href="#/progress" id="back" aria-label="Back to progress">${ICON.back}</a><span class="label">Compare</span><span style="width:44px"></span></div>
    <h1 class="h2">${fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
    ${earlier.length ? `
    <label class="field mt3"><span class="label">Compare with an earlier day</span>
      <select class="input" id="with">${earlier.map((p) => `<option value="${p.date}">${fmtDate(p.date, { day: 'numeric', month: 'long', year: 'numeric' })}</option>`).join('')}</select></label>` : ''}
    <div class="compare mt3">
      <figure id="left">${pick ? `<img src="${blobUrl(pick.blob)}" alt="Skin photo from ${fmtDate(pick.date, { day: 'numeric', month: 'long' })}"><figcaption>${fmtDate(pick.date)}</figcaption>` : '<div class="placeholder">No earlier photo yet. Capture more days to compare.</div><figcaption>Earlier</figcaption>'}</figure>
      <figure><img src="${blobUrl(cur.blob)}" alt="Skin photo from ${fmtDate(date, { day: 'numeric', month: 'long' })}"><figcaption>${fmtDate(date)}</figcaption></figure>
    </div>
    <p class="small muted mt2">Optional · stored only on this device.</p>
    <button class="btn block mt4" id="del">Delete this photo</button>`, { tabbar: 'progress' });
  const sel = $('#with');
  if (sel) sel.addEventListener('change', () => {
    const p = earlier.find((x) => x.date === sel.value);
    $('#left').innerHTML = `<img src="${blobUrl(p.blob)}" alt="Skin photo from ${fmtDate(p.date, { day: 'numeric', month: 'long' })}"><figcaption>${fmtDate(p.date)}</figcaption>`;
  });
  $('#del').addEventListener('click', async () => {
    if (!confirm(`Delete the photo from ${fmtDate(date, { day: 'numeric', month: 'long' })}? This cannot be undone.`)) return;
    await Photos.del(date); toast('Photo deleted.'); go('#/progress', true);
  });
}

/* ---- Profile ---- */
function viewProfile() {
  const u = me();
  const p = skinProfile();
  render(`
    <div class="topbar"><a class="icon-btn" href="#/home" id="back" aria-label="Back">${ICON.back}</a><span class="label">Profile</span><span style="width:44px"></span></div>
    <header class="page-head">
      <h1 class="display">${esc(u.firstName)}</h1>
      <p class="sub">${esc(u.email)}</p>
    </header>
    <section class="panel">
      <dl class="kv">
        <dt>Skin type</dt><dd>${p.personalized ? esc(p.label) : 'Not yet known'}</dd>
        ${u.goals?.length ? `<dt>Goals</dt><dd>${u.goals.map(esc).join(', ')}</dd>` : ''}
        <dt>Current streak</dt><dd>${streakInfo().current} days</dd>
        <dt>Plan</dt><dd>${isPlus() ? 'Nara Plus' : 'Free'}</dd>
        <dt>Member since</dt><dd>${new Date(u.createdAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</dd>
      </dl>
    </section>
    <section class="panel">
      <ul class="list">
        ${p.personalized ? `<li><a href="#/results/view">Your skin results <span class="chev">→</span></a></li>` : `<li><a href="#/quiz/${firstUnanswered()}">Finish the skin quiz <span class="chev">→</span></a></li>`}
        <li><button id="retake">Retake the quiz <span class="chev">→</span></button></li>
        <li><a href="#/plus">Nara Plus <span class="chev">→</span></a></li>
        <li><a href="#/settings">Settings &amp; privacy <span class="chev">→</span></a></li>

      </ul>
    </section>`, { tabbar: 'profile' });
  $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/home'); });
  $('#retake').addEventListener('click', retakeQuiz);
  $('#logout')?.addEventListener('click', logout);
}

/* ==========================================================================
   Ask Nara · routine analysis · Nara Plus
   The free plan gets one routine analysis. The app never says so up front.
   ========================================================================== */
const FREE_ANALYSES = 1;
/* Every analysis is kept (newest first, up to 12) so people can look back at past ones. */
const ANALYSIS_KEEP = 12;
function analysisHistory() {
  const h = U.get('analysisHistory');
  if (Array.isArray(h)) return h;
  // Analyses saved before history existed
  const old = [];
  const a = U.get('analysisAI'), b = U.get('analysis');
  if (a) old.push({ id: 1, ai: true, r: a });
  if (b) old.push({ id: 2, ai: false, r: b });
  old.sort((x, y) => String(y.r.date).localeCompare(String(x.r.date)));
  return old;
}
function saveAnalysis(r, ai) {
  const h = analysisHistory();
  h.unshift({ id: Date.now(), ai, r });
  U.set('analysisHistory', h.slice(0, ANALYSIS_KEEP));
  U.set(ai ? 'analysisAI' : 'analysis', r);
}
function pastAnalysesList(limit) {
  const h = analysisHistory();
  if (!h.length) return '';
  // Free plan: the row is there, opening it explains it's part of Plus
  if (!isPlus()) return `
    <section class="panel">
      <ul class="list past-list"><li><a href="#/analysis/past"><span class="grow"><span class="block">Past analyses</span><span class="small muted">See how your routine has changed over time</span></span><span class="chev" aria-hidden="true">→</span></a></li></ul>
    </section>`;
  const rows = h.slice(0, limit || h.length).map((x) => `
    <li><a href="#/analysis/past/${x.id}"><span class="grow"><span class="block">${esc(fmtDate(x.r.date, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }))}</span>${x.r.headline ? `<span class="small muted">${esc(String(x.r.headline).slice(0, 90))}</span>` : ''}</span><span class="chev" aria-hidden="true">→</span></a></li>`).join('');
  return `
    <section class="panel">
      <div class="panel-head"><h2>Past analyses</h2>${limit && h.length > limit ? '<a class="small" href="#/analysis/past">See all</a>' : ''}</div>
      <ul class="list past-list">${rows}</ul>
    </section>`;
}
/* Free plan: one routine analysis each calendar month. */
const monthKey = () => todayKey().slice(0, 7);
function analysesUsedThisMonth() {
  const u = U.get('analysisMonth');
  return u && u.m === monthKey() ? u.n : 0;
}
function useAnalysis(n) { U.set('analysisMonth', { m: monthKey(), n: n ?? analysesUsedThisMonth() + 1 }); }
const canAnalyze = () => isPlus() || analysesUsedThisMonth() < FREE_ANALYSES;
const nextMonthLabel = () => { const d = new Date(); return fmtDate(dkey(new Date(d.getFullYear(), d.getMonth() + 1, 1)), { month: 'long', day: 'numeric' }); };

function analysisCard(light) {
  const last = analysisHistory()[0]?.r;
  return `
    <a class="panel ${light ? 'feature light' : 'dark feature'}" href="#/analysis">
      <span class="feature-icon">${ICON.spark}</span>
      <span class="grow">
        <span class="feature-title">Current routine analysis</span>
        <span class="feature-sub">${last ? `Last run ${fmtDate(last.date, { day: 'numeric', month: 'long' })}. Show Nara what's changed.` : 'Show Nara the products you use and see how they work together.'}</span>
      </span>
      <span class="arrow" aria-hidden="true">→</span>
    </a>`;
}

/* ---- Nara's AI (Supabase Edge Function "nara-ai"; the Claude key lives only there) ---- */
const AI = {
  available() { return SB.on && !!SB.session(); },
  async call(body) { return SB.req('/functions/v1/nara-ai', { token: await SB.token(), body: { ...body, profile: aiProfile() } }); },
};
/* What the AI is told about this person. Skin conditions are health data and are never sent. */
function aiProfile() {
  const p = skinProfile();
  const meta = routineMeta(todayRoutineId());
  const adopted = meta.source === 'plan' ? meta : null;
  // Nara's own routine is rebuilt without conditions: those are health data and stay on the device.
  const routine = adopted ? activeRoutine(p) : routineSteps(meta, { ...p, conditions: [] });
  return {
    type: p.type, label: p.personalized ? p.label : null, goals: me()?.goals || [],
    sensitivity: p.personalized ? SENSITIVITY[p.sensitivity].name : null,
    concerns: p.concerns.map((c) => CONCERNS[c]?.name).filter(Boolean),
    routineSource: `${adopted ? `their own routine "${meta.name}", adopted from their analysis on ${adopted.date}` : `Nara's suggested routine for their skin type (they call it "${meta.name}")`}${usableRoutines().length > 1 ? `; their other routines: ${usableRoutines().filter((x) => x.id !== meta.id).map((x) => `"${x.name}"`).join(', ')}` : ''}`,
    routine: {
      am: routine.am.map((st) => ({ name: st.name, product: st.prod, how: st.why, meta: st.meta || '' })),
      pm: routine.pm.map((st) => ({ name: st.name, product: st.prod, how: st.why, meta: st.meta || '' })),
    },
    products: getMyProducts().map((x) => `${x.name} (${productSlots(x).join(' + ').toUpperCase()})`),
    habits: habitNotes().map((h) => h[0]),
    consistency: consistencyBrief(routine),
    analysis: lastAnalysisBrief(),
  };
}
/* How consistently they follow their routine, for Ask Nara. Counts only days since they joined. */
function consistencyBrief(routine) {
  const checks = getChecks();
  const joined = me()?.createdAt ? new Date(me().createdAt) : new Date();
  const since = Math.max(1, Math.min(30, Math.floor((Date.now() - joined.getTime()) / 864e5) + 1));
  const days = [...Array(since)].map((_, i) => dkey(addDays(new Date(), -i)));
  const done = (list) => list.filter((k) => isDayDone(checks[k])).length;
  const any = (slot) => days.filter((k) => (checks[k] || []).some((id) => id.startsWith(slot + '-'))).length;
  const stepRate = (slot) => routine[slot].map((st) => ({ name: `${slot.toUpperCase()} ${st.name}`, days: days.filter((k) => (checks[k] || []).includes(st.id)).length }));
  const rates = [...stepRate('am'), ...stepRate('pm')].sort((a, b) => a.days - b.days);
  const s = streakInfo();
  const today = checks[todayKey()] || [];
  return {
    tracked: since,
    done30: done(days),
    done7: done(days.slice(0, 7)),
    amDays: any('am'), pmDays: any('pm'),
    streak: s.current, best: s.best,
    mostSkipped: rates.slice(0, 3).map((r) => `${r.name} (${r.days} of ${since} days)`),
    today: today.length ? `${today.length} step(s) checked today${isDayDone(today) ? ', core done' : ''}` : 'nothing checked yet today',
  };
}
/* The latest AI routine analysis, trimmed to what Ask Nara needs to refer back to it. */
function lastAnalysisBrief() {
  const a = U.get('analysisAI');
  if (!a || !a.headline) return null;
  return {
    date: a.date || null, headline: a.headline, summary: a.summary, fit: a.fit,
    products: (a.products || []).slice(0, 12).map((x) => ({ name: x.name, when: x.when, verdict: x.verdict, note: x.note })),
    conflicts: (a.conflicts || []).slice(0, 6).map((c) => `${c.between}: ${c.issue} Fix: ${c.fix}`),
    gaps: (a.gaps || []).slice(0, 6).map((g) => `${g.step} (${g.why})`),
    next_moves: (a.next_moves || []).slice(0, 3).map((m) => `${m.title}: ${m.detail}`),
  };
}
const blobToB64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
/* Tiny, safe formatter for AI text: escapes everything, then allows **bold** and "- " lists. */
function md(text) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  return String(text || '').trim().split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*[-•]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`;
    return `<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}

/* ---- The analysis itself: runs on this device from check-ins, quiz answers and photos ---- */
function analyzeRoutine(photos) {
  const p = skinProfile();
  const routine = buildRoutine(p);
  const checks = getChecks();
  const a = getAnswers();
  const today = new Date();
  const created = me()?.createdAt ? new Date(me().createdAt) : today;
  const firstCheck = Object.keys(checks).sort()[0];
  const start = [created, firstCheck ? parseKey(firstCheck) : today].reduce((x, y) => (x < y ? x : y));
  const windowDays = Math.max(1, Math.min(30, Math.round((today - start) / 864e5) + 1));
  const days = [...Array(windowDays)].map((_, i) => dkey(addDays(today, -i)));
  const has = (k, id) => (checks[k] || []).includes(id);
  const rate = (id) => days.filter((k) => has(k, id)).length / windowDays;
  const pctOf = (x) => Math.round(x * 100);

  const done = days.filter((k) => isDayDone(checks[k]));
  const consistency = done.length / windowDays;
  const spf = rate('am-spf');
  const evening = days.filter((k) => (checks[k] || []).some((id) => id.startsWith('pm-'))).length / windowDays;
  const morning = days.filter((k) => (checks[k] || []).some((id) => id.startsWith('am-'))).length / windowDays;
  const logged = days.filter((k) => (checks[k] || []).length).length;

  // Habits from the quiz (neutral when unanswered)
  const hab = [];
  if (a[qNum('spf')] !== undefined) hab.push([1, 0.6, 0.25, 0][a[qNum('spf')]] ?? 0.5);       // sunscreen
  if (a[qNum('bedtime')] !== undefined) hab.push([1, 0.5, 0.15, 0.4][a[qNum('bedtime')]] ?? 0.5);      // bed without washing
  if (a[qNum('sleep')] !== undefined) hab.push([1, 0.6, 0.2][a[qNum('sleep')]] ?? 0.5);          // sleep and water
  if (a[qNum('hands')] !== undefined) hab.push([0.2, 0.6, 1][a[qNum('hands')]] ?? 0.5);          // touching face
  const habits = hab.length ? hab.reduce((x, y) => x + y, 0) / hab.length : 0.5;

  const bars = [
    ['Consistency', consistency],
    ['Sun protection', logged ? spf : (a[qNum('spf')] === 0 ? 0.8 : 0.3)],
    ['Evening care', evening],
    ['Daily habits', habits],
  ];
  const score = Math.round(consistency * 40 + bars[1][1] * 20 + evening * 20 + habits * 20);

  // What gets skipped most, and what's strongest
  const steps = routine.am.concat(routine.pm).filter((s) => !s.optional);
  const rated = steps.map((s) => ({ ...s, r: rate(s.id), when: s.id.startsWith('am-') ? 'morning' : 'evening' }));
  const weakest = rated.slice().sort((x, y) => x.r - y.r)[0];
  const strongest = rated.slice().sort((x, y) => y.r - x.r)[0];

  // Weakest weekday (needs at least two weeks to mean anything)
  let weekday = null;
  if (windowDays >= 14) {
    const by = [...Array(7)].map(() => [0, 0]);
    days.forEach((k) => { const d = parseKey(k).getDay(); by[d][1]++; if (isDayDone(checks[k])) by[d][0]++; });
    const worst = by.map(([h, n], d) => ({ d, r: n ? h / n : 1 })).sort((x, y) => x.r - y.r)[0];
    if (worst.r < consistency - 0.15) weekday = { name: new Date(2024, 0, 7 + worst.d).toLocaleDateString('en-GB', { weekday: 'long' }), r: worst.r };
  }

  const treatPerWeek = rate('pm-treat') * 7;
  const photosInWindow = photos.filter((ph) => days.includes(ph.date)).length;
  const { current, best } = streakInfo();

  const insights = [];
  if (!logged) {
    insights.push(['Nothing logged yet', 'Nara learns from your check-ins. Tick off your steps for a week and this analysis gets sharper.']);
  } else {
    if (strongest && strongest.r > 0) insights.push([`${strongest.name} is your strongest habit`, `You did it on ${pctOf(strongest.r)}% of days. That's the one to protect.`]);
    if (weakest && weakest.r < 0.7) insights.push([`You skip your ${weakest.when} ${weakest.name.toLowerCase()} most`, `Only ${pctOf(weakest.r)}% of days. ${weakest.why}`]);
    if (morning - evening > 0.25) insights.push(['Your evenings are slipping', `Mornings get your attention on ${pctOf(morning)}% of days, evenings on ${pctOf(evening)}%. Your skin does most of its repair overnight.`]);
    if (evening - morning > 0.25) insights.push(['Your mornings are slipping', `Evenings happen on ${pctOf(evening)}% of days, mornings on ${pctOf(morning)}%. Morning is when SPF protects you.`]);
    if (weekday) insights.push([`${weekday.name}s are your weak spot`, `You complete your routine on only ${pctOf(weekday.r)}% of ${weekday.name}s. Set a reminder for that day.`]);
    if (['Oily', 'Combination', 'Normal'].includes(p.type) && !p.sensitive && treatPerWeek > 4) insights.push(['You may be over-treating', `About ${Math.round(treatPerWeek)} treatment nights a week. 2–3 is plenty for most skin; more can irritate.`]);
    if (current >= 3) insights.push([`${current}-day streak`, best > current ? `Your best is ${best}. You're ${best - current} day${best - current === 1 ? '' : 's'} away from matching it.` : "That's your best yet. Keep it going."]);
  }
  const habit = habitNotes()[0];
  if (habit) insights.push([habit[0], habit[1]]);

  // Next moves: from the weakest areas, most impactful first
  const moves = [];
  if (consistency < 0.6) moves.push(['Make the core three automatic', 'Cleanse, moisturize, SPF. Same order, same spot, every morning.']);
  if (bars[1][1] < 0.7) moves.push(['Never skip SPF', 'Keep it next to your toothbrush. It does more for your skin long-term than anything else here.']);
  if (evening < 0.6) moves.push(['Protect your evening', 'Even a one-minute cleanse and moisturize counts. Your skin repairs overnight.']);
  if (weakest && weakest.r < 0.5 && !moves.some((m) => m[0].includes(weakest.name))) moves.push([`Bring back your ${weakest.name.toLowerCase()}`, weakest.prod ? `Look for: ${weakest.prod}.` : weakest.why]);
  if (photosInWindow < 4) moves.push(['Take a weekly photo', 'Same light, same angle. Change is slow, and photos make it visible.']);
  if (habits < 0.6) moves.push(['Fix one habit', habit ? `Start with ${habit[0].toLowerCase()}. Of everything in your quiz answers, it's the quickest win.` : 'Sleep, water and clean hands show up on your skin.']);
  moves.push(['Stay the course', 'Most products need 4–8 weeks before you can judge them.']);

  const verdict = score >= 80 ? 'Your routine is in great shape.' : score >= 60 ? 'Solid, with a few gaps to close.' : score >= 40 ? 'A good start, but your skin needs more consistency.' : 'Your skin is getting less care than it needs.';
  return {
    date: todayKey(), score, verdict, windowDays, type: p.label || 'Not yet known',
    bars: bars.map(([k, v]) => [k, Math.round(v * 100)]),
    insights: insights.slice(0, 5), moves: moves.slice(0, 3),
  };
}

function analysisReport(r) {
  return `
    <section class="panel dark score-card">
      <p class="label">Routine score</p>
      <div class="score"><span class="big">${r.score}</span><span class="of">/ 100</span></div>
      <p class="verdict">${esc(r.verdict)}</p>
      <p class="small">${esc(r.type)} · last ${r.windowDays} day${r.windowDays === 1 ? '' : 's'}</p>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Breakdown</h2></div>
      <ul class="meters">${r.bars.map(([k, v]) => `
        <li><span class="row between"><span>${esc(k)}</span><b>${v}%</b></span>
          <span class="meter" role="img" aria-label="${esc(k)} ${v} percent"><i style="width:${v}%"></i></span></li>`).join('')}
      </ul>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>What we noticed</h2></div>
      <ol class="principles">${r.insights.map(([a, b], i) => `<li><span class="n">${pad(i + 1)}</span><span><b>${esc(a)}</b>${esc(b)}</span></li>`).join('')}</ol>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Your next three moves</h2></div>
      <ol class="moves">${r.moves.map(([a, b]) => `<li><b>${esc(a)}</b><span>${esc(b)}</span></li>`).join('')}</ol>
    </section>
    <p class="fine">Based on your check-ins, quiz and photos on this device. Not medical advice.</p>`;
}

const VERDICT = { keep: 'Keep', adjust: 'Adjust', swap: 'Swap', drop: 'Drop' };
const FIT = { great: 'Works well together', good: 'Mostly working', mixed: 'Needs some changes', poor: 'Working against you' };
const CHANGE = { adjusted: 'Adjusted', new: 'New', moved: 'Moved' };
function planPanel(r) {
  const list = (label, steps) => steps?.length ? `<div class="plan-slot"><p class="label">${label}</p><ol class="plan-steps">${steps.map((st, i) => `
    <li><span class="n">${pad(i + 1)}</span><span class="grow">
      <span class="row between"><b>${esc(st.name)}</b>${CHANGE[st.change] ? `<span class="tag ${st.change === 'new' ? 'adjust' : ''}">${CHANGE[st.change]}</span>` : ''}</span>
      <span class="plan-prod">${/^\[.*\]$/.test(st.product) ? `Look for: ${esc(st.product.slice(1, -1))}` : esc(st.product)}</span>
      <span class="small">${esc(st.how)}</span>
      <span class="step-meta">${[st.frequency, planWait(st.wait) || 'No wait'].filter(Boolean).map(esc).join(' · ')}</span>
    </span></li>`).join('')}</ol></div>` : '';
  const current = usableRoutines().some((x) => x.analysisId && x.analysisId === r.id);
  return `<section class="panel plan">
      <div class="panel-head"><h2>Your adjusted routine</h2></div>
      ${r.plan.changes ? `<p class="small muted">${esc(r.plan.changes)}</p>` : ''}
      ${list('Morning', r.plan.am)}${list('Evening', r.plan.pm)}
      ${current ? '<p class="label mt3 plan-current">Saved in your routines</p>' : `<button type="button" class="btn primary block mt3 use-plan">${pendingRoutine() ? `Add as ${esc(pendingRoutine().name)}` : 'Use this as my routine'}</button>`}
    </section>`;
}
// Set when someone picks "A new routine analysis" while adding a routine; good for two hours.
function pendingRoutine() {
  const x = U.get('pendingRoutine');
  return x && Date.now() - x.at < 2 * 3600e3 ? x : null;
}
function bindPlan(r) {
  $$('.use-plan').forEach((b) => b.addEventListener('click', () => {
    const list = getRoutines();
    if (!isPlus()) {
      // Free: this becomes their one routine, in place of Nara's (or of their earlier analysis routine)
      const def = routineMeta(defaultRoutineId());
      const entry = { source: 'plan', plan: r.plan, analysisId: r.id, date: String(r.date || todayKey()).slice(0, 10) };
      U.del('pendingRoutine');
      if (def.source === 'plan') {
        if (!confirm(`Replace ${def.name} with this routine?`)) return;
        saveRoutines(list.map((x) => (x.id === def.id ? { ...x, ...entry } : x)));
      } else {
        const id = newId();
        const keep = list.length >= MAX_ROUTINES ? list.filter((x) => x.source === 'nara' || x.id !== list.find((y) => y.source !== 'nara')?.id) : list;
        saveRoutines([...keep, { id, name: freeRoutineName('My routine'), ...entry }]);
        U.set('defaultRoutine', id);
      }
      routineView = null;
      toast("This is your routine now. Delete it any time to go back to Nara's routine.");
      return go('#/routine');
    }
    const entry = { source: 'plan', plan: r.plan, analysisId: r.id, date: String(r.date || todayKey()).slice(0, 10) };
    let id;
    const pending = pendingRoutine();
    U.del('pendingRoutine');
    if (list.length < MAX_ROUTINES) {
      id = newId();
      const name = freeRoutineName(pending?.name || 'From my analysis');
      saveRoutines([...list, { id, name, ...entry }]);
      addPlanProducts(entry.plan, id);
    } else {
      const cur = routineMeta(defaultRoutineId());
      if (!confirm(`You have 3 routines. Replace ${cur.name} with this one? Its products stay.`)) return;
      id = cur.id;
      saveRoutines(list.map((x) => (x.id === id ? { ...x, ...entry } : x)));
    }
    if (!pending) U.set('defaultRoutine', id);
    routineView = id;
    toast(pending ? `${routineMeta(id).name} added. Switch to it on Home any day.` : 'Added to your routines and set as your default.');
    go('#/routine');
  }));
}
// When the analysis was started from "Add a routine": the point of it, at the top of the result
function pendingBanner(r) {
  const pend = pendingRoutine();
  if (!pend || !r.plan || getRoutines().some((x) => x.analysisId && x.analysisId === r.id)) return '';
  return `<section class="panel add-new-routine">
      <p class="label">Your new routine</p>
      <h2 class="h2 mt1">${esc(pend.name)} is ready</h2>
      <p class="small mt1">Nara adjusted what you use into a routine for your skin. Add it now, or read the analysis first.</p>
      <button type="button" class="btn primary block mt2 use-plan">Add as ${esc(pend.name)}</button>
    </section>`;
}
function aiReport(r) {
  const order = (label, list) => list?.length ? `<div><p class="label">${label}</p><ol class="order">${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>` : '';
  return `${pendingBanner(r)}
    <section class="panel dark score-card">
      <p class="label">${esc(FIT[r.fit] || 'Your routine')}</p>
      <p class="verdict-big">${esc(r.headline)}</p>
      <p class="mt2">${esc(r.summary)}</p>
      ${r.type ? `<p class="small mt2">${esc(r.type)} skin</p>` : ''}
    </section>
    ${r.products?.length ? `<section class="panel">
      <div class="panel-head"><h2>Your products</h2></div>
      <ul class="prod-verdicts">${r.products.map((x) => `
        <li><span class="row between"><b>${esc(x.name)}</b><span class="tag ${esc(x.verdict)}">${VERDICT[x.verdict] || esc(x.verdict)}</span></span>
          <span class="small muted">${esc(x.role)}${x.when && x.when !== 'Unclear' ? ` · ${esc(x.when)}` : ''}</span>
          <span class="pnote">${esc(x.note)}</span></li>`).join('')}
      </ul>
    </section>` : ''}
    ${r.conflicts?.length ? `<section class="panel">
      <div class="panel-head"><h2>Watch out for</h2></div>
      <ol class="principles">${r.conflicts.map((c, i) => `<li><span class="n">${pad(i + 1)}</span><span><b>${esc(c.between)}</b>${esc(c.issue)} ${esc(c.fix)}</span></li>`).join('')}</ol>
    </section>` : ''}
    ${r.gaps?.length ? `<section class="panel">
      <div class="panel-head"><h2>What's missing</h2></div>
      <ol class="principles">${r.gaps.map((g, i) => `<li><span class="n">${pad(i + 1)}</span><span><b>${esc(g.step)}</b>${esc(g.why)} Look for: ${esc(g.look_for)}.</span></li>`).join('')}</ol>
    </section>` : ''}
    ${r.plan && (r.plan.am?.length || r.plan.pm?.length) ? planPanel(r) : ''}
    ${!r.plan && (r.order?.am?.length || r.order?.pm?.length) ? `<section class="panel">
      <div class="panel-head"><h2>Your order</h2></div>
      <div class="order-cols">${order('Morning', r.order.am)}${order('Evening', r.order.pm)}</div>
    </section>` : ''}
    <section class="panel">
      <div class="panel-head"><h2>Your next three moves</h2></div>
      <ol class="moves">${(r.next_moves || []).map((m) => `<li><b>${esc(m.title)}</b><span>${esc(m.detail)}</span></li>`).join('')}</ol>
    </section>
    <p class="fine">Written by Nara's AI from your list and photos. Not medical advice: for a diagnosed skin condition, follow your dermatologist.</p>`;
}

let analysisDraft = { text: null, photos: [] }; // photos: [{ blob, url }]

async function viewAnalysis(token, { last = false, past = null } = {}) {
  const head = `<div class="topbar"><a class="icon-btn" href="#/ask" id="back" aria-label="Back">${ICON.back}</a><span class="label">Routine analysis</span><span style="width:44px"></span></div>`;
  const bindBack = () => $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/ask'); });
  const savedAI = U.get('analysisAI');
  const saved = U.get('analysis');
  const showReport = (title, r, ai) => {
    render(`${head}<header class="page-head"><h1 class="h1">${title}</h1><p class="sub">${fmtDate(r.date, { weekday: 'long', day: 'numeric', month: 'long' })}</p></header>${ai ? aiReport(r) : analysisReport(r)}
      ${ai && canAnalyze() ? '<a class="btn block mt3" href="#/analysis" id="again">Analyze again</a>' : ''}`, { tabbar: 'ask' });
    bindBack();
    if (ai) bindPlan(r);
  };

  if ((last || past) && !isPlus()) {
    render(`${head}
      <section class="panel out">
        <span class="out-icon">${ICON.lock}</span>
        <h1 class="h2">Past analyses are part of Nara Plus</h1>
        <p class="muted mt2">Keep every analysis and watch how your routine improves over time. Nara Plus also gives you unlimited analyses and Ask Nara, your personal skin guide.</p>
        <a class="btn primary block mt3" href="#/plus">See Nara Plus</a>
      </section>`, { tabbar: 'ask' });
    return bindBack();
  }
  if (last && (savedAI || saved)) return showReport('Your last analysis', savedAI || saved, !!savedAI);
  if (past === 'all') {
    render(`${head}<header class="page-head"><h1 class="h1">Past analyses</h1><p class="sub">Your routine over time</p></header>
      ${pastAnalysesList() || '<section class="panel"><p class="muted">No analyses yet.</p></section>'}`, { tabbar: 'ask' });
    return bindBack();
  }
  if (past) {
    const x = analysisHistory().find((y) => String(y.id) === String(past));
    if (!x) return go('#/analysis/past', true);
    render(`${head}<header class="page-head"><h1 class="h1">Your routine, analyzed</h1><p class="sub">${fmtDate(x.r.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p></header>${x.ai ? aiReport(x.r) : analysisReport(x.r)}`, { tabbar: 'ask' });
    bindBack();
    if (x.ai) bindPlan(x.r);
    return;
  }

  if (!canAnalyze()) {
    render(`${head}
      <section class="panel out">
        <span class="out-icon">${ICON.lock}</span>
        <h1 class="h2">You're out of routine analyses</h1>
        <p class="muted mt2">Your next one is ready on ${nextMonthLabel()}. Your routine keeps changing, and your analysis should too: Nara Plus lets you analyze whenever you like, plus unlimited product scans and Ask Nara.</p>
        <a class="btn primary block mt3" href="#/plus">See Nara Plus</a>
      </section>
      ${pastAnalysesList(3)}`, { tabbar: 'ask' });
    return bindBack();
  }

  if (!AI.available()) return localAnalysis(token, head, bindBack);

  // ---- The form: photos of what they use, and/or a typed list ----
  if (analysisDraft.text === null) analysisDraft.text = getMyProducts().map((x) => `${productSlots(x).join(' + ').toUpperCase()}: ${x.name}`).join('\n');
  const draw = () => {
    const ph = analysisDraft.photos;
    render(`${head}
      <header class="page-head">
        <h1 class="h1">Your current routine</h1>
        <p class="sub">Show Nara what you actually use, and see how it all works together</p>
      </header>
      <section class="panel">
        <div class="panel-head"><h2>Photos</h2><span class="small muted">${ph.length} of 4</span></div>
        <p class="small muted">Your bottles, tubes and jars with the labels facing the camera. Several products in one photo is fine.</p>
        <div class="ana-photos mt2">
          ${ph.map((x, i) => `<div class="ana-ph"><img src="${x.url}" alt="Product photo ${i + 1}"><button type="button" class="ana-x" data-i="${i}" aria-label="Remove photo ${i + 1}">×</button></div>`).join('')}
          ${ph.length < 4 ? `<label class="ana-add">${ICON.camera}<span>Add photo</span><input type="file" id="anaIn" accept="image/*" multiple aria-label="Add product photos"></label>` : ''}
        </div>
      </section>
      <section class="panel">
        <label class="field"><span class="label">Or list them</span>
          <textarea class="input mt1 ana-text" id="anaText" rows="5" maxlength="3000" placeholder="AM: gentle cleanser, vitamin C serum, SPF 50&#10;PM: micellar water, retinol 2x a week, moisturizer">${esc(analysisDraft.text)}</textarea></label>
        <p class="small muted mt1">Brand and product names help. Add how often you use anything that isn't daily.</p>
      </section>
      <button class="btn primary block mt3" id="run">Analyze my routine</button>
      <p class="fine mt2">Your photos and list are sent securely to Nara's AI provider to write your analysis. Nara doesn't keep the photos. Skin conditions you've shared in Nara are never sent.</p>
      ${pastAnalysesList(3)}`, { tabbar: 'ask' });
    bindBack();
    $('#anaText').addEventListener('input', (e) => { analysisDraft.text = e.target.value; });
    $$('.ana-x').forEach((b) => b.addEventListener('click', () => { analysisDraft.photos.splice(Number(b.dataset.i), 1); draw(); }));
    $('#anaIn')?.addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])].slice(0, 4 - analysisDraft.photos.length);
      for (const f of files) {
        try { const blob = await compressImage(f); analysisDraft.photos.push({ blob, url: blobUrl(blob) }); }
        catch { toast("One photo couldn't be read. Try another."); }
      }
      if (token === routeToken) draw();
    });
    $('#run').addEventListener('click', () => run());
  };

  const run = async () => {
    const text = (analysisDraft.text || '').trim();
    if (!text && !analysisDraft.photos.length) { toast('Add a photo or list at least one product.'); return; }
    const p = skinProfile();
    const steps = ['Reading your labels', `Matching ingredients to ${p.personalized ? esc(p.label.toLowerCase()) + ' skin' : 'your skin'}`, 'Checking how your products work together', 'Writing your next moves'];
    render(`${head}
      <section class="panel analyzing" aria-live="polite">
        <span class="spinner" aria-hidden="true"></span>
        <h1 class="h2 mt3">Analyzing your routine</h1>
        <ul class="ticks mt3">${steps.map((t) => `<li>${t}</li>`).join('')}</ul>
        <p class="small muted mt3">This takes about half a minute.</p>
      </section>`, { tabbar: 'ask' });
    bindBack();
    const lis = $$('.ticks li');
    let i = 0;
    const tick = setInterval(() => { if (i < lis.length - 1) lis[i++].classList.add('on'); }, reduceMotion() ? 600 : 3500);
    let res;
    try {
      const images = await Promise.all(analysisDraft.photos.map(async (x) => ({ media_type: 'image/jpeg', data: await blobToB64(x.blob) })));
      res = await AI.call({ mode: 'analysis', text, images });
    } catch (e) {
      clearInterval(tick);
      if (e.status === 402) { useAnalysis(FREE_ANALYSES); if (token === routeToken) viewAnalysis(token); return; }
      toast(e.status === 401 ? 'Please log in again.' : e.message || "Nara couldn't analyze your routine right now. Try again in a minute.");
      if (token === routeToken) draw();
      return;
    }
    clearInterval(tick);
    const report = { ...res.report, id: Date.now(), date: todayKey(), type: p.personalized ? p.label : null };
    saveAnalysis(report, true);
    if (!isPlus() && !res.plus) useAnalysis();
    analysisDraft = { text: null, photos: [] };
    if (token !== routeToken) { toast('Your routine analysis is ready.'); return; }
    lis.forEach((li) => li.classList.add('on'));
    await wait(reduceMotion() ? 50 : 300);
    if (token === routeToken) showReport('Your routine, analyzed', report, true);
  };
  draw();
}

/* Without an account connection (local prototype mode) the analysis runs on this device. */
async function localAnalysis(token, head, bindBack) {
  const photos = await Photos.list().catch(() => []);
  if (token !== routeToken) return;
  const steps = ['Reading your check-ins', `Checking your routine against ${skinProfile().personalized ? esc(skinProfile().label.toLowerCase()) + ' skin' : 'your skin'}`, 'Looking at your habits', 'Writing your next moves'];
  render(`${head}
    <section class="panel analyzing" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <h1 class="h2 mt3">Analyzing your routine</h1>
      <ul class="ticks mt3">${steps.map((t) => `<li>${t}</li>`).join('')}</ul>
    </section>`, { tabbar: 'ask' });
  bindBack();
  for (const li of $$('.ticks li')) {
    await wait(reduceMotion() ? 120 : 650);
    if (token !== routeToken) return;
    li.classList.add('on');
  }
  await wait(reduceMotion() ? 100 : 400);
  if (token !== routeToken) return;
  const r = analyzeRoutine(photos);
  saveAnalysis(r, false);
  if (!isPlus()) useAnalysis();
  render(`${head}<header class="page-head"><h1 class="h1">Your routine, analyzed</h1><p class="sub">${fmtDate(r.date, { weekday: 'long', day: 'numeric', month: 'long' })}</p></header>${analysisReport(r)}`, { tabbar: 'ask' });
  bindBack();
}

/* ---- Product scanner ----
   One product at a time: keep it, use it less, or drop it. Free plan: three scans a month (the
   server keeps the real count; this device's count only keeps the screen honest offline). */
const FREE_SCANS = 3;
const SCAN_KEEP = 20;
let scanDraft = { front: null, back: null, name: '' };
function scansUsedThisMonth() { const u = U.get('scanMonth'); return u && u.m === monthKey() ? u.n : 0; }
const scanHistory = () => U.get('scans', []);
const SCAN_VERDICT = {
  keep: { label: 'Keep', cls: 'keep' },
  limit: { label: 'Use sparingly', cls: 'limit' },
  drop: { label: 'Drop', cls: 'drop' },
  unclear: { label: "Couldn't tell", cls: 'unclear' },
};
function scanCard() {
  const plus = isPlus();
  const left = Math.max(0, FREE_SCANS - scansUsedThisMonth());
  return `
    <a class="panel dark feature" href="#/scan">
      <span class="feature-icon">${ICON.camera}</span>
      <span class="grow">
        <span class="feature-title">Scan a product</span>
        <span class="feature-sub">${plus || left === FREE_SCANS ? 'Snap any product. Nara tells you to keep it, use it less, or drop it.' : left ? `Snap any product to see if it suits your skin. ${left} free ${left === 1 ? 'scan' : 'scans'} left this month.` : 'Snap any product to see if it suits your skin.'}</span>
      </span>
      <span class="arrow" aria-hidden="true">→</span>
    </a>`;
}
function scanReport(r) {
  const v = SCAN_VERDICT[r.verdict] || SCAN_VERDICT.unclear;
  const dot = { good: 'Helps', neutral: 'Neutral', watch: 'Watch' };
  return `
    <section class="panel scan-verdict ${v.cls}">
      <span class="verdict-badge">${v.label}</span>
      <h2 class="verdict-big">${esc(r.headline)}</h2>
      <p class="small mt1"><b>${esc(r.product)}</b>${r.category ? ` · ${esc(r.category)}` : ''}</p>
      ${r.frequency ? `<p class="scan-freq mt2">${esc(r.frequency)}</p>` : ''}
      <p class="mt2">${esc(r.why)}</p>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>How to use it</h2></div>
      <p>${esc(r.how_to_use)}</p>
    </section>
    ${r.ingredients?.length ? `
    <section class="panel">
      <div class="panel-head"><h2>What's inside</h2></div>
      <ul class="ings">${r.ingredients.map((x) => `
        <li class="ing-${esc(x.effect)}"><span class="ing-dot" aria-hidden="true"></span><span class="grow"><b>${esc(x.name)}</b> <span class="small muted">${esc(x.what)}</span><span class="block small mt1">${esc(x.note)}</span></span><span class="ing-tag">${dot[x.effect] || ''}</span></li>`).join('')}</ul>
    </section>` : ''}
    ${r.conflicts?.length ? `
    <section class="panel">
      <div class="panel-head"><h2>With your routine</h2></div>
      <ul class="plain-list">${r.conflicts.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    </section>` : ''}
    ${r.confidence === 'low' || r.confidence === 'medium' ? `<p class="note">${r.confidence === 'low' ? "Nara wasn't sure which product this is. A clear photo of the ingredient list gives a better answer." : "Based on this product's published formula. For the most accurate answer, scan the ingredient list too."}</p>` : ''}
    <p class="fine mt2">${NOT_MEDICAL}</p>`;
}
async function viewScan(token, id) {
  const head = `<div class="topbar"><a class="icon-btn" href="#/home" id="back" aria-label="Back">${ICON.back}</a><span class="label">Product scan</span><span style="width:44px"></span></div>`;
  const bindBack = () => $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/home'); });
  const recent = (n) => {
    const h = scanHistory();
    if (!h.length) return '';
    return `
      <section class="panel">
        <div class="panel-head"><h2>Recent scans</h2></div>
        <ul class="list past-list">${h.slice(0, n).map((x) => `
          <li><a href="#/scan/${x.id}"><span class="verdict-dot ${(SCAN_VERDICT[x.verdict] || SCAN_VERDICT.unclear).cls}" aria-hidden="true"></span><span class="grow"><span class="block">${esc(x.product)}</span><span class="small muted">${esc((SCAN_VERDICT[x.verdict] || SCAN_VERDICT.unclear).label)}${x.frequency && x.verdict === 'limit' ? `, ${esc(x.frequency)}` : ''}</span></span><span class="chev" aria-hidden="true">→</span></a></li>`).join('')}</ul>
      </section>`;
  };

  if (id) {
    const r = scanHistory().find((x) => String(x.id) === String(id));
    if (!r) return go('#/scan', true);
    render(`${head}<header class="page-head"><h1 class="h1">Your product, checked</h1><p class="sub">${fmtDate(r.date, { weekday: 'long', day: 'numeric', month: 'long' })}</p></header>${scanReport(r)}
      <a class="btn primary block mt3" href="#/scan" id="again">Scan another product</a>`, { tabbar: 'home' });
    return bindBack();
  }

  const out = () => {
    render(`${head}
      <section class="panel out">
        <span class="out-icon">${ICON.lock}</span>
        <h1 class="h2">You've used this month's free scans</h1>
        <p class="muted mt2">Three more arrive on ${nextMonthLabel()}. With Nara Plus you can scan every product on your shelf, any time, and get Ask Nara and unlimited routine analyses too.</p>
        <a class="btn primary block mt3" href="#/plus">See Nara Plus</a>
      </section>
      ${recent(5)}`, { tabbar: 'home' });
    bindBack();
  };
  if (!isPlus() && scansUsedThisMonth() >= FREE_SCANS) return out();

  if (!AI.available()) {
    render(`${head}<section class="panel out"><span class="out-icon">${ICON.camera}</span><h1 class="h2">Product scans need your Nara account</h1><p class="muted mt2">Log in and connect to the internet to scan a product.</p></section>`, { tabbar: 'home' });
    return bindBack();
  }

  const slot = (key, title, hint) => {
    const x = scanDraft[key];
    return x
      ? `<div class="scan-slot has"><img src="${x.url}" alt="${title} photo"><button type="button" class="ana-x" data-k="${key}" aria-label="Remove ${title.toLowerCase()} photo">×</button><span class="scan-slot-t">${title}</span></div>`
      : `<label class="scan-slot">${ICON.camera}<span class="scan-slot-t">${title}</span><span class="small muted">${hint}</span><input type="file" accept="image/*" data-k="${key}" aria-label="${title} photo: take or choose a photo"></label>`;
  };
  const draw = () => {
    const plus = isPlus();
    const left = Math.max(0, FREE_SCANS - scansUsedThisMonth());
    render(`${head}
      <header class="page-head">
        <h1 class="h1">Scan a product</h1>
        <p class="sub">Is it right for your skin? Keep it, use it less, or drop it.</p>
      </header>
      <section class="panel">
        <div class="scan-slots">
          ${slot('front', 'Front', 'The name and brand')}
          ${slot('back', 'Ingredients', 'The list on the back')}
        </div>
        <p class="small muted mt2">Take a photo or choose one from your library. The ingredient list gives the most accurate answer.</p>
        <label class="field mt2"><span class="label">Product name (optional)</span>
          <input class="input mt1" id="scanName" maxlength="120" autocomplete="off" placeholder="e.g. CeraVe Foaming Cleanser" value="${esc(scanDraft.name)}"></label>
      </section>
      <button class="btn primary block mt3" id="runScan">Check this product</button>
      ${plus ? '' : `<p class="center small muted mt2" id="scansLeft">${left} of ${FREE_SCANS} free scans left this month</p>`}
      <p class="fine mt2">Your photos are sent securely to Nara's AI provider to check the product. Nara doesn't keep the photos. Skin conditions you've shared in Nara are never sent.</p>
      ${recent(5)}`, { tabbar: 'home' });
    bindBack();
    $('#scanName').addEventListener('input', (e) => { scanDraft.name = e.target.value; });
    $$('.ana-x[data-k]').forEach((b) => b.addEventListener('click', () => { scanDraft[b.dataset.k] = null; draw(); }));
    $$('.scan-slot input').forEach((inp) => inp.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try { const blob = await compressImage(f); scanDraft[inp.dataset.k] = { blob, url: blobUrl(blob) }; }
      catch { toast("That photo couldn't be read. Try another."); }
      if (token === routeToken) draw();
    }));
    $('#runScan').addEventListener('click', run);
  };

  const run = async () => {
    const name = scanDraft.name.trim();
    const photos = [scanDraft.front, scanDraft.back].filter(Boolean);
    if (!name && !photos.length) { toast('Take a photo of the product or type its name.'); return; }
    const p = skinProfile();
    const steps = ['Reading the label', 'Checking each key ingredient', `Matching it to ${p.personalized ? esc(p.label.toLowerCase()) + ' skin' : 'your skin'}`, 'Checking it against your routine'];
    render(`${head}
      <section class="panel analyzing" aria-live="polite">
        <span class="spinner" aria-hidden="true"></span>
        <h1 class="h2 mt3">Checking your product</h1>
        <ul class="ticks mt3">${steps.map((t) => `<li>${t}</li>`).join('')}</ul>
      </section>`, { tabbar: 'home' });
    bindBack();
    const lis = $$('.ticks li');
    let i = 0;
    const tick = setInterval(() => { if (i < lis.length - 1) lis[i++].classList.add('on'); }, reduceMotion() ? 500 : 2500);
    let res;
    try {
      const images = await Promise.all(photos.map(async (x) => ({ media_type: 'image/jpeg', data: await blobToB64(x.blob) })));
      res = await AI.call({ mode: 'scan', name, images });
    } catch (e) {
      clearInterval(tick);
      if (e.status === 402) { U.set('scanMonth', { m: monthKey(), n: FREE_SCANS }); if (token === routeToken) out(); return; }
      toast(e.status === 401 ? 'Please log in again.' : e.message || "Nara couldn't check that product right now. Try again in a minute.");
      if (token === routeToken) draw();
      return;
    }
    clearInterval(tick);
    const r = { ...res.report, id: Date.now(), date: todayKey() };
    U.set('scans', [r, ...scanHistory()].slice(0, SCAN_KEEP));
    if (!res.plus) U.set('scanMonth', { m: monthKey(), n: typeof res.scansLeft === 'number' ? FREE_SCANS - res.scansLeft : scansUsedThisMonth() + 1 });
    scanDraft = { front: null, back: null, name: '' };
    if (token !== routeToken) { toast('Your product check is ready.'); return; }
    lis.forEach((li) => li.classList.add('on'));
    await wait(reduceMotion() ? 50 : 300);
    if (token === routeToken) go(`#/scan/${r.id}`, true);
  };

  draw();
  // The server holds the real count; refresh it quietly for free accounts.
  if (!isPlus()) AI.call({ mode: 'usage' }).then((u) => {
    if (!u || u.plus || typeof u.scansLeft !== 'number') return;
    U.set('scanMonth', { m: monthKey(), n: FREE_SCANS - u.scansLeft });
    const el = $('#scansLeft');
    if (token !== routeToken) return;
    if (u.scansLeft <= 0) return out();
    if (el) el.textContent = `${u.scansLeft} of ${FREE_SCANS} free scans left this month`;
  }).catch(() => {});
}

/* ---- Ask tab ---- */
const ASK_SAMPLES = [
  'Can I use vitamin C and niacinamide together?',
  'I saw slugging online. Should I try it?',
  'Why does my skin feel tight after cleansing?',
];
/* Ask Nara conversations are kept for 24 hours, then cleared. */
const CHAT_TTL = 24 * 60 * 60 * 1000;
function chatMessages() {
  const all = U.get('askChat', []);
  const cut = Date.now() - CHAT_TTL;
  const keep = all.filter((m) => (m.at || 0) > cut);
  while (keep.length && keep[0].role !== 'user') keep.shift(); // no answer without its question
  if (keep.length !== all.length) keep.length ? U.set('askChat', keep) : U.del('askChat');
  return keep;
}
const chatBubble = (m) => m.role === 'user'
  ? `<p class="bubble me">${esc(m.text)}</p>`
  : `<div class="nara-msg"><div class="bubble nara md">${md(m.text)}</div><p class="ai-tag">Ask Nara is AI and can make mistakes</p></div>`;

function viewAsk() {
  const p = skinProfile();
  const plus = isPlus();
  const head = `
    ${topbar()}
    <header class="page-head">
      <h1 class="h1">Ask Nara</h1>
      <p class="sub">A personal guide that knows your routine</p>
    </header>
    ${scanCard()}`;

  if (!plus) {
    render(`${head}
      <section class="panel chat">
        <div class="panel-head"><h2>Ask anything</h2><span class="chip lock">${ICON.lock}Plus</span></div>
        <div class="convo" aria-hidden="true">
          <p class="bubble me">I saw a TikTok about slugging. Should I try it?</p>
          <p class="bubble nara">For ${p.personalized ? esc(p.label.toLowerCase()) : 'your'} skin, slugging can trap oil on your T-zone. Try it on your cheeks only, two nights a week, after your hyaluronic serum. Skip it on nights you use BHA.</p>
          <p class="bubble me">What about my retinol?</p>
        </div>
        <div class="ask-lock">
          <p><b>Questions about your routine, answered for your skin.</b> How a step works, whether something you saw online fits, what to change. Ask Nara is part of Nara Plus.</p>
          <a class="btn primary block mt2" href="#/plus">Unlock with Nara Plus</a>
        </div>
        <div class="chips mt2">${ASK_SAMPLES.map((q) => `<a class="ask-chip" href="#/plus">${esc(q)}</a>`).join('')}</div>
        <a class="ask-input mt2" href="#/plus"><span>Ask about your routine…</span>${ICON.lock}</a>
      </section>`, { tabbar: 'ask' });
    return;
  }

  if (!AI.available()) {
    render(`${head}
      <section class="panel chat">
        <div class="panel-head"><h2>Ask anything</h2><span class="chip">Plus</span></div>
        <p class="small muted">Ask Nara needs your Nara account. Log in with your email to start asking.</p>
      </section>`, { tabbar: 'ask' });
    return;
  }

  const msgs = chatMessages();
  render(`${head}
    <section class="panel chat live">
      <div class="panel-head"><h2>Ask anything</h2>${msgs.length ? '<button type="button" class="link-btn" id="newChat">New chat</button>' : '<span class="chip">Plus</span>'}</div>
      <div class="convo" id="convo" aria-live="polite">
        ${msgs.length ? msgs.map(chatBubble).join('') : '<p class="small muted">Ask about a step in your routine, an ingredient, or something you saw online.</p>'}
      </div>
      ${msgs.length ? '' : `<div class="chips mt2" id="samples">${ASK_SAMPLES.map((q) => `<button type="button" class="ask-chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>`}
      <form class="composer mt2" id="askForm" novalidate>
        <textarea id="askIn" rows="1" maxlength="2000" placeholder="Ask about your routine…" aria-label="Your question"></textarea>
        <button class="btn primary send" id="askSend" type="submit" aria-label="Send">${ICON.send}</button>
      </form>
      <p class="fine mt1 chat-ttl">Chats clear after 24 hours.</p>
      <p class="fine mt1">Answers are written by AI. Not medical advice. <a class="underline" href="#/privacy">Privacy</a></p>
    </section>`, { tabbar: 'ask' });

  const input = $('#askIn');
  const convo = $('#convo');
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight) + 'px'; };
  const toBottom = () => { const sc = document.getElementById('scroll'); const f = $('#askForm'); if (sc && f) sc.scrollTop = Math.max(0, f.offsetTop + f.offsetHeight - sc.clientHeight + 80); };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); $('#askForm').requestSubmit(); } });
  $$('#samples [data-q]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.q; grow(); input.focus(); }));
  $('#newChat')?.addEventListener('click', () => { U.del('askChat'); viewAsk(); });
  if (msgs.length) setTimeout(toBottom, 50);

  let busy = false;
  $('#askForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || busy) return;
    busy = true; $('#askSend').disabled = true;
    const list = chatMessages();
    list.push({ role: 'user', text: q, at: Date.now() });
    U.set('askChat', list);
    input.value = ''; grow();
    $('#samples')?.remove();
    if (!convo.querySelector('.bubble')) convo.innerHTML = '';
    convo.insertAdjacentHTML('beforeend', chatBubble(list[list.length - 1]) + '<p class="bubble nara typing" id="typing"><span></span><span></span><span></span><span class="visually-hidden">Nara is writing</span></p>');
    toBottom();
    try {
      const res = await AI.call({ mode: 'chat', messages: list.slice(-16).map((m) => ({ role: m.role, text: m.text })) });
      const after = U.get('askChat', []);
      after.push({ role: 'assistant', text: res.text, at: Date.now() });
      U.set('askChat', after);
      if (!document.body.contains(convo)) return;
      $('#typing')?.remove();
      convo.insertAdjacentHTML('beforeend', chatBubble(after[after.length - 1]));
      toBottom();
    } catch (err) {
      const after = U.get('askChat', []); after.pop(); U.set('askChat', after); // drop the unanswered question
      if (!document.body.contains(convo)) return;
      $('#typing')?.remove();
      convo.lastElementChild?.remove();
      if (!convo.querySelector('.bubble')) convo.innerHTML = '<p class="small muted">Ask about a step in your routine, an ingredient, or something you saw online.</p>';
      input.value = q; grow();
      if (err.status === 402) { go('#/plus'); return; }
      toast(err.status === 401 ? 'Please log in again.' : err.message || "Nara couldn't answer right now. Try again in a minute.");
    } finally {
      busy = false; const b = $('#askSend'); if (b) b.disabled = false;
    }
  });
}

/* ==========================================================================
   Nara Plus: subscription status, purchase, restore, themes, upgrade animation
   Source of truth: the `subscriptions` table in Supabase, written only by the revenuecat-webhook
   Edge Function. Purchases: Apple in-app purchase inside the iPhone app (RevenueCat Capacitor
   plugin), RevenueCat Web Purchase Link on the web. The app never decides on its own that
   someone has paid.
   ========================================================================== */
const PLUS_CFG = CFG.PLUS || {};
const devTools = () => CFG.DEV_TOOLS !== false;
const isNative = () => !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
const RC = () => capPlugin('Purchases');
const ENTITLEMENTS = ['plus', 'nara_pro']; // RevenueCat entitlement IDs that mean Nara Plus
// Terms, Privacy and Support: relative on the web, the live site inside the iPhone app.
const pageUrl = (page) => (isNative() && CFG.SITE_URL ? CFG.SITE_URL.replace(/\/?$/, '/') + page : page);


/* Store errors can be long developer messages; show people a short one and log the detail. */
function storeError(e, fallback) {
  console.warn('Store error:', e);
  const msg = String(e?.message || '');
  if (/configuration|offerings|no app store products|not (?:been )?configured|invalid.*(?:key|credentials)/i.test(msg)) return "Nara Plus isn't available to buy yet. Please try again later.";
  if (/network|offline|internet/i.test(msg)) return "You're offline. Connect and try again.";
  if (/not allowed|payment.*not allowed|parental/i.test(msg)) return 'Purchases are turned off on this device (Screen Time settings).';
  return msg && msg.length <= 120 ? msg : fallback;
}

const Plus = {
  _configured: false,
  _lastRefresh: 0,
  status() { return U.get('plusStatus'); },
  active() {
    if (devTools() && U.get('plus') === true) return true; // testing switch (Settings → Demo and testing)
    const s = this.status();
    return !!(s && s.active && (!s.expires_at || new Date(s.expires_at) > new Date()));
  },
  canBuy() { return SB.on && !!SB.session() && (isNative() ? !!(RC() && PLUS_CFG.IOS_API_KEY) : !!PLUS_CFG.WEB_PURCHASE_LINK); },
  async nativeSetup() {
    if (this._configured || !isNative() || !RC() || !PLUS_CFG.IOS_API_KEY || !SB.session()) return;
    await RC().configure({ apiKey: PLUS_CFG.IOS_API_KEY, appUserID: SB.session().user.id });
    this._configured = true;
  },
  fromCustomerInfo(info) {
    const act = info?.entitlements?.active || {};
    const e = ENTITLEMENTS.map((k) => act[k]).find(Boolean);
    if (!e) return;
    U.set('plusStatus', { active: true, product: e.productIdentifier, store: 'app_store', expires_at: e.expirationDate || null, will_renew: e.willRenew, management_url: info.managementURL || null });
  },
  async refresh({ force = false } = {}) {
    const was = this.active();
    if (SB.on && SB.session() && (force || Date.now() - this._lastRefresh > 60e3)) {
      this._lastRefresh = Date.now();
      try {
        const rows = await SB.req('/rest/v1/subscriptions', { method: 'GET', token: await SB.token(), query: '?select=active,product,store,expires_at,will_renew,management_url' });
        U.set('plusStatus', (rows && rows[0]) || { active: false });
        if (isNative() && !this.active()) { await this.nativeSetup(); this.fromCustomerInfo((await RC().getCustomerInfo())?.customerInfo); }
      } catch { /* offline: keep the last known status */ }
    }
    this.changed(was);
    return this.active();
  },
  changed(was) {
    const now = this.active();
    applyTheme();
    if (!was && now && !U.get('plusCelebrated')) { U.set('plusCelebrated', true); playUpgrade(); }
    if (was && !now) { U.del('plusCelebrated'); }
  },
  async purchase(plan) {
    if (isNative()) {
      await this.nativeSetup();
      const offerings = await RC().getOfferings();
      const cur = offerings?.current;
      const pkg = plan === 'monthly' ? cur?.monthly : cur?.annual;
      if (!pkg) throw new Error('Plans are not available right now. Try again later.');
      const was = this.active();
      try {
        const r = await RC().purchasePackage({ aPackage: pkg });
        this.fromCustomerInfo(r?.customerInfo);
      } catch (e) {
        if (e?.userCancelled || e?.data?.userCancelled || e?.code === '1' || e?.code === 1 || /cancel/i.test(e?.code || '')) return false;
        throw e;
      }
      this.changed(was);
      this.refresh({ force: true });
      return true;
    }
    // Web: RevenueCat's hosted checkout, tied to this account. It returns to #/plus/welcome.
    return this.webCheckout();
  },
  /* Card checkout on the web (Stripe, through RevenueCat Web Billing), tied to this Nara account. */
  webCheckout() {
    const url = `${PLUS_CFG.WEB_PURCHASE_LINK.replace(/\/+$/, '')}/${encodeURIComponent(SB.session().user.id)}`;
    if (isNative()) { this._awaitingCard = true; window.open(url, '_blank'); } // opens in Safari
    else location.href = url;
    return true;
  },
  /* iPhone app: offer card checkout too, only where Apple allows a link to it (the US App Store). */
  async cardOption() {
    if (!isNative() || !PLUS_CFG.WEB_PURCHASE_LINK || !SB.on || !SB.session() || !RC()) return false;
    try {
      if (this._store === undefined) { await this.nativeSetup(); this._store = (await RC().getStorefront())?.countryCode || ''; }
      return /^(USA|US)$/i.test(this._store);
    } catch { return false; }
  },
  async restore() {
    const was = this.active();
    if (isNative()) {
      await this.nativeSetup();
      const r = await RC().restorePurchases();
      this.fromCustomerInfo(r?.customerInfo);
    }
    await this.refresh({ force: true });
    this.changed(was);
    return this.active();
  },
  manageUrl() {
    const s = this.status() || {};
    if (s.management_url) return s.management_url;
    if (s.store === 'app_store' || isNative()) return 'https://apps.apple.com/account/subscriptions';
    return null;
  },
};
const isPlus = () => Plus.active();

/* ---- Themes: Plus members choose their accent. Free stays deep blue. One accent at a time. ----
   Golden yellow is left out on purpose: on eggshell it fails WCAG AA contrast for text. */
/* Everyone gets the full Himalayan dawn. Nara Plus adds three more palettes; styles.css holds
   each palette's colors under html[data-palette]. sw = the swatch colors shown in the picker. */
const THEMES = {
  rhododendron: { name: 'Rhododendron', accent: '#9E1B32', sw: ['#E8C3CA', '#D06A86', '#E7A9B4', '#9AAC85'] },
  prayer: { name: 'Prayer flags', accent: '#2F5D8C', sw: ['#93B3D9', '#DD8273', '#E9C56B', '#91B686'] },
  dusk: { name: 'Dusk', accent: '#5B2A86', sw: ['#B4AFD6', '#CB8DAB', '#E6B3A6', '#A7B39C'] },
  dawn: { name: 'Himalayan dawn', accent: '#1F3A5F', sw: ['#9DBBD6', '#D98C8C', '#E9B89C', '#A3B18A'] },
};
const OLD_THEMES = { plum: 'dusk', crimson: 'rhododendron', blue: 'dawn' }; // colors saved before palettes
const PLUS_DEFAULT_THEME = 'rhododendron';
const themeKey = () => {
  if (!Plus.active()) return 'dawn';
  const t = OLD_THEMES[U.get('theme')] || U.get('theme');
  return THEMES[t] ? t : PLUS_DEFAULT_THEME;
};
const swatchBg = (c) => `linear-gradient(90deg, ${c.map((x, i) => `${x} ${i * 25}% ${(i + 1) * 25}%`).join(', ')})`;
function applyTheme() {
  const root = document.documentElement, k = themeKey();
  root.style.setProperty('--accent', THEMES[k].accent);
  if (k === 'dawn') delete root.dataset.palette; else root.dataset.palette = k;
  root.classList.toggle('is-plus', Plus.active());
}

/* ---- Upgrade animation: the app icon rises and takes on the new color ---- */
function playUpgrade() {
  const from = THEMES.dawn.accent;
  const to = THEMES[themeKey()].accent;
  applyTheme(); // switches underneath while the overlay covers the screen
  const el = document.createElement('div');
  el.className = 'upgrade';
  el.setAttribute('role', 'status');
  el.style.setProperty('--from', from);
  el.style.setProperty('--to', to);
  el.innerHTML = `
    <div class="up-stage">
      <div class="up-icon" aria-hidden="true"><span class="up-ring"></span><span class="up-n">N</span><i class="up-line old"></i><i class="up-line new"></i></div>
      <p class="up-plus" aria-hidden="true">PLUS</p>
      <p class="up-title">Welcome to Nara Plus</p>
      <p class="up-sub">Your new look is ${esc(THEMES[themeKey()].name)}. Change it any time in Nara Plus.</p>
    </div>`;
  if (reduceMotion()) el.classList.add('quick');
  document.body.appendChild(el);
  const end = () => { el.classList.add('gone'); setTimeout(() => el.remove(), 400); };
  el.addEventListener('click', end);
  setTimeout(end, reduceMotion() ? 1800 : 3800);
  if (!/^#\/plus/.test(location.hash)) setTimeout(() => go('#/plus'), reduceMotion() ? 400 : 3000);
}

/* ---- Streak freeze (Plus): one missed day doesn't break the streak, twice a month ---- */
const FREEZES_PER_MONTH = 2;
const getFrozen = () => new Set(U.get('frozen', []));
function applyStreakFreeze() {
  if (!Plus.active()) return;
  const done = doneSet(), frozen = getFrozen();
  const y = dkey(addDays(new Date(), -1)), before = dkey(addDays(new Date(), -2));
  if (done.has(y) || frozen.has(y)) return;
  if (!done.has(before) && !frozen.has(before)) return; // no streak to protect
  const used = [...frozen].filter((k) => k.slice(0, 7) === y.slice(0, 7)).length;
  if (used >= FREEZES_PER_MONTH) return;
  frozen.add(y);
  U.set('frozen', [...frozen]);
  toast(`Streak freeze used. Yesterday didn't break your streak (${FREEZES_PER_MONTH - used - 1} left this month).`);
}

/* ---- Paywall / membership ---- */
const PLUS_PERKS = [
  ['Ask Nara', 'Your personal skin guide. Ask about your routine, an ingredient, or something you saw online.'],
  ['Unlimited product scans', 'Snap any product and know straight away: keep it, use it less, or drop it.'],
  ['Unlimited routine analyses', 'Snap your products whenever your routine changes and see how they work together.'],
  ['Your own steps', 'Add the products and steps you use, ready to check off each day.'],
  ['Streak freeze', 'Miss a day, keep your streak. Two freezes every month, used automatically.'],
  ['Your palette', 'Rhododendron, Prayer flags or Dusk: new colors across the whole app.'],
];
const PLUS_SOON = ['Ingredient conflict checker'];

function viewPlus(sub) {
  const back = () => $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/ask'); });
  const head = `<div class="topbar"><a class="icon-btn" href="#/ask" id="back" aria-label="Back">${ICON.back}</a><span class="label">Nara Plus</span><span style="width:44px"></span></div>`;
  const legal = `<p class="fine legal">${isNative()
    ? 'Payment is charged to your Apple ID at confirmation. Nara Plus renews automatically at the same price unless cancelled at least 24 hours before the end of the current period. Manage or cancel any time in your Apple ID settings.'
    : 'Nara Plus renews automatically at the same price until you cancel. Cancel any time from the link in your receipt email or from Nara Plus in Settings.'}
    <br><a href="${pageUrl('terms.html')}" target="_blank" rel="noopener">Terms of Use</a> · <a href="${pageUrl('privacy.html')}" target="_blank" rel="noopener">Privacy Policy</a></p>`;

  if (sub === 'welcome') {
    render(`${head}<section class="panel analyzing" aria-live="polite"><span class="spinner" aria-hidden="true"></span><h1 class="h2 mt3">Confirming your subscription</h1><p class="small muted mt2">This usually takes a few seconds.</p></section>`, { tabbar: 'ask' });
    back();
    const token = routeToken;
    (async () => {
      for (let i = 0; i < 15; i++) {
        if (await Plus.refresh({ force: true })) return;
        await wait(2000);
        if (token !== routeToken) return;
      }
      if (token !== routeToken) return;
      toast("We haven't received confirmation yet. If you were charged, tap Restore purchases in a minute.");
      go('#/plus', true);
    })();
    return;
  }

  if (Plus.active()) {
    const s = Plus.status() || {};
    const testing = devTools() && U.get('plus') === true && !(s.active);
    const date = s.expires_at ? new Date(s.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
    const plan = /month/i.test(s.product || '') ? 'Monthly' : /year|annual/i.test(s.product || '') ? 'Yearly' : 'Plus';
    const manage = Plus.manageUrl();
    render(`${head}
      <section class="panel dark plus-hero">
        <span class="wordmark sm">NARA PLUS</span>
        <h1 class="h1 mt3">You're a member</h1>
        <p class="small mt2">${testing ? 'Unlocked on this device for testing.' : `${plan}${date ? ` · ${s.will_renew === false ? 'ends' : 'renews'} ${date}` : ''}`}</p>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Your palette</h2></div>
        <div class="swatches" role="radiogroup" aria-label="App palette">
          ${Object.entries(THEMES).map(([k, t]) => `<button class="swatch" role="radio" aria-checked="${themeKey() === k}" data-theme="${k}" style="--sw:${swatchBg(t.sw)};--sa:${t.accent}"><i></i><span>${t.name}</span></button>`).join('')}
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Included</h2></div>
        <ul class="perks">${PLUS_PERKS.map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ul>
      </section>
      ${manage ? `<a class="btn block mt3" href="${esc(manage)}" target="_blank" rel="noopener">Manage subscription</a>` : ''}
      <p class="fine legal"><a href="${pageUrl('terms.html')}" target="_blank" rel="noopener">Terms of Use</a> · <a href="${pageUrl('privacy.html')}" target="_blank" rel="noopener">Privacy Policy</a></p>`, { tabbar: 'ask' });
    back();
    $$('.swatch').forEach((b) => b.addEventListener('click', () => {
      U.set('theme', b.dataset.theme); applyTheme();
      $$('.swatch').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      toast(`${THEMES[b.dataset.theme].name} it is.`);
    }));
    return;
  }

  const monthly = PLUS_CFG.PRICE_MONTHLY || '$4.99';
  const yearly = PLUS_CFG.PRICE_YEARLY || '$39.99';
  // The saving and monthly equivalent are worked out from the real prices, so they stay true if prices change.
  const num = (v) => parseFloat(String(v).replace(/[^0-9.]/g, ''));
  const cur = String(yearly).replace(/[0-9.,\s]/g, '') || '$';
  const perMonth = PLUS_CFG.PRICE_YEARLY_MONTHLY || (num(yearly) ? `${cur}${(Math.floor(num(yearly) / 12 * 100) / 100).toFixed(2)}` : '');
  const savePct = num(monthly) && num(yearly) ? Math.floor((1 - num(yearly) / (num(monthly) * 12)) * 100) : 0;
  const buyable = Plus.canBuy();
  render(`${head}
    <section class="panel dark plus-hero">
      <span class="wordmark sm">NARA PLUS</span>
      <h1 class="h1 mt3">More from your routine</h1>
      <p class="small mt2">Ask Nara, unlimited routine analyses, your own products, streak freezes and your own color.</p>
    </section>
    <section class="panel">
      <ul class="perks">${PLUS_PERKS.map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ul>
      <p class="small muted mt2">Unlimited means fair use: up to 300 product scans, 30 routine analyses and 300 Ask Nara messages a month.</p>
    </section>
    <fieldset class="plans mt2">
      <legend class="visually-hidden">Choose a plan</legend>
      <label class="plan"><input type="radio" name="plan" value="annual" checked><span class="plan-box">
        <span class="plan-top"><b>Yearly</b>${savePct > 0 ? `<span class="chip">Save ${savePct}%</span>` : ''}</span>
        <span class="plan-price">${yearly} a year${perMonth ? ` <span class="muted">· ${perMonth} a month</span>` : ''}</span></span></label>
      <label class="plan"><input type="radio" name="plan" value="monthly"><span class="plan-box">
        <span class="plan-top"><b>Monthly</b></span>
        <span class="plan-price">${monthly} a month</span></span></label>
    </fieldset>
    <button class="btn primary block mt3" id="buy" ${buyable ? '' : 'disabled'}>${buyable ? 'Continue' : 'Coming soon'}</button>
    <div id="cardOpt"></div>
    ${SB.on && SB.session() ? '<button class="btn block mt2" id="restore">Restore purchases</button>' : ''}
    ${buyable ? '' : '<p class="fine">Plus isn\'t on sale yet.</p>'}
    ${legal}`, { tabbar: 'ask' });
  back();
  const buy = $('#buy');
  if (buyable) buy.addEventListener('click', async () => {
    const plan = $('input[name=plan]:checked').value;
    buy.disabled = true; buy.textContent = 'One moment…';
    try { await Plus.purchase(plan); }
    catch (e) { toast(e instanceof TypeError ? "You're offline. Connect and try again." : storeError(e, 'The purchase did not go through.')); }
    buy.disabled = false; buy.textContent = $('#buyCard') ? 'Continue with Apple' : 'Continue';
  });
  if (buyable) Plus.cardOption().then((ok) => {
    const box = $('#cardOpt');
    if (!ok || !box) return;
    buy.textContent = 'Continue with Apple';
    box.innerHTML = `<button class="btn primary block mt2" id="buyCard">Pay with card</button>
      <p class="fine">Card, Apple Pay or Google Pay through our secure checkout (Stripe). Opens in Safari; come back to Nara when you're done.</p>`;
    $('#buyCard').addEventListener('click', () => Plus.webCheckout());
    const lg = $('p.legal'); if (lg) lg.innerHTML = lg.innerHTML.replace('Payment is charged to your Apple ID', 'With Apple, payment is charged to your Apple ID');
  });
  const r = $('#restore');
  if (r) r.addEventListener('click', async () => {
    r.disabled = true; r.textContent = 'Checking…';
    try { toast((await Plus.restore()) ? 'Nara Plus restored.' : 'No active Nara Plus subscription found for this account.'); }
    catch (e) { toast(e instanceof TypeError ? "You're offline. Connect and try again." : storeError(e, "Couldn't restore purchases right now.")); }
    r.disabled = false; r.textContent = 'Restore purchases';
  });
}

/* ---- Add a step (Plus): a name, and where it goes in the routine ---- */
function viewAddProduct(slot, editId) {
  if (!isPlus()) {
    render(`
      <div class="topbar"><a class="icon-btn" href="#/routine" id="back" aria-label="Back">${ICON.back}</a><span class="label">Add a step</span><span style="width:44px"></span></div>
      <section class="panel out">
        <span class="out-icon">${ICON.lock}</span>
        <h1 class="h2">Adding your own steps is part of Nara Plus</h1>
        <p class="muted mt2">Add the products and steps you actually use and they appear in your routine, ready to check off each day.</p>
        <a class="btn primary block mt3" href="#/plus">See Nara Plus</a>
        <a class="btn block mt2" href="#/routine" id="notNow">Not now</a>
      </section>`, { tabbar: 'routine' });
    const back = (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/routine'); };
    $('#back').addEventListener('click', back); $('#notNow').addEventListener('click', back);
    return;
  }
  const editing = editId ? getMyProducts().find((x) => x.id === editId) : null;
  if (editId && !editing) return go('#/routine', true);
  if (editing) slot = productSlots(editing)[0] || 'am';
  const wantR = editing ? productRoutine(editing) : new URLSearchParams(location.hash.split('?')[1] || '').get('r');
  const rid = usableRoutines().some((r) => r.id === wantR) ? wantR : todayRoutineId();
  const routine = routineSteps(routineMeta(rid));
  const placed = new Set(editing ? productPlaces(editing) : [`new:${slot}`]);
  const order = slot === 'am' ? ['am', 'pm'] : ['pm', 'am'];
  const opt = (val, label, on) => `<label class="check"><input type="checkbox" name="place" value="${val}" ${on ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>${label}</span></label>`;
  const group = (sl) => `
      <fieldset class="place-group">
        <legend class="label">${sl === 'am' ? 'Morning' : 'Evening'}</legend>
        ${opt(`new:${sl}`, 'New step', placed.has(`new:${sl}`))}
        ${routine[sl].map((st) => opt(st.id, `In ${esc(st.name)}`, placed.has(st.id))).join('')}
      </fieldset>`;
  render(`
    <div class="topbar"><a class="icon-btn" href="#/routine" id="back" aria-label="Back">${ICON.back}</a><span class="label">${editing ? 'Edit step' : 'Add a step'}</span><span style="width:44px"></span></div>
    <header class="page-head">
      <h1 class="h1">${editing ? 'Edit step' : 'Add a step'}</h1>
      <p class="sub">${editing ? (usableRoutines().length > 1 ? `In ${esc(routine.name)}` : 'In your routine') : usableRoutines().length > 1 ? `Adding to ${esc(routine.name)}` : 'It shows up in your routine, ready to check off'}</p>
    </header>
    <form id="addForm" novalidate>
      <section class="panel">
        <label class="field"><span class="label">Name</span>
          <input class="input mt1" id="prodName" maxlength="60" autocomplete="off" placeholder="e.g. Vitamin C serum" required value="${editing ? esc(editing.name) : ''}"></label>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Where it goes</h2></div>
        <p class="small muted" style="margin:-8px 0 16px">A new step, or inside a step you already have. Morning, evening or both.</p>
        ${order.map(group).join('')}
      </section>
      <button class="btn primary block mt3" type="submit" id="save">${editing ? 'Save changes' : 'Add step'}</button>
      ${editing ? '<p class="center mt3"><button type="button" class="link-btn underline small" id="prodRemove">Remove from routine</button></p>' : ''}
    </form>`, { tabbar: 'routine' });

  $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/routine'); });
  $('#prodRemove')?.addEventListener('click', async () => {
    if (!confirm(`Remove ${editing.name} from your routine?`)) return;
    saveMyProducts(getMyProducts().filter((y) => y.id !== editing.id));
    await Photos.delProduct(editing.id).catch(() => {});
    toast(`${editing.name} removed.`);
    go('#/routine', true);
  });
  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#prodName').value.trim();
    if (!name) { $('#prodName').setAttribute('aria-invalid', 'true'); $('#prodName').focus(); return toast('Give the step a name.'); }
    const places = $$('input[name=place]:checked').map((c) => c.value);
    if (!places.length) return toast('Pick at least one place in your routine.');
    const id = editing ? editing.id : newId();
    const item = editing
      ? { ...editing, name, places, slot: placeSlot(places[0]), photo: false, step: undefined }
      : { id, name, places, slot: placeSlot(places[0]), photo: false, addedAt: Date.now(), routineId: rid };
    $('#save').disabled = true;
    try {
      if (editing?.photo) await Photos.delProduct(id).catch(() => {});
      saveMyProducts(editing ? getMyProducts().map((y) => (y.id === id ? item : y)) : [...getMyProducts(), item]);
      routineTab = productSlots(item).includes(routineTab) ? routineTab : item.slot;
      toast(editing ? `${name} saved.` : `${name} added to your routine.`);
      go('#/routine', true);
    } catch {
      $('#save').disabled = false;
      toast("Couldn't save the photo. Your phone may be low on storage.");
    }
  });
}

/* ---- Settings ---- */
function viewSettings() {
  const hasHealth = !!getConditions();
  render(`
    <div class="topbar"><a class="icon-btn" href="#/profile" aria-label="Back" id="back">${ICON.back}</a><span class="label">Settings</span><span style="width:44px"></span></div>
    <h1 class="h1 page-head">Settings</h1>

    <section class="panel">
      <div class="panel-head"><h2>App</h2></div>
      <dl class="kv">
        <dt>Version</dt><dd id="ver">${APP_VERSION}</dd>
      </dl>
      <button class="btn block sm mt2" id="check">Check for updates</button>
    </section>

    ${SB.on && SB.session() ? `
    <section class="panel">
      <div class="panel-head"><h2>Account</h2></div>
      <dl class="kv"><dt>Signed in as</dt><dd>${esc(SB.session().user.email)}</dd></dl>
    </section>` : ''}

    <section class="panel">
      <ul class="list"><li><a href="#/routine" id="toReminders"><span>Reminders<br><span class="small muted">Set them on the Routine tab</span></span><span class="chev">→</span></a></li></ul>
      ${devTools() ? `<div class="mt2">${reminderBody({ test: true })}</div>` : ''}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Privacy</h2></div>
      <p class="small muted" style="margin-bottom:16px">${SB.on ? 'Your skin data, photos and check-ins are stored on this device only.' : 'Everything Nara knows about you is stored on this device only.'}</p>
      <ul class="list">
        <li><a href="#/privacy">Privacy Notice <span class="chev">→</span></a></li>
        ${launchMode() && !CFG.APP_STORE_URL ? `<li><label class="check grow launch-set"><input type="checkbox" id="launchSet" ${launchOptedIn() ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Email me when the app launches<br><span class="small muted">One email when Nara is on the App Store. Nothing else.</span></span></label></li>` : ''}
        <li><button id="withdraw" ${hasHealth ? '' : 'disabled aria-disabled="true" style="opacity:.45"'}>
          <span>Withdraw consent and delete health info<br><span class="small muted">${hasHealth ? 'Removes your skin conditions only.' : 'No health information is stored.'}</span></span><span class="chev">→</span></button></li>
        <li><button id="wipe"><span>Delete all my data<br><span class="small muted">${SB.on ? 'Your account, answers, check-ins and photos.' : 'Profile, answers, check-ins and photos.'} Logs you out.</span></span><span class="chev">→</span></button></li>
      </ul>
    </section>


    ${devTools() ? `<section class="panel">
      <div class="panel-head"><h2>Demo and testing</h2></div>
      <button class="btn block sm" id="demo">Add 3 weeks of sample check-ins</button>
      <label class="check mt2"><input type="checkbox" id="devPlus" ${isPlus() ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Unlock Nara Plus on this device<br><span class="small muted">For testing. Turning it on plays the upgrade animation.</span></span></label>
      <button class="btn block sm mt2" id="resetAnalysis">Reset routine analysis uses</button>
      <p class="small muted mt2">Turn these off before App Store submission: DEV_TOOLS in config.js.</p>
    </section>` : ''}

    <button class="btn primary block mt3" id="logout">Log out</button>`, { tabbar: 'profile' });

  $('#back').addEventListener('click', (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/profile'); });
  $('#toReminders')?.addEventListener('click', () => sessionStorage.setItem('nara:toReminders', '1'));
  $('#check').addEventListener('click', async () => {
    if (!swReg) return toast('Updates are automatic when installed from the web.');
    toast('Checking…');
    try { await swReg.update(); toast(swReg.installing || swReg.waiting ? 'Update found. Reloading…' : `You are on the newest version (${APP_VERSION}).`); }
    catch { toast('Offline. Nara will check again next time.'); }
  });
  $('#launchSet')?.addEventListener('change', async (e) => {
    const on = e.target.checked; e.target.disabled = true;
    if (await setLaunchOptIn(on)) { toast(on ? "We'll email you when the app is live." : "You won't get the launch email."); }
    else e.target.checked = !on;
    e.target.disabled = false;
  });
  $('#withdraw').addEventListener('click', () => {
    if (!getConditions()) return;
    if (!confirm('Withdraw consent and permanently delete your skin condition information?')) return;
    U.del('conditions'); U.set('q10', 'declined');
    toast('Health information deleted.'); viewSettings();
  });
  bindReminders();
  $('#wipe').addEventListener('click', async () => {
    const remote = SB.on && SB.session();
    if (!confirm(remote
      ? `Delete your Nara account and all Nara data on this device? This removes your account, answers, check-ins and photos, and cannot be undone.${Plus.status()?.active ? '\n\nYour Nara Plus subscription is billed separately: cancel it in your Apple ID settings (or from your receipt email) so you are not charged again.' : ''}`
      : 'Delete all Nara data on this device? This removes every account, answer, check-in and photo, and cannot be undone.')) return;
    if (remote) {
      clearTimeout(Sync._timer);
      try { await Push.disable().catch(() => {}); await SB.deleteAccount(); }
      catch (e) { toast(e instanceof TypeError ? "You're offline. Connect and try again to delete your account." : `Could not delete your account: ${e.message}`); return; }
    }
    Object.keys(localStorage).filter((k) => k.startsWith('nara:')).forEach((k) => localStorage.removeItem(k));
    Object.keys(sessionStorage).filter((k) => k.startsWith('nara:')).forEach((k) => sessionStorage.removeItem(k));
    await Photos.deleteAll();
    calMonth = null;
    toast('All data deleted.');
    go('#/', true);
  });
  if (devTools()) $('#demo').addEventListener('click', () => {
    const c = getChecks();
    const extras = ['am-serum', 'pm-cleanse', 'pm-serum', 'pm-moisturize', 'pm-treat', 'am-tone'];
    const miss = new Set([16, 9]);
    for (let i = 21; i >= 1; i--) {
      if (miss.has(i)) continue;
      const k = dkey(addDays(new Date(), -i));
      const set = new Set([...(c[k] || []), ...CORE_STEPS, ...extras.filter((_, j) => (i + j) % 3 !== 0)]);
      c[k] = [...set];
    }
    // One partial day so the calendar shows a "missed" pattern honestly
    const partial = dkey(addDays(new Date(), -9)); c[partial] = ['am-cleanse', 'pm-cleanse'];
    U.set('checks', c);
    calMonth = null;
    toast('Sample check-ins added.');
    go('#/home');
  });
  if (devTools()) {
    $('#devPlus').addEventListener('change', (e) => {
      const was = Plus.active();
      U.set('plus', e.target.checked);
      Plus.changed(was);
      if (!e.target.checked) toast('Back to the free plan.');
    });
    $('#resetAnalysis').addEventListener('click', () => { U.del('analysisUses'); U.del('analysisMonth'); U.del('scanMonth'); toast('Analysis and scan counters reset on this device.'); });
  }
  $('#logout').addEventListener('click', logout);
}

function reminderBody(opts = {}) {
  if (!Push.supported()) return `<p class="small muted">This browser can't show notifications. On iPhone, add Nara to your Home Screen first (iOS 16.4 or later), then open it from there.</p>`;
  if (!Push.available()) return `<p class="small muted">Reminders aren't available in this version of Nara yet.</p>`;
  const p = Push.prefs();
  const blocked = Push.perm() === 'denied';
  return `
    <p class="small muted" style="margin-bottom:8px">A gentle nudge for your morning and evening routine. Messages never include personal or health details.</p>
    ${blocked ? '<p class="note mt1" style="margin-bottom:8px">Notifications are blocked for Nara. Allow them in your browser or phone settings to use reminders.</p>' : ''}
    <label class="check"><input type="checkbox" id="remOn" ${p.enabled ? 'checked' : ''} ${blocked ? 'disabled' : ''}><span class="box" aria-hidden="true"></span><span>Routine reminders</span></label>
    <div id="remTimes" class="card quiet mt1" ${p.enabled ? '' : 'hidden'}>
      <div class="row between">
        <label class="check grow"><input type="checkbox" id="amOn" ${p.amOn ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Morning</span></label>
        <input class="input" type="time" id="amTime" value="${esc(p.am)}" aria-label="Morning reminder time" style="width:168px;padding:0 12px">
      </div>
      <div class="row between mt1">
        <label class="check grow"><input type="checkbox" id="pmOn" ${p.pmOn ? 'checked' : ''}><span class="box" aria-hidden="true"></span><span>Evening</span></label>
        <input class="input" type="time" id="pmTime" value="${esc(p.pm)}" aria-label="Evening reminder time" style="width:168px;padding:0 12px">
      </div>
      <p class="small muted mt2">Times follow this device's time zone.</p>
    </div>
    ${opts.test ? `<div id="remTestWrap" ${p.enabled ? '' : 'hidden'}>
      <button class="btn block sm mt2" id="remTest">Send a test reminder</button>
      <p class="small muted mt1">Sends a real notification to your devices 15 seconds after you tap, so you have time to lock your phone or switch apps.</p>
    </div>` : ''}`;
}

function bindReminders() {
  const on = $('#remOn');
  if (!on) return;
  const times = $('#remTimes');
  const read = () => ({ enabled: on.checked, amOn: $('#amOn').checked, am: $('#amTime').value || '08:00', pmOn: $('#pmOn').checked, pm: $('#pmTime').value || '21:30' });
  on.addEventListener('change', async () => {
    on.disabled = true;
    try {
      if (on.checked) { await Push.enable(read()); toast('Reminders on.'); }
      else { await Push.disable(); toast('Reminders off. Your reminder settings were deleted.'); }
    } catch (e) {
      on.checked = !on.checked;
      toast(e instanceof TypeError ? "Couldn't reach the server. Try again when you're online." : e.message);
    }
    on.disabled = false;
    times.hidden = !on.checked;
    const tw = $('#remTestWrap'); if (tw) tw.hidden = !on.checked;
  });
  const testBtn = $('#remTest');
  if (testBtn) testBtn.addEventListener('click', async () => {
    const reset = () => { testBtn.disabled = false; testBtn.textContent = 'Send a test reminder'; };
    testBtn.disabled = true;
    toast('Test on its way in 15 seconds. Lock your phone or switch apps now.');
    let left = 15, tick = null;
    const countdown = () => { testBtn.textContent = left > 0 ? `Arriving in ${left}s…` : 'Sending…'; left -= 1; };
    countdown(); tick = setInterval(countdown, 1000);
    try {
      const r = await Push.test(15);
      clearInterval(tick);
      if (r && Array.isArray(r.results)) { toast(testReport(r)); return reset(); }
      if (!r || r.test !== true) { toast('Your send-reminders function is out of date. Paste in the latest index.ts and deploy.'); return reset(); }
      if (!r.devices) { toast('No devices with reminders on. Turn reminders off and on again, then retry.'); return reset(); }
      if (!r.scheduled) { // older function: sent straight away
        toast(r.sent ? 'Test sent now. Redeploy the latest index.ts to get the 15-second delay.' : 'The push service refused it. Check VAPID_PRIVATE_KEY matches the public key in config.js.');
        return reset();
      }
      toast(`Test on its way in ${r.delaySeconds} seconds. Lock your phone or switch apps now.`);
      let left = r.delaySeconds;
      testBtn.textContent = `Arriving in ${left}s…`;
      const tick = setInterval(() => {
        left -= 1;
        if (left > 0) { testBtn.textContent = `Arriving in ${left}s…`; return; }
        clearInterval(tick); reset();
      }, 1000);
    } catch (e) {
      clearInterval(tick);
      if (e instanceof TypeError && left <= 0) return reset(); // the app was in the background while waiting
      toast(e instanceof TypeError ? "Couldn't reach send-reminders. Paste in the latest index.ts, deploy it, keep Verify JWT off, then check its Logs."
        : e.status === 401 ? 'The function refused the test. Log out and back in, then retry. If it repeats, turn Verify JWT off for send-reminders.'
        : e.status === 404 ? 'No send-reminders function found. Deploy it first.'
        : e.status === 500 && e.message ? `Function setup problem: ${e.message}` : e.message);
      reset();
    }
  });
  let t;
  times.addEventListener('change', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      try { await Push.save(read()); toast('Reminder times saved.'); }
      catch (e) { toast(e instanceof TypeError ? "Couldn't reach the server. Try again when you're online." : e.message); }
    }, 400);
  });
}

/* Turn the test result into one plain sentence that says what to fix. */
function testReport(r) {
  const res = r.results || [];
  if (!res.length) return Push.native() ? "This iPhone isn't signed up for reminders. Turn Routine reminders off and on again, and tap Allow." : 'No devices with reminders on. Turn reminders off and on again, then retry.';
  const ios = res.filter((x) => x.platform === 'ios'), bad = res.filter((x) => !x.ok);
  if (Push.native() && !ios.length) return "This iPhone isn't signed up yet (only a browser is). Turn Routine reminders off and on again here, and tap Allow.";
  if (!bad.length) return `Sent to ${res.length} device${res.length > 1 ? 's' : ''}. If nothing arrived, check iPhone Settings → Notifications → Nara, and that Focus is off.`;
  const why = bad.map((b) => b.reason || '').join(' ');
  if (/BadEnvironmentKeyInToken/.test(why)) return "Apple's push key is limited to the wrong environment. Create a new APNs key set to Sandbox & Production, then update APNS_KEY_ID and APNS_PRIVATE_KEY in Supabase.";
  if (/InvalidProviderToken|ExpiredProviderToken|MissingProviderToken|403/.test(why)) return 'Apple rejected the push key. In Supabase, check APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY (the whole .p8, including the BEGIN and END lines).';
  if (/DeviceTokenNotForTopic|TopicDisallowed|BadTopic/.test(why)) return 'Apple says the app ID is wrong. Set APNS_BUNDLE_ID to com.aarishsharma.nara in Supabase.';
  if (/BadDeviceToken|Unregistered|410/.test(why)) return 'Apple no longer accepts this device. Turn Routine reminders off and on again, then retry.';
  if (/importKey|pkcs8|DataError|atob|base64/i.test(why)) return 'The APNS_PRIVATE_KEY secret is not a valid .p8 key. Paste the whole file contents again.';
  if (/VAPID/.test(why)) return `Website push problem: ${why}`;
  return `Sent ${r.sent}, failed ${r.failed}: ${why.slice(0, 140)}`;
}

async function logout() {
  if (SB.on && SB.session()) {
    try { if (Sync.meta().dirty) await Sync.push(); } catch {}
    try { await Push.disable(); } catch {}
    await SB.signOut();
  }
  LS.del('session'); calMonth = null; go('#/', true);
}

/* ==========================================================================
   Cross-device sync: everything a person builds in Nara (profile name and goals, quiz, results,
   check-ins, streaks, product list, analyses, chat, settings) is saved to their own row in the
   Supabase table `user_data` (Row Level Security: only they can read or write it), so logging in
   on another device brings it back. Skin conditions and photos never leave the device.
   ========================================================================== */
const SYNC_LOCAL_ONLY = new Set(['conditions', 'q10', 'plus', 'plusStatus', 'plusCelebrated', 'pushSyncedOn', 'syncMeta']);
const Sync = {
  _timer: null, _pulling: null, _pushing: null, _lastPull: 0, _started: null,
  on() { return SB.on && !!SB.session() && !!uid() && !!me(); },
  meta() { return LS.get(`u:${uid()}:syncMeta`, { dirty: 0, remoteAt: null }); },
  setMeta(m) { LS.set(`u:${uid()}:syncMeta`, m); },
  keys() {
    const prefix = `nara:u:${uid()}:`; const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix) && !SYNC_LOCAL_ONLY.has(k.slice(prefix.length))) out.push(k.slice(prefix.length));
    }
    return out;
  },
  snapshot() {
    const data = {};
    for (const k of this.keys()) data[k] = U.get(k);
    const p = me();
    data._profile = { firstName: p?.firstName || null, goals: p?.goals || [] };
    return data;
  },
  touch(key) {
    if (SYNC_LOCAL_ONLY.has(key) || !this.on()) return;
    const m = this.meta(); m.dirty = Date.now(); this.setMeta(m);
    clearTimeout(this._timer); this._timer = setTimeout(() => this.push(), 1500);
  },
  async push() {
    clearTimeout(this._timer);
    if (!this.on()) return;
    if (this._pushing) { await this._pushing; if (!this.meta().dirty) return; }
    const started = Date.now();
    this._pushing = (async () => {
      try {
        const rows = await SB.req('/rest/v1/user_data', {
          token: await SB.token(), query: '?on_conflict=user_id',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: { user_id: SB.session().user.id, data: this.snapshot() },
        });
        const m = this.meta();
        if (m.dirty <= started) m.dirty = 0;
        if (rows && rows[0]) m.remoteAt = rows[0].updated_at;
        this.setMeta(m);
      } catch (e) { console.warn('Sync: save failed, will retry', e); }
      finally { this._pushing = null; }
    })();
    return this._pushing;
  },
  // Put a downloaded copy on this device. With merge (this device has unsaved changes, or has never
  // synced), this device's own values win, check-ins and streak freezes are combined.
  apply(data, merge) {
    let changed = false;
    const remote = data || {};
    for (const [k, v] of Object.entries(remote)) {
      if (k === '_profile') {
        const all = accounts(); const a = all[uid()];
        if (a && v) {
          const name = merge && a.firstName && a.firstName !== 'there' ? a.firstName : (v.firstName || a.firstName);
          const goals = merge && a.goals?.length ? a.goals : (v.goals || a.goals || []);
          if (name !== a.firstName || JSON.stringify(goals) !== JSON.stringify(a.goals)) { a.firstName = name; a.goals = goals; LS.set('accounts', all); changed = true; }
        }
        continue;
      }
      if (SYNC_LOCAL_ONLY.has(k)) continue;
      const cur = U.get(k);
      let next = v;
      if (merge && cur != null) {
        if (k === 'checks') { next = { ...v }; for (const [d, ids] of Object.entries(cur)) next[d] = [...new Set([...(v[d] || []), ...ids])]; }
        else if (k === 'dayLog') next = { ...(v || {}), ...cur };
        else if (k === 'frozen') next = [...new Set([...(v || []), ...cur])];
        else if (typeof cur === 'number' && typeof v === 'number') next = Math.max(cur, v);
        else next = cur;
      }
      if (JSON.stringify(next) !== JSON.stringify(cur)) { LS.set(`u:${uid()}:${k}`, next); changed = true; }
    }
    if (!merge) for (const k of this.keys()) if (!(k in remote)) { LS.del(`u:${uid()}:${k}`); changed = true; }
    if (merge) { const m = this.meta(); m.dirty = m.dirty || Date.now(); this.setMeta(m); }
    return changed;
  },
  async pull() {
    if (!this.on()) return false;
    if (this._pulling) return this._pulling;
    this._pulling = (async () => {
      try {
        if (this._pushing) await this._pushing;
        const rows = await SB.req('/rest/v1/user_data', { method: 'GET', token: await SB.token(), query: '?select=data,updated_at' });
        const row = rows && rows[0];
        const m = this.meta();
        if (!row) { if (this.keys().length) { m.dirty = m.dirty || Date.now(); this.setMeta(m); await this.push(); } return false; }
        if (m.remoteAt && new Date(row.updated_at) <= new Date(m.remoteAt)) { if (m.dirty) await this.push(); return false; }
        const changed = this.apply(row.data, !!m.dirty || (!m.remoteAt && this.keys().length > 0));
        const m2 = this.meta(); m2.remoteAt = row.updated_at; this.setMeta(m2);
        if (m2.dirty) await this.push();
        return changed;
      } catch (e) { console.warn('Sync: download failed', e); return false; }
      finally { this._pulling = null; this._lastPull = Date.now(); }
    })();
    return this._pulling;
  },
};
window.NaraSync = Sync;

/* ==========================================================================
   Router
   ========================================================================== */
const PUBLIC = new Set(['/', '/signup', '/login', '/privacy', '/intro', '/start', '/quiz', '/results']);
const isPublic = (path) => PUBLIC.has(path) || /^\/quiz\/\d+$/.test(path);
const isLoggedIn = () => !!(uid() && me() && (!SB.on || SB.session()));
let routeToken = 0;

function route() {
  cleanupFns.forEach((fn) => { try { fn(); } catch {} }); cleanupFns = [];
  objectUrls.forEach((u) => URL.revokeObjectURL(u)); objectUrls = [];
  const token = ++routeToken;
  if (SB.on && /(^#|&)(access_token|error_description|error)=/.test(location.hash)) return handleAuthRedirect();
  const path = (location.hash.replace(/^#/, '').split('?')[0] || '/').replace(/\/+$/, '') || '/';
  if (uid() && !isLoggedIn()) LS.del('session');
  const logged = isLoggedIn();
  migrateQuiz();
  if (logged && SB.on && Sync._started !== uid()) {
    Sync._started = uid();
    Sync.pull().then((changed) => { if (changed && token === routeToken) route(); });
  }
  applyTheme();

  if (!logged && !isPublic(path)) return go('#/', true);
  if (logged && (path === '/' || path === '/signup' || path === '/login')) {
    return go(U.get('introSeen') ? '#/home' : '#/intro', true);
  }

  let m;
  if (path === '/') return viewSplash();
  if (path === '/signup') return viewSignup();
  if (path === '/login') return viewLogin();
  if (path === '/privacy') return viewPrivacy();
  if (path === '/intro') return viewIntro();
  if (path === '/start') return viewChoice();
  if ((m = path.match(/^\/quiz\/(\d+)$/))) return viewQuiz(Number(m[1]));
  if (path === '/quiz') return go(`#/quiz/${firstUnanswered()}`, true);
  if (path === '/results') return viewResults();
  if (path === '/results/view') return viewResults({ review: true });
  if (path === '/nudge') return viewNudge();
  if (path === '/home') return viewHome(token);
  if (path === '/routine') return viewRoutine();
  if (path === '/routine/new') return viewRoutineForm();
  if ((m = path.match(/^\/routine\/edit\/([\w-]+)$/))) return viewRoutineForm(m[1]);
  if (path === '/learn') return viewLearn('research');
  if ((m = path.match(/^\/learn\/([a-z]+)$/))) return viewLearn(m[1]);
  if (path === '/progress') return viewProgress(token);
  if ((m = path.match(/^\/compare\/(\d{4}-\d{2}-\d{2})$/))) return viewCompare(m[1], token);
  if (path === '/profile') return viewProfile();
  if (path === '/ask') return viewAsk();
  if (path === '/plus') return viewPlus();
  if (path === '/plus/welcome') return viewPlus('welcome');
  if ((m = path.match(/^\/add-product\/(am|pm)$/))) return viewAddProduct(m[1]);
  if ((m = path.match(/^\/edit-product\/([\w-]+)$/))) return viewAddProduct(null, m[1]);
  if (path === '/scan') return viewScan(token);
  if ((m = path.match(/^\/scan\/(\d+)$/))) return viewScan(token, m[1]);
  if (path === '/analysis') return viewAnalysis(token);
  if (path === '/analysis/last') return viewAnalysis(token, { last: true });
  if (path === '/analysis/past') return viewAnalysis(token, { past: 'all' });
  if (path.startsWith('/analysis/past/')) return viewAnalysis(token, { past: path.split('/')[3] });
  if (path === '/settings') return viewSettings();
  if (path === '/reset' && SB.on) return viewReset();
  return go(logged ? '#/home' : '#/', true);
}

window.addEventListener('hashchange', route);
window.addEventListener('DOMContentLoaded', () => { if (isLoggedIn()) Plus.refresh({ force: true }); });
// iPhone app: learn whether notifications are allowed before Settings or Routine draws the reminder switch.
window.addEventListener('DOMContentLoaded', () => { if (Push.native()) Push.checkPerm(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && isLoggedIn() && Sync.meta().dirty) Sync.push();
  if (document.visibilityState !== 'visible' || !isLoggedIn()) return;
  if (SB.on && Date.now() - Sync._lastPull > 60e3) {
    Sync.pull().then((changed) => {
      const path = location.hash.replace(/^#/, '').split('?')[0];
      if (changed && /^\/(home|routine|progress|profile|learn)?$/.test(path) && !document.activeElement?.matches?.('input, textarea')) route();
    });
  }
  const card = Plus._awaitingCard; Plus._awaitingCard = false;
  Plus.refresh({ force: card }).then((on) => { if (card && on && location.hash.startsWith('#/plus')) go('#/plus/welcome'); });
});
window.addEventListener('DOMContentLoaded', route);
// New day: today's checklist starts empty. Re-render whenever the date has changed since the screen was
// drawn: on returning to the app (iPhone 'resume' too), on focus, and once a minute while it stays open.
let lastDay = todayKey();
function checkNewDay() {
  if (todayKey() === lastDay) return false;
  lastDay = todayKey();
  if (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox') return true;
  route();
  return true;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkNewDay(); });
document.addEventListener('resume', checkNewDay);
window.addEventListener('focus', checkNewDay);
window.addEventListener('pageshow', checkNewDay);
setInterval(() => { if (document.visibilityState === 'visible') checkNewDay(); }, 60000);

/* ==========================================================================
   Service worker: auto-update on every launch and every return to foreground
   ========================================================================== */
let swReg = null;
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  const hadController = !!navigator.serviceWorker.controller;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`).then((reg) => {
      swReg = reg;
      reg.update().catch(() => {});
    }).catch((e) => console.warn('SW registration failed', e));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && swReg) swReg.update().catch(() => {});
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First install also fires controllerchange (clients.claim): nothing to refresh then.
    if (!hadController || reloading) return;
    // Guard against reload loops: at most one automatic reload per 10 seconds.
    const last = Number(sessionStorage.getItem('nara:swReloadAt') || 0);
    if (Date.now() - last < 10000) return;
    reloading = true;
    sessionStorage.setItem('nara:swReloadAt', String(Date.now()));
    location.reload();
  });
}

/* ---------- No zoom, portrait only ---------- */
// iOS Safari ignores user-scalable=no, so block its pinch gestures directly. Double-tap zoom is
// turned off by touch-action in styles.css.
// The iPhone app stays locked. The website lets people pinch to zoom (accessibility: low-vision
// users rely on it); double-tap zoom stays off there through touch-action: manipulation.
if (isNative()) {
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
} else {
  document.documentElement.classList.add('zoomable');
  document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
}
// Portrait only. Installed Android apps are locked by the manifest. iPhone can't be locked from the
// web, so on a sideways phone the page is counter-rotated (styles.css, html.rot) and looks exactly
// as it does upright.
try { screen.orientation?.lock?.('portrait').catch(() => {}); } catch { /* not supported */ }
const sideways = window.matchMedia('(orientation: landscape) and (max-height: 520px) and (hover: none) and (pointer: coarse)');
function keepPortrait() {
  const root = document.documentElement;
  // iPhone: window.orientation is 90 when turned counter-clockwise, -90 when clockwise.
  // Elsewhere screen.orientation.angle uses 90 for counter-clockwise and 270 for clockwise.
  const angle = typeof window.orientation === 'number' ? window.orientation : (screen.orientation?.angle ?? 0);
  const ccw = angle === 90 || angle === -270;
  const on = sideways.matches;
  root.classList.toggle('rot', on);
  root.classList.toggle('rot-l', on && ccw);
  root.classList.toggle('rot-r', on && !ccw);
}
keepPortrait();
sideways.addEventListener?.('change', keepPortrait);
window.addEventListener('resize', keepPortrait);
window.addEventListener('orientationchange', () => setTimeout(keepPortrait, 50));
screen.orientation?.addEventListener?.('change', keepPortrait);

/* ---------- Start-up animation ----------
   Plays every time the app is opened: on launch, and when coming back to it after it has been in
   the background. Logo fades in, the Himalayan range follows a moment later, then the mountains
   fade out, then the logo, and the app appears. Tap to skip. */
const Launch = {
  el: document.getElementById('launch'),
  timer: null,
  play() {
    const el = this.el;
    if (!el || location.hash.includes('access_token')) return;
    clearTimeout(this.timer);
    el.classList.remove('play', 'gone');
    el.classList.toggle('no-bar', !LAUNCH_LOADER);
    el.classList.toggle('quick', reduceMotion());
    el.hidden = false;
    void el.offsetWidth; // restart the animations from the first frame
    el.classList.add('play');
    this.timer = setTimeout(() => this.hide(), reduceMotion() ? 1300 : 3300);
  },
  hide() {
    clearTimeout(this.timer);
    this.el.classList.add('gone');
    this.timer = setTimeout(() => { this.el.hidden = true; this.el.classList.remove('play', 'gone'); }, 320);
  },
};
if (Launch.el) {
  Launch.el.addEventListener('click', () => Launch.hide());
  Launch.play(); // on a cold start, and again when coming back after a while (below)
}
// Away 90 seconds or more: a fresh start, as if the app had been closed and reopened (the start-up
// animation plays and the page reloads). Not after picking a photo or paying; typed text is kept.
(() => {
  const AWAY = 90e3;
  let hiddenAt = 0, pickingAt = 0;
  document.addEventListener('click', (e) => { if (e.target.closest?.('input[type=file], label[for], .ana-add, .capture')) pickingAt = Date.now(); }, true);
  const back = () => {
    if (!hiddenAt) return;
    const away = Date.now() - hiddenAt;
    hiddenAt = 0;
    if (away < AWAY || Date.now() - pickingAt < 15 * 60e3 || Plus._awaitingCard) return;
    Launch.play();
    // Typed text in progress (a question, a product name): soft reset that keeps it
    const typed = [...document.querySelectorAll('textarea, input')].some((el) => !/^(checkbox|radio|button|submit|file|hidden)$/i.test(el.type) && el.value.trim() && el.offsetParent);
    if (typed) {
      document.documentElement.classList.remove('kb');
      document.documentElement.style.setProperty('--kb', '0px');
      document.activeElement?.blur?.();
      return;
    }
    // Otherwise a full fresh start, like closing and reopening the app: clears any layout,
    // rotation or keyboard state. The animation covers the reload.
    sessionStorage.setItem('nara:freshStart', String(Date.now()));
    setTimeout(() => location.reload(), 60);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else back();
  });
  document.addEventListener('pause', () => { hiddenAt = Date.now(); });
  document.addEventListener('resume', back);
})();

/* While typing: hide the tab bar, shrink the app above the keyboard, and scroll the text box into view. */
(() => {
  const root = document.documentElement;
  const typing = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|file|range|color)$/i.test(el.type)) || el.isContentEditable);
  const setKb = (h) => root.style.setProperty('--kb', `${Math.max(0, Math.round(h || 0))}px`);
  const reveal = () => {
    const el = document.activeElement;
    if (!typing(el)) return;
    setTimeout(() => el.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' }), 80);
  };
  // iPhone app: the keyboard plugin reports the keyboard's height (Capacitor config: resize "none")
  const kbd = capPlugin('Keyboard');
  if (kbd) {
    kbd.setAccessoryBarVisible({ isVisible: false }).catch(() => {});
    kbd.addListener('keyboardWillShow', (info) => { root.classList.add('kb'); setKb(info?.keyboardHeight); reveal(); });
    kbd.addListener('keyboardWillHide', () => { root.classList.remove('kb'); setKb(0); });
  } else if (window.visualViewport) {
    // Browsers: the visual viewport shrinks when the on-screen keyboard opens
    const vv = window.visualViewport;
    const onVV = () => {
      const h = window.innerHeight - vv.height - vv.offsetTop;
      setKb(h > 80 ? h : 0);
      if (h > 80) reveal();
    };
    vv.addEventListener('resize', onVV);
  }
  let t;
  document.addEventListener('focusin', (e) => { if (typing(e.target)) { clearTimeout(t); root.classList.add('kb'); reveal(); } });
  document.addEventListener('focusout', () => { clearTimeout(t); t = setTimeout(() => { if (!typing(document.activeElement)) { root.classList.remove('kb'); if (!kbd) setKb(0); } }, 80); });
})();
