// Ekipa: konta (imię, nazwisko, zdjęcie), wspólne treningi (Supabase).
// Kalorie zostają tylko w telefonie.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { gymPicker, loadGyms, addKnownGyms, listPicker, setMyGyms } from './gyms.mjs';
import { openAdvisor } from './advisor.mjs';

const $ = i => document.getElementById(i);
const K = window.KIS;
const esc = K.esc, f1 = K.f1, fmt = K.fmt;
const serie = n => n === 1 ? 'seria' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'serie' : 'serii';
const norm = s => String(s || '').trim().toLowerCase();
const clean = s => String(s || '').trim().replace(/\s+/g, ' ');
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } };
const pubMap = () => { try { return JSON.parse(LS.get('kis-pub') || '{}') } catch { return {} } };
const setPub = (day, id) => { const m = pubMap(); if (id) m[day] = id; else delete m[day]; LS.set('kis-pub', JSON.stringify(m)) };

const configured = !!(SUPABASE_URL && SUPABASE_KEY);
let sb = null, user = null, me = null, myAvatar = '', profiles = new Map(), mode = 'login', loaded = false, gyms = [];
let view = { '#ekipa': 'ekipa', '#plan': 'plan', '#posilki': 'posilki', '#trening': 'trening' }[location.hash] || 'dzis';

function errText(e) {
  const m = String(e && (e.message || e.error_description || e) || '');
  if (/invalid login credentials/i.test(m)) return 'Zły e-mail lub hasło.';
  if (/already registered|already exists/i.test(m)) return 'Ten e-mail ma już konto. Zaloguj się.';
  if (/email not confirmed/i.test(m)) return 'Najpierw potwierdź e-mail (link w skrzynce), potem się zaloguj.';
  if (/password should be|at least 6/i.test(m)) return 'Hasło musi mieć co najmniej 6 znaków.';
  if (/email rate limit/i.test(m)) return 'Wysłano już za dużo maili w krótkim czasie. Spróbuj ponownie za godzinę.';
  if (/rate limit|security purposes|only request this after/i.test(m)) return 'Za dużo prób. Odczekaj minutę i spróbuj ponownie.';
  if (/token has expired|invalid.*(token|otp)|otp.*(expired|invalid)/i.test(m)) return 'Kod jest zły albo już wygasł. Sprawdź go albo wyślij nowy.';
  if (/same.*password|different from the old/i.test(m)) return 'Nowe hasło musi być inne niż stare.';
  if (/failed to fetch|network|load failed/i.test(m)) return 'Brak internetu albo serwer nie odpowiada. Spróbuj za chwilę.';
  return 'Coś poszło nie tak: ' + m;
}
const complete = p => !!(p && p.first_name && p.last_name && p.avatar_path);

// ---------- zdjęcia ----------
async function loadImg(file) {
  try { return await createImageBitmap(file) } catch {
    return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(file) });
  }
}
async function shrink(file, max = 1600, square = false) {
  const b = await loadImg(file), w = b.width, h = b.height;
  const c = document.createElement('canvas');
  if (square) {
    const s = Math.min(w, h), o = Math.min(max, s);
    c.width = c.height = o;
    c.getContext('2d').drawImage(b, (w - s) / 2, (h - s) / 2, s, s, 0, 0, o, o);
  } else {
    const k = Math.min(1, max / Math.max(w, h));
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
  }
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.84));
}
async function signed(paths) {
  const out = new Map(), list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return out;
  const { data } = await sb.storage.from('photos').createSignedUrls(list, 3600);
  (data || []).forEach(d => { if (d.signedUrl) { out.set(d.path, d.signedUrl); avUrls.set(d.path, d.signedUrl) } });
  return out;
}
const initials = p => (((p && p.first_name) || '?')[0] + ((p && p.last_name) || ' ')[0]).trim().toUpperCase();
const avUrls = new Map(); // wszystkie podpisane adresy zdjęć (do miniatur przy polubieniach)
const AV_COL = ['#3b6fb6', '#2f7d6d', '#8a4fb0', '#b5466b', '#a8622a', '#4f6b2f', '#5b5fc7', '#2c7a9e'];
const avCol = p => { const k = String((p && (p.id || p.name || p.first_name)) || '?'); let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV_COL[h % AV_COL.length] };
const IC = (n, c) => globalThis.IC(n, c);
const avatar = (p, url, cls = '') => url
  ? `<img class="ava ${cls}" src="${esc(url)}" alt="">`
  : `<span class="ava ${cls}" style="--av:${avCol(p)}">${esc(initials(p))}</span>`;
const emptyState = (title, text, href, label) => `<div class="es"><b>${title}</b><p>${text}</p>${href ? `<a class="es-go" href="${href}">${label}</a>` : ''}</div>`;

// ---------- ekran startowy (logowanie / rejestracja / profil) ----------
const gate = $('gate');
function showGate(html) { gate.innerHTML = `<div class="g-in"><img class="g-logo" src="logo.svg" alt=""><p class="g-brand">Gruszczyńscy</p>${html}</div>`; gate.hidden = false; document.body.classList.add('locked') }
function hideGate() { gate.hidden = true; gate.innerHTML = ''; document.body.classList.remove('locked') }

function photoPicker(cur) {
  return `<div class="pick"><label for="g-ph" class="pick-l">${cur ? `<img id="g-prev" src="${esc(cur)}" alt="">` : '<span id="g-prev" class="pick-0">Dodaj<br>zdjęcie</span>'}</label>
    <div><b>Zdjęcie profilowe</b><p class="note">Twarz dobrze widoczna. Ekipa zobaczy je przy Twoich treningach.</p><label for="g-ph" class="pick-b">Wybierz zdjęcie</label></div>
    <input id="g-ph" type="file" accept="image/*" hidden></div>`;
}
let pickedAvatar = null;
function bindPicker() {
  pickedAvatar = null;
  $('g-ph').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      pickedAvatar = await shrink(f, 512, true);
      const img = document.createElement('img'); img.id = 'g-prev'; img.alt = ''; img.src = URL.createObjectURL(pickedAvatar);
      $('g-prev').replaceWith(img);
      $('g-msg').textContent = '';
    } catch { $('g-msg').textContent = 'Nie udało się wczytać zdjęcia. Wybierz inne.' }
  });
}
const pending = () => { try { return JSON.parse(LS.get('kis-pending') || '{}') } catch { return {} } };

function renderLogin() {
  const su = mode === 'signup', pend = pending();
  showGate(`<form id="g-f" class="g-card" autocomplete="on">
    <div class="seg"><button type="button" data-m="login" class="${su ? '' : 'on'}">Logowanie</button><button type="button" data-m="signup" class="${su ? 'on' : ''}">Nowe konto</button></div>
    <h1>${su ? 'Dołącz do ekipy' : 'Zaloguj się'}</h1>
    ${su ? `${photoPicker('')}
      <label class="grow">Imię<input id="g-fn" required maxlength="40" autocomplete="given-name" value="${esc(pend.fn || '')}"></label>
      <label class="grow">Nazwisko<input id="g-ln" required maxlength="50" autocomplete="family-name" value="${esc(pend.ln || '')}"></label>` : ''}
    <label class="grow">E-mail<input id="g-e" type="email" required autocomplete="email" autocapitalize="off"></label>
    <label class="grow">Hasło<input id="g-p" type="password" required minlength="6" autocomplete="${su ? 'new-password' : 'current-password'}"></label>
    <div class="btns"><button class="pri" id="g-go">${su ? 'Załóż konto' : 'Zaloguj'}</button></div>
    ${su ? '<p class="g-terms">Zakładając konto, akceptujesz <a href="regulamin.html" target="_blank" rel="noopener">regulamin i politykę prywatności</a>.</p>' : '<button type="button" class="g-link" id="g-forgot">Nie pamiętasz hasła?</button>'}
    <p id="g-msg" class="note" role="status"></p></form>`);
  gate.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; renderLogin() });
  if (!su) $('g-forgot').onclick = () => renderReset($('g-e').value.trim());
  if (recoveryErr) { $('g-msg').textContent = recoveryErr; recoveryErr = '' }
  if (su) bindPicker();
  $('g-f').onsubmit = async e => {
    e.preventDefault();
    const email = $('g-e').value.trim(), password = $('g-p').value, go = $('g-go'), msg = $('g-msg');
    if (su && !pickedAvatar) { msg.textContent = 'Dodaj zdjęcie profilowe.'; return }
    go.disabled = true; msg.textContent = su ? 'Zakładam konto…' : 'Loguję…';
    try {
      if (su) {
        const fn = clean($('g-fn').value), ln = clean($('g-ln').value);
        LS.set('kis-pending', JSON.stringify({ fn, ln }));
        const avatarBlob = pickedAvatar;
        busy = true;
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { first_name: fn, last_name: ln } } });
        if (error) throw error;
        if (!data.session) { busy = false; mode = 'login'; renderLogin(); $('g-msg').textContent = 'Konto założone. Potwierdź e-mail linkiem ze skrzynki, potem zaloguj się. Zdjęcie dodasz po zalogowaniu.'; return }
        user = data.session.user;
        await saveProfile(fn, ln, avatarBlob);
        LS.set('kis-pending', null);
        busy = false;
        await afterAuth();
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) { busy = false; msg.textContent = errText(err); go.disabled = false }
  };
}

