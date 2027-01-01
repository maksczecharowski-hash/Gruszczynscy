// Stoper treningu: start → (działa też po zamknięciu aplikacji) → zakończ → czas trafia do pola „Czas (min)”.
const $ = i => document.getElementById(i);
const K = window.KIS;
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } };
const pad = n => String(n).padStart(2, '0');
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` };
const minutes = n => n === 1 ? 'minuta' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'minuty' : 'minut';

const run = () => { try { return JSON.parse(LS.get('kis-timer') || 'null') } catch { return null } };
const durKey = d => 'kis-dur-' + d;
let tick = null;

// ekran blokady: strona nie pokaże żywego licznika, więc wiesza powiadomienie „Trening trwa”
// (telefon sam dopisuje przy nim, ile minut temu ruszyło; po wyjściu z aplikacji odświeżamy liczbę minut)
const canNote = () => 'Notification' in window && 'serviceWorker' in navigator;
const hhmm = t => new Date(t).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
async function lockNote(r) {
  if (!r || !canNote() || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.ready, m = Math.floor((Date.now() - r.start) / 60000);
    await reg.showNotification('🏋️ Trening trwa', { body: `Start o ${hhmm(r.start)}${m ? ` · już ${m} min` : ''}\nStuknij, żeby wrócić i zakończyć.`, tag: 'workout-timer', renotify: false, silent: true, timestamp: r.start, icon: 'icon-192.png', badge: 'icon-192.png', data: { url: './#trening' } });
  } catch {}
}
async function clearNote() {
  if (!canNote()) return;
  try { const reg = await navigator.serviceWorker.ready; (await reg.getNotifications({ tag: 'workout-timer' })).forEach(n => n.close()) } catch {}
}
const noteBtn = () => canNote() && Notification.permission === 'default'
  ? '<button type="button" class="tm-lock" data-tma="lock">' + globalThis.IC('bell') + ' Pokazuj timer na ekranie blokady</button>' : '';

function lastTraining() {
  const today = K.key(new Date()); let d = '';
  for (const x of K.allSets()) if (x.date < today && x.date > d) d = x.date;
  return d ? K.parse(d).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
}
function draw() {
  const r = run(), pill = $('tm-pill');
  document.querySelectorAll('[data-tm]').forEach(box => {
    const home = box.dataset.tm === 'dzis';
    if (r) {
      box.innerHTML = `<div class="tm-run"><span class="tm-l">Trening trwa</span><b class="tm-c">${clock(Date.now() - r.start)}</b>
        <span class="tm-s">od ${new Date(r.start).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}</span></div>
        <div class="btns"><button type="button" data-tma="x">Anuluj</button><button type="button" class="pri" data-tma="end">Zakończ trening</button></div>${noteBtn()}`;
    } else {
      const d = K.day(), m = +LS.get(durKey(d)) || 0, last = home ? lastTraining() : '';
      box.innerHTML = `<button type="button" class="tm-go" data-tma="go"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>Rozpocznij trening${last ? `<small class="tm-ls">ostatnio: ${last}</small>` : ''}</button>
        ${m && !home ? `<p class="note tm-last">Trening tego dnia trwał <b>${m} ${minutes(m)}</b>. Czas jest wpisany przy publikacji.</p>` : ''}`;
    }
  });
  if (r) { pill.hidden = false; pill.textContent = clock(Date.now() - r.start) } else pill.hidden = true;
}
function loop() {
  clearInterval(tick);
  if (!run()) return;
  tick = setInterval(() => {
    const r = run(); if (!r) { clearInterval(tick); return }
    const el = clock(Date.now() - r.start);
    document.querySelectorAll('.tm-c').forEach(c => c.textContent = el);
    $('tm-pill').textContent = el;
  }, 1000);
}
function fillDuration() {
  const m = LS.get(durKey(K.day())), f = $('pub-dur');
  if (m && f && !f.value) f.value = m;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-tma]'); if (!b) return;
  const act = b.dataset.tma, home = !!b.closest('[data-tm="dzis"]');
  if (act === 'go') {
    LS.set('kis-timer', JSON.stringify({ start: Date.now(), day: K.key(new Date()) }));
    if (K.day() !== K.key(new Date())) K.goto(K.key(new Date()));
    if (K.newSession) K.newSession();
    draw(); loop(); lockNote(run());
    if (home) location.hash = '#trening';
  } else if (act === 'lock') {
    Notification.requestPermission().then(() => { draw(); lockNote(run()) });
  } else if (act === 'x') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno anulować?'; return }
    LS.set('kis-timer', null); draw(); loop(); clearNote(); if (K.dropEmptySession) K.dropEmptySession();
  } else if (act === 'end') {
    const r = run(); if (!r) return;
    const m = Math.min(600, Math.max(1, Math.round((Date.now() - r.start) / 60000)));
    LS.set('kis-timer', null); clearNote();
    LS.set(durKey(r.day), String(m));
    if (K.day() !== r.day) K.goto(r.day);
    const f = $('pub-dur'); if (f) f.value = m;
    draw(); loop();
    if (home) location.hash = '#trening';
    setTimeout(() => { const pub = $('pub'); if (pub && !pub.hidden) pub.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, 120);
  }
});
$('tm-pill').onclick = () => { location.hash = '#trening' };
addEventListener('kis-render', () => { draw(); fillDuration() });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { draw(); loop() } else lockNote(run()) });
draw(); loop(); fillDuration();
