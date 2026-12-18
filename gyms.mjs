// Wybór siłowni: rozwijana lista z wyszukiwaniem.
// Lista siłowni i klubów sportów walki w Warszawie pochodzi z OpenStreetMap (pobierana raz, zapamiętywana na 30 dni).

const FIXED = [
  { n: 'Skra', a: 'Warszawa', m: [['skra']] },
  { n: 'Copacabana', a: 'Warszawa', m: [['copacabana']] },
  { n: 'Zdrofit Europlex', a: 'Centrum Europlex, Mokotów', m: [['zdrofit', 'europlex'], ['zdrofit', 'pulawska 17']] },
  { n: 'Zdrofit Zawady', a: 'Wilanów, Zawady', m: [['zdrofit', 'zawady']] },
  { n: 'Zdrofit Total', a: 'Aleja Rzeczypospolitej 14, Wilanów', m: [['zdrofit', 'rzeczypospolitej 14']] },
  { n: 'Zdrofit Nałęczowska', a: 'ul. Nałęczowska', m: [['zdrofit', 'naleczowsk']] }
];
// m: słowa, po których szukamy tej siłowni na mapie OSM (żeby mieć jej położenie)
// Poprawki nazw z mapy: [fragment nazwy, fragment adresu] -> nowa nazwa
const RENAME = [
  [['zdrofit', 'rzeczypospolitej 14'], 'Zdrofit Total']
];
const KEY = 'kis-gyms-osm3', MAX_AGE = 30 * 864e5;
const Q = `[out:json][timeout:30];
area["wikidata"="Q270"]->.w;
(
  nwr["leisure"="fitness_centre"](area.w);
  nwr["leisure"~"sports_centre|sports_hall"]["sport"~"fitness|martial_arts|boxing|kickboxing|mma|judo|jiu-jitsu|brazilian_jiu-jitsu|wrestling|muay_thai|karate|taekwondo|crossfit"](area.w);
  nwr["sport"~"martial_arts|boxing|kickboxing|mma|brazilian_jiu-jitsu|jiu-jitsu|wrestling|muay_thai|crossfit"]["name"](area.w);
);
out tags center;`;
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch {} } };

let osm = null, loading = null, extra = [];