// ---------- reset hasła kodem z maila ----------
function renderReset(email = '', sent = false) {
  showGate(`<form id="g-f" class="g-card" autocomplete="on">
    <h1>Nowe hasło</h1>
    ${sent ? `<p class="note" style="flex:1 1 100%;margin:0">Wysłaliśmy maila na <b>${esc(email)}</b> (sprawdź też spam). Kliknij w nim <b>„Reset password”</b>: otworzy się Gruszczyńscy z polem na nowe hasło. Na iPhonie link otworzy się w Safari. Ustaw tam hasło, a potem zaloguj się nim w aplikacji.</p>
      <p class="note" style="flex:1 1 100%;margin:0">Jeśli w mailu jest kod z cyframi, wpisz go poniżej.</p>
      <label class="grow">Kod z maila<input id="g-code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required placeholder="np. 123456" class="g-code"></label>
      <label class="grow">Nowe hasło<input id="g-p" type="password" required minlength="6" autocomplete="new-password"></label>
      <label class="grow">Powtórz nowe hasło<input id="g-p2" type="password" required minlength="6" autocomplete="new-password"></label>
      <div class="btns"><button class="pri" id="g-go">Ustaw nowe hasło</button></div>
      <button type="button" class="g-link" id="g-again">Nie doszedł? Wyślij kod jeszcze raz</button>`
    : `<p class="note" style="flex:1 1 100%;margin:0">Wpisz e-mail konta. Wyślemy na niego kod, którym ustawisz nowe hasło.</p>
      <label class="grow">E-mail<input id="g-e" type="email" required autocomplete="email" autocapitalize="off" value="${esc(email)}"></label>
      <div class="btns"><button class="pri" id="g-go">Wyślij kod</button></div>`}
    <button type="button" class="g-link" id="g-back">← Wróć do logowania</button>
    <p id="g-msg" class="note" role="status"></p></form>`);
  $('g-back').onclick = () => { mode = 'login'; renderLogin(); if (email) $('g-e').value = email };
  const send = async addr => {
    const { error } = await sb.auth.resetPasswordForEmail(addr, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  };
  if (!sent) {
    $('g-f').onsubmit = async e => {
      e.preventDefault();
      const addr = $('g-e').value.trim(), go = $('g-go'), msg = $('g-msg');
      go.disabled = true; msg.textContent = 'Wysyłam kod…';
      try { await send(addr); renderReset(addr, true) } catch (err) { msg.textContent = errText(err); go.disabled = false }
    };
    return;
  }
  $('g-again').onclick = async () => {
    const msg = $('g-msg'); msg.textContent = 'Wysyłam…';
    try { await send(email); msg.textContent = 'Wysłano nowy kod. Użyj najnowszego.' } catch (err) { msg.textContent = errText(err) }
  };
  let verified = null;
  $('g-f').onsubmit = async e => {
    e.preventDefault();
    const token = $('g-code').value.replace(/\D/g, ''), p1 = $('g-p').value, p2 = $('g-p2').value, go = $('g-go'), msg = $('g-msg');
    if (token.length < 6) { msg.textContent = 'Wpisz cały kod z maila (same cyfry).'; return }
    if (p1.length < 6) { msg.textContent = 'Hasło musi mieć co najmniej 6 znaków.'; return }
    if (p1 !== p2) { msg.textContent = 'Hasła się różnią. Wpisz to samo dwa razy.'; return }
    go.disabled = true; msg.textContent = 'Sprawdzam kod…'; busy = true;
    try {
      if (!verified) {
        const v = await sb.auth.verifyOtp({ email, token, type: 'recovery' });
        if (v.error) throw v.error;
        verified = v.data; $('g-code').readOnly = true;
      }
      const v = { data: verified };
      msg.textContent = 'Zapisuję nowe hasło…';
      const u = await sb.auth.updateUser({ password: p1 });
      if (u.error) throw u.error;
      user = v.data.user || (v.data.session && v.data.session.user);
      busy = false;
      await afterAuth();
      toastMsg('Hasło zmienione. Jesteś zalogowany.');
    } catch (err) {
      busy = false; msg.textContent = errText(err) + (verified ? ' Kod jest już przyjęty, wpisz tylko inne hasło.' : ''); go.disabled = false;
    }
  };
}
function toastMsg(t) { const el = document.createElement('div'); el.className = 'g-toast'; el.textContent = t; el.setAttribute('role', 'status'); document.body.appendChild(el); setTimeout(() => el.remove(), 3500) }

function renderProfileForm(forced) {
  const pend = pending(), md = (user && user.user_metadata) || {};
  const fn = (me && me.first_name) || pend.fn || md.first_name || '';
  const ln = (me && me.last_name) || pend.ln || md.last_name || '';
  showGate(`<form id="g-f" class="g-card">
    <h1>${forced ? 'Uzupełnij profil' : 'Twój profil'}</h1>
    ${forced ? '<p class="note" style="flex:1 1 100%">Żeby korzystać z aplikacji, podaj imię, nazwisko i dodaj zdjęcie.</p>' : ''}
    ${photoPicker(myAvatar)}
    <label class="grow">Imię<input id="g-fn" required maxlength="40" autocomplete="given-name" value="${esc(fn)}"></label>
    <label class="grow">Nazwisko<input id="g-ln" required maxlength="50" autocomplete="family-name" value="${esc(ln)}"></label>
    <label>Waga (kg)<input id="g-w" type="text" inputmode="decimal" autocomplete="off" step="0.1" min="30" max="300" placeholder="np. 82,5" value="${me && me.weight_kg != null ? esc(+me.weight_kg) : ''}"></label>
    <label>Wzrost (cm)<input id="g-h" type="number" inputmode="numeric" step="1" min="100" max="250" placeholder="np. 183" value="${me && me.height_cm != null ? esc(+me.height_cm) : ''}"></label>
    <p class="note" style="flex:1 1 100%;margin:0">Waga i wzrost są widoczne dla ekipy w Twoim profilu. Możesz je zostawić puste.</p>
    <div class="btns">${forced ? '<button type="button" id="g-out">Wyloguj</button>' : '<button type="button" id="g-x">Anuluj</button>'}<button class="pri" id="g-go">Zapisz</button></div>
    <p id="g-msg" class="note" role="status"></p></form>`);
  bindPicker();
  if (forced) $('g-out').onclick = () => sb.auth.signOut(); else $('g-x').onclick = () => { hideGate(); openProfile(user.id) };
  $('g-f').onsubmit = async e => {
    e.preventDefault();
    const msg = $('g-msg'), go = $('g-go');
    if (!pickedAvatar && !(me && me.avatar_path)) { msg.textContent = 'Dodaj zdjęcie profilowe.'; return }
    const w = $('g-w').value.trim() ? Math.round(parseFloat($('g-w').value.replace(',', '.')) * 10) / 10 : null;
    const h = $('g-h').value.trim() ? Math.round(+$('g-h').value) : null;
    if (w != null && !(w >= 30 && w <= 300)) { msg.textContent = 'Waga: wpisz liczbę od 30 do 300 kg.'; return }
    if (h != null && !(h >= 100 && h <= 250)) { msg.textContent = 'Wzrost: wpisz liczbę od 100 do 250 cm.'; return }
    go.disabled = true; msg.textContent = 'Zapisuję…';
    try {
      await saveProfile(clean($('g-fn').value), clean($('g-ln').value), pickedAvatar, { w, h });
      LS.set('kis-pending', null);
      await afterAuth();
      if (!forced) openProfile(user.id);
    } catch (err) { msg.textContent = errText(err); go.disabled = false }
  };
}

async function saveProfile(fn, ln, blob, body) {
  if (!fn || !ln) throw new Error('Podaj imię i nazwisko.');
  let path = me && me.avatar_path, old = null;
  if (blob) {
    const np = `${user.id}/avatar-${Date.now()}.jpg`;
    const up = await sb.storage.from('photos').upload(np, blob, { contentType: 'image/jpeg' });
    if (up.error) throw up.error;
    old = path; path = np;
  }
  const row = { id: user.id, name: `${fn} ${ln}`.slice(0, 90), first_name: fn, last_name: ln, avatar_path: path };
  const ow = me && me.weight_kg != null ? +me.weight_kg : null, oh = me && me.height_cm != null ? +me.height_cm : null;
  if (body && (body.w !== ow || body.h !== oh)) Object.assign(row, { weight_kg: body.w, height_cm: body.h, body_updated_at: new Date().toISOString() });
  const { error } = await sb.from('profiles').upsert(row);
  if (error) throw /weight_kg|height_cm|body_updated_at/.test(error.message || '') ? new Error('Baza nie ma jeszcze pól na wagę i wzrost. Wklej w Supabase brakujący SQL (instrukcja w czacie).') : error;
  if (old && old !== path) sb.storage.from('photos').remove([old]);
  me = { ...(me || {}), ...row }; LS.set('kis-me', JSON.stringify(row)); myAvatar = '';
}

// Po zalogowaniu: sprawdź profil. Bez internetu wpuść, jeśli profil był już kompletny.
// ---------- posty z jedzeniem (workouts.type = 'meal') ----------
let mealsOn = false, feedTab = 'workout';
const tw = q => (mealsOn ? q.eq('type', 'workout') : q);
const pubMealKey = () => K.day() + '|' + (team || '');
const mealMap = () => { try { return JSON.parse(LS.get('kis-pubm') || '{}') } catch { return {} } };

// ---------- ekipy: każda grupa znajomych osobno ----------
let teams = [], team = null, teamsOn = false, teamIds = new Set();
const curTeam = () => teams.find(t => t.id === team) || null;

// ---------- opłaty ekip ----------
let billOn = false, payInfo = '', adminOn = false, admReq = [];
const PRICES = [[5, 29], [10, 49], [Infinity, 79]];
const priceFor = n => PRICES.find(([m]) => n <= m)[1];
const teamActive = t => !billOn || !t || t.free_forever || !t.paid_until || Date.parse(t.paid_until) > Date.now();
const daysLeft = t => Math.ceil((Date.parse(t.paid_until) - Date.now()) / 864e5);
const dmy = iso => { const d = new Date(iso); return `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}` };
const payTxt = () => payInfo ? esc(payInfo) : 'Napisz do twórcy aplikacji, żeby przedłużyć dostęp.';

const TRIAL_DAYS = 30;
const tierName = n => n <= 5 ? 'do 5 osób' : n <= 10 ? 'do 10 osób' : 'powyżej 10 osób';
const SIZES = [[5, 29, 'Do 5 osób'], [10, 49, 'Do 10 osób'], [0, 79, 'Bez limitu']];
const PERIODS = [[1, '1 miesiąc', ''], [3, '3 miesiące', '−10%'], [12, '12 miesięcy', '2 mies. gratis']];
const sizePrice = s => SIZES.find(x => x[0] === s)[1];
const planPrice = (s, m) => Math.floor(sizePrice(s) * (m === 1 ? 10 : m === 3 ? 27 : 100) / 10);
const autoSize = n => n <= 5 ? 5 : n <= 10 ? 10 : 0;
const teamPrice = (t, n) => t && t.plan_size != null ? sizePrice(t.plan_size) : priceFor(n);
const sizeName = s => s ? `do ${s} osób` : 'bez limitu';
const monthsName = m => m === 1 ? '1 miesiąc' : m === 3 ? '3 miesiące' : '12 miesięcy';
let planSel = null, planPending = null, planTeam = null;
function planCard(t) {
  if (!billOn || !t || t.owner !== user.id) return '';
  if (t.free_forever) return `<div class="plan is-free"><div class="plan-h"><b>Plan ekipy</b><span class="plan-pill">Za darmo</span></div><p class="plan-s">Ta ekipa ma darmowy dostęp bez limitu.</p></div>`;
  return `<div id="plan-box">${planInner(t)}</div>`;
}
function planInner(t) {
  const n = teamIds.size || 1, act = teamActive(t), d = daysLeft(t);
  const trial = Date.parse(t.paid_until) - Date.parse(t.created_at || 0) <= TRIAL_DAYS * 864e5 + 36e5;
  const [k, pill] = !act ? ['off', 'Wygasł'] : trial ? ['trial', 'Okres próbny'] : d <= 5 ? ['soon', 'Kończy się'] : ['on', 'Opłacony'];
  const status = !act ? `Dostęp wygasł ${dmy(t.paid_until)}.` : `${trial ? 'Za darmo' : 'Opłacone'} do ${dmy(t.paid_until)} · zostało ${d} ${d === 1 ? 'dzień' : 'dni'}.`;
  if (planTeam !== t.id) { planTeam = t.id; planSel = { size: t.plan_size != null && (t.plan_size === 0 || t.plan_size >= n) ? t.plan_size : autoSize(n), months: 1 }; }
  const head = `<div class="plan-h"><b>Plan ekipy</b><span class="plan-pill">${pill}</span></div>
    <p class="plan-s">${status}${t.plan_size != null ? ` Pakiet: ${sizeName(t.plan_size)} (${n}${t.plan_size ? '/' + t.plan_size : ''} ${osoby(n)}).` : ` W ekipie: ${n} ${osoby(n)}.`}</p>`;
  if (planPending) {
    const q = planPending;
    return `<div class="plan is-${k}">${head}
      <div class="plan-wait"><b>Zgłoszenie wysłane</b>
        <p>${SIZES.find(x => x[0] === q.size)[2]} · ${monthsName(q.months)} · <b>${q.price} zł</b></p>
        <p class="plan-wait-pay">${payInfo ? esc(payInfo) : 'Twórca aplikacji poda Ci, jak zapłacić.'}</p>
        <p class="plan-n">Dostęp przedłużymy po otrzymaniu wpłaty (zwykle w ciągu doby). W tytule wpisz nazwę ekipy: „${esc(t.name)}”.</p>
        <button type="button" class="plan-cancel" data-plcancel="${esc(q.id)}">Anuluj zgłoszenie</button></div>
      <a class="plan-reg" href="regulamin.html" target="_blank" rel="noopener">Regulamin i cennik</a></div>`;
  }
  const s = planSel.size, m = planSel.months, total = planPrice(s, m), per = Math.round(total / m);
  const until = new Date(Math.max(Date.parse(t.paid_until) || 0, Date.now())); until.setMonth(until.getMonth() + m);
  const sizes = SIZES.map(([v, p, l]) => { const dis = v > 0 && n > v;
    return `<button type="button" class="pl-opt${v === s ? ' on' : ''}" data-psize="${v}"${dis ? ' disabled' : ''} aria-pressed="${v === s}"><b>${l}</b><span>${p} zł/mies.</span>${dis ? '<em>za mało miejsc</em>' : ''}</button>` }).join('');
  const periods = PERIODS.map(([v, l, tag]) => `<button type="button" class="pl-opt${v === m ? ' on' : ''}" data-pmon="${v}" aria-pressed="${v === m}"><b>${l}</b><span>${planPrice(s, v)} zł</span>${tag ? `<em class="save">${tag}</em>` : ''}</button>`).join('');
  return `<div class="plan is-${k}">${head}
    <p class="plan-lbl">Pakiet</p><div class="pl-grid">${sizes}</div>
    <p class="plan-lbl">Okres</p><div class="pl-grid">${periods}</div>
    <div class="plan-sum"><div><small>Do zapłaty</small><b>${total} zł</b><span>${m > 1 ? `${per} zł/mies. · ` : ''}dostęp do ${dmy(until.toISOString())}</span></div>
      <button type="button" class="plan-go" id="plan-go">Wybieram ten plan</button></div>
    <p class="plan-n">Płaci jedna osoba za całą ekipę. Bez automatycznego odnawiania: jeśli nie zapłacisz, posty ekipy się wstrzymają, a dane zostaną.${s ? ` Pakiet ${sizeName(s)} oznacza, że do ekipy nie dołączy więcej osób.` : ''}</p>
    <p id="plan-msg" class="note" role="status"></p>
    <a class="plan-reg" href="regulamin.html" target="_blank" rel="noopener">Regulamin i cennik</a></div>`;
}
async function bindPlan(t) {
  const box = $('plan-box'); if (!box) return;
  const draw = () => { box.innerHTML = planInner(t); wire() };
  const wire = () => {
    box.querySelectorAll('[data-psize]').forEach(b => b.onclick = () => { planSel.size = +b.dataset.psize; draw() });
    box.querySelectorAll('[data-pmon]').forEach(b => b.onclick = () => { planSel.months = +b.dataset.pmon; draw() });
    const go = $('plan-go');
    if (go) go.onclick = async () => {
      go.disabled = true; $('plan-msg').textContent = 'Wysyłam zgłoszenie…';
      const r = await sb.rpc('request_plan', { tid: t.id, size: planSel.size, months: planSel.months });
      if (r.error) { $('plan-msg').textContent = teamErr(r.error); go.disabled = false; return }
      planPending = r.data; draw();
    };
    const c = box.querySelector('[data-plcancel]');
    if (c) c.onclick = async () => { const r = await sb.rpc('cancel_plan_request', { rid: c.dataset.plcancel }); if (!r.error) { planPending = null; draw() } };
  };
  planPending = null; wire();
  const r = await sb.from('plan_requests').select('id,size,months,price,status').eq('team_id', t.id).eq('status', 'pending').order('created_at', { ascending: false }).limit(1);
  if (!r.error && r.data && r.data[0] && $('plan-box') === box) { planPending = r.data[0]; draw() }
}
function chipBadge(t) {
  if (!billOn || !t || t.owner !== user.id || t.free_forever) return '';
  if (!teamActive(t)) return '<em class="tc-b off">Dostęp wygasł</em>';
  const d = daysLeft(t), trial = Date.parse(t.paid_until) - Date.parse(t.created_at || 0) <= TRIAL_DAYS * 864e5 + 36e5;
  return `<em class="tc-b${d <= 5 ? ' soon' : ''}">${trial ? 'Okres próbny' : 'Opłacone'} · ${d} ${d === 1 ? 'dzień' : 'dni'}</em>`;
}
const NEW_TEAM_NOTE = '<p class="plan-new">30 dni za darmo, potem od 29 zł miesięcznie za całą ekipę (29 zł do 5 osób, 49 zł do 10, 79 zł powyżej). Płaci jedna osoba.</p>';
function billStatus(t, n) {
  if (!billOn || !t) return '';
  if (t.free_forever) return 'Dostęp za darmo';
  if (!teamActive(t)) return 'Dostęp wygasł';
  if (t.owner !== user.id) return '';
  return `Dostęp do ${dmy(t.paid_until)} · ${teamPrice(t, n)} zł/mies.`;
}
function billCard(t) {
  if (!billOn || !t || t.free_forever) return '';
  const n = teamIds.size || 1, price = teamPrice(t, n), own = t.owner === user.id;
  const sw = teams.length > 1 ? '<button type="button" class="bill-sw" data-billsw="1">Przełącz na inną ekipę</button>' : '';
  if (!teamActive(t)) return own
    ? `<div class="bill bill-x" role="alert"><b>Dostęp ekipy „${esc(t.name)}” wygasł</b>
      <p>Ekipa (${n} ${osoby(n)}) kosztuje <b>${price} zł miesięcznie</b> za wszystkich. Twoje posiłki, serie i postępy działają dalej. Zablokowane są tylko posty, plany i zdjęcia ekipy.</p>
      <p class="bill-pay">${payTxt()}</p><p class="bill-reg"><a href="regulamin.html" target="_blank" rel="noopener">Regulamin i cennik</a></p>${sw}</div>`
    : `<div class="bill bill-x" role="alert"><b>Funkcje ekipy „${esc(t.name)}” są wstrzymane</b>
      <p>Posty, plany i zdjęcia ekipy wrócą, gdy założyciel ekipy przedłuży dostęp. Twoje posiłki, serie i postępy działają normalnie.</p>${sw}</div>`;
  const d = daysLeft(t);
  if (!own || d > 5) return '';
  return `<div class="bill"><b>Dostęp ekipy kończy się ${d <= 1 ? 'jutro' : `za ${d} dni`} (${dmy(t.paid_until)})</b>
    <p>Potem ${price} zł miesięcznie za całą ekipę (${n} ${osoby(n)}). ${payTxt()}</p></div>`;
}
function renderBill() {
  const t = curTeam(), h = teamsOn ? billCard(t) : '';
  for (const id of ['team-bill', 'pl-bill']) { const el = $(id); if (el) el.innerHTML = h }
}
const billBlocked = () => teamsOn && team && !teamActive(curTeam());
document.addEventListener('click', e => { if (e.target.closest('[data-billsw]')) openTeamSheet() });
async function loadBillExtras() {
  if (!billOn) return;
  const [s, a] = await Promise.all([sb.from('app_settings').select('v').eq('k', 'pay_info').maybeSingle(), sb.rpc('is_admin')]);
  if (!s.error && s.data) payInfo = s.data.v || '';
  adminOn = !a.error && a.data === true;
  if (adminOn) { const q = await sb.rpc('admin_requests'); admReq = q.error ? [] : q.data || [] }
  renderBill(); renderAdminEntry();
}
let admRows = [], admFilter = 'all';
const TRIAL_MS = 30 * 864e5 + 36e5;
function admState(x) {
  if (x.free_forever) return ['free', 'Darmowa'];
  const left = Date.parse(x.paid_until) - Date.now();
  if (left <= 0) return ['off', 'Wygasła'];
  if (Date.parse(x.paid_until) - Date.parse(x.created_at) <= TRIAL_MS) return ['trial', 'Okres próbny'];
  if (left <= 5 * 864e5) return ['soon', 'Kończy się'];
  return ['on', 'Opłacona'];
}
function renderAdminEntry() { const b = $('adm-open'); if (!b) return; b.hidden = !adminOn; const s = b.querySelector('small'); if (s) s.textContent = admReq.length ? `${admReq.length} ${admReq.length === 1 ? 'zgłoszenie czeka' : 'zgłoszenia czekają'} na zatwierdzenie` : 'Ekipy, opłaty i instrukcja płatności'; b.classList.toggle('has-req', admReq.length > 0) }
function openAdmin() {
  let el = $('adm');
  if (!el) { el = document.createElement('div'); el.id = 'adm'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Panel admina'); document.body.appendChild(el) }
  el.hidden = false; document.body.classList.add('locked'); el.scrollTop = 0;
  el.innerHTML = `<div class="ts-in"><div class="ts-top"><h2>Panel admina</h2><button type="button" class="sh-x" id="adm-x" aria-label="Zamknij">${IC('x')}</button></div><div id="adm-body"><p class="note">Ładuję ekipy…</p></div></div>`;
  $('adm-x').onclick = () => { el.hidden = true; document.body.classList.remove('locked') };
  loadAdmin();
}
async function loadAdmin() {
  const [r, q] = await Promise.all([sb.rpc('admin_teams'), sb.rpc('admin_requests')]);
  if (r.error) { $('adm-body').innerHTML = `<p class="note">${esc(teamErr(r.error))}</p>`; return }
  admRows = r.data || []; admReq = q.error ? [] : q.data || []; drawAdmin(); renderAdminEntry();
}
function drawAdmin() {
  const body = $('adm-body'); if (!body) return;
  const rows = admRows.map(x => ({ ...x, st: admState(x) }));
  const due = rows.filter(x => x.st[0] === 'off' || x.st[0] === 'soon' || (x.st[0] === 'trial' && Date.parse(x.paid_until) - Date.now() <= 5 * 864e5));
  const paying = rows.filter(x => x.st[0] === 'on' || x.st[0] === 'soon');
  const mrr = paying.reduce((s, x) => s + teamPrice(x, x.members), 0);
  const list = admFilter === 'due' ? due : admFilter === 'free' ? rows.filter(x => x.st[0] === 'free') : rows;
  const card = x => {
    const [k, label] = x.st, left = Math.ceil((Date.parse(x.paid_until) - Date.now()) / 864e5);
    const pct = k === 'free' ? 100 : Math.max(0, Math.min(100, Math.round(left / 30 * 100)));
    const when = k === 'free' ? 'bez limitu' : left > 0 ? `do ${dmy(x.paid_until)} · ${left} ${left === 1 ? 'dzień' : 'dni'}` : `wygasła ${dmy(x.paid_until)}`;
    const ini = x.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
    return `<article class="adm-card is-${k}">
      <div class="adm-r1"><span class="adm-av">${esc(ini)}</span><div class="adm-tt"><b>${esc(x.name)}</b><small>${IC('users')} ${x.members} ${osoby(x.members)}${x.owner_name ? ' · ' + esc(x.owner_name) : ''}</small></div><span class="adm-pill">${label}</span></div>
      <div class="adm-meter" aria-hidden="true"><i style="width:${pct}%"></i></div>
      <div class="adm-r2"><span>${IC('calendar')} ${when}</span><span class="adm-price">${k === 'free' ? '0 zł' : teamPrice(x, x.members) + ' zł/mies.'}</span></div>
      <div class="adm-acts">${k === 'free' ? '' : `<button type="button" class="adm-go" data-adx="${esc(x.id)}" data-d="30">${IC('plus')} Przedłuż o miesiąc</button>`}
        <button type="button" class="adm-more-b" data-admore="${esc(x.id)}" aria-expanded="false" aria-label="Więcej opcji dla ${esc(x.name)}">${IC('ellipsis')}</button></div>
      <div class="adm-more" id="am-${esc(x.id)}" hidden>
        ${k === 'free' ? '' : `<button type="button" data-adx="${esc(x.id)}" data-d="14">+14 dni</button><button type="button" data-adx="${esc(x.id)}" data-d="90">+3 miesiące</button><button type="button" data-adx="${esc(x.id)}" data-d="365">+12 miesięcy</button><button type="button" data-adx="${esc(x.id)}" data-d="-7">Korekta −7 dni</button>`}
        <button type="button" data-adf="${esc(x.id)}" data-on="${x.free_forever ? 0 : 1}">${x.free_forever ? 'Wyłącz darmowy dostęp' : 'Ustaw za darmo'}</button></div>
    </article>`;
  };
  const reqs = admReq.length ? `<section class="adm-req"><h3>${IC('clock')} Zgłoszenia do zatwierdzenia <span>${admReq.length}</span></h3>
    ${admReq.map(q => `<article class="adm-q"><div class="adm-q-h"><b>${esc(q.team_name)}</b><span>${dmy(q.created_at)}</span></div>
      <p>${SIZES.find(x => x[0] === q.size)[2]} · ${monthsName(q.months)} · ${q.members} ${osoby(q.members)}</p>
      <div class="adm-q-p"><b>${q.price} zł</b><small>sprawdź, czy wpłata dotarła</small></div>
      <div class="adm-acts"><button type="button" class="adm-go" data-aqok="${esc(q.id)}">${IC('check')} Wpłata jest, zatwierdź</button><button type="button" class="adm-more-b adm-q-no" data-aqno="${esc(q.id)}" aria-label="Odrzuć zgłoszenie ${esc(q.team_name)}">${IC('x')}</button></div></article>`).join('')}</section>` : '';
  body.innerHTML = `${reqs}
    <div class="adm-stats">
      <div><small>Ekipy</small><b>${rows.length}</b></div>
      <div class="${due.length ? 'warn' : ''}"><small>Do opłacenia</small><b>${due.length}</b></div>
      <div><small>Płacące</small><b>${mrr} zł</b><em>miesięcznie</em></div>
    </div>
    <div class="seg adm-seg" role="tablist">${[['all', 'Wszystkie'], ['due', 'Do opłacenia'], ['free', 'Darmowe']].map(([v, l]) => `<button type="button" data-afl="${v}" class="${admFilter === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="adm-list">${list.map(card).join('') || '<p class="note adm-empty">Brak ekip w tym widoku.</p>'}</div>
    <section class="adm-pay">
      <h3>${IC('wallet')} Instrukcja płatności</h3>
      <p class="note">Widzi ją założyciel ekipy, gdy kończy się albo wygasa dostęp.</p>
      <textarea id="adm-pay" maxlength="500" rows="3" placeholder="np. BLIK na telefon 5xx xxx xxx, w tytule nazwa ekipy">${esc(payInfo)}</textarea>
      <button type="button" id="adm-pay-go" class="adm-go">${IC('check')} Zapisz</button><p id="adm-msg" class="note" role="status"></p>
      <p class="adm-cennik">Cennik: do 5 osób 29 zł · do 10 osób 49 zł · powyżej 79 zł miesięcznie</p>
    </section>`;
  body.querySelectorAll('[data-afl]').forEach(b => b.onclick = () => { admFilter = b.dataset.afl; drawAdmin() });
  body.querySelectorAll('[data-aqok],[data-aqno]').forEach(b => b.onclick = async () => {
    const ok = !!b.dataset.aqok; if (!ok && !confirm('Odrzucić to zgłoszenie?')) return;
    b.disabled = true; const q = await sb.rpc('admin_decide', { rid: b.dataset.aqok || b.dataset.aqno, approve: ok });
    if (q.error) { toastMsg(teamErr(q.error)); b.disabled = false; return }
    toastMsg(ok ? 'Zatwierdzone. Dostęp do ' + dmy(q.data) : 'Zgłoszenie odrzucone'); await loadAdmin(); loadTeams();
  });
  body.querySelectorAll('[data-admore]').forEach(b => b.onclick = () => { const m = $('am-' + b.dataset.admore); m.hidden = !m.hidden; b.setAttribute('aria-expanded', String(!m.hidden)) });
  $('adm-pay-go').onclick = async () => {
    const v = $('adm-pay').value.trim(), q = await sb.rpc('admin_set_pay_info', { info: v });
    $('adm-msg').textContent = q.error ? teamErr(q.error) : 'Zapisane.'; if (!q.error) { payInfo = v; renderBill() }
  };
  body.querySelectorAll('[data-adx]').forEach(b => b.onclick = async () => {
    b.disabled = true; const q = await sb.rpc('admin_extend', { tid: b.dataset.adx, days: +b.dataset.d });
    if (q.error) { $('adm-msg').textContent = teamErr(q.error); b.disabled = false; return }
    toastMsg('Dostęp do ' + dmy(q.data)); await loadAdmin(); loadTeams();
  });
  body.querySelectorAll('[data-adf]').forEach(b => b.onclick = async () => {
    const q = await sb.rpc('admin_set_free', { tid: b.dataset.adf, on_off: b.dataset.on === '1' });
    if (q.error) { $('adm-msg').textContent = teamErr(q.error); return } await loadAdmin(); loadTeams();
  });
}
$('set-btn').addEventListener('click', async () => { if (!adminOn) return; const q = await sb.rpc('admin_requests'); if (!q.error) { admReq = q.data || []; renderAdminEntry() } });
document.addEventListener('click', e => { if (e.target.closest('#adm-open')) { const s = $('set-sheet'); if (s) s.hidden = true; openAdmin() } });
const tq = q => (teamsOn && team ? q.eq('team_id', team) : q);
const APP_URL = location.origin + location.pathname;
function grabJoin() {
  const j = new URLSearchParams(location.hash.slice(1)).get('join');
  if (!j) return false;
  LS.set('kis-join', j.toUpperCase()); history.replaceState(null, '', location.pathname + location.search); return true;
}
grabJoin();
addEventListener('hashchange', () => { if (grabJoin() && user && me) loadTeams().then(() => onTeamChange()) });
const teamErr = e => errText(e).replace(/^Coś poszło nie tak: /, '');
async function loadTeams() {
  let r = await sb.from('team_members').select('team_id,teams(id,name,code,owner,paid_until,free_forever,created_at,plan_size)').eq('user_id', user.id);
  billOn = !r.error;
  if (r.error && /paid_until|free_forever/i.test(r.error.message || '')) r = await sb.from('team_members').select('team_id,teams(id,name,code,owner)').eq('user_id', user.id);
  if (r.error) {
    if (/team_members|teams|relation|schema cache|does not exist/i.test(r.error.message || '')) { teamsOn = false; teams = []; team = null; renderTeamUI(); return }
    let c = null; try { c = JSON.parse(LS.get('kis-teams-' + user.id) || 'null') } catch {}
    if (!c) { teamsOn = false; renderTeamUI(); return }
    teamsOn = true; teams = c;
  } else { teamsOn = true; teams = r.data.map(x => x.teams).filter(Boolean); LS.set('kis-teams-' + user.id, JSON.stringify(teams)) }
  const pend = LS.get('kis-join');
  if (pend) {
    LS.set('kis-join', null);
    const j = await sb.rpc('join_team', { join_code: pend });
    if (j.error) toastMsg(teamErr(j.error));
    else if (j.data) { if (!teams.some(t => t.id === j.data.id)) teams.push(j.data); LS.set('kis-team-' + user.id, j.data.id); toastMsg(`Jesteś w ekipie „${j.data.name}” 💪`) }
  }
  const saved = LS.get('kis-team-' + user.id);
  team = teams.some(t => t.id === saved) ? saved : (teams[0] && teams[0].id) || null;
  await loadTeamMembers();
  renderTeamUI();
  loadBillExtras();
}
async function loadTeamMembers() {
  teamIds = new Set();
  if (!teamsOn || !team) return;
  const r = await sb.from('team_members').select('user_id').eq('team_id', team);
  if (!r.error) teamIds = new Set(r.data.map(x => x.user_id));
}
function renderTeamUI() {
  const t = curTeam(), chip = $('team-chip');
  chip.hidden = !(teamsOn && t);
  if (t) {
    const ini = t.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
    chip.innerHTML = `<span class="tc-ic">${esc(ini)}</span><span><b>${esc(t.name)}</b><small>${teamIds.size} ${osoby(teamIds.size)}</small>${chipBadge(t)}</span><span class="tc-x">Zaproś ›</span>`;
  }
  renderBill();
  $('t-ekipa-l').textContent = t ? (t.name.length > 13 ? t.name.slice(0, 12) + '…' : t.name) : 'Gruszczyńscy';
}
function onTeamChange() {
  loaded = false; feedAt = 0; plans = []; renderTeamUI();
  if (view === 'ekipa') loadFeed(); else if (view === 'plan') loadPlans(); else if (view === 'dzis') loadTodayTeam(true);
}
function setTeam(t) {
  if (!teams.some(x => x.id === t.id)) teams.push(t);
  team = t.id; LS.set('kis-team-' + user.id, t.id); LS.set('kis-teams-' + user.id, JSON.stringify(teams));
}
function renderTeamGate(msg = '') {
  showGate(`<div class="g-card"><h1>Twoja ekipa</h1>
    <p class="note" style="margin:0">Treningi, plan i ranking widzą tylko osoby z Twojej ekipy. Dołącz kodem od znajomych albo załóż nową ekipę.</p>
    <div class="tg-opt"><b>Mam kod od znajomych</b><form class="ts-f" id="tg-join"><input id="tg-code" maxlength="12" placeholder="np. K7M2QX" autocapitalize="characters" autocomplete="off" required><button class="pri">Dołącz</button></form></div>
    <div class="tg-opt"><b>Zakładam nową ekipę</b><p class="note">Dostaniesz kod do rozesłania znajomym.</p>${NEW_TEAM_NOTE}<form class="ts-f" id="tg-new"><input id="tg-name" maxlength="40" placeholder="Nazwa, np. Siłka Mokotów" required><button class="pri">Stwórz</button></form></div>
    <p id="g-msg" class="note" role="status">${esc(msg)}</p><button type="button" class="g-link" id="tg-out">Wyloguj</button></div>`);
  const go = async (fn, created) => {
    $('g-msg').textContent = 'Chwila…';
    const r = await fn();
    if (r.error) { $('g-msg').textContent = teamErr(r.error); return }
    setTeam(r.data); await loadTeamMembers(); renderTeamUI();
    await afterAuth();
    if (created) openTeamSheet(true);
  };
  $('tg-join').onsubmit = e => { e.preventDefault(); go(() => sb.rpc('join_team', { join_code: $('tg-code').value })) };
  $('tg-new').onsubmit = e => { e.preventDefault(); go(() => sb.rpc('create_team', { team_name: $('tg-name').value }), true) };
  $('tg-out').onclick = () => sb.auth.signOut();
}
const inviteText = (t, tok) => `Wbijaj do mojej ekipy „${t.name}” w Gruszczyńskich 💪\n${APP_URL}#join=${tok}\n(link ważny 7 dni)\n\niPhone: otwórz link w Safari → Udostępnij → „Do ekranu początkowego”. Android: Chrome → ⋮ → „Zainstaluj aplikację”. Potem załóż konto.`;
function openTeamSheet(justCreated = false) {
  let el = $('tsheet');
  if (!el) { el = document.createElement('div'); el.id = 'tsheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Ekipa'); document.body.appendChild(el) }
  const t = curTeam(); if (!t) return;
  const own = t.owner === user.id;
  el.innerHTML = `<div class="ts-in"><div class="ts-top"><h2>Ekipa</h2><button type="button" class="sh-x" id="ts-x" aria-label="Zamknij">${IC('x')}</button></div>
    ${justCreated ? '<p class="note">Ekipa gotowa! Roześlij znajomym zaproszenie albo sam kod.</p>' : ''}
    <div class="ts-code"><small>Kod do „${esc(t.name)}” (dla osób obok Ciebie)</small><b id="ts-live" aria-live="polite">······</b>
      <div class="ts-cd" aria-hidden="true"><i id="ts-bar"></i></div><p class="ts-cdt" id="ts-cdt">Ładuję kod…</p>
      <div class="ts-row"><button type="button" class="pri" id="ts-share">Wyślij zaproszenie</button><button type="button" id="ts-copy">Kopiuj kod</button></div>
      <p class="ts-hint">Kod zmienia się co 2 minuty. Przez SMS albo Messenger wysyłaj zaproszenie: link działa 7 dni.</p>
      ${own ? '<button type="button" class="g-link" id="ts-regen">Unieważnij wszystkie kody i linki</button>' : ''}</div>
    ${own ? '' : billOn && billStatus(t, teamIds.size) ? `<p class="ts-bill${teamActive(t) ? '' : ' off'}">${billStatus(t, teamIds.size)}</p>` : ''}
    ${planCard(t)}
    <h3>Twoje ekipy</h3>${teams.map(x => `<button type="button" class="ts-team${x.id === team ? ' on' : ''}" data-tsw="${esc(x.id)}"><b>${esc(x.name)}</b><small>${x.id === team ? 'teraz' : 'przełącz'}</small></button>`).join('')}
    <h3>Dołącz do innej ekipy</h3><form class="ts-f" id="ts-join"><input id="ts-code" maxlength="12" placeholder="Kod od znajomych" autocapitalize="characters" autocomplete="off" required><button class="pri">Dołącz</button></form>
    <h3>Załóż nową ekipę</h3>${NEW_TEAM_NOTE}<form class="ts-f" id="ts-new"><input id="ts-name" maxlength="40" placeholder="Nazwa ekipy" required><button class="pri">Stwórz</button></form>
    <p id="ts-msg" class="note" role="status"></p>
    <button type="button" class="ts-leave" id="ts-leave">Wyjdź z ekipy „${esc(t.name)}”</button></div>`;
  el.hidden = false; document.body.classList.add('locked'); el.scrollTop = 0;
  const msg = $('ts-msg'), close = () => { el.hidden = true; if (sheet.hidden) document.body.classList.remove('locked') };
  let live = null, liveTimer = null;
  const stopLive = () => { clearInterval(liveTimer); liveTimer = null };
  const tick = () => {
    if (!live || el.hidden || !$('ts-live')) { stopLive(); return }
    const left = Math.max(0, Math.round((Date.parse(live.expires_at) - Date.now()) / 1000));
    $('ts-bar').style.width = (left / 120 * 100) + '%';
    $('ts-cdt').textContent = `Nowy kod za ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (left <= 0) loadLive();
  };
  const loadLive = async () => {
    const r = await sb.rpc('current_team_code', { tid: t.id });
    if (r.error || !r.data) { if ($('ts-cdt')) $('ts-cdt').textContent = 'Nie udało się pobrać kodu. Sprawdź internet.'; return }
    live = r.data; if ($('ts-live')) $('ts-live').textContent = live.code;
    if (!liveTimer) liveTimer = setInterval(tick, 1000); tick();
  };
  loadLive();
  const invKey = 'kis-inv-' + t.id;
  let inv = null; try { inv = JSON.parse(LS.get(invKey) || 'null') } catch {}
  const getInvite = async () => {
    if (inv && Date.parse(inv.expires_at) - Date.now() > 864e5) return inv;
    const r = await sb.rpc('create_invite', { tid: t.id });
    if (r.error) throw r.error;
    inv = r.data; LS.set(invKey, JSON.stringify(inv)); return inv;
  };
  getInvite().catch(() => {});
  $('ts-x').onclick = () => { stopLive(); close() };
  $('ts-copy').onclick = async () => { if (!live) return; try { await navigator.clipboard.writeText(live.code); msg.textContent = 'Skopiowano kod: ' + live.code + ' (ważny do zmiany)' } catch { msg.textContent = 'Kod: ' + live.code } };
  $('ts-share').onclick = async () => {
    let i; try { i = await getInvite() } catch (e) { msg.textContent = teamErr(e); return }
    const text = inviteText(t, i.token);
    try { if (navigator.share) { await navigator.share({ title: 'Gruszczyńscy', text }); return } } catch (e) { if (e && e.name === 'AbortError') return }
    try { await navigator.clipboard.writeText(text); msg.textContent = 'Skopiowano zaproszenie. Wklej je znajomym.' } catch { msg.textContent = text }
  };
  if (own) $('ts-regen').onclick = async () => {
    if (!confirm('Unieważnić wszystkie kody i wysłane linki? Osoby, które już są w ekipie, zostaną.')) return;
    const r = await sb.rpc('regen_team_code', { tid: t.id }); if (r.error) { msg.textContent = teamErr(r.error); return }
    LS.set(invKey, null); inv = null; stopLive(); await loadLive(); getInvite().catch(() => {}); msg.textContent = 'Gotowe. Stare kody i linki już nie działają.';
  };
  el.querySelectorAll('[data-tsw]').forEach(b => b.onclick = async () => { if (b.dataset.tsw === team) return; stopLive(); team = b.dataset.tsw; LS.set('kis-team-' + user.id, team); await loadTeamMembers(); onTeamChange(); openTeamSheet() });
  bindPlan(t);
  const act = async (fn, created) => { msg.textContent = 'Chwila…'; const r = await fn(); if (r.error) { msg.textContent = teamErr(r.error); return } setTeam(r.data); await loadTeamMembers(); onTeamChange(); openTeamSheet(created) };
  $('ts-join').onsubmit = e => { e.preventDefault(); act(() => sb.rpc('join_team', { join_code: $('ts-code').value })) };
  $('ts-new').onsubmit = e => { e.preventDefault(); act(() => sb.rpc('create_team', { team_name: $('ts-name').value }), true) };
  $('ts-leave').onclick = async e => {
    const b = e.currentTarget;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Na pewno wyjść z „${t.name}”? Stuknij jeszcze raz`; return }
    const r = await sb.from('team_members').delete().eq('team_id', t.id).eq('user_id', user.id);
    if (r.error) { msg.textContent = teamErr(r.error); return }
    teams = teams.filter(x => x.id !== t.id); LS.set('kis-teams-' + user.id, JSON.stringify(teams));
    team = teams[0] ? teams[0].id : null; if (team) LS.set('kis-team-' + user.id, team);
    close();
    if (!team) { renderTeamGate('Wyszedłeś z ekipy. Dołącz do innej albo załóż nową.'); return }
    await loadTeamMembers(); onTeamChange();
  };
}

async function afterAuth() {
  let cached = null; try { cached = JSON.parse(LS.get('kis-me') || 'null') } catch {}
  if (cached && cached.id !== user.id) cached = null;
  try {
    const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    if (error) throw error;
    me = data; LS.set('kis-me', data ? JSON.stringify(data) : null);
    if (me && me.avatar_path) myAvatar = (await signed([me.avatar_path])).get(me.avatar_path) || '';
  } catch { me = cached }
  if (!complete(me)) { renderProfileForm(true); return }
  profiles.set(me.id, me);
  await loadTeams();
  if (teamsOn && !team) { renderTeamGate(); return }
  { const pr = await sb.from('workouts').select('type').limit(1); mealsOn = !pr.error }
  $('feed-tabs').hidden = false; renderMealPub();
  hideGate(); renderBar(); renderMeBtn(); aiVisible(); checkNewBadges(); syncNow(); renderPushBanner(); setHello();
  if (!LS.get('kis-adv-' + user.id)) { LS.set('kis-adv-' + user.id, '1'); openAdvisor({ first: true }) } if (view === 'dzis') loadTodayTeam(true); renderPub(); planGate(); loaded = false; loadGyms(); loadMyWorkouts();
  sb.from('sets').update({ exercise: 'Allahy' }).eq('user_id', user.id).in('exercise', ['Allahy (spięcia na wyciągu klęcząc)', 'Allachy']).then(() => {}, () => {});
  sb.from('sets').update({ exercise: 'Wyciskanie na ławce skośnej na Smithie' }).eq('user_id', user.id).ilike('exercise', '%smitch%').then(() => {}, () => {}); // poprawka ręcznie wpisanej nazwy
  sb.from('workouts').select('gym').not('gym', 'is', null).limit(500).then(r => r.data && addKnownGyms(r.data.filter(x => x.gym).map(x => x.gym.trim())));
  if (view === 'ekipa') loadFeed();
  if (view === 'plan') loadPlans();
}

// ---------- pasek „zalogowany jako” ----------
function renderBar() {
  const box = $('team-auth');
  $('team-gym').parentElement.hidden = !(user && me);
  if (!configured) {
    box.innerHTML = '<div class="card"><p style="margin:0"><b>Ekipa nie jest jeszcze podłączona.</b></p><p class="note" style="margin-top:6px">Trzeba założyć darmową bazę Supabase i wpisać jej adres w pliku config.js. Instrukcja jest w README repozytorium.</p></div>';
    return;
  }
  box.innerHTML = '';
}
function renderMeBtn() {
  const b = $('me-btn');
  b.hidden = !(user && me);
  if (!b.hidden) b.innerHTML = avatar(me, myAvatar);
}

// zapis serii; gdy w bazie nie ma jeszcze kolumny drops, zapisz bez zrzutów
let dropsMissing = false;
async function insertSets(rows) {
  const has = rows.some(r => r.drops); dropsMissing = false;
  let r = await sb.from('sets').insert(rows);
  if (r.error && has && /drops/.test(r.error.message || '')) { dropsMissing = true; r = await sb.from('sets').insert(rows.map(({ drops, ...x }) => x)) }
  return r;
}
const dropsOf = x => Array.isArray(x.drops) ? x.drops.filter(d => +d[1] > 0) : [];
const setVol = x => (+x.weight || 0) * (+x.reps || 0) + dropsOf(x).reduce((a, d) => a + (+d[0] || 0) * (+d[1] || 0), 0);

// ---------- feed ----------
let feedAt = 0;
async function loadFeed() {
  if (!user || !me) { $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; $('rank').innerHTML = ''; $('members').innerHTML = ''; return }
  if (billBlocked()) { renderBill(); $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; $('rank').innerHTML = ''; return }
  $('team-feed').innerHTML = '<p class="empty">Ładuję treningi ekipy…</p>';
  try {
    const gym = $('team-gym').value;
    let q = tq(sb.from('workouts').select('*,sets(*)')); if (mealsOn) q = q.eq('type', feedTab); else if (feedTab === 'meal') q = q.eq('id', '00000000-0000-0000-0000-000000000000');
    q = q.gte('done_on', feedFrom()).order('created_at', { ascending: false }).limit(60);
    if (gym) q = q.eq('gym', gym);
    const [w, p, g, top, rk, act] = await Promise.all([
      q,
      sb.from('profiles').select('*'),
      tq(sb.from('workouts').select('gym')).not('gym', 'is', null).order('created_at', { ascending: false }).limit(300),
      (teamsOn && team ? sb.from('sets').select('exercise,weight,reps,user_id,workouts!inner(team_id)').eq('workouts.team_id', team) : sb.from('sets').select('exercise,weight,reps,user_id')).gt('weight', 0).order('weight', { ascending: false }).limit(1000),
      tw(tq(sb.from('workouts').select('user_id,done_on,duration_min,sets(*)'))).gte('done_on', weekStart()).limit(1000),
      tw(tq(sb.from('workouts').select('user_id,done_on'))).order('done_on', { ascending: false }).limit(5000)
    ]);
    for (const r of [w, p, g, top]) if (r.error) throw r.error;
    profiles = new Map(p.data.map(x => [x.id, x]));
    gyms = [...new Map(g.data.filter(x => x.gym).map(x => [norm(x.gym), x.gym.trim()])).values()].filter(Boolean);
    const sel = $('team-gym'), cur = sel.value;
    sel.innerHTML = '<option value="">Wszystkie siłownie</option>' + gyms.map(x => `<option>${esc(x)}</option>`).join('');
    sel.value = gyms.includes(cur) ? cur : '';
    addKnownGyms(gyms);
    const urls = await signed([...w.data.map(x => x.photo_path), ...w.data.map(x => x.video_path), ...p.data.map(x => x.avatar_path)]);
    rankRows = rk.error ? null : rk.data; rankUrls = urls; renderRank();
    memAct = act.error ? [] : act.data; renderMembers();
    prMap.clear(); top.data.forEach(r => { const k = prKey(r.user_id, r.exercise); if (!prMap.has(k) || +r.weight > prMap.get(k)) prMap.set(k, +r.weight) });
    renderTop(top.data, urls);
    renderFeed(w.data, urls);
    fillRx(w.data.map(x => x.id));
    loaded = true; feedAt = Date.now();
  } catch (e) { $('team-feed').innerHTML = `<p class="empty">${esc(errText(e))}</p>` }
}
const who = id => profiles.get(id) || { first_name: '?', last_name: '', name: 'Ktoś z ekipy' };
const fullName = p => p.first_name ? `${p.first_name} ${p.last_name || ''}`.trim() : (p.name || 'Ktoś z ekipy');

// ---------- lista całej ekipy ----------
let memAct = [], memAll = false;
function sinceTxt(d) {
  if (!d) return 'jeszcze bez treningu';
  const t = new Date(); t.setHours(12, 0, 0, 0);
  const n = Math.round((t - new Date(d + 'T12:00')) / 864e5);
  return 'ostatnio ' + (n <= 0 ? 'dziś' : n === 1 ? 'wczoraj' : n < 7 ? n + ' dni temu' : new Date(d + 'T12:00').toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }));
}
function renderMembers() {
  const box = $('members');
  if (!user || !profiles.size) { box.innerHTML = ''; return }
  const st = new Map();
  for (const w of memAct) { const o = st.get(w.user_id) || { n: 0, last: '' }; o.n++; if (w.done_on > o.last) o.last = w.done_on; st.set(w.user_id, o) }
  const weekAgo = Date.now() - 7 * 864e5;
  const list = [...profiles.values()].filter(p => !teamsOn || teamIds.has(p.id)).map(p => ({ p, ...(st.get(p.id) || { n: 0, last: '' }) }))
    .sort((a, b) => (a.p.id === user.id) - (b.p.id === user.id) || b.last.localeCompare(a.last) || fullName(a.p).localeCompare(fullName(b.p), 'pl'));
  const shown = memAll ? list : list.slice(0, 6);
  const row = o => {
    const p = o.p, isNew = p.created_at && Date.parse(p.created_at) > weekAgo, body = [p.weight_kg && `${f1(+p.weight_kg)} kg`, p.height_cm && `${+p.height_cm} cm`].filter(Boolean).join(' · ');
    return `<li><button type="button" class="tp" data-prof="${esc(p.id)}">${avatar(p, rankUrls.get(p.avatar_path))}<span class="mb-t"><b>${esc(p.id === user.id ? fullName(p) + ' (Ty)' : fullName(p))}</b>${isNew ? '<em class="mb-new">nowy</em>' : ''}<small>${esc(sinceTxt(o.last))}${body ? ' · ' + esc(body) : ''}</small></span><span class="mb-n">${o.n}<small>${plural(o.n, 'trening', 'treningi', 'treningów')}</small></span></button></li>`;
  };
  box.innerHTML = `<div class="card mb"><h3>Ekipa <span>${list.length} ${plural(list.length, 'osoba', 'osoby', 'osób')}</span></h3>
   <ul class="mb-l">${shown.map(row).join('')}</ul>
   ${list.length > 6 ? `<button type="button" class="mb-more" id="mb-more">${memAll ? 'Zwiń' : `Pokaż wszystkich (${list.length})`}</button>` : ''}</div>`;
}
$('members').addEventListener('click', e => { if (e.target.closest('#mb-more')) { memAll = !memAll; renderMembers() } });

