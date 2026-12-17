// Ekipa: wspólne treningi (Supabase). Kalorie zostają tylko w telefonie.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const $ = i => document.getElementById(i);
const K = window.KIS;
const esc = K.esc, f1 = K.f1, fmt = K.fmt;
const serie = n => n === 1 ? 'seria' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'serie' : 'serii';
const norm = s => String(s || '').trim().toLowerCase();
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch {} } };
const pubMap = () => { try { return JSON.parse(LS.get('kis-pub') || '{}') } catch { return {} } };
const setPub = (day, id) => { const m = pubMap(); if (id) m[day] = id; else delete m[day]; LS.set('kis-pub', JSON.stringify(m)) };

const configured = !!(SUPABASE_URL && SUPABASE_KEY);
let sb = null, user = null, profiles = new Map(), mode = 'login', view = location.hash === '#ekipa' ? 'ekipa' : 'posilki', loaded = false, gyms = [];

function errText(e) {
  const m = String(e && (e.message || e.error_description || e) || '');
  if (/invalid login credentials/i.test(m)) return 'Zły e-mail lub hasło.';
  if (/already registered|already exists/i.test(m)) return 'Ten e-mail ma już konto — zaloguj się.';
  if (/email not confirmed/i.test(m)) return 'Najpierw potwierdź e-mail (link w skrzynce), potem się zaloguj.';
  if (/password should be|at least 6/i.test(m)) return 'Hasło musi mieć co najmniej 6 znaków.';
  if (/failed to fetch|network|load failed/i.test(m)) return 'Brak internetu albo serwer nie odpowiada. Spróbuj za chwilę.';
  return 'Coś poszło nie tak: ' + m;
}

// ---------- logowanie ----------
function renderAuth() {
  const box = $('team-auth');
  $('team-gym').parentElement.hidden = !user;
  if (!configured) {
    box.innerHTML = '<div class="card"><p style="margin:0"><b>Ekipa nie jest jeszcze podłączona.</b></p><p class="note" style="margin-top:6px">Trzeba założyć darmową bazę Supabase i wpisać jej adres w pliku config.js. Instrukcja jest w README repozytorium.</p></div>';
    return;
  }
  if (user) {
    const me = profiles.get(user.id);
    box.innerHTML = `<div class="me">Zalogowany jako <b>${esc(me ? me.name : user.email)}</b><button id="t-name" type="button">Zmień imię</button><button id="t-out" type="button">Wyloguj</button></div>`;
    $('t-out').onclick = async () => { await sb.auth.signOut(); };
    $('t-name').onclick = () => {
      box.innerHTML = `<form id="t-nf" class="card"><label class="grow">Twoje imię dla ekipy<input id="t-nv" maxlength="40" required value="${esc(me ? me.name : '')}"></label><div class="btns"><button type="button" id="t-nc">Anuluj</button><button class="pri">Zapisz</button></div><p id="t-msg" class="note"></p></form>`;
      $('t-nc').onclick = renderAuth;
      $('t-nf').onsubmit = async e => {
        e.preventDefault();
        const name = $('t-nv').value.trim(); if (!name) return;
        const { error } = await sb.from('profiles').upsert({ id: user.id, name });
        if (error) { $('t-msg').textContent = errText(error); return }
        profiles.set(user.id, { id: user.id, name }); renderAuth(); loadFeed();
      };
    };
    return;
  }
  const su = mode === 'signup';
  box.innerHTML = `<form id="t-af" class="card">
    <div class="seg"><button type="button" data-m="login" class="${su ? '' : 'on'}">Logowanie</button><button type="button" data-m="signup" class="${su ? 'on' : ''}">Nowe konto</button></div>
    <p class="note" style="flex:1 1 100%">${su ? 'Załóż konto, żeby publikować treningi i widzieć treningi ekipy.' : 'Zaloguj się, żeby zobaczyć treningi ekipy.'}</p>
    ${su ? '<label class="grow">Imię widoczne dla ekipy<input id="t-n" maxlength="40" required autocomplete="nickname"></label>' : ''}
    <label class="grow">E-mail<input id="t-e" type="email" required autocomplete="email" autocapitalize="off"></label>
    <label class="grow">Hasło<input id="t-p" type="password" required minlength="6" autocomplete="${su ? 'new-password' : 'current-password'}"></label>
    <div class="btns"><button class="pri" id="t-go">${su ? 'Załóż konto' : 'Zaloguj'}</button></div>
    <p id="t-msg" class="note" role="status"></p></form>`;
  box.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; renderAuth() });
  $('t-af').onsubmit = async e => {
    e.preventDefault();
    const email = $('t-e').value.trim(), password = $('t-p').value, go = $('t-go'), msg = $('t-msg');
    go.disabled = true; msg.textContent = su ? 'Zakładam konto…' : 'Loguję…';
    try {
      if (su) {
        const name = $('t-n').value.trim();
        LS.set('kis-pending-name', name);
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
        if (error) throw error;
        if (!data.session) { msg.textContent = 'Konto założone. Potwierdź e-mail linkiem ze skrzynki, a potem zaloguj się tutaj.'; mode = 'login'; go.disabled = false; return }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) { msg.textContent = errText(err) }
    go.disabled = false;
  };
}

async function ensureProfile() {
  const { data } = await sb.from('profiles').select('id,name').eq('id', user.id).maybeSingle();
  if (data) { profiles.set(data.id, data); return }
  const name = (LS.get('kis-pending-name') || (user.user_metadata && user.user_metadata.name) || user.email.split('@')[0]).slice(0, 40);
  const { error } = await sb.from('profiles').upsert({ id: user.id, name });
  if (!error) profiles.set(user.id, { id: user.id, name });
}

