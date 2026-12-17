// Wybór siłowni: rozwijana lista z wyszukiwaniem.
// Lista siłowni i klubów sportów walki w Warszawie pochodzi z OpenStreetMap (pobierana raz, zapamiętywana na 30 dni).

const FIXED = [
  { n: 'Skra', a: 'Warszawa' },
  { n: 'Copacabana', a: 'Warszawa' },
  { n: 'Zdrofit Europlex', a: 'Centrum Europlex, Mokotów' },
  { n: 'Zdrofit Zawady', a: 'Wilanów, Zawady' },
  { n: 'Zdrofit Total', a: 'Aleja Rzeczypospolitej 14, Wilanów' },
  { n: 'Zdrofit Nałęczowska', a: 'ul. Nałęczowska' }
];
// Poprawki nazw z mapy: [fragment nazwy, fragment adresu] -> nowa nazwa
const RENAME = [
  [['zdrofit', 'rzeczypospolitej 14'], 'Zdrofit Total']
];
const KEY = 'kis-gyms-osm', MAX_AGE = 30 * 864e5;
const Q = `[out:json][timeout:30];
area["wikidata"="Q270"]->.w;
(
  nwr["leisure"="fitness_centre"](area.w);
  nwr["leisure"~"sports_centre|sports_hall"]["sport"~"fitness|martial_arts|boxing|kickboxing|mma|judo|jiu-jitsu|brazilian_jiu-jitsu|wrestling|muay_thai|karate|taekwondo|crossfit"](area.w);
  nwr["sport"~"martial_arts|boxing|kickboxing|mma|brazilian_jiu-jitsu|jiu-jitsu|wrestling|muay_thai|crossfit"]["name"](area.w);
);
out tags center;`;
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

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
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 35000);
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
        seen.add(k); out.push({ n: n.slice(0, 70), a: a.slice(0, 80) });
      }
      out.sort((x, y) => x.n.localeCompare(y.n, 'pl'));
      if (out.length) { osm = out; LS.set(KEY, JSON.stringify({ t: Date.now(), g: out })); return }
    } catch {}
  }
}
export function loadGyms() {
  if (loading) return loading;
  const fresh = fromCache();
  loading = fresh ? Promise.resolve() : fetchOsm().finally(() => { loading = null });
  return loading;
}
// Siłownie wpisane wcześniej przez ekipę (z bazy) i przez Ciebie.
export function addKnownGyms(names) {
  const have = new Set(extra.map(fold));
  for (const n of names) if (n && !have.has(fold(n))) { extra.push(n); have.add(fold(n)) }
}

function all() {
  const list = [...FIXED], seen = new Set(FIXED.map(g => fold(g.n)));
  for (const n of extra) if (!seen.has(fold(n))) { list.push({ n, a: 'dodana przez ekipę' }); seen.add(fold(n)) }
  for (const g of osm || []) {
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

export function gymPicker(input) {
  listPicker(input, {
    items: all,
    newWord: 'nowej siłowni',
    note: () => !osm && loading ? 'Pobieram listę siłowni Warszawy…' : !osm ? 'Pełna lista siłowni pobierze się, gdy będziesz online.' : '',
    onOpen: () => !osm && !loading ? loadGyms() : loading
  });
}
