// Stoper przerwy między seriami: rusza sam po dodaniu serii, na końcu wibracja, dźwięk i komunikat.
const $ = id => document.getElementById(id);
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } };
const OPTS = [0, 60, 90, 120, 180];
const lbl = s => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'Wył.';
let rest = LS.get('kis-rest') == null ? 120 : +LS.get('kis-rest');
let end = +LS.get('kis-rest-end') || 0, total = +LS.get('kis-rest-total') || 0, tick = null, doneShown = false;

function drawPick() {
  const box = $('rest-pick'); if (!box) return;
  box.innerHTML = '<span>Przerwa po serii</span>' + OPTS.map(s => `<button type="button" data-rest="${s}" class="${s === rest ? 'on' : ''}" aria-pressed="${s === rest}">${lbl(s)}</button>`).join('');
}
const bar = () => {
  let el = $('rest-bar');
  if (!el) {
    el = document.createElement('div'); el.id = 'rest-bar'; el.hidden = true; el.setAttribute('role', 'timer'); el.setAttribute('aria-live', 'off');
    el.innerHTML = `<i class="rb-fill"></i><div class="rb-in"><span class="rb-l">Przerwa</span><b class="rb-t">2:00</b>
      <button type="button" data-rb="-15" aria-label="Skróć o 15 sekund">−15</button><button type="button" data-rb="15" aria-label="Wydłuż o 15 sekund">+15</button><button type="button" data-rb="x" class="rb-x">Pomiń</button></div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-rb]'); if (!b) { if (el.classList.contains('done')) stop(); return }
      if (b.dataset.rb === 'x') return stop();
      const d = +b.dataset.rb * 1000; end = Math.max(Date.now() + 1000, end + d); total = Math.max(total + d, 1000); save(); draw();
    });
  }
  return el;
};
const save = () => { LS.set('kis-rest-end', end ? String(end) : null); LS.set('kis-rest-total', total ? String(total) : null) };
function start(sec) {
  if (!sec) return;
  end = Date.now() + sec * 1000; total = sec * 1000; doneShown = false; save();
  unlockAudio(); run();
}
function stop() { end = 0; total = 0; save(); clearInterval(tick); tick = null; const el = $('rest-bar'); if (el) { el.hidden = true; el.classList.remove('done') } document.body.classList.remove('resting') }
function run() { clearInterval(tick); tick = setInterval(draw, 250); draw() }
function draw() {
  const el = bar(), left = end - Date.now();
  if (!end) { el.hidden = true; return }
  el.hidden = false; document.body.classList.add('resting');
  if (left <= 0) {
    el.classList.add('done');
    el.querySelector('.rb-l').textContent = 'Koniec przerwy';
    el.querySelector('.rb-t').textContent = 'Seria! 💪';
    el.querySelector('.rb-fill').style.transform = 'scaleX(1)';
    if (!doneShown) { doneShown = true; finished(-left) }
    if (-left > 8000) stop();
    return;
  }
  el.classList.remove('done');
  const s = Math.ceil(left / 1000);
  el.querySelector('.rb-l').textContent = 'Przerwa';
  el.querySelector('.rb-t').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  el.querySelector('.rb-fill').style.transform = `scaleX(${Math.min(1, 1 - left / total).toFixed(4)})`;
}
// dźwięk: krótkie „pip-pip” (Web Audio; na iPhonie trzeba go odblokować dotknięciem, co robi dodanie serii)
let ac = null;
function unlockAudio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume() } catch {} }
function beep() {
  if (!ac) return;
  try {
    [0, 0.22, 0.44].forEach((t, i) => {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = i === 2 ? 1320 : 880;
      g.gain.setValueAtTime(0.0001, ac.currentTime + t); g.gain.exponentialRampToValueAtTime(0.35, ac.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.18);
      o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.2);
    });
  } catch {}
}
function finished(late) {
  if (late > 5000) return; // wróciłeś do aplikacji dużo później: bez hałasu
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  beep();
  if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
    navigator.serviceWorker.ready.then(r => r.showNotification('Gruszczyńscy', { body: 'Koniec przerwy, czas na serię 💪', tag: 'rest', renotify: true })).catch(() => {});
  }
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-rest]'); if (!b) return;
  rest = +b.dataset.rest; LS.set('kis-rest', String(rest)); drawPick();
  if (!rest) stop();
});
addEventListener('kis-set', () => start(rest));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && end) run() });
drawPick();
if (end) { if (end - Date.now() > -8000) { doneShown = end < Date.now(); run() } else stop() }
