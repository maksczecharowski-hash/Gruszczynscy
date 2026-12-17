// Ekipa: konta (imię, nazwisko, zdjęcie), wspólne treningi (Supabase).
// Kalorie zostają tylko w telefonie.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { gymPicker, loadGyms, addKnownGyms } from './gyms.mjs';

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
let view = location.hash === '#ekipa' ? 'ekipa' : 'posilki';

function errText(e) {
  const m = String(e && (e.message || e.error_description || e) || '');
  if (/invalid login credentials/i.test(m)) return 'Zły e-mail lub hasło.';
  if (/already registered|already exists/i.test(m)) return 'Ten e-mail ma już konto. Zaloguj się.';
  if (/email not confirmed/i.test(m)) return 'Najpierw potwierdź e-mail (link w skrzynce), potem się zaloguj.';
  if (/password should be|at least 6/i.test(m)) return 'Hasło musi mieć co najmniej 6 znaków.';
  if (/rate limit/i.test(m)) return 'Za dużo prób. Odczekaj chwilę i spróbuj ponownie.';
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
  (data || []).forEach(d => d.signedUrl && out.set(d.path, d.signedUrl));
  return out;
}
const initials = p => (((p && p.first_name) || '?')[0] + ((p && p.last_name) || ' ')[0]).trim().toUpperCase();
const avatar = (p, url, cls = '') => url
  ? `<img class="ava ${cls}" src="${esc(url)}" alt="">`
  : `<span class="ava ${cls}">${esc(initials(p))}</span>`;

