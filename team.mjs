// Ekipa: konta (imię, nazwisko, zdjęcie), wspólne treningi (Supabase).
// Kalorie zostają tylko w telefonie.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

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
    <div class="btns">${forced ? '<button type="button" id="g-out">Wyloguj</button>' : '<button type="button" id="g-x">Anuluj</button>'}<button class="pri" id="g-go">Zapisz</button></div>
    <p id="g-msg" class="note" role="status"></p></form>`);
  bindPicker();
  if (forced) $('g-out').onclick = () => sb.auth.signOut(); else $('g-x').onclick = hideGate;
  $('g-f').onsubmit = async e => {
    e.preventDefault();
    const msg = $('g-msg'), go = $('g-go');
    if (!pickedAvatar && !(me && me.avatar_path)) { msg.textContent = 'Dodaj zdjęcie profilowe.'; return }
    go.disabled = true; msg.textContent = 'Zapisuję…';
    try {
      await saveProfile(clean($('g-fn').value), clean($('g-ln').value), pickedAvatar);
      LS.set('kis-pending', null);
      await afterAuth();
    } catch (err) { msg.textContent = errText(err); go.disabled = false }
  };
}

async function saveProfile(fn, ln, blob) {
  if (!fn || !ln) throw new Error('Podaj imię i nazwisko.');
  let path = me && me.avatar_path, old = null;
  if (blob) {
    const np = `${user.id}/avatar-${Date.now()}.jpg`;
    const up = await sb.storage.from('photos').upload(np, blob, { contentType: 'image/jpeg' });
    if (up.error) throw up.error;
    old = path; path = np;
  }
  const row = { id: user.id, name: `${fn} ${ln}`.slice(0, 90), first_name: fn, last_name: ln, avatar_path: path };
  const { error } = await sb.from('profiles').upsert(row);
  if (error) throw error;
  if (old && old !== path) sb.storage.from('photos').remove([old]);
  me = row; LS.set('kis-me', JSON.stringify(row)); myAvatar = '';
}

// Po zalogowaniu: sprawdź profil. Bez internetu wpuść, jeśli profil był już kompletny.
async function afterAuth() {
  let cached = null; try { cached = JSON.parse(LS.get('kis-me') || 'null') } catch {}
  if (cached && cached.id !== user.id) cached = null;
  try {
    const { data, error } = await sb.from('profiles').select('id,name,first_name,last_name,avatar_path').eq('id', user.id).maybeSingle();
    if (error) throw error;
    me = data; LS.set('kis-me', data ? JSON.stringify(data) : null);
    if (me && me.avatar_path) myAvatar = (await signed([me.avatar_path])).get(me.avatar_path) || '';
  } catch { me = cached }
  if (!complete(me)) { renderProfileForm(true); return }
  profiles.set(me.id, me);
  hideGate(); renderBar(); renderPub(); loaded = false;
  if (view === 'ekipa') loadFeed();
}

// ---------- pasek „zalogowany jako” ----------
function renderBar() {
  const box = $('team-auth');
  $('team-gym').parentElement.hidden = !(user && me);
  if (!configured) {
    box.innerHTML = '<div class="card"><p style="margin:0"><b>Ekipa nie jest jeszcze podłączona.</b></p><p class="note" style="margin-top:6px">Trzeba założyć darmową bazę Supabase i wpisać jej adres w pliku config.js. Instrukcja jest w README repozytorium.</p></div>';
    return;
  }
  if (!user || !me) { box.innerHTML = ''; return }
  box.innerHTML = `<div class="me">${avatar(me, myAvatar)}<b>${esc(me.first_name + ' ' + me.last_name)}</b><button id="t-edit" type="button">Edytuj profil</button><button id="t-out" type="button">Wyloguj</button></div>`;
  $('t-out').onclick = () => sb.auth.signOut();
  $('t-edit').onclick = () => renderProfileForm(false);
}

// ---------- feed ----------
async function loadFeed() {
  if (!user || !me) { $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; return }
  $('team-feed').innerHTML = '<p class="empty">Ładuję treningi ekipy…</p>';
  try {
    const gym = $('team-gym').value;
    let q = sb.from('workouts').select('id,user_id,done_on,gym,note,photo_path,created_at,sets(exercise,weight,reps,position)').order('created_at', { ascending: false }).limit(40);
    if (gym) q = q.eq('gym', gym);
    const [w, p, g, top] = await Promise.all([
      q,
      sb.from('profiles').select('id,name,first_name,last_name,avatar_path'),
      sb.from('workouts').select('gym').not('gym', 'is', null).order('created_at', { ascending: false }).limit(300),
      sb.from('sets').select('exercise,weight,reps,user_id').gt('weight', 0).order('weight', { ascending: false }).limit(1000)
    ]);
    for (const r of [w, p, g, top]) if (r.error) throw r.error;
    profiles = new Map(p.data.map(x => [x.id, x]));
    gyms = [...new Map(g.data.map(x => [norm(x.gym), x.gym.trim()])).values()].filter(Boolean);
    const sel = $('team-gym'), cur = sel.value;
    sel.innerHTML = '<option value="">Wszystkie siłownie</option>' + gyms.map(x => `<option>${esc(x)}</option>`).join('');
    sel.value = gyms.includes(cur) ? cur : '';
    $('gymlist').innerHTML = gyms.map(x => `<option value="${esc(x)}">`).join('');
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
    return `<div>${esc(r.exercise)}<b>${f1(+r.weight)} kg × ${+r.reps}</b><span class="tp">${avatar(p, urls.get(p.avatar_path), 'sm')}${esc(fullName(p))}</span></div>`;
  }).join('') + '</div>' : '';
}

function renderFeed(rows, urls) {
  if (!rows.length) { $('team-feed').innerHTML = '<p class="empty">Nikt jeszcze nic nie opublikował. Zapisz serie w zakładce Trening i kliknij „Opublikuj trening”.</p>'; return }
  $('team-feed').innerHTML = '<h3 style="margin-top:16px">Ostatnie treningi</h3>' + rows.map(w => {
    const sets = (w.sets || []).slice().sort((a, b) => a.position - b.position);
    const ex = [];
    sets.forEach(s => { let e = ex.find(x => norm(x.n) === norm(s.exercise)); if (!e) ex.push(e = { n: s.exercise, l: [] }); e.l.push(s) });
    const vol = sets.reduce((a, s) => a + (+s.weight) * (+s.reps), 0);
    const p = who(w.user_id), name = fullName(p);
    const when = K.parse(w.done_on).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
    const img = w.photo_path && urls.get(w.photo_path);
    return `<article class="post">
      <div class="post-h">${avatar(p, urls.get(p.avatar_path))}<div><b>${esc(name)}</b><small>${esc(when)}</small></div></div>
      ${w.gym ? `<span class="gym">${esc(w.gym)}</span>` : ''}
      ${w.note ? `<p style="margin:8px 0 0">${esc(w.note)}</p>` : ''}
      ${img ? `<img class="ph" src="${esc(img)}" alt="Zdjęcie z treningu: ${esc(name)}" loading="lazy">` : ''}
      <ul>${ex.map(e => `<li><b>${esc(e.n)}:</b> ${e.l.map(s => (+s.weight ? f1(+s.weight) + ' kg' : 'bez obc.') + ' × ' + (+s.reps)).join(', ')}</li>`).join('')}</ul>
      <div class="vol">${sets.length} ${serie(sets.length)} · ${fmt(vol)} kg objętości</div>
      ${w.user_id === user.id ? `<button class="del" type="button" data-del="${esc(w.id)}" data-photo="${esc(w.photo_path || '')}">Usuń post</button>` : ''}
    </article>`;
  }).join('');
}

$('team-feed').addEventListener('click', async e => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno usunąć? Stuknij jeszcze raz'; return }
  b.disabled = true;
  const { error } = await sb.from('workouts').delete().eq('id', b.dataset.del);
  if (error) { b.textContent = errText(error); return }
  if (b.dataset.photo) await sb.storage.from('photos').remove([b.dataset.photo]);
  const m = pubMap(); for (const d in m) if (m[d] === b.dataset.del) setPub(d, null);
  renderPub(); loadFeed();
});
$('team-ref').onclick = loadFeed;
$('team-gym').onchange = loadFeed;

// ---------- publikowanie treningu ----------
let photoBlob = null;
function renderPub() {
  const sets = K.sets(), box = $('pub'), off = $('pub-off'), f = $('pub-f');
  box.hidden = !sets.length;
  if (!sets.length) return;
  if (!configured) { off.textContent = 'Publikowanie zadziała, gdy ekipa zostanie podłączona (zakładka Ekipa).'; f.hidden = true; return }
  if (!user || !me) { off.textContent = 'Zaloguj się, żeby pokazać ten trening ekipie.'; f.hidden = true; return }
  off.textContent = ''; f.hidden = false;
  $('pub-go').textContent = pubMap()[K.day()] ? 'Zaktualizuj opublikowany trening' : 'Opublikuj trening';
  if (!$('pub-gym').value) $('pub-gym').value = LS.get('kis-gym') || '';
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
  if (!sets.length || !user) return;
  const gym = clean($('pub-gym').value) || null, note = $('pub-note').value.trim() || null;
  const known = gym && gyms.find(g => norm(g) === norm(gym));
  go.disabled = true; msg.textContent = 'Publikuję…';
  try {
    let id = pubMap()[day], oldPhoto = null;
    if (id) {
      const { data } = await sb.from('workouts').select('id,photo_path').eq('id', id).maybeSingle();
      if (!data) id = null; else oldPhoto = data.photo_path;
    }
    const row = { done_on: day, gym: known || gym, note };
    if (id) {
      const r = await sb.from('workouts').update(row).eq('id', id); if (r.error) throw r.error;
      const d = await sb.from('sets').delete().eq('workout_id', id); if (d.error) throw d.error;
    } else {
      const r = await sb.from('workouts').insert(row).select('id').single(); if (r.error) throw r.error;
      id = r.data.id;
    }
    setPub(day, id);
    const ins = await sb.from('sets').insert(sets.map((s, i) => ({ workout_id: id, exercise: s.ex.slice(0, 60), weight: +s.w || 0, reps: Math.max(1, Math.round(+s.r || 1)), position: i })));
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
    photoBlob = null; $('pub-photo').value = ''; $('pub-prev').hidden = true; $('pub-note').value = '';
    msg.innerHTML = 'Opublikowano. Zobacz w zakładce <a href="#ekipa">Ekipa</a>.';
    renderPub(); loaded = false;
  } catch (err) { msg.textContent = errText(err) }
  go.disabled = false;
});

addEventListener('kis-render', renderPub);
addEventListener('kis-view', e => { view = e.detail; if (view === 'ekipa' && user && me && !loaded) loadFeed() });

// ---------- start ----------
let busy = false; // trwa zakładanie konta: profil zapisuje formularz, nie zdarzenie logowania
async function start() {
  renderBar(); renderPub();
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
      else { mode = 'login'; me = null; myAvatar = ''; LS.set('kis-me', null); renderBar(); renderPub(); $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; renderLogin() }
    }, 0);
  });
}
start();
