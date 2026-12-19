// Postępy: wykres najlepszego ciężaru w ćwiczeniu + waga ciała (prywatne, idą do kopii w chmurze).
import { listPicker } from './gyms.mjs';

const K = window.KIS, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').trim();
const f1 = n => (+n || 0).toLocaleString('pl-PL', { maximumFractionDigits: 1 });
const dm = d => { const [, m, dd] = d.split('-'); return `${+dd}.${m}` };
const today = () => K.key(new Date());

let tab = localStorage.getItem('kis-prog-tab') || 'ex';
let ex = localStorage.getItem('kis-prog-ex') || '';

// --- dane ---
function myExercises() {
  const last = new Map();
  for (const s of K.allSets()) {
    const k = fold(s.ex); if (!k) continue;
    const o = last.get(k);
    if (!o || (s.date + (s.t || 0)) > (o.date + (o.t || 0))) last.set(k, { n: s.ex, date: s.date, t: s.t, c: (o ? o.c : 0) + 1 });
    else o.c++;
  }
  return [...last.values()].sort((a, b) => b.date.localeCompare(a.date) || (b.t || 0) - (a.t || 0));
}
function seriesFor(name) {
  const k = fold(name), days = new Map();
  for (const s of K.allSets()) {
    if (fold(s.ex) !== k) continue;
    const d = days.get(s.date) || { w: 0, r: 0 };
    const w = +s.w || 0, r = +s.r || 0;
    if (w > d.w || (w === d.w && r > d.r)) { d.w = w; d.r = r }
    days.set(s.date, d);
  }
  const pts = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const bw = pts.every(([, d]) => !d.w); // ćwiczenie z masą ciała → liczymy powtórzenia
  return { bw, pts: pts.map(([date, d]) => ({ date, v: bw ? d.r : d.w, w: d.w, r: d.r })) };
}

// --- wykres SVG ---
function chart(el, pts, unit) {
  const W = Math.max(260, el.clientWidth || 320), H = 170, L = 38, R = 12, T = 14, B = 26;
  if (!pts.length) { el.innerHTML = ''; return }
  const vs = pts.map(p => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi === lo) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.12; lo = Math.max(0, lo - pad); hi += pad;
  const t0 = Date.parse(pts[0].date), t1 = Date.parse(pts[pts.length - 1].date), span = Math.max(1, t1 - t0);
  const x = p => pts.length === 1 ? (L + W - R) / 2 : L + (Date.parse(p.date) - t0) / span * (W - L - R);
  const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  const best = Math.max(...vs);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = pts.length > 1 ? `${line}L${x(pts[pts.length - 1]).toFixed(1)},${H - B}L${x(pts[0]).toFixed(1)},${H - B}Z` : '';
  const lab = pts.length <= 2 ? pts : [pts[0], pts[Math.floor((pts.length - 1) / 2)], pts[pts.length - 1]];
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Wykres: ${pts.length} punktów, ostatnio ${f1(vs[vs.length - 1])} ${unit}">
   <defs><linearGradient id="pg-${el.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity=".35"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
   ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${f1(v)}</text>`).join('')}
   ${area ? `<path d="${area}" fill="url(#pg-${el.id})"/>` : ''}
   <path d="${line}" fill="none" stroke="var(--acc)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
   ${pts.map(p => `<circle cx="${x(p).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${p.v === best ? 5 : 3.5}" fill="${p.v === best ? 'var(--acc2)' : 'var(--acc)'}" stroke="var(--card)" stroke-width="2"><title>${dm(p.date)}: ${f1(p.v)} ${unit}</title></circle>`).join('')}
   ${[...new Set(lab)].map(p => `<text x="${x(p).toFixed(1)}" y="${H - 6}" text-anchor="middle">${dm(p.date)}</text>`).join('')}
  </svg>`;
}
const delta = (a, b, unit) => {
  const d = Math.round((b - a) * 10) / 10;
  return d === 0 ? `bez zmian` : `<b class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '+' : '−'}${f1(Math.abs(d))} ${unit}</b>`;
};