// ---------- ranking tygodnia (pon–nd) ----------
const dkey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function weekStart(d = new Date()) { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return dkey(x) }
let rankRows = null, rankUrls = new Map(), rankBy = LS.get('kis-rank-by') || 'n';
const plural = (n, a, b, c) => n === 1 ? a : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) ? b : c;
function renderRank() {
  const box = $('rank');
  if (!rankRows || !user) { box.innerHTML = ''; return }
  const ws = weekStart(), by = new Map();
  for (const w of rankRows) {
    if (!w.done_on || w.done_on < ws) continue;
    const o = by.get(w.user_id) || { id: w.user_id, n: 0, days: new Set(), vol: 0, min: 0 };
    o.n++; o.days.add(w.done_on); o.min += +w.duration_min || 0;
    for (const s of w.sets || []) o.vol += setVol(s);
    by.set(w.user_id, o);
  }
  const val = o => rankBy === 'v' ? o.vol : o.n;
  const list = [...by.values()].filter(o => val(o) > 0).sort((a, b) => val(b) - val(a) || b.days.size - a.days.size || b.min - a.min);
  const left = 7 - ((new Date().getDay() + 6) % 7) - 1;
  const top = list.length ? val(list[0]) : 0;
  const medal = [IC('crown'), IC('medal'), IC('medal')];
  const fmtV = o => rankBy === 'v'
    ? `${o.vol >= 10000 ? f1(o.vol / 1000) + ' t' : Math.round(o.vol).toLocaleString('pl-PL') + ' kg'}<small>${o.n} ${plural(o.n, 'trening', 'treningi', 'treningów')}</small>`
    : `${o.n}<small>${plural(o.n, 'trening', 'treningi', 'treningów')}${o.min ? ' · ' + o.min + ' min' : ''}</small>`;
  let pos = 0, prev = null;
  const rows = list.slice(0, 15).map((o, i) => {
    if (val(o) !== prev) { pos = i + 1; prev = val(o) }
    const p = who(o.id);
    return `<li class="${o.id === user.id ? 'rk-me ' : ''}r${pos}"><span class="pos">${pos <= 3 ? medal[pos - 1] : pos}</span>
     <button type="button" class="tp" data-prof="${esc(o.id)}">${avatar(p, rankUrls.get(p.avatar_path), 'sm')}<span>${esc(o.id === user.id ? 'Ty' : fullName(p))}<div class="rk-bar"><i style="width:${Math.max(4, Math.round(val(o) / top * 100))}%"></i></div></span></button>
     <span class="val">${fmtV(o)}</span></li>`;
  }).join('');
  const mine = list.findIndex(o => o.id === user.id);
  const foot = mine < 0 ? (list.length ? 'Ty jeszcze nic w tym tygodniu. Wpadnij na trening i wskakuj do tabeli.' : 'Nikt jeszcze nie trenował w tym tygodniu. Pierwszy trening = korona.')
    : left > 0 ? `Tydzień kończy się w niedzielę, ${left === 1 ? 'został 1 dzień' : 'zostały ' + left + ' dni'}.` : 'Ostatni dzień tygodnia. W poniedziałek tabela startuje od zera.';
  box.innerHTML = `<div class="card rank"><h3>Ranking tygodnia <span>${esc(weekLabel(ws))}</span></h3>
   <div class="seg" id="rank-by"><button type="button" data-rb="n" class="${rankBy === 'n' ? 'on' : ''}">Treningi</button><button type="button" data-rb="v" class="${rankBy === 'v' ? 'on' : ''}">Tonaż</button></div>
   ${rows ? `<ol class="rk">${rows}</ol>` : ''}<p class="note">${esc(foot)}${rankBy === 'v' ? ' Tonaż to suma: ciężar × powtórzenia ze wszystkich serii.' : ''}</p></div>`;
}
function weekLabel(ws) {
  const a = new Date(ws + 'T12:00'), b = new Date(a); b.setDate(a.getDate() + 6);
  const d = x => `${x.getDate()}.${String(x.getMonth() + 1).padStart(2, '0')}`;
  return `${d(a)}–${d(b)}`;
}
$('rank').addEventListener('click', e => {
  const b = e.target.closest('[data-rb]'); if (!b) return;
  rankBy = b.dataset.rb; LS.set('kis-rank-by', rankBy); renderRank();
});

function renderTop(rows, urls) {
  const best = new Map(), count = new Map();
  rows.forEach(r => {
    const k = norm(r.exercise); count.set(k, (count.get(k) || 0) + 1);
    const b = best.get(k);
    if (!b || +r.weight > +b.weight) best.set(k, r);
  });
  const list = [...best.entries()].sort((a, b) => count.get(b[0]) - count.get(a[0])).slice(0, 6);
  $('team-top').innerHTML = list.length ? '<h3 style="margin-top:16px">Rekordy ekipy</h3><div class="tops">' + list.map(([, r]) => {
    const p = who(r.user_id);
    return `<div>${esc(r.exercise)}<b>${f1(+r.weight)} kg × ${+r.reps}</b><button type="button" class="tp" data-prof="${esc(r.user_id)}">${avatar(p, urls.get(p.avatar_path), 'sm')}${esc(fullName(p))}</button></div>`;
  }).join('') + '</div>' : '';
}

