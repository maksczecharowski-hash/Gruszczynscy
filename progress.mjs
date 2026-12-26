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
const IC = (n, c) => globalThis.IC(n, c);
let metric = localStorage.getItem('kis-prog-m') || 'w', range = localStorage.getItem('kis-prog-r') || 'all', bwRange = localStorage.getItem('kis-bw-r') || 'all';
const RANGES = [['30', '1M'], ['90', '3M'], ['365', 'Rok'], ['all', 'Całość']];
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
    const d = days.get(s.date) || { w: 0, r: 0, vol: 0, n: 0 };
    const w = +s.w || 0, r = +s.r || 0;
    if (w > d.w || (w === d.w && r > d.r)) { d.w = w; d.r = r }
    d.vol += w * r + (s.drops || []).reduce((a, x) => a + (+x[0] || 0) * (+x[1] || 0), 0); d.n++;
    days.set(s.date, d);
  }
  const pts = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const bw = pts.every(([, d]) => !d.w); // bez ciężaru → liczymy powtórzenia
  return { bw, pts: pts.map(([date, d]) => ({ date, w: d.w, r: d.r, vol: d.vol, n: d.n, v: bw ? d.r : d.w })) };
}
const inRange = (pts, r) => { if (r === 'all' || pts.length < 3) return pts; const from = Date.now() - +r * 864e5; const l = pts.filter(p => Date.parse(p.date) >= from); return l.length >= 2 ? l : pts.slice(-2) };
const rangeBtns = (el, cur) => { el.innerHTML = RANGES.map(([v, l]) => `<button type="button" data-rg="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('') };

// --- wykres SVG ---
function chart(el, pts, unit, gold = true) {
  const W = Math.max(260, el.clientWidth || 320), H = 190, L = 40, R = 16, T = 22, B = 26;
  if (!pts.length) { el.innerHTML = ''; return }
  const vs = pts.map(p => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi === lo) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.15; lo = Math.max(0, lo - pad); hi += pad;
  const t0 = Date.parse(pts[0].date), t1 = Date.parse(pts[pts.length - 1].date), span = Math.max(1, t1 - t0);
  const x = p => pts.length === 1 ? (L + W - R) / 2 : L + (Date.parse(p.date) - t0) / span * (W - L - R);
  const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  const best = Math.max(...vs), last = pts[pts.length - 1];
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = pts.length > 1 ? `${line}L${x(last).toFixed(1)},${H - B}L${x(pts[0]).toFixed(1)},${H - B}Z` : '';
  const lab = pts.length <= 2 ? pts : [pts[0], pts[Math.floor((pts.length - 1) / 2)], last];
  const fmtV = v => unit === 'kg obj.' ? (v >= 1000 ? f1(v / 1000) + ' t' : Math.round(v) + '') : f1(v);
  const lx = Math.min(Math.max(x(last), L + 18), W - R - 18);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Wykres: ${pts.length} punktów, ostatnio ${f1(last.v)} ${unit}">
   <defs><linearGradient id="pg-${el.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity=".32"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
   ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 4"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmtV(v)}</text>`).join('')}
   ${area ? `<path d="${area}" fill="url(#pg-${el.id})"/>` : ''}
   <path d="${line}" fill="none" stroke="var(--acc)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
   ${pts.map(p => { const top = gold && p.v === best, isL = p === last; return `<circle cx="${x(p).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${top || isL ? 5.5 : 3.5}" fill="${top ? '#ffcc4d' : 'var(--acc)'}" stroke="var(--card)" stroke-width="2.5"><title>${dm(p.date)}: ${f1(p.v)} ${unit}</title></circle>` }).join('')}
   <text class="pt-l" x="${lx.toFixed(1)}" y="${(y(last.v) - 11).toFixed(1)}" text-anchor="middle">${fmtV(last.v)}</text>
   ${[...new Set(lab)].map(p => `<text x="${x(p).toFixed(1)}" y="${H - 6}" text-anchor="middle">${dm(p.date)}</text>`).join('')}
  </svg>`;
}
const dlt = (a, b, unit) => { const d = Math.round((b - a) * 10) / 10; return { cls: d > 0 ? 'up' : d < 0 ? 'dn' : 'eq', txt: d === 0 ? 'bez zmian' : `${d > 0 ? '+' : '−'}${f1(Math.abs(d))} ${unit}` } };
const treningi = n => n === 1 ? 'trening' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'treningi' : 'treningów';

// --- widok: ćwiczenia ---
function drawEx() {
  const list = myExercises(), pick = $('prog-pick');
  if (!list.length) { $('prog-ex').hidden = true; $('prog-empty').hidden = false; $('prog-empty').textContent = 'Zapisz kilka serii, a tu zobaczysz, jak rośnie ciężar.'; return }
  $('prog-ex').hidden = false; $('prog-empty').hidden = true;
  if (!ex || !list.some(e => fold(e.n) === fold(ex))) ex = list[0].n;
  if (document.activeElement !== pick) pick.value = ex;
  const chips = list.slice(0, 8); if (!chips.some(e => fold(e.n) === fold(ex))) chips.unshift(list.find(e => fold(e.n) === fold(ex)));
  $('prog-chips').innerHTML = chips.map(e => `<button type="button" data-ex="${esc(e.n)}" class="${fold(e.n) === fold(ex) ? 'on' : ''}">${esc(e.n)}</button>`).join('') + (list.length > chips.length || list.length > 3 ? '<button type="button" data-find="1">' + IC('search') + ' Szukaj</button>' : '');
  const { bw, pts: all } = seriesFor(ex);
  const useVol = metric === 'v' && !bw;
  $('prog-metric').hidden = bw;
  $('prog-metric').querySelectorAll('[data-pm]').forEach(b => b.classList.toggle('on', b.dataset.pm === (useVol ? 'v' : 'w')));
  rangeBtns($('prog-range'), range);
  const pts = inRange(all, range).map(p => ({ ...p, v: useVol ? p.vol : p.v })), unit = useVol ? 'kg obj.' : bw ? 'powt.' : 'kg';
  chart($('prog-chart'), pts, unit);
  const best = all.reduce((a, p) => p.v > a.v ? p : a, all[0]), first = all[0], last = all[all.length - 1];
  const e1 = bw || !isCompound(ex) ? 0 : Math.max(...all.map(p => p.r <= 12 ? oneRM(p.w, p.r) : 0));
  const d = all.length > 1 ? dlt(first.v, last.v, bw ? 'powt.' : 'kg') : null;
  $('prog-stats').innerHTML = `<div class="pg-big"><small>Rekord</small><b>${bw ? best.r : f1(best.w)}<i>${bw ? 'powt.' : 'kg'}</i></b><span>${bw ? '' : `× ${best.r} · `}${dm(best.date)}${e1 ? ` · ≈ maks ${f1(Math.round(e1 * 2) / 2)} kg` : ''}</span></div>
    <div class="pg-side">${d ? `<span class="pg-delta ${d.cls}">${d.txt}</span>` : ''}<small>${d ? `od ${dm(first.date)} · ` : ''}${all.length} ${treningi(all.length)}</small></div>`;
  const rows = all.slice(-5).reverse();
  $('prog-list').innerHTML = rows.length > 1 ? '<small>Ostatnie treningi</small>' + rows.map((p, i) => {
    const prev = all[all.length - 2 - i], c = prev ? (p.v > prev.v ? 'up' : p.v < prev.v ? 'dn' : 'eq') : 'eq';
    return `<div class="pg-row"><span class="d">${dm(p.date)}</span><b>${bw ? p.r + ' powt.' : `${f1(p.w)} kg × ${p.r}`}</b><span class="v">${bw ? `${p.n} ${p.n === 1 ? 'seria' : 'serie'}` : `${Math.round(p.vol).toLocaleString('pl-PL')} kg obj.`}</span><span class="a ${c}">${c === 'up' ? '↑' : c === 'dn' ? '↓' : '='}</span></div>`;
  }).join('') : '';
  $('prog-note').textContent = all.length === 1 ? 'Na razie jeden trening z tym ćwiczeniem. Po następnym pojawi się linia.' : useVol ? 'Objętość: suma ciężar × powtórzenia ze wszystkich serii w danym dniu.' : bw ? 'Ćwiczenie bez ciężaru: najwięcej powtórzeń w serii.' : 'Wykres: najcięższa seria z każdego treningu. Złota kropka to rekord.';
}
// --- widok: waga ciała ---
function drawBw() {
  const allW = K.allWeights().filter(x => +x.kg > 0).sort((a, b) => a.date.localeCompare(b.date));
  const all = allW.map(x => ({ date: x.date, v: +x.kg, id: x.id }));
  const t = allW.find(x => x.date === today());
  if (document.activeElement !== $('bw-kg')) $('bw-kg').value = t ? String(t.kg).replace('.', ',') : '';
  $('bw-go').textContent = t ? 'Popraw' : 'Zapisz';
  rangeBtns($('bw-range'), bwRange);
  chart($('bw-chart'), inRange(all, bwRange), 'kg', false);
  if (!all.length) { $('bw-stats').innerHTML = ''; $('bw-note').textContent = 'Waż się rano, na czczo, najlepiej raz lub dwa razy w tygodniu. Widzisz to tylko Ty.'; $('bw-list').innerHTML = ''; return }
  const first = all[0], last = all[all.length - 1];
  const ago = all.filter(p => Date.parse(p.date) <= Date.parse(last.date) - 27 * 864e5).pop();
  const dm1 = ago ? dlt(ago.v, last.v, 'kg') : null, d0 = all.length > 1 ? dlt(first.v, last.v, 'kg') : null;
  $('bw-stats').innerHTML = `<div class="pg-big"><small>Teraz</small><b>${f1(last.v)}<i>kg</i></b><span>${dm(last.date)}</span></div>
    <div class="pg-side">${dm1 ? `<span class="pg-delta ${dm1.cls}">${dm1.txt}</span><small>przez miesiąc</small>` : ''}${d0 ? `<small>od początku: ${d0.txt}</small>` : ''}</div>`;
  $('bw-note').textContent = 'Widzisz to tylko Ty. Wagę w profilu (dla ekipy) zmieniasz osobno.';
  $('bw-list').innerHTML = all.slice(-5).reverse().map(p => `<li><span>${dm(p.date)}</span><b>${f1(p.v)} kg</b><button type="button" data-bwdel="${esc(p.id)}" aria-label="Usuń wpis z ${dm(p.date)}">${IC('x')}</button></li>`).join('');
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
// tylko ćwiczenia wielostawowe (sztanga/hantle, bez maszyn i izolacji)
const COMPOUND = /(wyciskani|przysiad|squat|martw|deadlift|\bohp\b|[żz]o[łl]nier|wios[łl]ow|podci[ąa]g|dip|por[ęe]cz|hip thrust|thruster|bench)/i;
const NOT_COMPOUND = /(maszyn|suwnic|wyci[ąa]g|uginan|prostowan|wznos|rozpi[ęe]t|krzy[żz]ow|[łl]ydk|face pull|francus|spi[ęe]ci|brzuch)/i;
const isCompound = n => COMPOUND.test(n) && !NOT_COMPOUND.test(n);
$('orm-w').addEventListener('input', drawOrm); $('orm-r').addEventListener('input', drawOrm);

// --- zdarzenia ---
$('prog-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-pt]'); if (!b) return;
  tab = b.dataset.pt; localStorage.setItem('kis-prog-tab', tab); draw();
});
listPicker($('prog-pick'), { items: () => myExercises().map(e => ({ n: e.n, a: `${e.c} ${e.c === 1 ? 'seria' : e.c < 5 ? 'serie' : 'serii'}`, k: '' })), newWord: 'ćwiczenia' });
$('prog-p-ex').addEventListener('click', e => {
  const c = e.target.closest('[data-ex]'); if (c) { ex = c.dataset.ex; localStorage.setItem('kis-prog-ex', ex); $('prog-pick-l').hidden = true; drawEx(); return }
  if (e.target.closest('[data-find]')) { const l = $('prog-pick-l'); l.hidden = !l.hidden; if (!l.hidden) { $('prog-pick').value = ''; $('prog-pick').focus() } return }
  const m = e.target.closest('[data-pm]'); if (m) { metric = m.dataset.pm; localStorage.setItem('kis-prog-m', metric); drawEx(); return }
  const r = e.target.closest('#prog-range [data-rg]'); if (r) { range = r.dataset.rg; localStorage.setItem('kis-prog-r', range); drawEx() }
});
$('prog-p-bw').addEventListener('click', e => { const r = e.target.closest('#bw-range [data-rg]'); if (r) { bwRange = r.dataset.rg; localStorage.setItem('kis-bw-r', bwRange); drawBw() } });
$('prog-pick').addEventListener('change', () => {
  const v = $('prog-pick').value.trim(), m = myExercises().find(e => fold(e.n) === fold(v));
  if (m) { ex = m.n; localStorage.setItem('kis-prog-ex', ex); $('prog-pick-l').hidden = true }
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