// --- widok ---
function drawEx() {
  const list = myExercises();
  const pick = $('prog-pick');
  if (!list.length) { $('prog-ex').hidden = true; $('prog-empty').hidden = false; $('prog-empty').textContent = 'Zapisz kilka serii, a tu zobaczysz, jak rośnie ciężar.'; return }
  $('prog-ex').hidden = false; $('prog-empty').hidden = true;
  if (!ex || !list.some(e => fold(e.n) === fold(ex))) ex = list[0].n;
  if (document.activeElement !== pick) pick.value = ex;
  const { bw, pts } = seriesFor(ex), unit = bw ? 'powt.' : 'kg';
  chart($('prog-chart'), pts, unit);
  const best = pts.reduce((a, p) => p.v > a.v ? p : a, pts[0]);
  const first = pts[0], last = pts[pts.length - 1];
  const e1 = bw ? 0 : Math.max(...pts.map(p => p.r <= 12 ? oneRM(p.w, p.r) : 0));
  $('prog-stats').innerHTML = `<div>Rekord<b>${bw ? `${best.r} powt.` : `${f1(best.w)} kg × ${best.r}`}</b><small>${e1 ? '≈ maks ' + f1(Math.round(e1 * 2) / 2) + ' kg' : dm(best.date)}</small></div>
   <div>Ostatnio<b>${bw ? `${last.r} powt.` : `${f1(last.w)} kg × ${last.r}`}</b><small>${dm(last.date)}</small></div>
   <div>Od początku<b>${pts.length > 1 ? delta(first.v, last.v, unit) : '—'}</b><small>${pts.length} ${pts.length === 1 ? 'trening' : pts.length < 5 ? 'treningi' : 'treningów'}</small></div>`;
  $('prog-note').textContent = pts.length === 1 ? 'Na razie jeden trening z tym ćwiczeniem. Po następnym pojawi się linia.' : bw ? 'Ćwiczenie bez ciężaru, więc liczę najwięcej powtórzeń w serii.' : 'Najcięższa seria z każdego treningu.';
}
function drawBw() {
  const all = K.allWeights().filter(x => +x.kg > 0).sort((a, b) => a.date.localeCompare(b.date));
  const pts = all.map(x => ({ date: x.date, v: +x.kg, id: x.id }));
  const t = all.find(x => x.date === today());
  if (document.activeElement !== $('bw-kg')) $('bw-kg').value = t ? String(t.kg).replace('.', ',') : '';
  $('bw-go').textContent = t ? 'Popraw' : 'Zapisz';
  chart($('bw-chart'), pts, 'kg');
  if (!pts.length) { $('bw-stats').innerHTML = ''; $('bw-note').textContent = 'Waż się rano, na czczo, najlepiej raz lub dwa razy w tygodniu. Widzisz to tylko Ty.'; $('bw-list').innerHTML = ''; return }
  const first = pts[0], last = pts[pts.length - 1];
  const ago = pts.filter(p => Date.parse(p.date) <= Date.parse(last.date) - 27 * 864e5).pop();
  $('bw-stats').innerHTML = `<div>Teraz<b>${f1(last.v)} kg</b><small>${dm(last.date)}</small></div>
   <div>Przez miesiąc<b>${ago ? delta(ago.v, last.v, 'kg') : '—'}</b><small>${ago ? 'od ' + dm(ago.date) : 'za mało danych'}</small></div>
   <div>Od początku<b>${pts.length > 1 ? delta(first.v, last.v, 'kg') : '—'}</b><small>od ${dm(first.date)}</small></div>`;
  $('bw-note').textContent = 'Widzisz to tylko Ty. Wagę w profilu (dla ekipy) zmieniasz osobno.';
  $('bw-list').innerHTML = pts.slice(-5).reverse().map(p => `<li><span>${dm(p.date)}</span><b>${f1(p.v)} kg</b><button type="button" data-bwdel="${esc(p.id)}" aria-label="Usuń wpis z ${dm(p.date)}">✕</button></li>`).join('');
}
function draw() {
  if (!$('prog') || $('v-trening').hidden) return;
  for (const b of document.querySelectorAll('#prog-tabs button')) b.classList.toggle('on', b.dataset.pt === tab), b.setAttribute('aria-selected', b.dataset.pt === tab);
  $('prog-p-ex').hidden = tab !== 'ex'; $('prog-p-bw').hidden = tab !== 'bw';
  tab === 'ex' ? drawEx() : drawBw();
}