// zakładka Gruszczyńscy: tylko ostatni tydzień; starsze treningi zostają w profilach
const FEED_DAYS = 7;
const feedFrom = () => { const d = new Date(); d.setDate(d.getDate() - FEED_DAYS); return K.key(d) };
function renderFeed(rows, urls) {
  const note = '<p class="note feed-arch">Starsze niż tydzień treningi są w archiwum: stuknij w osobę, żeby zobaczyć całą jej historię.</p>';
  if (feedTab === 'meal' && !mealsOn) { $('team-feed').innerHTML = '<p class="empty">Posty z jedzeniem zadziałają po wklejeniu krótkiego SQL w Supabase (instrukcja w czacie).</p>'; return }
  if (!rows.length && feedTab === 'meal') { $('team-feed').innerHTML = emptyState('Nikt jeszcze nie pochwalił się jedzeniem', 'W ostatnim tygodniu nikt nie pokazał, co jadł. Bądź pierwszy.', '#posilki', 'Pokaż, co dziś jadłeś'); return }
  if (!rows.length) { $('team-feed').innerHTML = emptyState('Cisza na siłowni', 'W ostatnim tygodniu nikt nic nie opublikował. Zapisz serie i kliknij „Opublikuj trening”.', '#trening', 'Zacznij trening') + note; return }
  $('team-feed').innerHTML = `<h3 style="margin-top:16px">${feedTab === 'meal' ? 'Co jedli' : 'Ostatnie treningi'} <span>7 dni</span></h3>` + rows.map(w => postHTML(w, urls)).join('') + note;
}
const postCache = new Map();
// rekordy: najcięższa seria danej osoby w danym ćwiczeniu (z danych „Rekordy ekipy”)
const prMap = new Map();
const prKey = (u, e) => u + '|' + norm(e);
const MEAL_T = ['Śniadanie', 'Drugie śniadanie', 'Obiad', 'Przekąska', 'Kolacja'];
function mealPostHTML(w, urls) {
  const p = who(w.user_id), name = fullName(p), ms = Array.isArray(w.meals) ? w.meals : [];
  const sum = k => Math.round(ms.reduce((a, m) => a + (+m[k] || 0), 0));
  const kcal = sum('kcal'), prot = sum('p'), goal = +(w.meals_goal || 0);
  const when = Date.now() - new Date(w.created_at || 0).getTime() < 3 * 864e5 ? ago(w.created_at) : K.parse(w.done_on).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
  const img = w.photo_path && urls.get(w.photo_path);
  const groups = MEAL_T.map(t => [t, ms.filter(m => (MEAL_T.includes(m.type) ? m.type : 'Przekąska') === t)]).filter(([, l]) => l.length);
  return `<article class="post meal">
    <div class="post-top"><button type="button" class="post-h" data-prof="${esc(w.user_id)}">${avatar(p, urls.get(p.avatar_path))}<div><b>${esc(name)}</b><small>${esc(when)} · ${IC('utensils')} jedzenie</small></div></button></div>
    <p class="post-t">Jedzenie · ${fmt(kcal)} kcal</p>
    ${w.note ? `<p class="post-n">${esc(w.note)}</p>` : ''}
    <div class="poststats vol" style="--n:3"><div><small>Kalorie</small><b>${fmt(kcal)}</b></div><div><small>Białko</small><b>${prot} g</b></div><div><small>Posiłki</small><b>${ms.length}</b></div></div>
    ${goal ? `<div class="pm-goal" title="${kcal} z ${goal} kcal"><i style="width:${Math.min(100, Math.round(kcal / goal * 100))}%"></i></div>` : ''}
    ${img ? `<img class="ph" src="${esc(img)}" alt="Zdjęcie jedzenia: ${esc(name)}" loading="lazy">` : ''}
    ${groups.length ? `<div class="pmeal">${groups.map(([t, l]) => `<div class="pm-g"><small>${esc(t)}</small>${l.map(m => `<div class="pm-i"><span>${esc(m.name)}</span><span>${fmt(+m.kcal || 0)} kcal</span></div>`).join('')}</div>`).join('')}</div>` : ''}
    <div class="rx" data-rx="${esc(w.id)}"></div>
    ${w.user_id === user.id ? `<div class="post-own"><button class="del" type="button" data-del="${esc(w.id)}" data-photo="${esc(w.photo_path || '')}" data-video="">Usuń post</button></div>` : ''}
  </article>`;
}
function postHTML(w, urls) {
  if (w.type === 'meal') { postCache.set(w.id, w); return mealPostHTML(w, urls) }
  postCache.set(w.id, w);
  const sets = (w.sets || []).slice().sort((a, b) => a.position - b.position);
  const ex = [];
  sets.forEach(s => { let e = ex.find(x => norm(x.n) === norm(s.exercise)); if (!e) ex.push(e = { n: s.exercise, l: [] }); e.l.push(s) });
  const vol = sets.reduce((a, s) => a + setVol(s), 0);
  const p = who(w.user_id), name = fullName(p);
  const fresh = Date.now() - new Date(w.created_at || 0).getTime() < 3 * 864e5 && K.parse(w.done_on).toDateString() === new Date(w.created_at || 0).toDateString();
  const when = fresh ? ago(w.created_at) : K.parse(w.done_on).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
  const img = w.photo_path && urls.get(w.photo_path), vid = w.video_path && urls.get(w.video_path);
  const min = +w.duration_min || 0, km = +w.distance_km || 0;
  const title = [w.kind || (sets.length ? 'Trening' : ''), km ? f1(km) + ' km' : ''].filter(Boolean).join(' · ');
  const st = [min ? ['Czas', min >= 60 ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}` : min + ' min'] : null,
    vol ? ['Objętość', fmt(vol) + ' kg'] : km && min ? ['Tempo', (() => { const q = min / km; return Math.floor(q) + ':' + String(Math.round((q % 1) * 60)).padStart(2, '0') + ' /km' })()] : null,
    sets.length ? ['Serie', String(sets.length)] : null].filter(Boolean);
  const chip = s => {
    const wt = +s.weight || 0, pr = wt > 0 && prMap.get(prKey(w.user_id, s.exercise)) <= wt;
    const dr = dropsOf(s).map(d => `<i>↓${f1(+d[0])}×${+d[1]}</i>`).join('');
    return `<span class="sc${pr ? ' pr' : ''}${dr ? ' dr' : ''}">${pr ? IC('trophy') : ''}${wt ? f1(wt) : 'BW'}×${+s.reps}${dr}</span>`;
  };
  return `<article class="post">
    <div class="post-top"><button type="button" class="post-h" data-prof="${esc(w.user_id)}">${avatar(p, urls.get(p.avatar_path))}<div><b>${esc(name)}</b><small>${esc(when)}${w.gym ? ` · ${IC('map-pin')} ${esc(w.gym)}` : ''}</small></div></button></div>
    ${title ? `<p class="post-t">${esc(title)}</p>` : ''}
    ${w.note ? `<p class="post-n">${esc(w.note)}</p>` : ''}
    ${st.length ? `<div class="poststats vol" style="--n:${st.length}">${st.map(([a, b]) => `<div><small>${a}</small><b>${esc(b)}</b></div>`).join('')}</div>` : ''}
    ${img ? `<img class="ph" src="${esc(img)}" alt="Zdjęcie z treningu: ${esc(name)}" loading="lazy">` : ''}
    ${vid ? `<video class="ph vid" src="${esc(vid)}#t=0.1" controls playsinline preload="metadata" aria-label="Filmik z treningu: ${esc(name)}"></video>` : ''}
    ${ex.length ? `<div class="pex">${ex.map(e => `<div class="pe"><span class="pe-n">${esc(e.n)}</span><span class="pe-s">${e.l.map(chip).join('')}</span></div>`).join('')}</div>` : ''}
    <div class="rx" data-rx="${esc(w.id)}"></div>
    ${w.user_id === user.id ? `<div class="post-own"><button class="edit" type="button" data-edit="${esc(w.id)}">Edytuj</button><button class="del" type="button" data-del="${esc(w.id)}" data-photo="${esc(w.photo_path || '')}" data-video="${esc(w.video_path || '')}">Usuń post</button></div>` : ''}
  </article>`;
}

$('team-feed').addEventListener('click', async e => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno usunąć? Stuknij jeszcze raz'; return }
  b.disabled = true;
  const { error } = await sb.from('workouts').delete().eq('id', b.dataset.del);
  if (error) { b.textContent = errText(error); return }
  const files = [b.dataset.photo, b.dataset.video].filter(Boolean); if (files.length) await sb.storage.from('photos').remove(files);
  const m = pubMap(); for (const d in m) if (m[d] === b.dataset.del) setPub(d, null);
  renderPub(); loadFeed(); loadMyWorkouts();
});
$('team-ref').onclick = loadFeed;
$('team-chip').onclick = () => openTeamSheet();
$('feed-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-ft]'); if (!b || b.dataset.ft === feedTab) return;
  feedTab = b.dataset.ft; $('feed-tabs').querySelectorAll('[data-ft]').forEach(x => x.classList.toggle('on', x === b)); loaded = false; loadFeed();
});
let mealPhoto = null;
function renderMealPub() {
  const box = $('mpub'); if (!box) return;
  box.hidden = !(configured && user && me);
  if (box.hidden) return;
  const ms = K.dayMeals(), kcal = Math.round(ms.reduce((a, m) => a + (+m.kcal || 0), 0)), prot = Math.round(ms.reduce((a, m) => a + (+m.p || 0), 0));
  const t = curTeam();
  $('mpub-sum').innerHTML = ms.length ? `<b>${ms.length}</b> ${ms.length === 1 ? 'posiłek' : ms.length < 5 ? 'posiłki' : 'posiłków'} · <b>${fmt(kcal)} kcal</b> · <b>${prot} g</b> białka${t ? ` · zobaczy ekipa „${esc(t.name)}”` : ''}` : 'Najpierw dodaj posiłki z tego dnia, a potem pokaż je ekipie.';
  $('mpub-go').disabled = !ms.length;
  $('mpub-go').textContent = mealMap()[pubMealKey()] ? 'Zaktualizuj post z jedzeniem' : 'Opublikuj jedzenie';
}
$('mpub-photo').addEventListener('change', async e => {
  const f = e.target.files[0]; mealPhoto = null; $('mpub-prev').hidden = true; if (!f) return;
  try { mealPhoto = await shrink(f); $('mpub-prev').src = URL.createObjectURL(mealPhoto); $('mpub-prev').hidden = false; $('lb-mphoto').classList.add('on') } catch { $('mpub-msg').textContent = 'Nie udało się wczytać zdjęcia.' }
});
$('mpub-go').addEventListener('click', async () => {
  const msg = $('mpub-msg'), go = $('mpub-go'), ms = K.dayMeals();
  if (!ms.length) return;
  if (billBlocked()) { msg.textContent = 'Dostęp ekipy wygasł, więc nie można publikować. Szczegóły w zakładce ekipy.'; return }
  if (!mealsOn) { msg.textContent = 'Posty z jedzeniem zadziałają po wklejeniu krótkiego SQL w Supabase (instrukcja w czacie).'; return }
  go.disabled = true; msg.textContent = 'Publikuję…';
  try {
    const key = pubMealKey(), map = mealMap();
    const snap = ms.slice(0, 40).map(m => ({ name: String(m.name || '').slice(0, 80), kcal: Math.round(+m.kcal || 0), p: Math.round((+m.p || 0) * 10) / 10, c: Math.round((+m.c || 0) * 10) / 10, f: Math.round((+m.f || 0) * 10) / 10, type: m.type || '' }));
    const row = { done_on: K.day(), type: 'meal', meals: snap, meals_goal: Math.round(+K.goals().goal || 0) || null, note: $('mpub-note').value.trim() || null };
    let id = map[key], oldPhoto = null;
    if (id) { const { data } = await sb.from('workouts').select('id,photo_path').eq('id', id).maybeSingle(); if (!data) id = null; else oldPhoto = data.photo_path }
    if (id) { if (!row.note) delete row.note; const r = await sb.from('workouts').update(row).eq('id', id); if (r.error) throw r.error }
    else { if (teamsOn && team) row.team_id = team; const r = await sb.from('workouts').insert(row).select('id').single(); if (r.error) throw r.error; id = r.data.id }
    map[key] = id; LS.set('kis-pubm', JSON.stringify(map));
    if (mealPhoto) {
      msg.textContent = 'Wysyłam zdjęcie…';
      const path = `${user.id}/${id}-m${Date.now()}.jpg`;
      const up = await sb.storage.from('photos').upload(path, mealPhoto, { contentType: 'image/jpeg' }); if (up.error) throw up.error;
      const u = await sb.from('workouts').update({ photo_path: path }).eq('id', id); if (u.error) throw u.error;
      if (oldPhoto) sb.storage.from('photos').remove([oldPhoto]).catch(() => {});
    }
    mealPhoto = null; $('mpub-photo').value = ''; $('mpub-prev').hidden = true; $('mpub-note').value = '';
    msg.innerHTML = 'Opublikowano. Zobacz w zakładce <a href="#ekipa">ekipy</a> → Jedzenie.';
    loaded = false; renderMealPub();
  } catch (err) { msg.textContent = /type|meals/.test(String(err && err.message)) ? 'Baza nie ma jeszcze pól na jedzenie. Wklej SQL z czatu.' : errText(err) }
  go.disabled = false;
});
addEventListener('kis-render', () => renderMealPub());
$('team-gym').onchange = loadFeed;

// ---------- reakcje (lubię to, serce) i komentarze ----------
const RX = new Map(), CM = new Map(), cmOpen = new Set(), cmAll = new Set();
const ICON = {
  heart: '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M12 20.5s-7.6-4.6-9.5-9.2C1 7.6 3.3 4 7 4c2.1 0 3.6 1.2 5 3 1.4-1.8 2.9-3 5-3 3.7 0 6 3.6 4.5 7.3-1.9 4.6-9.5 9.2-9.5 9.2z"/></svg>',
  cm: '<svg viewBox="0 0 24 24" width="27" height="27" aria-hidden="true"><path d="M20.5 11.6a8.4 8.4 0 0 1-12.3 7.5L3.5 20.5l1.5-4.4A8.4 8.4 0 1 1 20.5 11.6z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>'
};
// polubienie = serce albo stare „lubię to”
const likers = r => new Set([...(r.like || []), ...(r.heart || [])]);
const ago = t => {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return 'teraz'; if (s < 3600) return Math.floor(s / 60) + ' min'; if (s < 86400) return Math.floor(s / 3600) + ' godz.';
  if (s < 7 * 86400) return Math.floor(s / 86400) + ' d'; return new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' });
};
async function fillRx(ids) {
  ids = [...new Set(ids)].filter(Boolean);
  if (!ids.length || !sb || !user) return;
  try {
    const [r, c] = await Promise.all([
      sb.from('reactions').select('workout_id,user_id,kind').in('workout_id', ids),
      sb.from('comments').select('id,workout_id,user_id,body,created_at').in('workout_id', ids).order('created_at')
    ]);
    if (r.error) throw r.error;
    if (c.error) throw c.error;
    ids.forEach(id => { RX.set(id, { like: new Set(), heart: new Set() }); CM.set(id, []) });
    r.data.forEach(x => { const o = RX.get(x.workout_id); if (o && o[x.kind]) o[x.kind].add(x.user_id) });
    c.data.forEach(x => { const l = CM.get(x.workout_id); if (l) l.push(x) });
  } catch { ids.forEach(id => { if (!RX.has(id)) { RX.set(id, { like: new Set(), heart: new Set() }); CM.set(id, []) } }) }
  ids.forEach(drawRx);
}
function drawRx(id) {
  const els = document.querySelectorAll(`[data-rx="${CSS.escape(id)}"]`);
  if (!els.length) return;
  const r = RX.get(id) || { like: new Set(), heart: new Set() }, cms = CM.get(id) || [];
  const L = [...likers(r)], on = L.includes(user.id);
  const nm = u => u === user.id ? 'Ty' : (who(u).first_name || '?');
  const ord = [...L.filter(u => u !== user.id), ...L.filter(u => u === user.id)], n = ord.length, o = n - 1;
  const likeTxt = !n ? '' : n === 1 ? (ord[0] === user.id ? 'Lubisz to' : `Lubi to <b>${esc(nm(ord[0]))}</b>`)
    : n === 2 ? `Lubią to <b>${esc(nm(ord[0]))}</b> i <b>${esc(nm(ord[1]))}</b>`
    : `Lubią to <b>${esc(nm(ord[0]))}</b> i <b>${o} ${o % 10 >= 2 && o % 10 <= 4 && (o % 100 < 10 || o % 100 >= 20) ? 'inne osoby' : 'innych osób'}</b>`;
  const faces = ord.slice(0, 3).map(u => { const p = who(u); return avatar(p, avUrls.get(p.avatar_path) || '', 'xs') }).join('');
  const shown = cmAll.has(id) ? cms : cms.slice(-2);
  const me_ = me || {}, myAv = avatar(me_, myAvatar, 'xs');
  const html = `<div class="rx-bar">
      <button type="button" class="ig-b heart${on ? ' on' : ''}" data-like="${esc(id)}" aria-pressed="${on}" aria-label="${on ? 'Cofnij polubienie' : 'Polub'}">${ICON.heart}</button>
      <button type="button" class="ig-b cm" data-cmo="${esc(id)}" aria-label="Skomentuj">${ICON.cm}</button>
    </div>
    ${likeTxt ? `<p class="ig-likes">${faces ? `<span class="ig-faces">${faces}</span>` : ''}<span>${likeTxt}</span></p>` : ''}
    ${cms.length > shown.length ? `<button type="button" class="ig-more" data-cmall="${esc(id)}">Zobacz wszystkie komentarze (${cms.length})</button>` : ''}
    ${shown.map(c => `<div class="ig-c"><p><button type="button" class="ig-n" data-prof="${esc(c.user_id)}">${esc(c.user_id === user.id ? (me_.first_name || 'Ty') : fullName(who(c.user_id)))}</button> ${esc(c.body)}</p><small>${esc(ago(c.created_at))}${c.user_id === user.id ? ` · <button type="button" class="ig-del" data-cmdel="${esc(c.id)}" data-w="${esc(id)}">Usuń</button>` : ''}</small></div>`).join('')}
    <form class="ig-f" data-w="${esc(id)}">${myAv}<input maxlength="500" placeholder="Dodaj komentarz…" aria-label="Dodaj komentarz" enterkeyhint="send"><button type="submit" disabled>Opublikuj</button></form>`;
  els.forEach(el => {
    const old = el.querySelector('.ig-f input'), keep = old && old.value, foc = old && document.activeElement === old;
    el.innerHTML = html;
    if (keep) { const ni = el.querySelector('.ig-f input'); ni.value = keep; el.querySelector('.ig-f button').disabled = false; if (foc) ni.focus() }
  });
}
const notify = body => sb.functions.invoke('notify', { body }).catch(() => {});
async function setLike(id, want, fromTap) {
  const r = RX.get(id); if (!r) return;
  const had = likers(r).has(user.id);
  if (want === had) return;
  if (want) r.heart.add(user.id); else { r.heart.delete(user.id); r.like.delete(user.id) }
  drawRx(id);
  const q = want ? await sb.from('reactions').insert({ workout_id: id, kind: 'heart' })
    : await sb.from('reactions').delete().eq('workout_id', id).eq('user_id', user.id).in('kind', ['heart', 'like']);
  if (q.error && !/duplicate/i.test(q.error.message || '')) { if (want) r.heart.delete(user.id); else r.heart.add(user.id); drawRx(id); return }
  if (want) { const w = postCache.get(id); if (w && w.user_id !== user.id) notify({ type: 'like', workout_id: id }) }
}
function heartBurst(post, x, y) {
  const h = document.createElement('span'); h.className = 'ig-burst'; h.innerHTML = ICON.heart;
  const r = post.getBoundingClientRect(); h.style.left = (x - r.left) + 'px'; h.style.top = (y - r.top) + 'px';
  post.appendChild(h); setTimeout(() => h.remove(), 900);
}
// podwójne stuknięcie w post = polub
let lastTap = { t: 0, x: 0, y: 0, el: null };
document.addEventListener('pointerup', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const post = e.target.closest('.post'); if (!post || !user) return;
  if (e.target.closest('button,a,input,textarea,video,form,label,select,.ig-c')) return;
  const rx = post.querySelector('[data-rx]'); if (!rx) return;
  const now = Date.now();
  if (lastTap.el === post && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
    lastTap = { t: 0, x: 0, y: 0, el: null };
    heartBurst(post, e.clientX, e.clientY); setLike(rx.dataset.rx, true, true);
    if (navigator.vibrate) navigator.vibrate(15);
  } else lastTap = { t: now, x: e.clientX, y: e.clientY, el: post };
});
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-like],[data-cmo],[data-cmall],[data-cmdel]');
  if (!b || !user || !sb) return;
  const id = b.dataset.w || b.dataset.like || b.dataset.cmo || b.dataset.cmall;
  if (b.dataset.like) { const on = likers(RX.get(id) || {}).has(user.id); setLike(id, !on); if (!on) { b.classList.add('pop'); } return }
  if (b.dataset.cmo) { const inp = b.closest('[data-rx]').querySelector('.ig-f input'); if (inp) inp.focus(); return }
  if (b.dataset.cmall) { cmAll.add(id); drawRx(id); return }
  if (b.dataset.cmdel) {
    const l = CM.get(id) || [], i = l.findIndex(c => c.id === b.dataset.cmdel); if (i < 0) return;
    const [c] = l.splice(i, 1); drawRx(id);
    const r = await sb.from('comments').delete().eq('id', c.id);
    if (r.error) { l.splice(i, 0, c); drawRx(id) }
  }
});
document.addEventListener('input', e => { const f = e.target.closest('.ig-f'); if (f) f.querySelector('button').disabled = !e.target.value.trim() });
document.addEventListener('submit', async e => {
  const f = e.target.closest('.ig-f'); if (!f) return;
  e.preventDefault();
  const id = f.dataset.w, inp = f.querySelector('input'), body = inp.value.trim(); if (!body) return;
  inp.disabled = true; f.querySelector('button').disabled = true;
  const r = await sb.from('comments').insert({ workout_id: id, body: body.slice(0, 500) }).select('id,workout_id,user_id,body,created_at').single();
  if (r.error) { inp.disabled = false; inp.placeholder = errText(r.error); return }
  inp.value = '';
  if (!CM.has(id)) CM.set(id, []);
  CM.get(id).push(r.data); cmAll.add(id); drawRx(id);
  const w = postCache.get(id); if (w && w.user_id !== user.id) notify({ type: 'comment', comment_id: r.data.id });
});

// ---------- publikowanie treningu ----------
const KINDS = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Full body', 'Klata', 'Plecy', 'Nogi', 'Barki', 'Ramiona', 'Cardio', 'Kickboxing', 'Boks', 'BJJ', 'Zapasy', 'MMA', 'Bieganie', 'Rower', 'Pływanie', 'Spacer'];
const DIST = ['Bieganie', 'Rower', 'Pływanie', 'Spacer', 'Cardio'];
// opis aktywności: rodzaj · dystans · czas · tempo/prędkość
function kindLabel(w, withKind = true) {
  const km = +w.distance_km || 0, min = +w.duration_min || 0, parts = [withKind ? w.kind || '' : ''];
  if (km) parts.push(f1(km) + ' km');
  if (min) parts.push(min + ' min');
  if (km && min && /^(Bieganie|Spacer)$/.test(w.kind)) { const p = min / km; parts.push(Math.floor(p) + ':' + String(Math.round((p % 1) * 60)).padStart(2, '0') + ' /km') }
  if (km && min && w.kind === 'Rower') parts.push(f1(Math.round(km / (min / 60) * 10) / 10) + ' km/h');
  return parts.filter(Boolean).join(' · ');
}
const KIND_GROUP = k => /^(Kickboxing|Boks|BJJ|Zapasy|MMA)$/.test(k) ? 'Sporty walki' : /^(Bieganie|Rower|Pływanie|Spacer|Cardio)$/.test(k) ? 'Cardio' : 'Siłownia';
const kindItems = () => ['Siłownia', 'Sporty walki', 'Cardio'].flatMap(g => KINDS.filter(k => KIND_GROUP(k) === g).map(k => ({ n: k, a: g })));
const pubKindVal = () => clean($('pub-kind').value);
function renderPubKinds() { $('pub-km-l').hidden = !DIST.includes(pubKindVal()) }
listPicker($('pub-kind'), { items: kindItems, newWord: 'własnego rodzaju' });
listPicker($('pl-kind'), { items: kindItems, newWord: 'własnego rodzaju' });
$('pub-kind').addEventListener('input', () => { $('pub-msg').textContent = ''; renderPubKinds() });
gymPicker($('pub-gym')); gymPicker($('pl-gym'));

let photoBlob = null, videoFile = null;
const videoLen = file => new Promise(ok => { const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.onloadedmetadata = () => { ok(v.duration); URL.revokeObjectURL(v.src) }; v.onerror = () => ok(NaN); v.src = URL.createObjectURL(file); setTimeout(() => ok(NaN), 8000) });
// klucz posta: dzień, a dla 2., 3. treningu tego dnia dzień#numer
const pubKey = () => { const n = K.sess ? K.sess() : 1; return n > 1 ? K.day() + '#' + n : K.day() };
function renderPub() {
  const sets = K.sets(), box = $('pub'), off = $('pub-off'), f = $('pub-f');
  box.hidden = !sets.length && !(configured && user && me);
  if (box.hidden) return;
  $('pub-h').textContent = sets.length ? 'Pokaż ten trening ekipie' : 'Opublikuj trening';
  if (!configured) { off.textContent = 'Publikowanie zadziała, gdy ekipa zostanie podłączona (zakładka Gruszczyńscy).'; f.hidden = true; return }
  if (!user || !me) { off.textContent = 'Zaloguj się, żeby pokazać ten trening ekipie.'; f.hidden = true; return }
  off.textContent = ''; f.hidden = false;
  // które ćwiczenia z dnia idą do posta + nowy post czy aktualizacja
  const exs = []; sets.forEach(x => { const e = exs.find(y => norm(y.n) === norm(x.ex)); if (e) e.c++; else exs.push({ n: x.ex, c: 1 }) });
  const box2 = $('pub-exs'), key = K.day() + '|' + exs.map(e => norm(e.n)).join(',');
  if (box2.dataset.key !== key) {
    const prev = new Set([...box2.querySelectorAll('input:not(:checked)')].map(i => i.value));
    box2.dataset.key = key;
    box2.innerHTML = exs.length > 1 ? '<span class="lbl2">Ćwiczenia w poście</span>' + exs.map(e => `<label><input type="checkbox" value="${esc(norm(e.n))}"${prev.has(norm(e.n)) ? '' : ' checked'}>${esc(e.n)}<small>${e.c} ${serie(e.c)}</small></label>`).join('') : '';
  }
  box2.hidden = exs.length < 2;
  const had = !!pubMap()[pubKey()], multi = K.sessCount && K.sessCount() > 1;
  $('pub-h').textContent = (sets.length ? 'Pokaż ten trening ekipie' : 'Opublikuj trening') + (multi ? ` (${K.sess()}. trening)` : '');
  $('pub-go').textContent = had ? (multi ? `Zaktualizuj post z ${K.sess()}. treningu` : 'Zaktualizuj opublikowany trening') : 'Opublikuj trening';
  if (!$('pub-gym').value) $('pub-gym').value = LS.get('kis-gym') || '';
  renderPubKinds();
}

$('pub-photo').addEventListener('change', async e => {
  const f = e.target.files[0], prev = $('pub-prev');
  photoBlob = null; prev.hidden = true;
  if (!f) return;
  try { photoBlob = await shrink(f); prev.src = URL.createObjectURL(photoBlob); prev.hidden = false; $('lb-photo').classList.add('on') }
  catch { $('pub-msg').textContent = 'Nie udało się wczytać zdjęcia. Spróbuj innego.' }
});

$('pub-video').addEventListener('change', async e => {
  const f = e.target.files[0], prev = $('pub-vprev'), msg = $('pub-msg');
  videoFile = null; prev.hidden = true; prev.removeAttribute('src');
  if (!f) return;
  if (f.size > 50 * 1024 * 1024) { msg.textContent = `Filmik ma ${Math.round(f.size / 1048576)} MB, a limit to 50 MB. Nagraj krótszy albo w niższej jakości (np. 1080p).`; e.target.value = ''; return }
  const len = await videoLen(f);
  if (isFinite(len) && len > 15.5) { msg.textContent = `Filmik ma ${Math.round(len)} s, a maksimum to 15 s. Przytnij go w Zdjęciach (Edytuj) i wybierz ponownie.`; e.target.value = ''; return }
  videoFile = f; prev.src = URL.createObjectURL(f); prev.hidden = false; $('lb-video').classList.add('on');
  msg.textContent = isFinite(len) ? `Filmik: ${Math.round(len)} s, ${Math.max(1, Math.round(f.size / 1048576))} MB.` : '';
});

$('pub-f').addEventListener('submit', async e => {
  e.preventDefault();
  const day = K.day(), msg = $('pub-msg'), go = $('pub-go');
  if (!user) return;
  if (billBlocked()) { msg.textContent = 'Dostęp ekipy wygasł, więc nie można publikować. Szczegóły w zakładce ekipy.'; return }
  const off = new Set([...$('pub-exs').querySelectorAll('input:not(:checked)')].map(i => i.value));
  const sets = K.sets().filter(x => $('pub-exs').hidden || !off.has(norm(x.ex)));
  if (K.sets().length && !sets.length) { msg.textContent = 'Zaznacz przynajmniej jedno ćwiczenie do posta.'; return }
  const kind = pubKindVal().slice(0, 30) || null, dur = Math.round(+$('pub-dur').value) || null;
  const km = DIST.includes(kind) ? Math.round(parseFloat(String($('pub-km').value).replace(',', '.')) * 100) / 100 || null : null;
  if (km != null && !(km > 0 && km < 1000)) { msg.textContent = 'Dystans: wpisz liczbę kilometrów, np. 5,2.'; return }
  if (!sets.length && !kind) { msg.textContent = 'Wybierz rodzaj treningu albo zapisz serie powyżej.'; return }
  if (dur && (dur < 1 || dur > 600)) { msg.textContent = 'Czas treningu: od 1 do 600 minut.'; return }
  const gym = clean($('pub-gym').value) || null, note = $('pub-note').value.trim() || null;
  const known = gym && gyms.find(g => norm(g) === norm(gym));
  go.disabled = true; msg.textContent = 'Publikuję…';
  try {
    const pk = pubKey();
    let id = pubMap()[pk], oldPhoto = null, oldVideo = null, isNew = false;
    if (id) {
      const { data } = await sb.from('workouts').select('*').eq('id', id).maybeSingle();
      if (!data) id = null; else { oldPhoto = data.photo_path; oldVideo = data.video_path }
    }
    const row = { done_on: day, gym: known || gym, note, kind, duration_min: dur };
    if (teamsOn && team && !id) row.team_id = team;
    if (km) row.distance_km = km;
    if (id) {
      const r = await sb.from('workouts').update(row).eq('id', id); if (r.error) throw r.error;
      const d = await sb.from('sets').delete().eq('workout_id', id); if (d.error) throw d.error;
    } else {
      const r = await sb.from('workouts').insert(row).select('id').single(); if (r.error) throw r.error;
      id = r.data.id; isNew = true;
    }
    setPub(pk, id);
    const ins = !sets.length ? {} : await insertSets(sets.map((s, i) => ({ workout_id: id, exercise: s.ex.slice(0, 60), weight: +s.w || 0, reps: Math.max(1, Math.round(+s.r || 1)), position: i, ...(s.drops && s.drops.length ? { drops: s.drops.map(d => [+d[0] || 0, Math.max(1, Math.round(+d[1] || 1))]) } : {}) })));
    if (ins.error) throw ins.error;
    if (photoBlob) {
      msg.textContent = 'Wysyłam zdjęcie…';
      const path = `${user.id}/${id}-${Date.now()}.jpg`;
      const up = await sb.storage.from('photos').upload(path, photoBlob, { contentType: 'image/jpeg' });
      if (up.error) throw up.error;
      const u = await sb.from('workouts').update({ photo_path: path }).eq('id', id); if (u.error) throw u.error;
      if (oldPhoto) await sb.storage.from('photos').remove([oldPhoto]);
    }
    if (videoFile) {
      msg.textContent = 'Wysyłam filmik… (może chwilę potrwać)';
      const ext = (videoFile.name.match(/\.(mp4|mov|webm|m4v)$/i) || [, 'mp4'])[1].toLowerCase();
      const path = `${user.id}/${id}-v${Date.now()}.${ext}`;
      const ct = videoFile.type || (ext === 'mov' ? 'video/quicktime' : 'video/mp4');
      const up = await sb.storage.from('photos').upload(path, videoFile, { contentType: ct });
      if (up.error) throw /mime|type|size|large/i.test(up.error.message || '') ? new Error('Serwer nie przyjął filmiku (' + up.error.message + '). Sprawdź, czy wklejony jest SQL dla filmików.') : up.error;
      const u = await sb.from('workouts').update({ video_path: path }).eq('id', id);
      if (u.error) throw /video_path/.test(u.error.message || '') ? new Error('Baza nie ma jeszcze pola na filmiki. Wklej SQL z czatu.') : u.error;
      if (oldVideo) await sb.storage.from('photos').remove([oldVideo]);
    }
    if (gym) LS.set('kis-gym', known || gym);
    photoBlob = null; $('pub-photo').value = ''; $('pub-prev').hidden = true; videoFile = null; $('pub-video').value = ''; $('pub-vprev').hidden = true; $('pub-vprev').removeAttribute('src'); $('pub-note').value = ''; $('pub-dur').value = ''; $('pub-km').value = ''; $('pub-kind').value = ''; $('lb-photo').classList.remove('on'); $('lb-video').classList.remove('on'); if (gym) addKnownGyms([known || gym]);
    msg.innerHTML = 'Opublikowano. Zobacz w zakładce <a href="#ekipa">Gruszczyńscy</a>.';
    if (dropsMissing && sets.some(x => x.drops && x.drops.length)) msg.innerHTML += ' Zrzuty z dropsetu nie zapisały się w bazie: wklej SQL z czatu.';
    if (isNew) sb.functions.invoke('notify', { body: { workout_id: id } }).catch(() => {});
    checkNewBadges().then(nw => { if (nw.length) { const p = document.createElement('p'); p.className = 'new-bd'; p.textContent = (nw.length > 1 ? 'Nowe odznaki: ' : 'Nowa odznaka: ') + nw.map(x => x.t).join(', ') + '! Zobacz w swoim profilu.'; msg.after(p); setTimeout(() => p.remove(), 12000) } });
    renderPub(); loaded = false; dtAt = 0; loadMyWorkouts();
  } catch (err) { msg.textContent = errText(err) }
  go.disabled = false;
});

addEventListener('kis-render', () => { renderPub(); renderHist() });
const stale = () => Date.now() - feedAt > 60000;
addEventListener('kis-view', e => { view = e.detail; if (view === 'dzis') loadTodayTeam(); if (view === 'ekipa' && user && me && (!loaded || stale())) loadFeed(); if (view === 'plan') loadPlans() });
// po powrocie do aplikacji (z tła) dociągnij świeże treningi ekipy
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !(user && me) || !stale()) return;
  if (view === 'ekipa') loadFeed(); else if (view === 'dzis') loadTodayTeam(); else if (view === 'plan') loadPlans();
});

// ---------- edycja opublikowanego treningu ----------
const ED = { w: null, photo: null, video: null, dropPhoto: false, dropVideo: false };
const ed = document.createElement('div'); ed.id = 'ed'; ed.hidden = true; ed.setAttribute('role', 'dialog'); ed.setAttribute('aria-modal', 'true'); ed.setAttribute('aria-labelledby', 'ed-h');
ed.innerHTML = `<form class="ed-in" id="ed-f" autocomplete="off">
  <div class="ed-top"><h2 id="ed-h">Edytuj trening</h2><button type="button" class="sh-x" id="ed-x" aria-label="Zamknij">${IC('x')}</button></div>
  <p class="note" id="ed-when"></p>
  <h3>Zdjęcie i filmik</h3>
  <div class="ed-media">
   <div class="ed-m"><img id="ed-img" alt="Zdjęcie treningu" hidden><p class="note" id="ed-noimg">Bez zdjęcia</p>
    <div class="ed-mb"><label for="ed-photo" class="ed-btn" id="ed-lp">Dodaj zdjęcie</label><input type="file" id="ed-photo" accept="image/*" hidden><button type="button" class="ed-btn ed-rm" id="ed-rmp" hidden>Usuń</button></div></div>
   <div class="ed-m"><video id="ed-vid" muted playsinline controls hidden></video><p class="note" id="ed-novid">Bez filmiku</p>
    <div class="ed-mb"><label for="ed-video" class="ed-btn" id="ed-lv">Dodaj filmik</label><input type="file" id="ed-video" accept="video/*" hidden><button type="button" class="ed-btn ed-rm" id="ed-rmv" hidden>Usuń</button></div></div>
  </div>
  <h3>Szczegóły</h3>
  <div class="ed-g">
   <label class="grow">Rodzaj treningu<input id="ed-kind" maxlength="30" placeholder="np. Push, BJJ, Bieganie"></label>
   <label>Czas (min)<input id="ed-dur" type="number" inputmode="numeric" min="1" max="600"></label>
   <label id="ed-km-l" hidden>Dystans (km)<input id="ed-km" inputmode="decimal" maxlength="6"></label>
   <label class="grow">Siłownia<input id="ed-gym" maxlength="60" placeholder="Gdzie trenowałeś?"></label>
   <label class="grow">Opis<textarea id="ed-note" maxlength="500" rows="3"></textarea></label>
  </div>
  <h3>Serie</h3>
  <div id="ed-sets"></div>
  <button type="button" class="ed-add" id="ed-add">${IC('plus')}Dodaj serię</button>
  <p class="note" id="ed-msg" role="status"></p>
  <div class="ed-act"><button type="button" id="ed-cancel">Anuluj</button><button type="submit" class="pri" id="ed-go">Zapisz zmiany</button></div>
 </form>`;
document.body.appendChild(ed);
listPicker($('ed-kind'), { items: kindItems, newWord: 'własnego rodzaju' });
gymPicker($('ed-gym'));
const edKm = () => { $('ed-km-l').hidden = !DIST.includes(clean($('ed-kind').value)) };
$('ed-kind').addEventListener('input', edKm);
const setRow = s => `<div class="ed-s"${dropsOf(s).length ? ` data-drops="${esc(JSON.stringify(dropsOf(s)))}" title="dropset: ${esc(dropsOf(s).map(d => d[0] + '×' + d[1]).join(' → '))}"` : ''}><input class="ed-ex" maxlength="60" value="${esc(s.exercise || '')}" placeholder="Ćwiczenie" aria-label="Ćwiczenie"><input class="ed-w" type="text" inputmode="decimal" autocomplete="off" min="0" step="any" value="${s.weight != null ? +s.weight : ''}" placeholder="kg" aria-label="Ciężar kg"><input class="ed-r" type="number" inputmode="numeric" min="1" value="${s.reps != null ? +s.reps : ''}" placeholder="powt." aria-label="Powtórzenia"><button type="button" class="ed-sx" aria-label="Usuń serię">${IC('x')}</button></div>`;
function edMedia() {
  const img = $('ed-img'), vid = $('ed-vid');
  const hasP = !!ED.photo || (!ED.dropPhoto && !!ED.w.photo_path), hasV = !!ED.video || (!ED.dropVideo && !!ED.w.video_path);
  img.hidden = !hasP; $('ed-noimg').hidden = hasP; $('ed-rmp').hidden = !hasP; $('ed-lp').textContent = hasP ? 'Zmień zdjęcie' : 'Dodaj zdjęcie';
  vid.hidden = !hasV; $('ed-novid').hidden = hasV; $('ed-rmv').hidden = !hasV; $('ed-lv').textContent = hasV ? 'Zmień filmik' : 'Dodaj filmik';
}
async function openEdit(id) {
  let w = postCache.get(id);
  const r = await sb.from('workouts').select('*,sets(*)').eq('id', id).maybeSingle();
  if (r.data) w = r.data;
  if (!w || w.user_id !== user.id || w.type === 'meal') return;
  Object.assign(ED, { w, photo: null, video: null, dropPhoto: false, dropVideo: false });
  $('ed-when').textContent = 'Trening z ' + K.parse(w.done_on).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }) + '.';
  $('ed-kind').value = w.kind || ''; $('ed-dur').value = w.duration_min || ''; $('ed-km').value = w.distance_km ? String(+w.distance_km).replace('.', ',') : '';
  $('ed-gym').value = w.gym || ''; $('ed-note').value = w.note || ''; $('ed-msg').textContent = ''; edKm();
  $('ed-sets').innerHTML = (w.sets || []).slice().sort((a, b) => a.position - b.position).map(setRow).join('');
  const urls = await signed([w.photo_path, w.video_path]);
  $('ed-img').src = (w.photo_path && urls.get(w.photo_path)) || ''; const v = $('ed-vid'); if (w.video_path && urls.get(w.video_path)) v.src = urls.get(w.video_path) + '#t=0.1'; else v.removeAttribute('src');
  edMedia();
  ed.hidden = false; document.body.classList.add('locked'); ed.scrollTop = 0;
}
const closeEdit = () => { ed.hidden = true; if (sheet.hidden) document.body.classList.remove('locked'); $('ed-photo').value = ''; $('ed-video').value = '' };
$('ed-x').onclick = closeEdit; $('ed-cancel').onclick = closeEdit;
document.addEventListener('click', e => { const b = e.target.closest('[data-edit]'); if (b && user) { e.preventDefault(); openEdit(b.dataset.edit) } });
$('ed-photo').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try { ED.photo = await shrink(f); ED.dropPhoto = false; $('ed-img').src = URL.createObjectURL(ED.photo); edMedia() }
  catch { $('ed-msg').textContent = 'Nie udało się wczytać zdjęcia. Spróbuj innego.' }
});
$('ed-video').addEventListener('change', async e => {
  const f = e.target.files[0], msg = $('ed-msg'); if (!f) return;
  if (f.size > 50 * 1024 * 1024) { msg.textContent = `Filmik ma ${Math.round(f.size / 1048576)} MB, a limit to 50 MB.`; e.target.value = ''; return }
  const len = await videoLen(f);
  if (isFinite(len) && len > 15.5) { msg.textContent = `Filmik ma ${Math.round(len)} s, a maksimum to 15 s. Przytnij go w Zdjęciach (Edytuj) i wybierz ponownie.`; e.target.value = ''; return }
  ED.video = f; ED.dropVideo = false; $('ed-vid').src = URL.createObjectURL(f); msg.textContent = ''; edMedia();
});
$('ed-rmp').onclick = () => { ED.photo = null; ED.dropPhoto = true; $('ed-photo').value = ''; edMedia() };
$('ed-rmv').onclick = () => { ED.video = null; ED.dropVideo = true; $('ed-video').value = ''; $('ed-vid').pause(); edMedia() };
$('ed-add').onclick = () => {
  const last = [...$('ed-sets').querySelectorAll('.ed-s')].pop();
  $('ed-sets').insertAdjacentHTML('beforeend', setRow(last ? { exercise: last.querySelector('.ed-ex').value, weight: last.querySelector('.ed-w').value, reps: last.querySelector('.ed-r').value } : {}));
  [...$('ed-sets').querySelectorAll('.ed-ex')].pop().focus();
};
$('ed-sets').addEventListener('click', e => { const b = e.target.closest('.ed-sx'); if (b) b.parentElement.remove() });
$('ed-f').addEventListener('submit', async e => {
  e.preventDefault();
  const w = ED.w, msg = $('ed-msg'), go = $('ed-go');
  const kind = clean($('ed-kind').value).slice(0, 30) || null, dur = Math.round(+$('ed-dur').value) || null;
  const km = DIST.includes(kind) ? Math.round(parseFloat(String($('ed-km').value).replace(',', '.')) * 100) / 100 || null : null;
  if (km != null && !(km > 0 && km < 1000)) { msg.textContent = 'Dystans: wpisz liczbę kilometrów, np. 5,2.'; return }
  if (dur && (dur < 1 || dur > 600)) { msg.textContent = 'Czas treningu: od 1 do 600 minut.'; return }
  const sets = [];
  for (const r of $('ed-sets').querySelectorAll('.ed-s')) {
    const ex = clean(r.querySelector('.ed-ex').value), wt = parseFloat(String(r.querySelector('.ed-w').value).replace(',', '.')) || 0, rp = Math.round(+r.querySelector('.ed-r').value) || 0;
    if (!ex && !wt && !rp) continue;
    if (!ex || rp < 1 || wt < 0 || wt > 1000) { msg.textContent = 'Każda seria potrzebuje nazwy ćwiczenia i liczby powtórzeń.'; r.querySelector(!ex ? '.ed-ex' : '.ed-r').focus(); return }
    let dr = null; try { dr = r.dataset.drops ? JSON.parse(r.dataset.drops) : null } catch {}
    sets.push({ exercise: ex.slice(0, 60), weight: wt, reps: rp, ...(dr && dr.length ? { drops: dr } : {}) });
  }
  if (!sets.length && !kind) { msg.textContent = 'Wpisz rodzaj treningu albo zostaw choć jedną serię.'; return }
  const gym = clean($('ed-gym').value) || null, known = gym && gyms.find(g => norm(g) === norm(gym));
  go.disabled = true; msg.textContent = 'Zapisuję…';
  const rm = [];
  try {
    const row = { kind, duration_min: dur, distance_km: km, gym: known || gym, note: $('ed-note').value.trim() || null };
    if (ED.photo) {
      msg.textContent = 'Wysyłam zdjęcie…';
      const path = `${user.id}/${w.id}-${Date.now()}.jpg`;
      const up = await sb.storage.from('photos').upload(path, ED.photo, { contentType: 'image/jpeg' }); if (up.error) throw up.error;
      row.photo_path = path; if (w.photo_path) rm.push(w.photo_path);
    } else if (ED.dropPhoto && w.photo_path) { row.photo_path = null; rm.push(w.photo_path) }
    if (ED.video) {
      msg.textContent = 'Wysyłam filmik… (może chwilę potrwać)';
      const ext = (ED.video.name.match(/\.(mp4|mov|webm|m4v)$/i) || [, 'mp4'])[1].toLowerCase();
      const path = `${user.id}/${w.id}-v${Date.now()}.${ext}`;
      const up = await sb.storage.from('photos').upload(path, ED.video, { contentType: ED.video.type || (ext === 'mov' ? 'video/quicktime' : 'video/mp4') }); if (up.error) throw up.error;
      row.video_path = path; if (w.video_path) rm.push(w.video_path);
    } else if (ED.dropVideo && w.video_path) { row.video_path = null; rm.push(w.video_path) }
    msg.textContent = 'Zapisuję…';
    const u = await sb.from('workouts').update(row).eq('id', w.id); if (u.error) throw u.error;
    const oldSets = JSON.stringify((w.sets || []).slice().sort((a, b) => a.position - b.position).map(x => [x.exercise, +x.weight, +x.reps]));
    if (oldSets !== JSON.stringify(sets.map(x => [x.exercise, x.weight, x.reps]))) {
      const d = await sb.from('sets').delete().eq('workout_id', w.id); if (d.error) throw d.error;
      if (sets.length) { const i = await insertSets(sets.map((x, n) => ({ ...x, workout_id: w.id, position: n }))); if (i.error) throw i.error }
    }
    if (rm.length) sb.storage.from('photos').remove(rm).catch(() => {});
    if (gym) LS.set('kis-gym', known || gym);
    closeEdit();
    loaded = false; dtAt = 0; loadMyWorkouts();
    if (view === 'ekipa') loadFeed(); else if (view === 'dzis') loadTodayTeam(true);
    if (!sheet.hidden && $('pf-list')) openProfile(w.user_id);
    checkNewBadges().catch(() => {});
  } catch (err) { msg.textContent = errText(err) }
  go.disabled = false;
});

// ---------- plan: przedziały czasu i z kim się pokrywasz ----------

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x };
const monday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x };
const hm = t => t ? String(t).slice(0, 5) : '';
const capF = s => s.charAt(0).toUpperCase() + s.slice(1);
const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0) };
const mHM = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const span = p => { const a = toMin(p.start_time); return [a, p.end_time ? toMin(p.end_time) : Math.min(a + 90, 1440)] };
const osoby = n => n === 1 ? 'osoba' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'osoby' : 'osób';
// plan może mieć kilka siłowni: zapisane w jednym polu, rozdzielone „ | ”
const GSEP = ' | ';
const gymsOf = g => String(g || '').split('|').map(x => x.trim()).filter(Boolean);
const gymsTxt = g => gymsOf(g).join(' lub ');
const commonGyms = (a, b) => { const B = gymsOf(b).map(norm); return gymsOf(a).filter(x => B.includes(norm(x))) };
const sameGym = (a, b) => commonGyms(a, b).length > 0;
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
let wkStart = monday(new Date()), selDay = K.key(new Date()), plans = [], plEdit = null, plUrls = new Map();


function planGate() {
  const ok = configured && user && me;
  $('pl-ui').hidden = !ok;
  $('pl-off').textContent = !configured ? 'Kalendarz ekipy zadziała, gdy ekipa zostanie podłączona (baza Supabase).' : ok ? '' : 'Zaloguj się, żeby zobaczyć kalendarz ekipy.';
}
// Moje przedziały vs cudze: wspólny czas
function overlapsFor(day) {
  const list = plans.filter(p => p.day === day), mine = list.filter(p => p.user_id === user.id), out = [];
  for (const o of list) {
    if (o.user_id === user.id) continue;
    const [a2, b2] = span(o);
    for (const m of mine) {
      const [a1, b1] = span(m), s = Math.max(a1, a2), e = Math.min(b1, b2);
      if (e - s >= 15) { const cg = commonGyms(o.gym, m.gym); out.push({ o, m, s, e, gym: cg.length > 0, cg, kind: norm(o.kind) === norm(m.kind) }) }
    }
  }
  return out;
}
function renderWeek() {
  const f = d => d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }), today = K.key(new Date());
  const cur = K.key(wkStart) === K.key(monday(new Date()));
  $('pl-range').textContent = (cur ? 'Ten tydzień · ' : '') + f(wkStart) + ' – ' + f(addDays(wkStart, 6));
  $('pl-days').innerHTML = [...Array(7)].map((_, i) => {
    const d = addDays(wkStart, i), k = K.key(d), l = plans.filter(p => p.day === k);
    const people = new Set(l.map(p => p.user_id)).size, match = user && overlapsFor(k).length > 0;
    return `<button type="button" data-d="${k}" class="${k === today ? 'today' : ''}${k === selDay ? ' sel' : ''}${match ? ' match' : ''}" aria-pressed="${k === selDay}" aria-label="${esc(d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }))}: ${people} ${osoby(people)}${match ? ', ktoś pokrywa się z Tobą' : ''}">${d.toLocaleDateString('pl-PL', { weekday: 'short' })}<b>${d.getDate()}</b><i>${people || ''}</i></button>`;
  }).join('');
}
// minione ogłoszenia znikają: dzień minął albo minęła godzina „do”
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() };
const alive = p => { const t = K.key(new Date()); return p.day > t || (p.day === t && span(p)[1] > nowMin()) };
function bestTime(list) {
  const people = new Map(); list.forEach(p => { if (!people.has(p.user_id)) people.set(p.user_id, []); people.get(p.user_id).push(span(p)) });
  if (people.size < 2) return '';
  let best = 0, segs = [];
  for (let t = 0; t < 1440; t += 15) {
    const n = [...people.values()].filter(sp => sp.some(([a, b]) => a <= t && b >= t + 15)).length;
    if (n > best) { best = n; segs = [[t, t + 15]] } else if (n === best && n > 0) { const l = segs[segs.length - 1]; if (l && l[1] === t) l[1] = t + 15; else segs.push([t, t + 15]) }
  }
  if (best < 2) return '';
  return `<div class="pl-best"><span>Najlepsza pora</span><b>${segs.map(([a, b]) => mHM(a) + '–' + mHM(b)).join(', ')}</b><small>${best} ${osoby(best)} naraz</small></div>`;
}
function planItem(p, ov) {
  const o = who(p.user_id), joins = (p.plan_joins || []).map(j => j.user_id);
  const mine = p.user_id === user.id, joined = joins.includes(user.id);
  const my = ov.filter(x => x.o.id === p.id), [, e] = span(p), live = p.day === K.key(new Date()) && span(p)[0] <= nowMin();
  return `<div class="pc${mine ? ' mine' : ''}${my.length ? ' ov' : ''}">
    <div class="pc-time"><b>${hm(p.start_time)}</b><small>do ${mHM(e)}</small>${live ? '<em>teraz</em>' : ''}</div>
    <div class="pc-body">
      <button type="button" class="pc-who" data-prof="${esc(p.user_id)}">${avatar(o, plUrls.get(o.avatar_path), 'sm')}<b>${esc(mine ? 'Ty' : fullName(o))}</b></button>
      <div class="pc-tags"><span>${esc(p.kind)}</span>${p.gym ? `<span>${IC('map-pin')} ${esc(gymsTxt(p.gym))}</span>` : ''}</div>
      ${p.note ? `<p class="pc-note">${esc(p.note)}</p>` : ''}
      ${my.length ? `<p class="pc-ovt">Razem z Tobą: ${my.map(x => mHM(x.s) + '–' + mHM(x.e) + (x.gym ? ' · ' + (x.cg.length === 1 ? x.cg[0] : 'wspólna siłownia') : '')).map(esc).join(', ')}</p>` : ''}
      ${joins.length ? `<p class="pc-join">${joins.map(id => { const q = who(id); return avatar(q, plUrls.get(q.avatar_path), 'xs') }).join('')}<span>Idzie: ${joins.map(id => esc(id === user.id ? 'Ty' : who(id).first_name || '?')).join(', ')}</span></p>` : ''}
      <div class="pc-act">${mine ? `<button type="button" data-ed="${esc(p.id)}">Edytuj</button><button type="button" data-rm="${esc(p.id)}">Usuń</button>`
        : joined ? `<button type="button" data-lv="${esc(p.id)}">Rezygnuję</button>` : `<button type="button" class="go" data-jn="${esc(p.id)}">Dołączam</button>`}</div>
    </div></div>`;
}
function timeline(list) {
  if (!list.length) return '';
  const mineSp = list.filter(p => p.user_id === user.id).map(span);
  let lo = Math.min(...list.map(p => span(p)[0])), hi = Math.max(...list.map(p => span(p)[1]));
  lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
  if (hi - lo < 240) { const c = (lo + hi) / 2; lo = Math.max(0, Math.floor((c - 120) / 60) * 60); hi = Math.min(1440, lo + 240) }
  const hours = (hi - lo) / 60, step = hours > 8 ? 2 : 1;
  const pct = m => ((m - lo) / (hi - lo) * 100).toFixed(2) + '%', w = (a, b) => ((b - a) / (hi - lo) * 100).toFixed(2) + '%';
  const grid = `style="--h:${hours}"`;
  const ticks = []; for (let t = lo; t <= hi; t += 60 * step) ticks.push(`<span style="left:${pct(t)}">${t / 60}${hours <= 4 ? ':00' : ''}</span>`);
  // ilu chętnych w każdym kwadransie
  const people = new Map(); list.forEach(p => { if (!people.has(p.user_id)) people.set(p.user_id, []); people.get(p.user_id).push(span(p)) });
  const segs = []; let best = 0;
  for (let t = lo; t < hi; t += 15) {
    const n = [...people.values()].filter(sp => sp.some(([a, b]) => a <= t && b >= t + 15)).length;
    best = Math.max(best, n);
    const last = segs[segs.length - 1];
    if (last && last.n === n) last.e = t + 15; else segs.push({ s: t, e: t + 15, n });
  }
  const peak = segs.filter(x => x.n === best && best > 1);
  const heat = segs.filter(x => x.n > 0).map(x => `<i class="tl-hs" style="left:${pct(x.s)};width:${w(x.s, x.e)};--o:${(0.18 + 0.82 * x.n / Math.max(best, 1)).toFixed(2)}">${(x.e - x.s) / (hi - lo) > 0.07 ? x.n : ''}</i>`).join('');
  const rows = list.slice().sort((x, y) => (y.user_id === user.id) - (x.user_id === user.id) || span(x)[0] - span(y)[0]).map(p => {
    const [a, b] = span(p), o = who(p.user_id), isMe = p.user_id === user.id, wide = (b - a) / (hi - lo) > 0.22;
    const ov = isMe ? '' : mineSp.map(([m1, m2]) => { const s = Math.max(a, m1), e = Math.min(b, m2); return e - s >= 15 ? `<i class="tl-ov" style="left:${pct(s)};width:${w(s, e)}"></i>` : '' }).join('');
    return `<div class="tl-row"><button type="button" class="tl-who" data-prof="${esc(p.user_id)}">${avatar(o, plUrls.get(o.avatar_path), 'sm')}<b>${esc(isMe ? 'Ty' : o.first_name || '?')}</b></button>
      <div class="tl-track" ${grid}><i class="tl-bar${isMe ? ' me' : ''}" style="left:${pct(a)};width:${w(a, b)}"></i>${ov}${wide ? `<span class="tl-t" style="left:${pct(a)};width:${w(a, b)}">${hm(p.start_time)}–${mHM(b)}</span>` : (b - lo) / (hi - lo) < 0.62 ? `<span class="tl-t out" style="left:calc(${pct(b)} + 6px)">${hm(p.start_time)}–${mHM(b)}</span>` : `<span class="tl-t out" style="right:calc(${(100 - (a - lo) / (hi - lo) * 100).toFixed(2)}% + 6px)">${hm(p.start_time)}–${mHM(b)}</span>`}</div></div>`;
  }).join('');
  return `<div class="tl" role="img" aria-label="Oś czasu: kto kiedy może trenować">
    ${peak.length ? `<p class="tl-best">Najwięcej osób naraz: <b>${best}</b> · ${peak.map(x => mHM(x.s) + '–' + mHM(x.e)).join(', ')}</p>` : ''}
    <div class="tl-row tl-axis"><span></span><div class="tl-track">${ticks.join('')}</div></div>
    <div class="tl-row tl-heat"><span class="tl-lbl">Ilu chętnych</span><div class="tl-track" ${grid}>${heat}</div></div>
    ${rows}
    <div class="tl-leg"><span><i class="me"></i>Ty</span><span><i></i>inni</span><span><i class="ov"></i>wspólnie z Tobą</span></div>
  </div>`;
}
function renderPlans() {
  renderWeek();
  const day = selDay, list = plans.filter(p => p.day === day), mine = list.filter(p => p.user_id === user.id), ov = overlapsFor(day);
  const title = capF(K.parse(day).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }));
  let match;
  if (!mine.length) match = `<div class="mt card"><p class="mt-h">Z kim możesz iść?</p><p class="note" style="margin:4px 0 0">Dodaj, kiedy możesz trenować tego dnia, a pokażę, z kim pokrywa się Twój czas.</p></div>`;
  else if (!ov.length) match = `<div class="mt card"><p class="mt-h">Z kim możesz iść?</p><p class="note" style="margin:4px 0 0">Na razie nikt nie ma czasu w Twoich godzinach. Daj znać ekipie albo dodaj inny przedział.</p></div>`;
  else {
    const byP = new Map();
    ov.forEach(x => { const k = x.o.user_id; if (!byP.has(k)) byP.set(k, []); byP.get(k).push(x) });
    const people = [...byP.entries()].map(([id, l]) => ({ id, l: l.sort((a, b) => b.gym - a.gym || (b.e - b.s) - (a.e - a.s)) }))
      .sort((a, b) => b.l[0].gym - a.l[0].gym || (b.l[0].e - b.l[0].s) - (a.l[0].e - a.l[0].s));
    match = `<div class="mt card"><p class="mt-h">Możesz iść z:</p>${people.map(({ id, l }) => {
      const o = who(id), x = l[0];
      const tags = [x.gym ? `<b class="t-ok">${esc(x.cg.length === 1 ? 'ta sama siłownia: ' + x.cg[0] : 'wspólne: ' + x.cg.join(', '))}</b>` : x.o.gym ? `<span>${esc(gymsTxt(x.o.gym))}</span>` : '', x.kind ? `<b class="t-ok">też ${esc(x.o.kind)}</b>` : `<span>${esc(x.o.kind)}</span>`].filter(Boolean).join('');
      return `<div class="mt-it"><button type="button" class="pl-who" data-prof="${esc(id)}">${avatar(o, plUrls.get(o.avatar_path))}</button><div class="mt-b"><b>${esc(fullName(o))}</b><span class="mt-t">${l.map(y => mHM(y.s) + '–' + mHM(y.e)).join(', ')} razem</span><span class="mt-tags">${tags}</span></div></div>`;
    }).join('')}</div>`;
  }
  $('pl-list').innerHTML = `<div class="pl-dh"><h3>${esc(title)}<span>${list.length ? new Set(list.map(p => p.user_id)).size + ' ' + osoby(new Set(list.map(p => p.user_id)).size) : ''}</span></h3></div>
    <button type="button" class="pl-add" data-addday="${day}"${$('pl-f').hidden ? '' : ' hidden'}>${IC('plus')}Dodaj, kiedy możesz trenować</button>
    ${match}
    ${list.length ? bestTime(list) : `<p class="empty">${day < K.key(new Date()) ? 'Ten dzień już minął. Minione plany znikają same.' : 'Nikt jeszcze nie wpisał czasu na ten dzień.'}</p>`}
    ${list.length ? '<div class="pl-day">' + list.slice().sort((a, b) => span(a)[0] - span(b)[0]).map(p => planItem(p, ov)).join('') + '</div>' : ''}`;
}
async function loadPlans() {
  planGate();
  if (!(configured && user && me)) return;
  const from = K.key(wkStart), to = K.key(addDays(wkStart, 6));
  if (selDay < from || selDay > to) { const t = K.key(new Date()); selDay = t >= from && t <= to ? t : from }
  renderWeek();
  if (billBlocked()) { renderBill(); $('pl-list').innerHTML = ''; return }
  if (!plans.length) $('pl-list').innerHTML = '<p class="empty">Ładuję kalendarz…</p>';
  try {
    const [pl, pr] = await Promise.all([
      tq(sb.from('plans').select('id,user_id,day,start_time,end_time,kind,gym,note,plan_joins(user_id)')).gte('day', from).lte('day', to).order('day').order('start_time'),
      sb.from('profiles').select('*')
    ]);
    if (pl.error) throw pl.error;
    if (pr.error) throw pr.error;
    profiles = new Map(pr.data.map(x => [x.id, x]));
    plans = pl.data.filter(alive);
    addKnownGyms(plans.flatMap(p => gymsOf(p.gym)));
    const need = pr.data.map(x => x.avatar_path).filter(x => x && !plUrls.has(x));
    if (need.length) (await signed(need)).forEach((v, k) => plUrls.set(k, v));
    renderPlans();
  } catch (e) { $('pl-list').innerHTML = `<p class="empty">${esc(errText(e))}</p>` }
}
setInterval(() => { if (view === 'plan' && plans.length && plans.some(p => !alive(p))) { plans = plans.filter(alive); renderPlans() } }, 60000);
// formularz: kilka przedziałów naraz
function slotRow(a, b) {
  return `<div class="slot"><input type="time" class="s-from" step="900" required value="${a}" aria-label="Od"><span>–</span><input type="time" class="s-to" step="900" required value="${b}" aria-label="Do"><button type="button" class="x s-rm" aria-label="Usuń przedział">${IC('x')}</button></div>`;
}
function syncSlots() { const n = $('pl-slots').children.length; $('pl-slots').querySelectorAll('.s-rm').forEach(b => b.hidden = n < 2); $('pl-addslot').hidden = !!plEdit }
$('pl-addslot').onclick = () => {
  const last = [...$('pl-slots').querySelectorAll('.s-to')].pop(), st = last && last.value ? Math.min(toMin(last.value) + 60, 1380) : 1080;
  $('pl-slots').insertAdjacentHTML('beforeend', slotRow(mHM(st), mHM(Math.min(st + 120, 1439))));
  syncSlots(); ppDraw();
};
$('pl-slots').addEventListener('click', e => { const b = e.target.closest('.s-rm'); if (b) { b.parentElement.remove(); syncSlots(); ppDraw() } });
$('pl-slots').addEventListener('input', () => ppDraw());

// ---------- zaznaczanie czasu palcem na osi ----------
let ppR = [], PP0 = 840, PP1 = 1380, ppDrag = null;
const PPW = 540; // okno 9 godzin
const ppWin = m => { PP0 = Math.max(300, Math.min(1440 - PPW, m)); PP1 = PP0 + PPW };
const ppRead = () => [...$('pl-slots').children].map(r => [r.querySelector('.s-from').value, r.querySelector('.s-to').value])
  .filter(([a, b]) => a && b && toMin(b) > toMin(a)).map(([a, b]) => [toMin(a), toMin(b)]);
function ppNorm(list) {
  const l = list.map(([a, b]) => [Math.max(0, Math.min(a, b)), Math.min(1440, Math.max(a, b))]).filter(([a, b]) => b - a >= 15).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of l) { const last = out[out.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([...r]) }
  return out;
}
function ppWrite(list) {
  $('pl-slots').innerHTML = list.map(([a, b]) => slotRow(mHM(a), mHM(Math.min(b, 1439)))).join('');
  syncSlots(); ppDraw();
}
function ppDraw() {
  const box = $('pl-pick'); if (!box) return;
  if (!ppDrag) ppR = ppRead();
  const H = (PP1 - PP0) / 60, pct = m => ((m - PP0) / (PP1 - PP0) * 100).toFixed(3) + '%', wd = (a, b) => ((b - a) / (PP1 - PP0) * 100).toFixed(3) + '%';
  // kiedy mogą inni (ten dzień)
  const day = $('pl-day').value, others = new Map();
  plans.filter(p => p.day === day && p.user_id !== user.id).forEach(p => { if (!others.has(p.user_id)) others.set(p.user_id, []); others.get(p.user_id).push(span(p)) });
  const segs = []; let mx = 0;
  for (let t = PP0; t < PP1; t += 15) {
    const n = [...others.values()].filter(sp => sp.some(([a, b]) => a <= t && b >= t + 15)).length; mx = Math.max(mx, n);
    const l = segs[segs.length - 1]; if (l && l.n === n) l.e = t + 15; else segs.push({ s: t, e: t + 15, n });
  }
  const heat = segs.filter(x => x.n).map(x => `<i style="left:${pct(x.s)};width:${wd(x.s, x.e)};--o:${(0.3 + 0.6 * x.n / mx).toFixed(2)}" title="${x.n} ${osoby(x.n)}">${(x.e - x.s) >= 60 ? x.n : ''}</i>`).join('');
  const ticks = []; for (let t = PP0; t <= PP1; t += 60) ticks.push(`<span style="left:${pct(t)}">${t / 60}</span>`);
  const cl = ([a, b]) => [Math.max(PP0, a), Math.min(PP1, b)];
  const live = ppDrag && ppR[ppDrag.i] ? ppR[ppDrag.i] : null;
  box.innerHTML = `<div class="pp-nav"><button type="button" data-ppw="-180" aria-label="Wcześniejsze godziny"${PP0 <= 300 ? ' disabled' : ''}>‹ wcześniej</button><b>${PP0 / 60}:00–${PP1 / 60}:00</b><button type="button" data-ppw="180" aria-label="Późniejsze godziny"${PP1 >= 1440 ? ' disabled' : ''}>później ›</button></div>
    <div class="pp-top">${live ? `<span>Zaznaczasz:</span><b>${mHM(live[0])}–${mHM(live[1])}</b>` : others.size ? `<span>Białe: kiedy mogą inni (${others.size} ${osoby(others.size)})</span>` : '<span>Stuknij godzinę albo przeciągnij od–do.</span>'}</div>
    ${others.size ? `<div class="pp-heat">${heat}</div>` : ''}
    <div class="pp-track" id="pp-track" style="--h:${H}" role="group" aria-label="Oś dnia: zaznacz, kiedy możesz trenować">
      ${ppR.map((r, i) => { const [a, b] = cl(r); return b - a < 5 ? '' : `<div class="pp-r" data-i="${i}" style="left:${pct(a)};width:${wd(a, b)}">${r[0] >= PP0 ? '<i class="pp-h l"></i>' : ''}${(b - a) >= 120 ? `<span>${mHM(r[0])}–${mHM(r[1])}</span>` : ''}${r[1] <= PP1 ? '<i class="pp-h r"></i>' : ''}</div>` }).join('')}
    </div>
    <div class="pp-ax">${ticks.join('')}</div>
    <div class="pp-sum">${ppR.length ? ppR.map(([a, b], i) => `<span class="gch">${mHM(a)}–${mHM(b)}<button type="button" data-ppx="${i}" aria-label="Usuń ${mHM(a)}–${mHM(b)}">${IC('x')}</button></span>`).join('') : '<p class="pp-hint">Nic jeszcze nie zaznaczone.</p>'}</div>`;
}
const ppAt = (e, tr) => { const r = tr.getBoundingClientRect(); return PP0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (PP1 - PP0) };
const snap = m => Math.round(m / 15) * 15;
$('pl-pick').addEventListener('pointerdown', e => {
  const tr = e.target.closest('#pp-track'); if (!tr) return;
  e.preventDefault();
  const r = tr.getBoundingClientRect(), pxPerMin = r.width / (PP1 - PP0), m = ppAt(e, tr), tol = 16 / pxPerMin;
  ppR = ppRead();
  let mode = 'new', i = -1, off = 0;
  for (let k = 0; k < ppR.length; k++) {
    const [a, b] = ppR[k];
    if (b <= PP0 || a >= PP1) continue;
    const da = a >= PP0 ? Math.abs(m - a) : 1e9, db = b <= PP1 ? Math.abs(m - b) : 1e9;
    if (Math.min(da, db) <= tol) { mode = da < db ? 'l' : 'r'; i = k; break }
    if (m > a && m < b) { mode = 'move'; i = k; off = m - a; break }
  }
  if (mode === 'new') { if (plEdit) ppR = []; const s0 = Math.floor(m / 15) * 15; ppR.push([s0, s0 + 15]); i = ppR.length - 1 }
  ppDrag = { mode, i, start: m, off, moved: false, len: ppR[i][1] - ppR[i][0] };
  tr.setPointerCapture && tr.setPointerCapture(e.pointerId);
  ppDraw();
});
$('pl-pick').addEventListener('pointermove', e => {
  if (!ppDrag) return;
  const tr = $('pp-track'), m = ppAt(e, tr), d = ppDrag, R = ppR[d.i];
  if (Math.abs(m - d.start) > 7) d.moved = true;
  if (!d.moved) return;
  if (d.mode === 'new') { const a = Math.floor(Math.min(d.start, m) / 15) * 15, b = Math.ceil(Math.max(d.start, m) / 15) * 15; ppR[d.i] = [a, Math.max(b, a + 15)] }
  else if (d.mode === 'l') R[0] = Math.min(snap(m), R[1] - 30);
  else if (d.mode === 'r') R[1] = Math.max(snap(m), R[0] + 30);
  else { const a = Math.max(PP0, Math.min(PP1 - d.len, snap(m - d.off))); ppR[d.i] = [a, a + d.len] }
  ppDraw();
});
const ppEnd = () => {
  if (!ppDrag) return;
  const d = ppDrag; ppDrag = null;
  if (d.mode === 'new' && !d.moved) { const a = ppR[d.i][0]; ppR[d.i] = [a, Math.min(PP1, a + 60)] } // stuknięcie = godzina
  if (d.mode === 'new' && ppR[d.i][1] - ppR[d.i][0] < 30) ppR[d.i][1] = ppR[d.i][0] + 30;
  let list = ppNorm(ppR);
  if (plEdit && list.length > 1) list = [list.find(([a, b]) => a <= ppR[d.i][0] && b >= ppR[d.i][1]) || list[0]];
  ppWrite(list);
};
$('pl-pick').addEventListener('pointerup', ppEnd);
$('pl-pick').addEventListener('pointercancel', ppEnd);
$('pl-pick').addEventListener('click', e => { const w = e.target.closest('[data-ppw]'); if (w) { ppWin(PP0 + +w.dataset.ppw); ppDraw(); return } const b = e.target.closest('[data-ppx]'); if (b) { const l = ppRead(); l.splice(+b.dataset.ppx, 1); ppWrite(l) } });
$('pl-day').addEventListener('change', () => ppDraw());
function openPlanForm(p, day) {
  plEdit = p ? p.id : null;
  $('pl-f').hidden = false; document.querySelectorAll('#pl-list .pl-add').forEach(b => b.hidden = true);
  $('pl-ft').textContent = p ? 'Zmień swój przedział' : 'Kiedy możesz trenować?';
  $('pl-day').value = p ? p.day : day || selDay;
  $('pl-slots').innerHTML = p ? slotRow(hm(p.start_time), p.end_time ? hm(p.end_time) : mHM(span(p)[1])) : '';
  ppWin(p ? Math.floor((span(p)[0] - 60) / 60) * 60 : 840);
  syncSlots(); ppDraw();
  $('pl-kind').value = p ? p.kind : '';
  plGyms = p ? gymsOf(p.gym) : gymsOf(LS.get('kis-gym')); $('pl-gym').value = ''; drawPlGyms();
  $('pl-note').value = p ? p.note || '' : '';
  $('pl-msg').textContent = '';
  $('pl-f').scrollIntoView({ block: 'start', behavior: RM() });
}
let plGyms = [];
function drawPlGyms() {
  $('pl-gyms').innerHTML = plGyms.map((g, i) => `<span class="gch">${esc(g)}<button type="button" data-gx="${i}" aria-label="Usuń ${esc(g)}">${IC('x')}</button></span>`).join('');
  $('pl-gym').placeholder = plGyms.length ? '+ Dodaj kolejną siłownię' : 'Stuknij i wybierz albo wpisz';
}
function addPlGym(v) {
  const g = clean(v || ''); if (!g) return;
  if (!plGyms.some(x => norm(x) === norm(g)) && plGyms.length < 6) plGyms.push(g.replace(/\|/g, '/').slice(0, 60));
  $('pl-gym').value = ''; drawPlGyms();
}
// wybór z listy (zdarzenie od listy, nie zwykłe wyjście z pola) dodaje siłownię
$('pl-gym').addEventListener('change', e => { if (!e.isTrusted) addPlGym($('pl-gym').value) });
$('pl-gyms').addEventListener('click', e => { const b = e.target.closest('[data-gx]'); if (b) { plGyms.splice(+b.dataset.gx, 1); drawPlGyms() } });
function closePlanForm() { $('pl-f').hidden = true; document.querySelectorAll('#pl-list .pl-add').forEach(b => b.hidden = false); plEdit = null }
$('pl-cancel').onclick = closePlanForm;
$('pl-prev').onclick = () => { wkStart = addDays(wkStart, -7); selDay = K.key(addDays(K.parse(selDay), -7)); plans = []; loadPlans() };
$('pl-next').onclick = () => { wkStart = addDays(wkStart, 7); selDay = K.key(addDays(K.parse(selDay), 7)); plans = []; loadPlans() };
$('pl-days').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (!b) return; selDay = b.dataset.d; closePlanForm(); renderPlans() });
$('pl-f').addEventListener('submit', async e => {
  e.preventDefault();
  const kind = clean($('pl-kind').value), msg = $('pl-msg');
  if (!kind) { msg.textContent = 'Wybierz, jaki trening.'; return }
  const slots = [...$('pl-slots').children].map(r => [r.querySelector('.s-from').value, r.querySelector('.s-to').value]);
  if (!slots.length) { msg.textContent = 'Zaznacz na osi, kiedy możesz trenować.'; $('pl-pick').scrollIntoView({ block: 'center', behavior: RM() }); return }
  if (slots.some(([a, b]) => !a || !b)) { msg.textContent = 'Uzupełnij godziny „od” i „do”.'; return }
  if (slots.some(([a, b]) => toMin(b) <= toMin(a))) { msg.textContent = 'Godzina „do” musi być później niż „od”.'; return }
  const srt = slots.map(([a, b]) => [toMin(a), toMin(b)]).sort((x, y) => x[0] - y[0]);
  if (srt.some((x, i) => i && x[0] < srt[i - 1][1])) { msg.textContent = 'Przedziały nachodzą na siebie. Połącz je w jeden.'; return }
  addPlGym($('pl-gym').value);
  const gymStr = plGyms.join(GSEP);
  if (gymStr.length > 300) { msg.textContent = 'Za dużo siłowni naraz. Zostaw kilka.'; return }
  const base = { day: $('pl-day').value, kind: kind.slice(0, 30), gym: gymStr || null, note: $('pl-note').value.trim() || null };
  if (billBlocked()) { msg.textContent = 'Dostęp ekipy wygasł, więc nie można dodawać planów.'; return }
  if (teamsOn && team && !plEdit) base.team_id = team;
  const rows = slots.map(([a, b]) => ({ ...base, start_time: a, end_time: b }));
  $('pl-save').disabled = true; msg.textContent = 'Zapisuję…';
  try {
    const r = plEdit ? await sb.from('plans').update(rows[0]).eq('id', plEdit) : await sb.from('plans').insert(rows).select('id');
    if (r.error) throw /gym_check|check constraint/i.test(r.error.message || '') ? new Error('Baza nie przyjęła tylu siłowni. Wklej krótki SQL z czatu (plans: dłuższe pole gym) albo wybierz mniej.') : r.error;
    if (plGyms.length) { LS.set('kis-gym', plGyms[0]); addKnownGyms(plGyms) }
    if (!plEdit && r.data && r.data.length) notify({ type: 'plan', plan_ids: r.data.map(x => x.id) });
    wkStart = monday(K.parse(base.day)); selDay = base.day;
    closePlanForm(); await loadPlans();
    $('pl-list').scrollIntoView({ block: 'start', behavior: RM() });
  } catch (err) { msg.textContent = errText(err) }
  $('pl-save').disabled = false;
});
$('pl-list').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || b.dataset.prof) return;
  if (b.dataset.addday) { openPlanForm(null, b.dataset.addday); return }
  if (b.dataset.ed) { openPlanForm(plans.find(p => p.id === b.dataset.ed)); return }
  if (b.dataset.rm && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno usunąć?'; return }
  b.disabled = true;
  try {
    let r;
    if (b.dataset.jn) r = await sb.from('plan_joins').insert({ plan_id: b.dataset.jn });
    else if (b.dataset.lv) r = await sb.from('plan_joins').delete().eq('plan_id', b.dataset.lv).eq('user_id', user.id);
    else if (b.dataset.rm) r = await sb.from('plans').delete().eq('id', b.dataset.rm);
    if (r && r.error) throw r.error;
    await loadPlans();
  } catch (err) { b.disabled = false; b.textContent = errText(err) }
});

// ---------- historia treningów (w telefonie + opublikowane) ----------
const PF_PAGE = 20;
let histN = 15, myW = null;
async function loadMyWorkouts() {
  if (!(configured && user && me && sb)) return;
  const r = await tw(sb.from('workouts').select('*').eq('user_id', user.id)).order('done_on', { ascending: false }).limit(500);
  if (!r.error) { myW = r.data; setMyGyms(myW.map(w => w.gym)); renderHist() }
}
function renderHist() {
  const byDay = new Map(), wDay = new Map();
  K.allSets().forEach(x => { if (!byDay.has(x.date)) byDay.set(x.date, []); byDay.get(x.date).push(x) });
  (myW || []).forEach(w => { if (!wDay.has(w.done_on)) wDay.set(w.done_on, w) });
  const pm = pubMap(), yr = new Date().getFullYear();
  const days = [...new Set([...byDay.keys(), ...wDay.keys()])].sort().reverse();
  if (!days.length) { $('hist').innerHTML = ''; return }
  $('hist').innerHTML = '<h2>Historia treningów</h2>' + days.slice(0, histN).map(d => {
    const l = byDay.get(d) || [], w = wDay.get(d), dt = K.parse(d);
    const ex = [...new Map(l.map(x => [norm(x.ex), x.ex])).values()];
    const vol = l.reduce((a, x) => a + (+x.w || 0) * (+x.r || 0), 0);
    const title = ex.length ? ex.join(', ') : (w && w.kind) || 'Trening';
    const info = [w ? kindLabel(w, !!ex.length) : '', l.length ? `${l.length} ${serie(l.length)} · ${fmt(vol)} kg` : '', w && w.gym || ''].filter(Boolean);
    return `<button type="button" class="h-it${d === K.day() ? ' cur' : ''}" data-hday="${d}"><span class="h-d"><b>${dt.getDate()}</b>${esc(dt.toLocaleDateString('pl-PL', dt.getFullYear() === yr ? { month: 'short' } : { month: 'short', year: '2-digit' }))}</span><span class="h-b"><b>${esc(title)}</b><small>${info.map(esc).join(' · ')}</small></span>${pm[d] || w ? '<i class="h-pub">Opublikowany</i>' : ''}</button>`;
  }).join('') + (days.length > histN ? `<button type="button" id="h-more" class="again">Pokaż starsze (${days.length - histN})</button>` : '');
}
$('hist').addEventListener('click', e => {
  if (e.target.closest('#h-more')) { histN += 15; renderHist(); return }
  const b = e.target.closest('[data-hday]'); if (b) K.goto(b.dataset.hday);
});

// ---------- odznaki ----------
const BENCH = /(ław|\blaw[kae]|bench|wyciskani)/i, NOT_FLAT = /(sko[śs]n|incline|decline|ujemn|hantl|dumbbell|w[ąa]sk|smith|[żz]o[łl]nier|nad\s*g[łl]ow|stoj[ąa]c|siedz[ąa]c|\bohp\b|militar|francus|bark|n[óo]g|maszyn|suwnic|triceps|push\s*press)/i;
const TIERS = [25, 50, 100, 250, 500], BENCH_T = [60, 80, 100, 120, 140, 150], SQUAT_T = [100, 120, 140, 160, 180], DEAD_T = [100, 120, 140, 160, 180, 200];
const SQUAT = /(przysiad|squat)/i, NOT_SQUAT = /(bu[łl]gar|goblet|wykrok|split|pistol|hack|smith|suwnic|skok|jump|\bpas|belt)/i; // przysiad z pasem się nie liczy
const DEAD = /(martw|deadlift|\bmc\b)/i, NOT_DEAD = /(rumu[ńn]|\brdl\b|prost\w*\s*nog|sztywn|stiff|jednon|single)/i;
const MEDAL = ['b-t25', 'b-t50', 'b-t100', 'b-t250', 'b-t500', 'b-top'];
async function badgesFor(uid) {
  const [w, s] = await Promise.all([
    tw(sb.from('workouts').select('done_on').eq('user_id', uid)).limit(5000),
    sb.from('sets').select('exercise,weight').eq('user_id', uid).gte('weight', 60).limit(3000)
  ]);
  const days = (w.data || []).map(x => x.done_on), wk = new Map();
  new Set(days).forEach(d => { const k = K.key(monday(K.parse(d))); wk.set(k, (wk.get(k) || 0) + 1) });
  let bench = 0, squat = 0, dead = 0;
  (s.data || []).forEach(x => {
    const kg = +x.weight || 0;
    if (BENCH.test(x.exercise) && !NOT_FLAT.test(x.exercise)) bench = Math.max(bench, kg);
    if (SQUAT.test(x.exercise) && !NOT_SQUAT.test(x.exercise)) squat = Math.max(squat, kg);
    if (DEAD.test(x.exercise) && !NOT_DEAD.test(x.exercise)) dead = Math.max(dead, kg);
  });
  return { total: days.length, bestWeek: Math.max(0, ...wk.values()), bench, squat, dead };
}
// drabinka: najwyższa zdobyta + następna do zdobycia
function ladder(tiers, val, mk) {
  const i = tiers.filter(t => val >= t).length - 1, out = [];
  if (i >= 0) out.push({ ...mk(tiers[i], i), on: true });
  if (i + 1 < tiers.length) out.push({ ...mk(tiers[i + 1], i + 1), on: false });
  return out;
}
function badgeList(b) {
  return [
    { id: 'work', on: b.bestWeek >= 5, t: 'Pracuś', d: 'min. 5 treningów w jednym tygodniu', ic: '5×', cls: 'b-work', prog: `najlepszy tydzień: ${b.bestWeek}/5` },
    // Mężczyzna zostaje na stałe, także po wyższych progach ławy
    ...(b.bench >= 120 ? [{ id: 'man', on: true, t: 'Mężczyzna', d: '100 kg na ławie', ic: '100<small>ława</small>', cls: MEDAL[2] }] : []),
    ...ladder(BENCH_T, b.bench, (t, i) => ({ id: t === 100 ? 'man' : 'b' + t, t: t === 100 ? 'Mężczyzna' : `Ława ${t} kg`, d: `${t} kg na ławie`, ic: `${t}<small>ława</small>`, cls: MEDAL[i], prog: `rekord: ${f1(b.bench)}/${t} kg` })),
    ...ladder(SQUAT_T, b.squat, (t, i) => ({ id: 's' + t, t: `Przysiad ${t} kg`, d: `${t} kg w przysiadzie`, ic: `${t}<small>przysiad</small>`, cls: MEDAL[i], prog: `rekord: ${f1(b.squat)}/${t} kg` })),
    ...ladder(DEAD_T, b.dead || 0, (t, i) => ({ id: 'd' + t, t: `Martwy ciąg ${t} kg`, d: `${t} kg w martwym ciągu`, ic: `${t}<small>martwy</small>`, cls: MEDAL[i], prog: `rekord: ${f1(b.dead || 0)}/${t} kg` })),
    ...ladder(TIERS, b.total, (t, i) => ({ id: 't' + t, t: `${t} treningów`, d: `${t} odbytych treningów`, ic: t, cls: MEDAL[i], prog: `${b.total}/${t}` }))
  ];
}
function badgesHTML(b, mine) {
  const list = badgeList(b).filter(x => x.on || mine);
  if (!list.length) return '<h3 style="margin-top:22px">Odznaki</h3><p class="empty" style="padding:8px 0">Jeszcze bez odznak.</p>';
  return '<h3 style="margin-top:22px">Odznaki</h3><div class="bds">' + list.map(x =>
    `<div class="bd${x.on ? '' : ' off'}"><span class="md ${x.cls}">${x.ic}</span><b>${esc(x.t)}</b><small>${esc(x.on ? x.d : x.d + ' · ' + x.prog)}</small></div>`).join('') + '</div>';
}
// Po publikacji: czy wpadła nowa odznaka?
async function checkNewBadges() {
  try {
    const list = badgeList(await badgesFor(user.id)), got = list.filter(x => x.on).map(x => x.id);
    const key = 'kis-badges-' + user.id, had = LS.get(key);
    LS.set(key, JSON.stringify(got));
    if (had == null) return [];
    const old = JSON.parse(had);
    return list.filter(x => x.on && !old.includes(x.id));
  } catch { return [] }
}

// ---------- profil (panel z boku) ----------
const sheet = $('sheet');
function closeSheet() { sheet.hidden = true; document.body.classList.remove('locked') }
$('sh-x').onclick = closeSheet;
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet() });
addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) closeSheet() });
$('me-btn').onclick = () => openProfile(user.id);
document.addEventListener('click', e => { const b = e.target.closest('[data-prof]'); if (b && user) openProfile(b.dataset.prof) });

// zwięzła historia: miesiące + wiersze, po kliknięciu pełny post
function histHTML(list, urls, st) {
  return list.map(w => {
    const d = K.parse(w.done_on), m = d.toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' });
    const head = m !== st.m ? `<h4 class="ph-m">${esc(m[0].toUpperCase() + m.slice(1))}</h4>` : ''; st.m = m;
    const sets = w.sets || [], best = sets.reduce((a, x) => +x.weight > (a ? +a.weight : -1) ? x : a, null);
    const exN = new Set(sets.map(x => norm(x.exercise))).size;
    const what = [w.gym, sets.length ? `${exN} ${exN === 1 ? 'ćwiczenie' : exN < 5 ? 'ćwiczenia' : 'ćwiczeń'} · ${sets.length} ${serie(sets.length)}` : '', best && +best.weight ? `max ${f1(+best.weight)} kg (${best.exercise})` : ''].filter(Boolean).join(' · ');
    return `${head}<details class="ph-it"><summary><span class="ph-d"><b>${d.getDate()}</b>${esc(d.toLocaleDateString('pl-PL', { weekday: 'short' }))}</span><span class="ph-t"><b>${esc(kindLabel(w) || 'Trening')}</b><small>${esc(what || 'bez szczegółów')}</small></span>${w.photo_path || w.video_path ? `<span class="ph-i" aria-label="ze zdjęciem">${w.video_path ? IC('video') : IC('camera')}</span>` : ''}</summary>${postHTML(w, urls)}</details>`;
  }).join('');
}

async function openProfile(uid) {
  if (!user) return;
  const body = $('sh-body'), mine = uid === user.id;
  sheet.hidden = false; document.body.classList.add('locked');
  let p = mine ? me : profiles.get(uid);
  body.innerHTML = '<p class="empty">Ładuję profil…</p>';
  try {
    const [pr, ws, st, bd] = await Promise.all([
      sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
      tw(sb.from('workouts').select('*,sets(*)', { count: 'exact' }).eq('user_id', uid)).order('done_on', { ascending: false }).order('created_at', { ascending: false }).range(0, PF_PAGE - 1),
      sb.from('sets').select('exercise,weight,reps').eq('user_id', uid).gt('weight', 0).order('weight', { ascending: false }).limit(500),
      badgesFor(uid).catch(() => null)
    ]);
    if (pr.error) throw pr.error;
    p = pr.data || p || who(uid);
    if (pr.data) { profiles.set(uid, pr.data); if (mine) { me = { ...me, ...pr.data }; LS.set('kis-me', JSON.stringify(me)) } }
    const work = ws.data || [], total = ws.count != null ? ws.count : work.length, urls = await signed([p.avatar_path, ...work.map(w => w.photo_path), ...work.map(w => w.video_path)]);
    const best = new Map();
    (st.data || []).forEach(r => { const k = norm(r.exercise), b = best.get(k); if (!b || +r.weight > +b.weight) best.set(k, r) });
    const recs = [...best.values()].sort((a, b) => b.weight - a.weight).slice(0, 6);
    const upd = p.body_updated_at ? new Date(p.body_updated_at).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const stat = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`, hst = { m: '' };
    body.innerHTML = `<div class="pf-h">${avatar(p, urls.get(p.avatar_path), 'xl')}<h2>${esc(fullName(p))}</h2></div>
      <div class="pf-stats">${stat('Waga', p.weight_kg != null ? f1(+p.weight_kg) + ' kg' : '–')}${stat('Wzrost', p.height_cm != null ? (+p.height_cm) + ' cm' : '–')}<button type="button" class="pf-goh" id="pf-goh"><span>Treningi</span><b>${total}</b><small>zobacz historię ↓</small></button></div>
      ${upd ? `<p class="note" style="margin:6px 0 0">Waga i wzrost zaktualizowane ${esc(upd)}</p>` : ''}
      ${mine ? '<div class="btns pf-act"><button type="button" class="pri" id="pf-edit">Edytuj profil</button><button type="button" id="pf-out">Wyloguj</button></div><div class="pf-push">' + (await pushButtonHTML()) + '<p id="pf-pmsg" class="note" style="margin:6px 0 0"></p></div>' : ''}
      ${bd ? badgesHTML(bd, mine) : ''}
      ${recs.length ? '<h3 style="margin-top:22px">Rekordy</h3><div class="tops">' + recs.map(r => `<div>${esc(r.exercise)}<b>${f1(+r.weight)} kg × ${+r.reps}</b></div>`).join('') + '</div>' : ''}
      <h3 style="margin-top:22px" id="pf-hist">Historia treningów <span>${total}</span></h3>
      <div id="pf-list">${work.length ? histHTML(work, urls, hst) : `<p class="empty">${mine ? 'Nie masz jeszcze opublikowanych treningów. Opublikuj trening w zakładce Trening, a pojawi się tutaj.' : 'Ta osoba nie opublikowała jeszcze żadnego treningu.'}</p>`}</div>
      ${total > work.length ? `<button type="button" class="again pf-more" id="pf-more">Pokaż starsze (${total - work.length})</button>` : ''}`;
    let shown = work.length;
    $('pf-goh').onclick = () => $('pf-hist').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const more = $('pf-more');
    if (more) more.onclick = async () => {
      more.disabled = true; more.textContent = 'Ładuję…';
      const r = await tw(sb.from('workouts').select('*,sets(*)').eq('user_id', uid)).order('done_on', { ascending: false }).order('created_at', { ascending: false }).range(shown, shown + PF_PAGE - 1);
      if (r.error) { more.textContent = errText(r.error); more.disabled = false; return }
      const u2 = await signed([...r.data.map(w => w.photo_path), ...r.data.map(w => w.video_path)]);
      $('pf-list').insertAdjacentHTML('beforeend', histHTML(r.data, u2, hst));
      fillRx(r.data.map(w => w.id));
      $('pf-list').querySelectorAll('.post-h').forEach(b => { b.removeAttribute('data-prof'); b.disabled = true });
      $('pf-list').querySelectorAll('.del').forEach(b => b.remove());
      shown += r.data.length;
      if (shown >= total || !r.data.length) more.remove(); else { more.disabled = false; more.textContent = `Pokaż starsze (${total - shown})` }
    };
    if (mine) {
      $('pf-edit').onclick = () => { closeSheet(); renderProfileForm(false) };
      $('pf-out').onclick = async () => { closeSheet(); await disablePush().catch(() => {}); sb.auth.signOut() };
      const pb = $('pf-push'); if (pb) pb.onclick = async () => { await onPushClick(pb, $('pf-pmsg')); const st = await pushState(); pb.textContent = st === 'on' ? 'Powiadomienia: włączone (wyłącz)' : 'Włącz powiadomienia o treningach ekipy'; if (st === 'on') pb.dataset.on = '1'; else delete pb.dataset.on };
    }
    body.querySelectorAll('.post-h').forEach(b => { b.removeAttribute('data-prof'); b.disabled = true });
    body.querySelectorAll('.del').forEach(b => b.remove());
    fillRx(work.map(w => w.id));
  } catch (err) { body.innerHTML = `<p class="empty">${esc(errText(err))}</p>` }
}

