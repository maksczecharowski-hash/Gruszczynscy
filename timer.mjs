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

function draw() {
  const r = run(), box = $('tm'), pill = $('tm-pill');
  if (r) {
    const el = clock(Date.now() - r.start);
    box.innerHTML = `<div class="tm-run"><span class="tm-l">Trening trwa</span><b class="tm-c" id="tm-c">${el}</b>
      <span class="tm-s">od ${new Date(r.start).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}</span></div>
      <div class="btns"><button type="button" id="tm-x">Anuluj</button><button type="button" class="pri" id="tm-end">Zakończ trening</button></div>`;
    pill.hidden = false; pill.textContent = el;
  } else {
    const d = K.day(), m = +LS.get(durKey(d)) || 0;
    box.innerHTML = `<button type="button" class="tm-go" id="tm-go"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>Rozpocznij trening</button>
      ${m ? `<p class="note tm-last">Trening tego dnia trwał <b>${m} ${minutes(m)}</b>. Czas jest wpisany przy publikacji.</p>` : ''}`;
    pill.hidden = true;
  }
}
function loop() {
  clearInterval(tick);
  if (!run()) return;
  tick = setInterval(() => {
    const r = run(); if (!r) { clearInterval(tick); return }
    const el = clock(Date.now() - r.start), c = $('tm-c');
    if (c) c.textContent = el;
    $('tm-pill').textContent = el;
  }, 1000);
}
function fillDuration() {
  const m = LS.get(durKey(K.day())), f = $('pub-dur');
  if (m && f && !f.value) f.value = m;
}

$('tm').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'tm-go') {
    LS.set('kis-timer', JSON.stringify({ start: Date.now(), day: K.key(new Date()) }));
    if (K.day() !== K.key(new Date())) K.goto(K.key(new Date()));
    draw(); loop();
  } else if (b.id === 'tm-x') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno anulować?'; return }
    LS.set('kis-timer', null); draw(); loop();
  } else if (b.id === 'tm-end') {
    const r = run(); if (!r) return;
    const m = Math.min(600, Math.max(1, Math.round((Date.now() - r.start) / 60000)));
    LS.set('kis-timer', null);
    LS.set(durKey(r.day), String(m));
    if (K.day() !== r.day) K.goto(r.day);
    const f = $('pub-dur'); if (f) f.value = m;
    draw(); loop();
    const pub = $('pub'); if (pub && !pub.hidden) pub.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
});
$('tm-pill').onclick = () => { location.hash = '#trening'; $('tm').scrollIntoView({ block: 'center' }) };
addEventListener('kis-render', () => { draw(); fillDuration() });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { draw(); loop() } });
draw(); loop(); fillDuration();