// ---------- ekran startowy (logowanie / rejestracja / profil) ----------
const gate = $('gate');
function showGate(html) { gate.innerHTML = `<div class="g-in"><p class="g-brand">Gruszczyńscy</p>${html}</div>`; gate.hidden = false; document.body.classList.add('locked') }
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
    <p id="g-msg" class="note" role="status"></p></form>`);
  gate.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; renderLogin() });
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
    <label>Waga (kg)<input id="g-w" type="number" inputmode="decimal" step="0.1" min="30" max="300" placeholder="np. 82,5" value="${me && me.weight_kg != null ? esc(+me.weight_kg) : ''}"></label>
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
  hideGate(); renderBar(); renderMeBtn(); renderPub(); planGate(); loaded = false; loadGyms(); loadMyWorkouts();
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

// ---------- feed ----------
async function loadFeed() {
  if (!user || !me) { $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; return }
  $('team-feed').innerHTML = '<p class="empty">Ładuję treningi ekipy…</p>';
  try {
    const gym = $('team-gym').value;
    let q = sb.from('workouts').select('*,sets(exercise,weight,reps,position)').order('created_at', { ascending: false }).limit(40);
    if (gym) q = q.eq('gym', gym);
    const [w, p, g, top] = await Promise.all([
      q,
      sb.from('profiles').select('*'),
      sb.from('workouts').select('gym').not('gym', 'is', null).order('created_at', { ascending: false }).limit(300),
      sb.from('sets').select('exercise,weight,reps,user_id').gt('weight', 0).order('weight', { ascending: false }).limit(1000)
    ]);
    for (const r of [w, p, g, top]) if (r.error) throw r.error;
    profiles = new Map(p.data.map(x => [x.id, x]));
    gyms = [...new Map(g.data.filter(x => x.gym).map(x => [norm(x.gym), x.gym.trim()])).values()].filter(Boolean);
    const sel = $('team-gym'), cur = sel.value;
    sel.innerHTML = '<option value="">Wszystkie siłownie</option>' + gyms.map(x => `<option>${esc(x)}</option>`).join('');
    sel.value = gyms.includes(cur) ? cur : '';
    addKnownGyms(gyms);
    const urls = await signed([...w.data.map(x => x.photo_path), ...p.data.map(x => x.avatar_path)]);
    renderTop(top.data, urls);
    renderFeed(w.data, urls);
    loaded = true;
  } catch (e) { $('team-feed').innerHTML = `<p class="empty">${esc(errText(e))}</p>` }
}
const who = id => profiles.get(id) || { first_name: '?', last_name: '', name: 'Ktoś z ekipy' };
const fullName = p => p.first_name ? `${p.first_name} ${p.last_name || ''}`.trim() : (p.name || 'Ktoś z ekipy');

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

function renderFeed(rows, urls) {
  if (!rows.length) { $('team-feed').innerHTML = '<p class="empty">Nikt jeszcze nic nie opublikował. Zapisz serie w zakładce Trening i kliknij „Opublikuj trening”.</p>'; return }
  $('team-feed').innerHTML = '<h3 style="margin-top:16px">Ostatnie treningi</h3>' + rows.map(w => postHTML(w, urls)).join('');
}
function postHTML(w, urls) {
  {
    const sets = (w.sets || []).slice().sort((a, b) => a.position - b.position);
    const ex = [];
    sets.forEach(s => { let e = ex.find(x => norm(x.n) === norm(s.exercise)); if (!e) ex.push(e = { n: s.exercise, l: [] }); e.l.push(s) });
    const vol = sets.reduce((a, s) => a + (+s.weight) * (+s.reps), 0);
    const p = who(w.user_id), name = fullName(p);
    const when = K.parse(w.done_on).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
    const img = w.photo_path && urls.get(w.photo_path);
    return `<article class="post">
      <button type="button" class="post-h" data-prof="${esc(w.user_id)}">${avatar(p, urls.get(p.avatar_path))}<div><b>${esc(name)}</b><small>${esc(when)}</small></div></button>
      ${w.kind ? `<span class="kind">${esc(w.kind)}${w.duration_min ? ' · ' + (+w.duration_min) + ' min' : ''}</span>` : w.duration_min ? `<span class="kind">${+w.duration_min} min</span>` : ''}${w.gym ? `<span class="gym">${esc(w.gym)}</span>` : ''}
      ${w.note ? `<p style="margin:8px 0 0">${esc(w.note)}</p>` : ''}
      ${img ? `<img class="ph" src="${esc(img)}" alt="Zdjęcie z treningu: ${esc(name)}" loading="lazy">` : ''}
      <ul>${ex.map(e => `<li><b>${esc(e.n)}:</b> ${e.l.map(s => (+s.weight ? f1(+s.weight) + ' kg' : 'bez obc.') + ' × ' + (+s.reps)).join(', ')}</li>`).join('')}</ul>
      ${sets.length ? `<div class="vol">${sets.length} ${serie(sets.length)} · ${fmt(vol)} kg objętości</div>` : ''}
      ${w.user_id === user.id ? `<button class="del" type="button" data-del="${esc(w.id)}" data-photo="${esc(w.photo_path || '')}">Usuń post</button>` : ''}
    </article>`;
  }
}

$('team-feed').addEventListener('click', async e => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno usunąć? Stuknij jeszcze raz'; return }
  b.disabled = true;
  const { error } = await sb.from('workouts').delete().eq('id', b.dataset.del);
  if (error) { b.textContent = errText(error); return }
  if (b.dataset.photo) await sb.storage.from('photos').remove([b.dataset.photo]);
  const m = pubMap(); for (const d in m) if (m[d] === b.dataset.del) setPub(d, null);
  renderPub(); loadFeed(); loadMyWorkouts();
});
$('team-ref').onclick = loadFeed;
$('team-gym').onchange = loadFeed;

// ---------- publikowanie treningu ----------
const KINDS = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Full body', 'Klata', 'Plecy', 'Nogi', 'Barki', 'Ramiona', 'Cardio', 'Kickboxing', 'Boks', 'BJJ', 'Zapasy', 'MMA'];
let pubKind = '';
function renderPubKinds() { $('pub-kinds').innerHTML = KINDS.map(k => `<button type="button" role="radio" aria-checked="${k === pubKind}">${k}</button>`).join('') }
$('pub-kinds').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pubKind = pubKind === b.textContent ? '' : b.textContent; $('pub-msg').textContent = ''; renderPubKinds() });
gymPicker($('pub-gym')); gymPicker($('pl-gym'));

let photoBlob = null;
function renderPub() {
  const sets = K.sets(), box = $('pub'), off = $('pub-off'), f = $('pub-f');
  box.hidden = !sets.length && !(configured && user && me);
  if (box.hidden) return;
  $('pub-h').textContent = sets.length ? 'Pokaż ten trening ekipie' : 'Trening bez serii? (BJJ, boks, MMA…)';
  if (!configured) { off.textContent = 'Publikowanie zadziała, gdy ekipa zostanie podłączona (zakładka Gruszczyńscy).'; f.hidden = true; return }
  if (!user || !me) { off.textContent = 'Zaloguj się, żeby pokazać ten trening ekipie.'; f.hidden = true; return }
  off.textContent = ''; f.hidden = false;
  $('pub-go').textContent = pubMap()[K.day()] ? 'Zaktualizuj opublikowany trening' : 'Opublikuj trening';
  if (!$('pub-gym').value) $('pub-gym').value = LS.get('kis-gym') || '';
  renderPubKinds();
}

$('pub-photo').addEventListener('change', async e => {
  const f = e.target.files[0], prev = $('pub-prev');
  photoBlob = null; prev.hidden = true;
  if (!f) return;
  try { photoBlob = await shrink(f); prev.src = URL.createObjectURL(photoBlob); prev.hidden = false }
  catch { $('pub-msg').textContent = 'Nie udało się wczytać zdjęcia. Spróbuj innego.' }
});

$('pub-f').addEventListener('submit', async e => {
  e.preventDefault();
  const sets = K.sets(), day = K.day(), msg = $('pub-msg'), go = $('pub-go');
  if (!user) return;
  const kind = pubKind || null, dur = Math.round(+$('pub-dur').value) || null;
  if (!sets.length && !kind) { msg.textContent = 'Wybierz rodzaj treningu albo zapisz serie powyżej.'; return }
  if (dur && (dur < 1 || dur > 600)) { msg.textContent = 'Czas treningu: od 1 do 600 minut.'; return }
  const gym = clean($('pub-gym').value) || null, note = $('pub-note').value.trim() || null;
  const known = gym && gyms.find(g => norm(g) === norm(gym));
  go.disabled = true; msg.textContent = 'Publikuję…';
  try {
    let id = pubMap()[day], oldPhoto = null;
    if (id) {
      const { data } = await sb.from('workouts').select('id,photo_path').eq('id', id).maybeSingle();
      if (!data) id = null; else oldPhoto = data.photo_path;
    }
    const row = { done_on: day, gym: known || gym, note, kind, duration_min: dur };
    if (id) {
      const r = await sb.from('workouts').update(row).eq('id', id); if (r.error) throw r.error;
      const d = await sb.from('sets').delete().eq('workout_id', id); if (d.error) throw d.error;
    } else {
      const r = await sb.from('workouts').insert(row).select('id').single(); if (r.error) throw r.error;
      id = r.data.id;
    }
    setPub(day, id);
    const ins = !sets.length ? {} : await sb.from('sets').insert(sets.map((s, i) => ({ workout_id: id, exercise: s.ex.slice(0, 60), weight: +s.w || 0, reps: Math.max(1, Math.round(+s.r || 1)), position: i })));
    if (ins.error) throw ins.error;
    if (photoBlob) {
      msg.textContent = 'Wysyłam zdjęcie…';
      const path = `${user.id}/${id}-${Date.now()}.jpg`;
      const up = await sb.storage.from('photos').upload(path, photoBlob, { contentType: 'image/jpeg' });
      if (up.error) throw up.error;
      const u = await sb.from('workouts').update({ photo_path: path }).eq('id', id); if (u.error) throw u.error;
      if (oldPhoto) await sb.storage.from('photos').remove([oldPhoto]);
    }
    if (gym) LS.set('kis-gym', known || gym);
    photoBlob = null; $('pub-photo').value = ''; $('pub-prev').hidden = true; $('pub-note').value = ''; $('pub-dur').value = ''; pubKind = ''; if (gym) addKnownGyms([known || gym]);
    msg.innerHTML = 'Opublikowano. Zobacz w zakładce <a href="#ekipa">Gruszczyńscy</a>.';
    renderPub(); loaded = false; loadMyWorkouts();
  } catch (err) { msg.textContent = errText(err) }
  go.disabled = false;
});

addEventListener('kis-render', () => { renderPub(); renderHist() });
addEventListener('kis-view', e => { view = e.detail; if (view === 'ekipa' && user && me && !loaded) loadFeed(); if (view === 'plan') loadPlans() });

// ---------- kalendarz treningów ----------

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x };
const monday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x };
const hm = t => t ? String(t).slice(0, 5) : '';
const capF = s => s.charAt(0).toUpperCase() + s.slice(1);
const treningi = n => n === 1 ? 'trening' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'treningi' : 'treningów';
let wkStart = monday(new Date()), plans = [], plEdit = null, plKind = '', plUrls = new Map();

function renderKinds() {
  $('pl-kinds').innerHTML = KINDS.map(k => `<button type="button" role="radio" aria-checked="${k === plKind}">${k}</button>`).join('');
}
$('pl-kinds').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; plKind = b.textContent; $('pl-kind-x').value = ''; renderKinds() });
$('pl-kind-x').addEventListener('input', () => { if ($('pl-kind-x').value.trim() && plKind) { plKind = ''; renderKinds() } });

function planGate() {
  const ok = configured && user && me;
  $('pl-ui').hidden = !ok;
  $('pl-off').textContent = !configured ? 'Kalendarz ekipy zadziała, gdy ekipa zostanie podłączona (baza Supabase).' : ok ? '' : 'Zaloguj się, żeby zobaczyć kalendarz ekipy.';
}
function renderWeek() {
  const f = d => d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }), today = K.key(new Date());
  const cur = K.key(wkStart) === K.key(monday(new Date()));
  $('pl-range').textContent = (cur ? 'Ten tydzień · ' : '') + f(wkStart) + ' – ' + f(addDays(wkStart, 6));
  $('pl-days').innerHTML = [...Array(7)].map((_, i) => {
    const d = addDays(wkStart, i), k = K.key(d), n = plans.filter(p => p.day === k).length;
    return `<button type="button" data-d="${k}" class="${k === today ? 'today' : ''}" aria-label="${esc(d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }))}: ${n} ${treningi(n)}">${d.toLocaleDateString('pl-PL', { weekday: 'short' })}<b>${d.getDate()}</b><i>${n || ''}</i></button>`;
  }).join('');
}
function planItem(p) {
  const o = who(p.user_id), joins = (p.plan_joins || []).map(j => j.user_id);
  const mine = p.user_id === user.id, joined = joins.includes(user.id);
  const meta = [p.gym, p.note].filter(Boolean).map(esc).join(' · ');
  return `<div class="pl-it"><div class="pl-time">${hm(p.start_time)}${p.end_time ? `<small>do ${hm(p.end_time)}</small>` : ''}</div>
    <div class="pl-b"><button type="button" class="pl-who" data-prof="${esc(p.user_id)}">${avatar(o, plUrls.get(o.avatar_path))}${esc(fullName(o))}</button>
    <span class="kind">${esc(p.kind)}</span>
    ${meta ? `<div class="pl-meta">${meta}</div>` : ''}
    ${joins.length ? `<div class="pl-join">${joins.map(id => { const q = who(id); return avatar(q, plUrls.get(q.avatar_path)) }).join('')}<span style="margin-left:8px">Dołącza: ${joins.map(id => esc(who(id).first_name || '?')).join(', ')}</span></div>` : ''}
    <div class="pl-act">${mine ? `<button type="button" data-ed="${esc(p.id)}">Edytuj</button><button type="button" data-rm="${esc(p.id)}">Usuń</button>`
      : joined ? `<button type="button" data-lv="${esc(p.id)}">Rezygnuję</button>` : `<button type="button" class="go" data-jn="${esc(p.id)}">Dołączam</button>`}</div></div></div>`;
}
function renderPlans() {
  renderWeek();
  const html = [...Array(7)].map((_, i) => {
    const k = K.key(addDays(wkStart, i)), l = plans.filter(p => p.day === k);
    if (!l.length) return '';
    return `<div class="pl-day" id="pd-${k}"><h3>${esc(capF(K.parse(k).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })))}<span>${l.length} ${treningi(l.length)}</span></h3>${l.map(planItem).join('')}</div>`;
  }).join('');
  $('pl-list').innerHTML = html || '<p class="empty">Nikt jeszcze nie wpisał treningu na ten tydzień. Wpisz swój jako pierwszy.</p>';
}
async function loadPlans() {
  planGate();
  if (!(configured && user && me)) return;
  renderWeek();
  if (!plans.length) $('pl-list').innerHTML = '<p class="empty">Ładuję kalendarz…</p>';
  try {
    const from = K.key(wkStart), to = K.key(addDays(wkStart, 6));
    const [pl, pr] = await Promise.all([
      sb.from('plans').select('id,user_id,day,start_time,end_time,kind,gym,note,plan_joins(user_id)').gte('day', from).lte('day', to).order('day').order('start_time'),
      sb.from('profiles').select('*')
    ]);
    if (pl.error) throw pl.error;
    if (pr.error) throw pr.error;
    profiles = new Map(pr.data.map(x => [x.id, x]));
    plans = pl.data;
    addKnownGyms(plans.map(p => p.gym).filter(Boolean));
    const need = pr.data.map(x => x.avatar_path).filter(x => x && !plUrls.has(x));
    if (need.length) (await signed(need)).forEach((v, k) => plUrls.set(k, v));
    renderPlans();
  } catch (e) { $('pl-list').innerHTML = `<p class="empty">${esc(errText(e))}</p>` }
}
function openPlanForm(p, day) {
  plEdit = p ? p.id : null;
  $('pl-f').hidden = false; $('pl-add').hidden = true;
  $('pl-ft').textContent = p ? 'Zmień swój trening' : 'Kiedy trenujesz?';
  const today = K.key(new Date()), from = K.key(wkStart), to = K.key(addDays(wkStart, 6));
  $('pl-day').value = p ? p.day : day || (today >= from && today <= to ? today : from);
  $('pl-from').value = p ? hm(p.start_time) : '18:00';
  $('pl-to').value = p ? hm(p.end_time) : '19:30';
  plKind = p && KINDS.includes(p.kind) ? p.kind : '';
  $('pl-kind-x').value = p && !KINDS.includes(p.kind) ? p.kind : '';
  $('pl-gym').value = p ? p.gym || '' : LS.get('kis-gym') || '';
  $('pl-note').value = p ? p.note || '' : '';
  $('pl-msg').textContent = '';
  renderKinds();
  $('pl-f').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function closePlanForm() { $('pl-f').hidden = true; $('pl-add').hidden = false; plEdit = null }
$('pl-add').onclick = () => openPlanForm(null);
$('pl-cancel').onclick = closePlanForm;
$('pl-prev').onclick = () => { wkStart = addDays(wkStart, -7); plans = []; loadPlans() };
$('pl-next').onclick = () => { wkStart = addDays(wkStart, 7); plans = []; loadPlans() };
$('pl-days').addEventListener('click', e => {
  const b = e.target.closest('[data-d]'); if (!b) return;
  const el = $('pd-' + b.dataset.d);
  if (el) el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  else openPlanForm(null, b.dataset.d);
});
$('pl-f').addEventListener('submit', async e => {
  e.preventDefault();
  const kind = clean($('pl-kind-x').value) || plKind, msg = $('pl-msg'), st = $('pl-from').value, en = $('pl-to').value || null;
  if (!kind) { msg.textContent = 'Wybierz, jaki trening.'; return }
  if (en && en <= st) { msg.textContent = 'Godzina „do” musi być później niż „od”.'; return }
  const row = { day: $('pl-day').value, start_time: st, end_time: en, kind: kind.slice(0, 30), gym: clean($('pl-gym').value) || null, note: $('pl-note').value.trim() || null };
  $('pl-save').disabled = true; msg.textContent = 'Zapisuję…';
  try {
    const r = plEdit ? await sb.from('plans').update(row).eq('id', plEdit) : await sb.from('plans').insert(row);
    if (r.error) throw r.error;
    if (row.gym) LS.set('kis-gym', row.gym);
    wkStart = monday(K.parse(row.day));
    closePlanForm(); await loadPlans();
    const el = $('pd-' + row.day); if (el) el.scrollIntoView({ block: 'start' });
  } catch (err) { msg.textContent = errText(err) }
  $('pl-save').disabled = false;
});
$('pl-list').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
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
const PF_PAGE = 10;
let histN = 15, myW = null;
async function loadMyWorkouts() {
  if (!(configured && user && me && sb)) return;
  const r = await sb.from('workouts').select('id,done_on,kind,duration_min,gym').eq('user_id', user.id).order('done_on', { ascending: false }).limit(500);
  if (!r.error) { myW = r.data; renderHist() }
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
    const info = [ex.length && w && w.kind ? w.kind : '', l.length ? `${l.length} ${serie(l.length)} · ${fmt(vol)} kg` : '', w && w.duration_min ? w.duration_min + ' min' : '', w && w.gym || ''].filter(Boolean);
    return `<button type="button" class="h-it${d === K.day() ? ' cur' : ''}" data-hday="${d}"><span class="h-d"><b>${dt.getDate()}</b>${esc(dt.toLocaleDateString('pl-PL', dt.getFullYear() === yr ? { month: 'short' } : { month: 'short', year: '2-digit' }))}</span><span class="h-b"><b>${esc(title)}</b><small>${info.map(esc).join(' · ')}</small></span>${pm[d] || w ? '<i class="h-pub">Opublikowany</i>' : ''}</button>`;
  }).join('') + (days.length > histN ? `<button type="button" id="h-more" class="again">Pokaż starsze (${days.length - histN})</button>` : '');
}
$('hist').addEventListener('click', e => {
  if (e.target.closest('#h-more')) { histN += 15; renderHist(); return }
  const b = e.target.closest('[data-hday]'); if (b) K.goto(b.dataset.hday);
});

// ---------- profil (panel z boku) ----------
const sheet = $('sheet');
function closeSheet() { sheet.hidden = true; document.body.classList.remove('locked') }
$('sh-x').onclick = closeSheet;
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet() });
addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) closeSheet() });
$('me-btn').onclick = () => openProfile(user.id);
document.addEventListener('click', e => { const b = e.target.closest('[data-prof]'); if (b && user) openProfile(b.dataset.prof) });

async function openProfile(uid) {
  if (!user) return;
  const body = $('sh-body'), mine = uid === user.id;
  sheet.hidden = false; document.body.classList.add('locked');
  let p = mine ? me : profiles.get(uid);
  body.innerHTML = '<p class="empty">Ładuję profil…</p>';
  try {
    const [pr, ws, st] = await Promise.all([
      sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
      sb.from('workouts').select('*,sets(exercise,weight,reps,position)', { count: 'exact' }).eq('user_id', uid).order('done_on', { ascending: false }).order('created_at', { ascending: false }).range(0, PF_PAGE - 1),
      sb.from('sets').select('exercise,weight,reps').eq('user_id', uid).gt('weight', 0).order('weight', { ascending: false }).limit(500)
    ]);
    if (pr.error) throw pr.error;
    p = pr.data || p || who(uid);
    if (pr.data) { profiles.set(uid, pr.data); if (mine) { me = { ...me, ...pr.data }; LS.set('kis-me', JSON.stringify(me)) } }
    const work = ws.data || [], total = ws.count != null ? ws.count : work.length, urls = await signed([p.avatar_path, ...work.map(w => w.photo_path)]);
    const best = new Map();
    (st.data || []).forEach(r => { const k = norm(r.exercise), b = best.get(k); if (!b || +r.weight > +b.weight) best.set(k, r) });
    const recs = [...best.values()].sort((a, b) => b.weight - a.weight).slice(0, 6);
    const upd = p.body_updated_at ? new Date(p.body_updated_at).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const stat = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;
    body.innerHTML = `<div class="pf-h">${avatar(p, urls.get(p.avatar_path), 'xl')}<h2>${esc(fullName(p))}</h2></div>
      <div class="pf-stats">${stat('Waga', p.weight_kg != null ? f1(+p.weight_kg) + ' kg' : '–')}${stat('Wzrost', p.height_cm != null ? (+p.height_cm) + ' cm' : '–')}${stat('Treningi', total)}</div>
      ${upd ? `<p class="note" style="margin:6px 0 0">Waga i wzrost zaktualizowane ${esc(upd)}</p>` : ''}
      ${mine ? '<div class="btns pf-act"><button type="button" class="pri" id="pf-edit">Edytuj profil</button><button type="button" id="pf-out">Wyloguj</button></div>' : ''}
      ${recs.length ? '<h3 style="margin-top:22px">Rekordy</h3><div class="tops">' + recs.map(r => `<div>${esc(r.exercise)}<b>${f1(+r.weight)} kg × ${+r.reps}</b></div>`).join('') + '</div>' : ''}
      <h3 style="margin-top:22px">Historia treningów</h3>
      <div id="pf-list">${work.length ? work.map(w => postHTML(w, urls)).join('') : '<p class="empty">Brak opublikowanych treningów.</p>'}</div>
      ${total > work.length ? `<button type="button" class="again pf-more" id="pf-more">Pokaż starsze (${total - work.length})</button>` : ''}`;
    let shown = work.length;
    const more = $('pf-more');
    if (more) more.onclick = async () => {
      more.disabled = true; more.textContent = 'Ładuję…';
      const r = await sb.from('workouts').select('*,sets(exercise,weight,reps,position)').eq('user_id', uid).order('done_on', { ascending: false }).order('created_at', { ascending: false }).range(shown, shown + PF_PAGE - 1);
      if (r.error) { more.textContent = errText(r.error); more.disabled = false; return }
      const u2 = await signed(r.data.map(w => w.photo_path));
      $('pf-list').insertAdjacentHTML('beforeend', r.data.map(w => postHTML(w, u2)).join(''));
      $('pf-list').querySelectorAll('.post-h').forEach(b => { b.removeAttribute('data-prof'); b.disabled = true });
      $('pf-list').querySelectorAll('.del').forEach(b => b.remove());
      shown += r.data.length;
      if (shown >= total || !r.data.length) more.remove(); else { more.disabled = false; more.textContent = `Pokaż starsze (${total - shown})` }
    };
    if (mine) {
      $('pf-edit').onclick = () => { closeSheet(); renderProfileForm(false) };
      $('pf-out').onclick = () => { closeSheet(); sb.auth.signOut() };
    }
    body.querySelectorAll('.post-h').forEach(b => { b.removeAttribute('data-prof'); b.disabled = true });
    body.querySelectorAll('.del').forEach(b => b.remove());
  } catch (err) { body.innerHTML = `<p class="empty">${esc(errText(err))}</p>` }
}

// ---------- start ----------
let busy = false; // trwa zakładanie konta: profil zapisuje formularz, nie zdarzenie logowania
async function start() {
  renderBar(); renderPub(); planGate(); renderHist();
  if (!configured) return;
  showGate('<div class="g-card"><p class="note">Ładowanie…</p></div>');
  const { createClient } = await import('./supabase.mjs');
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  sb.auth.onAuthStateChange((ev, session) => {
    const was = user && user.id;
    user = session ? session.user : null;
    if (ev === 'TOKEN_REFRESHED' || ev === 'USER_UPDATED' || busy) return;
    if (user && was === user.id && ev !== 'INITIAL_SESSION') return;
    if (!user && !was && ev !== 'INITIAL_SESSION') return; // np. nieudane logowanie: formularz zostaje z komunikatem
    setTimeout(() => {
      if (user) afterAuth();
      else { mode = 'login'; me = null; myAvatar = ''; myW = null; renderHist(); closeSheet(); renderMeBtn(); LS.set('kis-me', null); renderBar(); renderPub(); $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; plans = []; $('pl-list').innerHTML = ''; planGate(); renderLogin() }
    }, 0);
  });
}
start();