// ---------- AI (Gemini przez Supabase): kalorie ze zdjęcia lub opisu ----------
function aiVisible() { $('ai-row').hidden = !(configured && user && me) }
const toB64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(blob) });
async function askAI(body) {
  const msg = $('sc-msg'), btns = [$('ai-photo-btn'), $('ai-text-btn')];
  btns.forEach(b => b.disabled = true);
  msg.textContent = body.image ? 'AI ogląda zdjęcie…' : 'AI liczy…';
  try {
    const { data, error } = await sb.functions.invoke('ai-meal', { body });
    if (error) {
      let m = error.message || String(error);
      try { const j = await error.context.json(); if (j && j.error) m = j.error } catch {}
      if (error.context && error.context.status === 404) m = 'AI nie jest jeszcze włączone (brak funkcji ai-meal w Supabase).';
      throw new Error(m);
    }
    if (!data || data.error) throw new Error((data && data.error) || 'Brak odpowiedzi AI.');
    if (body.image || !$('m-name').value.trim()) $('m-name').value = (data.nazwa + (data.porcja ? ', ' + data.porcja : '')).slice(0, 120);
    $('m-kcal').value = data.kcal;
    $('m-p').value = data.bialko_g || ''; $('m-c').value = data.weglowodany_g || ''; $('m-f').value = data.tluszcz_g || '';
    msg.textContent = `Szacunek AI (pewność: ${data.pewnosc}). ${data.uwagi || ''} Sprawdź i popraw przed dodaniem.`;
  } catch (e) {
    const m = String(e && e.message || e);
    msg.textContent = /Failed to send|fetch/i.test(m) ? 'Brak połączenia z AI. Spróbuj, gdy będziesz online.' : m;
  }
  btns.forEach(b => b.disabled = false);
}
$('ai-photo-btn').onclick = () => $('ai-photo').click();
$('ai-photo').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const blob = await shrink(f, 1024); askAI({ image: await toB64(blob), mime: 'image/jpeg', text: $('m-name').value.trim() || undefined }) }
  catch { $('sc-msg').textContent = 'Nie udało się wczytać zdjęcia. Wybierz inne.' }
});
$('ai-text-btn').onclick = () => {
  const t = $('m-name').value.trim();
  if (!t) { $('sc-msg').textContent = 'Najpierw wpisz w „Produkt lub danie”, co zjadłeś, np. „2 jajka sadzone i 2 kromki chleba”.'; $('m-name').focus(); return }
  askAI({ text: t });
};