// --- kalkulator 1RM ---
// Epley i Brzycki: średnia do 10 powtórzeń, powyżej sam Epley (mniej dokładnie)
export const oneRM = (w, r) => { w = +w; r = Math.round(+r); if (!(w > 0) || !(r >= 1)) return 0; if (r === 1) return w; const ep = w * (1 + r / 30); return r <= 10 ? (ep + w * 36 / (37 - r)) / 2 : ep };
const r25 = x => Math.round(x / 2.5) * 2.5;
const PCT = [[100, 1], [95, 2], [90, 4], [85, 6], [80, 8], [75, 10], [70, 12], [65, 15], [60, 18]];
function drawOrm() {
  const w = parseFloat(String($('orm-w').value).replace(',', '.')), r = +$('orm-r').value, m = oneRM(w, r);
  if (!m) { $('orm-res').innerHTML = ''; return }
  $('orm-res').innerHTML = `<div class="orm-big"><span>Twój szacowany maks</span><b>${f1(Math.round(m * 2) / 2)} <small>kg</small></b></div>
    ${r > 12 ? '<p class="note" style="margin:0 0 8px">Przy ponad 12 powtórzeniach wynik jest mniej dokładny. Najlepiej liczyć z serii 3–8 powtórzeń.</p>' : ''}
    <table class="orm-t"><thead><tr><th>% maksa</th><th>Ciężar</th><th>Ok. powtórzeń</th></tr></thead><tbody>
    ${PCT.map(([p, n]) => `<tr${n === r ? ' class="hl"' : ''}><td>${p}%</td><td>${f1(p === 100 ? Math.round(m * 2) / 2 : r25(m * p / 100))} kg</td><td>${n === 1 ? '1 (maks)' : '~' + n}</td></tr>`).join('')}
    </tbody></table><p class="note" style="margin:8px 0 0">Ciężary zaokrąglone do 2,5 kg (talerze 1,25 kg na stronę).</p>`;
}
function drawMine() {
  const best = new Map();
  for (const s of K.allSets()) {
    if (!(+s.w > 0) || !(+s.r >= 1) || +s.r > 12) continue;
    const k = fold(s.ex), m = oneRM(s.w, s.r), o = best.get(k);
    if (!o || m > o.m) best.set(k, { n: s.ex, m, w: +s.w, r: +s.r, date: s.date });
  }
  const l = [...best.values()].sort((a, b) => b.m - a.m).slice(0, 6);
  $('orm-mine').innerHTML = l.length ? `<div class="orm-mine"><h4>Twoje szacowane maksy (z zapisanych serii)</h4>${l.map(x => `<button type="button" data-ow="${x.w}" data-or="${x.r}"><span>${esc(x.n)}<small>z serii ${f1(x.w)} kg × ${x.r} · ${dm(x.date)}</small></span><b>${f1(Math.round(x.m * 2) / 2)} kg</b></button>`).join('')}</div>` : '';
}
$('orm-w').addEventListener('input', drawOrm); $('orm-r').addEventListener('input', drawOrm);
$('orm-mine').addEventListener('click', e => { const b = e.target.closest('[data-ow]'); if (!b) return; $('orm-w').value = b.dataset.ow; $('orm-r').value = b.dataset.or; drawOrm(); $('orm').scrollIntoView({ block: 'start', behavior: 'smooth' }) });
addEventListener('kis-change', drawMine); drawMine();

// --- zdarzenia ---
$('prog-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-pt]'); if (!b) return;
  tab = b.dataset.pt; localStorage.setItem('kis-prog-tab', tab); draw();
});
listPicker($('prog-pick'), { items: () => myExercises().map(e => ({ n: e.n, a: `${e.c} ${e.c === 1 ? 'seria' : e.c < 5 ? 'serie' : 'serii'}`, k: '' })), newWord: 'ćwiczenia' });
$('prog-pick').addEventListener('change', () => {
  const v = $('prog-pick').value.trim(), m = myExercises().find(e => fold(e.n) === fold(v));
  if (m) { ex = m.n; localStorage.setItem('kis-prog-ex', ex) }
  drawEx();
});
$('bw-f').addEventListener('submit', e => {
  e.preventDefault();
  const kg = parseFloat($('bw-kg').value.replace(',', '.'));
  if (!(kg >= 25 && kg <= 350)) { $('bw-note').textContent = 'Wpisz wagę w kilogramach, np. 82,4.'; $('bw-kg').focus(); return }
  K.putWeight(today(), Math.round(kg * 10) / 10);
  $('bw-kg').blur(); draw();
});
$('bw-list').addEventListener('click', e => {
  const b = e.target.closest('[data-bwdel]'); if (b) { K.delWeight(b.dataset.bwdel); draw() }
});
addEventListener('kis-change', () => draw());
addEventListener('kis-view', e => { if (e.detail === 'trening') requestAnimationFrame(draw) });
let rw = 0;
new ResizeObserver(() => { const w = $('prog').clientWidth; if (w && w !== rw) { rw = w; draw() } }).observe($('prog'));
draw();