function fromCache() {
  try { const j = JSON.parse(LS.get(KEY) || 'null'); if (j && Array.isArray(j.g)) { osm = j.g; return Date.now() - j.t < MAX_AGE } } catch {}
  return false;
}
async function fetchOsm() {
  for (const url of ENDPOINTS) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(Q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
      clearTimeout(t);
      if (!r.ok) continue;
      const j = await r.json(), seen = new Set(), out = [];
      for (const e of j.elements || []) {
        const tg = e.tags || {}, n = (tg.name || tg.brand || '').trim();
        if (!n) continue;
        const street = [tg['addr:street'], tg['addr:housenumber']].filter(Boolean).join(' ');
        const a = [street, tg['addr:suburb'] || tg['addr:district'] || tg['addr:quarter']].filter(Boolean).join(', ');
        const k = fold(n + '|' + street);
        if (seen.has(k)) continue;
        const lat = e.lat ?? (e.center && e.center.lat), lon = e.lon ?? (e.center && e.center.lon);
        seen.add(k); out.push({ n: n.slice(0, 70), a: a.slice(0, 80), ...(lat ? { lat: +lat.toFixed(6), lon: +lon.toFixed(6) } : {}) });
      }
      out.sort((x, y) => x.n.localeCompare(y.n, 'pl'));
      if (out.length) return out;
    } catch {}
  }
}
// Drugie źródło: wyszukiwarka Photon (dane OSM). Szybka i bez klucza.
const BBOX = [20.85, 52.09, 21.28, 52.37]; // Warszawa: lon_min, lat_min, lon_max, lat_max
async function photon(q, bbox, tag) {
  const u = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=50&lang=default&bbox=${bbox.join(',')}${tag ? '&osm_tag=' + tag : ''}`;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(u, { signal: ctl.signal }); if (!r.ok) return [];
    const j = await r.json();
    return (j.features || []).map(f => {
      const pr = f.properties || {}, [lon, lat] = (f.geometry && f.geometry.coordinates) || [];
      const n = (pr.name || '').trim(); if (!n || !lat) return null;
      const street = [pr.street, pr.housenumber].filter(Boolean).join(' ');
      return { n: n.slice(0, 70), a: [street, pr.district || pr.locality].filter(Boolean).join(', ').slice(0, 80), lat: +(+lat).toFixed(6), lon: +(+lon).toFixed(6) };
    }).filter(Boolean);
  } catch { return [] } finally { clearTimeout(t) }
}
async function fetchPhoton() {
  const [x0, y0, x1, y1] = BBOX, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
  const quads = [[x0, y0, xm, ym], [xm, y0, x1, ym], [x0, ym, xm, y1], [xm, ym, x1, y1]];
  const jobs = [...quads.map(b => photon('zdrofit', b)),
    ...['fitness', 'siłownia', 'gym', 'crossfit'].map(q => photon(q, BBOX, 'leisure:fitness_centre')),
    ...['mma', 'boks', 'bjj', 'kickboxing', 'sztuki walki'].map(q => photon(q, BBOX)),
    ...['zdrofit', 'fitness', 'siłownia'].map(q => photon(q, BBOX))];
  return (await Promise.all(jobs)).flat();
}
// scal: ta sama nazwa w promieniu ~120 m = to samo miejsce
function mergeGyms(...lists) {
  const out = [];
  for (const g of lists.flat()) {
    if (!g || !g.n) continue;
    const near = out.find(o => fold(o.n) === fold(g.n) && (!o.lat || !g.lat || Math.abs(o.lat - g.lat) < 0.0011 && Math.abs(o.lon - g.lon) < 0.0018));
    if (near) { if (!near.lat && g.lat) Object.assign(near, { lat: g.lat, lon: g.lon }); if (!near.a && g.a) near.a = g.a; continue }
    out.push({ ...g });
  }
  return out.sort((x, y) => x.n.localeCompare(y.n, 'pl'));
}
export function loadGyms() {
  if (loading) return loading;
  const fresh = fromCache();
  loading = fresh ? Promise.resolve() : Promise.all([Promise.race([fetchOsm().catch(() => null), new Promise(ok => setTimeout(() => ok(null), 30000))]), fetchPhoton().catch(() => [])]).then(([a, b]) => {
    const out = mergeGyms(a || [], b || []);
    if (out.length) { osm = out; LS.set(KEY, JSON.stringify({ t: Date.now(), g: out })) }
  }).finally(() => { loading = null });
  return loading;
}
// Siłownie wpisane wcześniej przez ekipę (z bazy) i przez Ciebie.
export function addKnownGyms(names) {
  const have = new Set(extra.map(fold));
  for (const n of names) if (n && !have.has(fold(n))) { extra.push(n); have.add(fold(n)) }
}

function all() {
  const used = new Set();
  const list = FIXED.map(f => {
    const g = (osm || []).find(o => o.lat && f.m.some(ws => { const h = fold(o.n + ' ' + o.a); return ws.every(w => h.includes(w)) }));
    if (g) used.add(g);
    return g ? { n: f.n, a: f.a, lat: g.lat, lon: g.lon } : { n: f.n, a: f.a };
  });
  const seen = new Set(FIXED.map(g => fold(g.n)));
  for (const n of extra) if (!seen.has(fold(n))) { list.push({ n, a: 'dodana przez ekipę' }); seen.add(fold(n)) }
  for (const g of osm || []) {
    if (used.has(g)) continue;
    const h = fold(g.n + ' ' + g.a), r = RENAME.find(([ws]) => ws.every(w => h.includes(w)));
    const n = r ? r[1] : g.n;
    if (seen.has(fold(n))) continue;
    seen.add(fold(n) + '|' + fold(g.a));
    list.push(r ? { ...g, n } : g);
  }
  return list;
}
function searchIn(list, q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(g => { const h = fold(g.n + ' ' + (g.a || '') + ' ' + (g.k || '')); return words.every(w => h.includes(w)) })
    .sort((x, y) => (fold(y.n).startsWith(words[0]) ? 1 : 0) - (fold(x.n).startsWith(words[0]) ? 1 : 0));
}

// Ogólna rozwijana lista z wyszukiwaniem pod polem tekstowym.
// opts: items() -> [{n, a}], newWord ('nowej siłowni'), note() -> dodatkowy tekst, onOpen() -> Promise
export function listPicker(input, opts) {
  input.removeAttribute('list');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  const box = document.createElement('div');
  box.className = 'gp'; box.hidden = true; box.setAttribute('role', 'listbox');
  box.id = input.id + '-list'; input.setAttribute('aria-controls', box.id);
  input.insertAdjacentElement('afterend', box);
  input.parentElement.classList.add('gp-wrap');

  const draw = () => {
    const q = input.value.trim(), res = searchIn(opts.items(), q), shown = res.slice(0, 60);
    let html = shown.map((g, i) => `<button type="button" role="option" data-i="${i}"><b>${esc(g.n)}</b>${g.a ? `<small>${esc(g.a)}</small>` : ''}</button>`).join('');
    if (res.length > shown.length) html += `<p class="gp-more">…i ${res.length - shown.length} więcej. Wpisz więcej liter, żeby zawęzić.</p>`;
    if (q && !res.some(g => fold(g.n) === fold(q))) html += `<button type="button" class="gp-new" data-new="1">+ Użyj „${esc(q)}” jako ${opts.newWord}</button>`;
    const note = opts.note && opts.note();
    if (note) html += `<p class="gp-more">${esc(note)}</p>`;
    if (!html) html = '<p class="gp-more">Brak wyników. Wpisz nazwę.</p>';
    box.innerHTML = html; box._res = shown;
  };
  const open = () => {
    draw(); box.hidden = false; input.setAttribute('aria-expanded', 'true');
    const p = opts.onOpen && opts.onOpen(); if (p) p.then(() => { if (!box.hidden) draw() });
  };
  const close = () => { box.hidden = true; input.setAttribute('aria-expanded', 'false') };
  input.addEventListener('focus', open);
  input.addEventListener('input', open);
  input.addEventListener('keydown', e => { if (e.key === 'Escape') close() });
  box.addEventListener('pointerdown', e => e.preventDefault()); // nie zamykaj przed kliknięciem
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (!b.dataset.new) { const g = box._res[+b.dataset.i]; input.value = g.n }
    close(); input.blur();
    for (const t of ['input', 'change']) input.dispatchEvent(new Event(t, { bubbles: true }));
    close();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
}

// --- mapa ---
let mine = new Map(), team = new Set();
export function setMyGyms(names) { mine = new Map(); for (const n of names) if (n) mine.set(fold(n), (mine.get(fold(n)) || 0) + 1) }
export function mapGyms() {
  const list = all().filter(g => g.lat), cnt = new Map();
  for (const g of list) cnt.set(fold(g.n), (cnt.get(fold(g.n)) || 0) + 1);
  const ext = new Set(extra.map(fold));
  return list.map(g => {
    const dup = cnt.get(fold(g.n)) > 1 && g.a, label = dup ? `${g.n}, ${g.a.split(',')[0]}` : g.n;
    return { ...g, label, visits: mine.get(fold(label)) || mine.get(fold(g.n)) || 0, team: ext.has(fold(label)) || ext.has(fold(g.n)) };
  });
}
export const gymsReady = () => !!osm;

export function gymPicker(input) {
  const mb = document.createElement('button');
  mb.type = 'button'; mb.className = 'map-b'; mb.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>Wybierz na mapie';
  mb.addEventListener('click', async e => {
    e.preventDefault();
    const { openGymMap } = await import('./gymmap.mjs');
    openGymMap(name => { input.value = name; for (const t of ['input', 'change']) input.dispatchEvent(new Event(t, { bubbles: true })) });
  });
  input.parentElement.appendChild(mb);
  listPicker(input, {
    items: all,
    newWord: 'nowej siłowni',
    note: () => !osm && loading ? 'Pobieram listę siłowni Warszawy…' : !osm ? 'Pełna lista siłowni pobierze się, gdy będziesz online.' : '',
    onOpen: () => !osm && !loading ? loadGyms() : loading
  });
}