// ---------- automatyczna kopia w chmurze (prywatna, tylko właściciel) ----------
const EMPTY = () => ({ meals: [], sets: [], weights: [], cfg: {}, del: {} });
const ts = x => +(x && (x.u || x.t)) || 0;
function mergeData(a, b) {
  const del = { ...(a.del || {}) };
  for (const [k, v] of Object.entries(b.del || {})) del[k] = Math.max(del[k] || 0, +v || 0);
  const pick = (x, y) => {
    const m = new Map();
    for (const it of [...(x || []), ...(y || [])]) { if (!it || !it.id) continue; const o = m.get(it.id); if (!o || ts(it) > ts(o)) m.set(it.id, it) }
    return [...m.values()].filter(it => !(del[it.id] && del[it.id] >= ts(it)));
  };
  const old = Date.now() - 180 * 864e5;
  for (const k in del) if (del[k] < old) delete del[k];
  const ca = a.cfg || {}, cb = b.cfg || {};
  return { meals: pick(a.meals, b.meals), sets: pick(a.sets, b.sets), weights: pick(a.weights, b.weights), cfg: (+cb.u || 0) > (+ca.u || 0) ? cb : (Object.keys(ca).length ? ca : cb), del };
}
const byId = (x, y) => String(x.id).localeCompare(String(y.id));
const canon = d => JSON.stringify([[...(d.meals || [])].sort(byId), [...(d.sets || [])].sort(byId), [...(d.weights || [])].sort(byId), d.cfg || {}, Object.entries(d.del || {}).sort()]);
let syncing = false, syncAgain = false, syncTimer = null, syncErr = '', lastPull = 0;
function showSyncState() {
  const el = $('sync-st'); if (!el) return;
  if (!(configured && user && me)) { el.textContent = configured ? 'Zaloguj się, a kopia w chmurze będzie robić się sama.' : ''; return }
  const at = +LS.get('kis-sync-at') || 0;
  el.textContent = syncErr ? 'Kopia w chmurze: ' + syncErr
    : LS.get('kis-dirty') === '1' ? 'Kopia w chmurze: zapisuję… (bez internetu poczeka)'
    : at ? 'Kopia w chmurze: włączona · zapisano ' + new Date(at).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : 'Kopia w chmurze: włączona';
}
async function syncNow() {
  if (!(configured && user && me && sb)) return;
  if (syncing) { syncAgain = true; return }
  syncing = true; lastPull = Date.now();
  try {
    const owner = LS.get('kis-owner');
    let local = K.exportData();
    if (owner && owner !== user.id) { LS.set('kis-stash-' + owner, JSON.stringify(local)); local = EMPTY() } // dane innej osoby z tego telefonu
    const stash = LS.get('kis-stash-' + user.id);
    if (stash) { try { local = mergeData(local, JSON.parse(stash)) } catch {} }
    const r = await sb.from('private_data').select('data').eq('user_id', user.id).maybeSingle();
    if (r.error) throw r.error;
    const remote = (r.data && r.data.data) || EMPTY(), merged = mergeData(local, remote);
    if (owner !== user.id || canon(merged) !== canon(K.exportData())) K.importData(merged);
    LS.set('kis-owner', user.id);
    if (!r.data || canon(merged) !== canon(remote)) {
      const u = await sb.from('private_data').upsert({ user_id: user.id, data: merged, updated_at: new Date().toISOString() });
      if (u.error) throw u.error;
    }
    if (stash) LS.set('kis-stash-' + user.id, null);
    LS.set('kis-dirty', '0'); LS.set('kis-sync-at', String(Date.now())); syncErr = '';
  } catch (e) {
    LS.set('kis-dirty', '1');
    const m = String(e && e.message || e);
    syncErr = /private_data|relation|schema cache/i.test(m) ? 'nie działa, bo w bazie brakuje tabeli (wklej SQL z czatu).' : /fetch|network|load failed/i.test(m) ? 'czeka na internet…' : 'błąd: ' + m;
  }
  syncing = false; showSyncState();
  if (syncAgain) { syncAgain = false; syncNow() }
}
addEventListener('kis-change', () => {
  if (!(configured && user && me)) return;
  LS.set('kis-dirty', '1'); syncErr = ''; showSyncState();
  clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 2500);
});
addEventListener('online', () => { if (LS.get('kis-dirty') === '1') syncNow() });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastPull > 30000) syncNow() });

