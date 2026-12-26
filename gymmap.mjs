// Mapa siłowni: wybór siłowni z mapy (gdzie byłeś albo chcesz iść).
import L from './leaflet.mjs';
import { mapGyms, loadGyms, gymsReady } from './gyms.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
const WAW = [52.2297, 21.0122];

if (!document.querySelector('link[href="leaflet.css"]')) {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'leaflet.css'; document.head.appendChild(l);
}

let el, map, layer, list = [], marks = [], sel = null, onPick = null, me = null;

function build() {
  el = document.createElement('div');
  el.id = 'gm'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Mapa siłowni');
  el.innerHTML = `<div class="gm-top">
     <input id="gm-q" type="search" placeholder="Szukaj siłowni lub ulicy" autocomplete="off" aria-label="Szukaj siłowni">
     <button type="button" class="gm-x" id="gm-x" aria-label="Zamknij mapę">${globalThis.IC('x')}</button>
   </div>
   <div id="gm-map"></div>
   <div class="gm-leg"><span><i class="d mine"></i>byłeś tu</span><span><i class="d team"></i>ekipa tu trenuje</span><span><i class="d"></i>inne</span></div>
   <button type="button" class="gm-loc" id="gm-loc" aria-label="Pokaż, gdzie jestem"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
   <div class="gm-card" id="gm-card"><p class="note" id="gm-msg">Stuknij kropkę na mapie, żeby wybrać siłownię.</p></div>`;
  document.body.appendChild(el);
  map = L.map('gm-map', { zoomControl: false, preferCanvas: true, renderer: L.canvas({ tolerance: 14 }), attributionControl: true }).setView(WAW, 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, className: 'gm-tiles',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  layer = L.layerGroup().addTo(map);
  $('gm-x').onclick = close;
  $('gm-q').addEventListener('input', () => { draw(); const q = $('gm-q').value.trim(); if (q) fitShown() });
  $('gm-loc').onclick = locate;
  el.addEventListener('keydown', e => { if (e.key === 'Escape') close() });
  $('gm-card').addEventListener('click', async e => {
    if (e.target.closest('#gm-retry')) { $('gm-msg').textContent = 'Pobieram siłownie Warszawy…'; await loadGyms(); list = mapGyms(); draw(); if (!gymsReady()) $('gm-msg').textContent = 'Dalej nie działa. Spróbuj później albo wybierz siłownię z listy.'; return }
    if (e.target.closest('#gm-pick') && sel) { const n = sel.label; close(); onPick && onPick(n) }
  });
}
const color = g => g.visits ? '#ff5a36' : g.team ? '#ffb199' : '#cfd0d4';
function match(g, q) {
  const ws = fold(q).split(/\s+/).filter(Boolean), h = fold(g.label + ' ' + g.n + ' ' + (g.a || ''));
  return ws.every(w => h.includes(w));
}
function draw() {
  layer.clearLayers(); marks = [];
  const q = $('gm-q').value.trim();
  const shown = list.filter(g => !q || match(g, q));
  // najpierw inne, na wierzchu Twoje i ekipy
  shown.sort((a, b) => (!!a.visits - !!b.visits) || (a.team - b.team));
  for (const g of shown) {
    const big = g.visits || g.team, on = sel && sel === g;
    const m = L.circleMarker([g.lat, g.lon], { radius: on ? 11 : big ? 8 : 6, color: on ? '#fff' : '#111214', weight: on ? 3 : 1.5, fillColor: color(g), fillOpacity: big || on ? 1 : .8 });
    m.on('click', () => choose(g));
    m.addTo(layer); marks.push([g, m]);
  }
  if (!list.length) $('gm-msg').textContent = gymsReady() ? 'Brak siłowni z położeniem na mapie.' : 'Pobieram siłownie Warszawy… (pierwszy raz może to chwilę potrwać)';
  else if (!sel) $('gm-msg').textContent = shown.length ? `Stuknij kropkę na mapie, żeby wybrać siłownię (${shown.length} na mapie).` : 'Nic nie pasuje do wyszukiwania.';
}
function fitShown() {
  const pts = marks.map(([g]) => [g.lat, g.lon]);
  if (pts.length === 1) map.setView(pts[0], 16); else if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
}
function choose(g) {
  sel = g; draw();
  const d = me ? dist(me, g) : null;
  $('gm-card').innerHTML = `<div class="gm-sel"><b>${esc(g.label)}</b><small>${esc([g.a, d != null ? fmtDist(d) + ' od Ciebie' : ''].filter(Boolean).join(' · '))}</small>
    ${g.visits ? `<span class="gm-tag">Byłeś tu ${g.visits} ${g.visits === 1 ? 'raz' : 'razy'}</span>` : g.team ? '<span class="gm-tag">Ekipa tu trenuje</span>' : ''}</div>
    <button type="button" class="gm-pick" id="gm-pick">Wybierz tę siłownię</button>`;
  map.panTo([g.lat, g.lon]);
}
const dist = (a, b) => { const R = 6371, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon); const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) };
const fmtDist = km => km < 1 ? Math.round(km * 100) * 10 + ' m' : km.toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' km';
let meDot = null;
function locate() {
  if (!navigator.geolocation) { $('gm-msg').textContent = 'Ten telefon nie udostępnia lokalizacji.'; return }
  $('gm-loc').classList.add('busy');
  navigator.geolocation.getCurrentPosition(p => {
    $('gm-loc').classList.remove('busy');
    me = { lat: p.coords.latitude, lon: p.coords.longitude };
    if (meDot) meDot.remove();
    meDot = L.circleMarker([me.lat, me.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1, interactive: false }).addTo(map);
    map.setView([me.lat, me.lon], 15);
    if (sel) choose(sel);
  }, () => { $('gm-loc').classList.remove('busy'); const m = $('gm-msg'); if (m) m.textContent = 'Nie mam dostępu do lokalizacji. Włącz ją dla przeglądarki w ustawieniach telefonu.' }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
function close() { el.hidden = true; if ([...document.querySelectorAll('#gate,#sheet,#set-sheet,#ed,#adv')].every(x => x.hidden)) document.body.classList.remove('locked') }

export async function openGymMap(pick) {
  if (!el) build();
  onPick = pick; sel = null; $('gm-q').value = '';
  $('gm-card').innerHTML = '<p class="note" id="gm-msg"></p>';
  el.hidden = false; document.body.classList.add('locked');
  map.invalidateSize();
  list = mapGyms(); draw();
  const mineL = list.filter(g => g.visits);
  if (mineL.length) map.fitBounds(mineL.map(g => [g.lat, g.lon]), { padding: [60, 60], maxZoom: 13 }); else map.setView(WAW, 12);
  if (!gymsReady() || !list.length) {
    await loadGyms(); if (el.hidden) return;
    list = mapGyms(); draw();
    if (!gymsReady()) $('gm-msg').innerHTML = 'Nie udało się pobrać siłowni z OpenStreetMap (serwer bywa przeciążony). <button type="button" class="gm-retry" id="gm-retry">Spróbuj ponownie</button>';
  }
}