// ---------- feed ----------
async function loadFeed() {
  if (!user) { $('team-feed').innerHTML = ''; $('team-top').innerHTML = ''; return }
  $('team-feed').innerHTML = '<p class="empty">Ładuję treningi ekipy…</p>';
  try {
    const gym = $('team-gym').value;
    let q = sb.from('workouts').select('id,user_id,done_on,gym,note,photo_path,created_at,sets(exercise,weight,reps,position)').order('created_at', { ascending: false }).limit(40);
    if (gym) q = q.eq('gym', gym);
    const [w, p, g, top] = await Promise.all([
      q,
      sb.from('profiles').select('id,name'),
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

    const paths = w.data.map(x => x.photo_path).filter(Boolean);
    const urls = new Map();
    if (paths.length) {
      const { data } = await sb.storage.from('photos').createSignedUrls(paths, 3600);
      (data || []).forEach(d => d.signedUrl && urls.set(d.path, d.signedUrl));
    }
    renderTop(top.data);
    renderFeed(w.data, urls);
    loaded = true;
  } catch (e) { $('team-feed').innerHTML = `<p class="empty">${esc(errText(e))}</p>` }
}

function renderTop(rows) {
  const best = new Map(), count = new Map();
  rows.forEach(r => {
    const k = norm(r.exercise); count.set(k, (count.get(k) || 0) + 1);
    const b = best.get(k);
    if (!b || +r.weight > +b.weight) best.set(k, r);
  });
  const list = [...best.entries()].sort((a, b) => count.get(b[0]) - count.get(a[0])).slice(0, 6);
  $('team-top').innerHTML = list.length ? '<h3 style="margin-top:16px">Rekordy ekipy</h3><div class="tops">' + list.map(([, r]) =>
    `<div>${esc(r.exercise)}<b>${f1(+r.weight)} kg × ${+r.reps}</b><span>${esc((profiles.get(r.user_id) || {}).name || '?')}</span></div>`).join('') + '</div>' : '';
}

function renderFeed(rows, urls) {
  if (!rows.length) { $('team-feed').innerHTML = '<p class="empty">Nikt jeszcze nic nie opublikował. Zapisz serie w zakładce Trening i kliknij „Opublikuj trening”.</p>'; return }
  $('team-feed').innerHTML = '<h3 style="margin-top:16px">Ostatnie treningi</h3>' + rows.map(w => {
    const sets = (w.sets || []).slice().sort((a, b) => a.position - b.position);
    const ex = [];
    sets.forEach(s => { let e = ex.find(x => norm(x.n) === norm(s.exercise)); if (!e) ex.push(e = { n: s.exercise, l: [] }); e.l.push(s) });
    const vol = sets.reduce((a, s) => a + (+s.weight) * (+s.reps), 0);
    const who = (profiles.get(w.user_id) || {}).name || 'Ktoś z ekipy';
    const when = K.parse(w.done_on).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
    const img = w.photo_path && urls.get(w.photo_path);
    return `<article class="post" data-id="${esc(w.id)}">
      <div class="post-h"><b>${esc(who)}</b><small>${esc(when)}</small></div>
      ${w.gym ? `<span class="gym">${esc(w.gym)}</span>` : ''}
      ${w.note ? `<p style="margin:8px 0 0">${esc(w.note)}</p>` : ''}
      ${img ? `<img src="${esc(img)}" alt="Zdjęcie z treningu: ${esc(who)}" loading="lazy">` : ''}
      <ul>${ex.map(e => `<li><b>${esc(e.n)}:</b> ${e.l.map(s => (+s.weight ? f1(+s.weight) + ' kg' : 'bez obc.') + ' × ' + (+s.reps)).join(', ')}</li>`).join('')}</ul>
      <div class="vol">${sets.length} ${serie(sets.length)} · ${fmt(vol)} kg objętości</div>
      ${user && w.user_id === user.id ? `<button class="del" type="button" data-del="${esc(w.id)}" data-photo="${esc(w.photo_path || '')}">Usuń post</button>` : ''}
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
  if (!user) { off.innerHTML = 'Zaloguj się w zakładce <a href="#ekipa">Ekipa</a>, żeby pokazać ten trening kolegom.'; f.hidden = true; return }
  off.textContent = ''; f.hidden = false;
  const done = pubMap()[K.day()];
  $('pub-go').textContent = done ? 'Zaktualizuj opublikowany trening' : 'Opublikuj trening';
  if (!$('pub-gym').value) $('pub-gym').value = LS.get('kis-gym') || '';
}

async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file) } catch {
    bmp = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(file) });
  }
  const w = bmp.width, h = bmp.height, s = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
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
  const gym = $('pub-gym').value.trim().replace(/\s+/g, ' ') || null, note = $('pub-note').value.trim() || null;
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
addEventListener('kis-view', e => { view = e.detail; if (view === 'ekipa' && user && !loaded) loadFeed() });

// ---------- start ----------
async function start() {
  renderAuth(); renderPub();
  if (!configured) return;
  const { createClient } = await import('./supabase.mjs');
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  sb.auth.onAuthStateChange((ev, session) => {
    const was = user && user.id;
    user = session ? session.user : null;
    if ((user && user.id) === was && ev !== 'SIGNED_IN') return;
    setTimeout(async () => {
      if (user) await ensureProfile().catch(() => {});
      renderAuth(); renderPub(); loaded = false;
      if (view === 'ekipa' || location.hash === '#ekipa') loadFeed(); else if (!user) loadFeed();
    }, 0);
  });
}
start();