// ---------- powiadomienia push ----------
const b64u = s => { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)) };
const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function pushState() {
  if (!pushOk()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
async function enablePush() {
  if (!pushOk()) throw new Error(/iphone|ipad/i.test(navigator.userAgent) && !navigator.standalone ? 'Na iPhonie powiadomienia działają tylko w aplikacji otwartej z ikony na ekranie głównym (iOS 16.4 lub nowszy).' : 'Ten telefon lub przeglądarka nie obsługuje powiadomień.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Nie zezwolono na powiadomienia. Możesz to zmienić w Ustawieniach telefonu → Powiadomienia.');
  const reg = await navigator.serviceWorker.ready;
  const { data, error } = await sb.functions.invoke('notify', { method: 'GET' });
  if (error || !data || !data.publicKey) {
    let why = (data && data.error) || (error && error.message) || 'brak klucza', st = error && error.context && error.context.status;
    try { const j = await error.context.json(); if (j) why = j.error || j.message || JSON.stringify(j) } catch {}
    throw new Error(st === 404 ? 'Na serwerze nie ma funkcji „notify” (sprawdź nazwę funkcji w Supabase).' : `Serwer powiadomień zgłosił błąd${st ? ' ' + st : ''}: ${why}`);
  }
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(data.publicKey) });
  const j = sub.toJSON();
  const r = await sb.from('push_subs').upsert({ endpoint: j.endpoint, user_id: user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
  if (r.error) throw /push_subs/.test(r.error.message || '') ? new Error('Baza nie ma jeszcze tabeli na powiadomienia. Wklej SQL z czatu.') : r.error;
  LS.set('kis-push-x', '1');
}
async function disablePush() {
  const reg = pushOk() && await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
  if (sub) { try { await sb.from('push_subs').delete().eq('endpoint', sub.endpoint) } catch {} await sub.unsubscribe() }
}
async function renderPushBanner() {
  const box = $('push-ban'); if (!box) return;
  box.hidden = true;
  if (!(configured && user && me) || LS.get('kis-push-x') === '1') return;
  const st = await pushState();
  if (st !== 'off') return;
  box.hidden = false;
}
async function pushButtonHTML() {
  const st = await pushState();
  return st === 'on' ? '<button type="button" id="pf-push" data-on="1">Powiadomienia: włączone (wyłącz)</button>'
    : st === 'denied' ? '<p class="note" style="margin:10px 0 0">Powiadomienia są zablokowane w ustawieniach telefonu.</p>'
    : st === 'unsupported' ? '<p class="note" style="margin:10px 0 0">Powiadomienia działają w aplikacji otwartej z ikony na ekranie głównym.</p>'
    : '<button type="button" id="pf-push">Włącz powiadomienia o treningach ekipy</button>';
}
async function onPushClick(b, msgEl) {
  b.disabled = true;
  try {
    if (b.dataset.on) { await disablePush(); msgEl.textContent = 'Powiadomienia wyłączone.' }
    else { await enablePush(); msgEl.textContent = 'Gotowe! Dostaniesz powiadomienie, gdy ktoś z ekipy opublikuje trening.' }
  } catch (e) { msgEl.textContent = String(e && e.message || e) }
  b.disabled = false; renderPushBanner();
}
$('push-on').onclick = () => onPushClick($('push-on'), $('push-msg'));
$('push-x').onclick = () => { LS.set('kis-push-x', '1'); $('push-ban').hidden = true };

// ---------- „Ekipa ostatnio” na ekranie startowym ----------
let dtAt = 0;
const LIKE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M7 10v11H3V10h4zm2 11h8.5a2 2 0 0 0 2-1.6l1.4-7A2 2 0 0 0 18.9 10H14l.8-4.2A1.6 1.6 0 0 0 12 4.4L9 9.5V21z" fill="currentColor"/></svg>';
const HEART_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8 3.2 4 7 4c2.1 0 3.6 1.2 5 3 1.4-1.8 2.9-3 5-3 3.8 0 6.1 4 4.6 7.7C19.5 16.4 12 21 12 21z" fill="currentColor"/></svg>';
function setHello() { $('hello').textContent = me && me.first_name ? 'Cześć, ' + me.first_name : 'Gruszczyńscy' }
async function loadTodayTeam(force) {
  const box = $('d-team');
  if (!(configured && user && me && sb)) { box.innerHTML = ''; return }
  if (!force && Date.now() - dtAt < 60000) return;
  dtAt = Date.now();
  try {
    const w = await tw(tq(sb.from('workouts').select('*,sets(*)'))).gte('done_on', feedFrom()).order('created_at', { ascending: false }).limit(4);
    if (w.error) throw w.error;
    if (!profiles.size || w.data.some(x => !profiles.has(x.user_id))) { const p = await sb.from('profiles').select('*'); if (!p.error) profiles = new Map(p.data.map(x => [x.id, x])) }
    const ids = w.data.map(x => x.id);
    const rx = ids.length ? await sb.from('reactions').select('workout_id,kind').in('workout_id', ids) : { data: [] };
    const cnt = new Map();
    (rx.data || []).forEach(r => { const o = cnt.get(r.workout_id) || { like: 0, heart: 0 }; o[r.kind] = (o[r.kind] || 0) + 1; cnt.set(r.workout_id, o) });
    const urls = await signed(w.data.map(x => who(x.user_id).avatar_path));
    const sum = x => {
      const top = (x.sets || []).slice().sort((a, b) => b.weight - a.weight)[0];
      const what = top ? `${top.exercise} ${+top.weight ? f1(+top.weight) + ' kg × ' : '× '}${+top.reps}` : x.kind ? kindLabel(x) : 'Trening';
      return [K.parse(x.done_on).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric' }), what, x.gym].filter(Boolean).join(' · ');
    };
    box.innerHTML = '<h3 class="dt">Ekipa ostatnio</h3>' + (w.data.length ? w.data.map(x => {
      const p = who(x.user_id), c = cnt.get(x.id) || { like: 0, heart: 0 };
      return `<button type="button" class="dt-it" data-dt="1">${avatar(p, urls.get(p.avatar_path))}<span class="dt-b"><b>${esc(x.user_id === user.id ? 'Ty' : fullName(p))}</b><small>${esc(sum(x))}</small></span><span class="dt-r">${c.heart ? `<span class="h">${HEART_SVG} ${c.heart}</span>` : ''}${c.like ? `<span class="l">${LIKE_SVG} ${c.like}</span>` : ''}</span></button>`;
    }).join('') : '<p class="empty" style="padding:8px 0">Nikt jeszcze nic nie opublikował.</p>');
  } catch { box.innerHTML = '' }
}
$('d-team').addEventListener('click', e => { if (e.target.closest('[data-dt]')) location.hash = '#ekipa' });

$('adv-open').onclick = () => openAdvisor({});
// waga i wzrost z doradcy od razu trafiają do profilu
addEventListener('kis-body', async e => {
  if (!(configured && user && me)) return;
  const w = Math.round(+e.detail.w * 10) / 10, h = Math.round(+e.detail.h);
  if (!(w >= 30 && w <= 300) || !(h >= 120 && h <= 230)) return;
  if (+me.weight_kg === w && +me.height_cm === h) return;
  const row = { weight_kg: w, height_cm: h, body_updated_at: new Date().toISOString() };
  const { error } = await sb.from('profiles').update(row).eq('id', user.id);
  if (error) return;
  me = { ...me, ...row }; LS.set('kis-me', JSON.stringify(me)); profiles.set(user.id, { ...(profiles.get(user.id) || me), ...row });
  if (view === 'ekipa') renderMembers();
});
// ---------- start ----------
let recoveryErr = '';
function renderNewPassword() {
  showGate(`<form id="g-f" class="g-card" autocomplete="on">
    <h1>Ustaw nowe hasło</h1>
    <p class="note" style="flex:1 1 100%;margin:0">Link z maila zadziałał. Wpisz nowe hasło dwa razy.</p>
    <label class="grow">Nowe hasło<input id="g-p" type="password" required minlength="6" autocomplete="new-password"></label>
    <label class="grow">Powtórz nowe hasło<input id="g-p2" type="password" required minlength="6" autocomplete="new-password"></label>
    <div class="btns"><button class="pri" id="g-go">Zapisz nowe hasło</button></div>
    <p id="g-msg" class="note" role="status"></p></form>`);
  $('g-f').onsubmit = async e => {
    e.preventDefault();
    const p1 = $('g-p').value, p2 = $('g-p2').value, msg = $('g-msg'), go = $('g-go');
    if (p1.length < 6) { msg.textContent = 'Hasło musi mieć co najmniej 6 znaków.'; return }
    if (p1 !== p2) { msg.textContent = 'Hasła się różnią. Wpisz to samo dwa razy.'; return }
    go.disabled = true; msg.textContent = 'Zapisuję…';
    const u = await sb.auth.updateUser({ password: p1 });
    if (u.error) { msg.textContent = errText(u.error); go.disabled = false; return }
    busy = false; await afterAuth();
    toastMsg('Hasło zmienione. Jesteś zalogowany.');
  };
}
let busy = false; // trwa zakładanie konta: profil zapisuje formularz, nie zdarzenie logowania
async function start() {
  renderBar(); renderPub(); planGate(); renderHist(); showSyncState();
  if (!configured) return;
  showGate('<div class="g-card"><p class="note">Ładowanie…</p></div>');
  const { createClient } = await import('./supabase.mjs');
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  // link „Reset password” z maila: wraca tu z tokenem w adresie
  const hp = new URLSearchParams(location.hash.slice(1));
  if (hp.get('type') === 'recovery' && hp.get('access_token') || hp.get('error_code')) {
    history.replaceState(null, '', location.pathname + location.search);
    if (hp.get('error_code')) recoveryErr = /expired/i.test(hp.get('error_code') + hp.get('error_description')) ? 'Link do zmiany hasła wygasł albo był już użyty. Wyślij nowy.' : 'Link do zmiany hasła nie zadziałał. Wyślij nowy.';
    else {
      busy = true;
      const r = await sb.auth.setSession({ access_token: hp.get('access_token'), refresh_token: hp.get('refresh_token') || '' });
      if (r.error) { busy = false; recoveryErr = 'Link do zmiany hasła nie zadziałał albo wygasł. Wyślij nowy.' }
      else { user = r.data.user || (r.data.session && r.data.session.user); renderNewPassword(); }
    }
  }
  sb.auth.onAuthStateChange((ev, session) => {
    const was = user && user.id;
    user = session ? session.user : null;
    if (ev === 'TOKEN_REFRESHED' || ev === 'USER_UPDATED' || busy) return;
    if (user && was === user.id && ev !== 'INITIAL_SESSION') return;
    if (!user && !was && ev !== 'INITIAL_SESSION') return; // np. nieudane logowanie: formularz zostaje z komunikatem
    setTimeout(() => {
      if (user) afterAuth();
      else { teams = []; team = null; teamsOn = false; teamIds = new Set(); renderTeamUI(); mode = 'login'; me = null; myAvatar = ''; myW = null; renderHist(); closeSheet(); renderMeBtn(); aiVisible(); setHello(); $('d-team').innerHTML = ''; syncErr = ''; showSyncState(); LS.set('kis-me', null); renderBar(); renderPub(); $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; plans = []; $('pl-list').innerHTML = ''; planGate(); renderLogin() }
    }, 0);
  });
}
start();
