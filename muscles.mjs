// Mapa mięśni: które partie były trenowane w tym tygodniu (pon–nd), a które można jeszcze potrenować.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');

export const MUSCLES = {
  klatka: 'Klatka', barki: 'Barki', biceps: 'Biceps', triceps: 'Triceps', przedramiona: 'Przedramiona', brzuch: 'Brzuch',
  plecy: 'Plecy', kaptury: 'Kaptury', ledzwie: 'Dolny grzbiet', posladki: 'Pośladki', czworoglowe: 'Uda (przód)', dwuglowe: 'Uda (tył)', lydki: 'Łydki'
};
const TARGET = 10; // ok. 10 serii tygodniowo na partię to rozsądne minimum

// ćwiczenie -> [główne, pomocnicze]; pierwsza pasująca reguła wygrywa (szukamy po tekście bez polskich znaków)
const RULES = [
  [/francus|prostowanie ramion|pushdown|triceps|wyciskanie waskie|waskim chwytem/, ['triceps'], []],
  [/rozpietki odwrotne|odwrotne rozpietki|face ?pull|reverse fly/, ['barki'], ['kaptury']],
  [/zolnier|\bohp\b|nad glowe|military|arnold|barki/, ['barki'], ['triceps']],
  [/wznos/, ['barki'], []],
  [/szrug|shrug|kaptur/, ['kaptury'], []],
  [/dip|porecz/, ['klatka', 'triceps'], ['barki']],
  [/skosn|incline/, ['klatka'], ['barki', 'triceps']],
  [/wyciskani|lawa|bench|pompk|push ?up/, ['klatka'], ['barki', 'triceps']],
  [/rozpietk|krzyzowanie|brama|fly|butterfly/, ['klatka'], []],
  [/rumun|\brdl\b|prostych nog|sztywn|stiff/, ['dwuglowe', 'posladki'], ['ledzwie']],
  [/martw|deadlift|\bmc\b/, ['ledzwie', 'posladki', 'dwuglowe'], ['plecy', 'kaptury', 'przedramiona', 'czworoglowe']],
  [/uginanie nog|leg curl|nordic/, ['dwuglowe'], []],
  [/prostowanie nog|leg extension/, ['czworoglowe'], []],
  [/hip thrust|mostek|glute|odwodzenie/, ['posladki'], ['dwuglowe']],
  [/lydk|wspiecia|calf/, ['lydki'], []],
  [/przysiad|squat|suwnic|wypychanie|leg press|wykrok|lunge|bulgar|goblet|hack|thruster/, ['czworoglowe', 'posladki'], ['dwuglowe', 'ledzwie']],
  [/podciag|sciaganie|lat ?pull|pull ?up|chin ?up|drazek/, ['plecy'], ['biceps']],
  [/wioslow|row\b|t-?bar/, ['plecy'], ['kaptury', 'barki', 'biceps']],
  [/uginanie ramion|biceps|mlotk|hammer|curl/, ['biceps'], ['przedramiona']],
  [/nadgarst|przedrami|farmer|wrist/, ['przedramiona'], []],
  [/hyperext|wyprost|good morning|dolny grzbiet|plecy prost/, ['ledzwie'], ['posladki']],
  [/brzuch|spiec|plank|deska|unoszenie nog|russian|crunch|scyzor|ab ?wheel|kolko/, ['brzuch'], []],
  [/kettlebell|swing/, ['posladki', 'dwuglowe'], ['ledzwie', 'barki']],
  [/burpee/, ['klatka', 'czworoglowe'], ['barki', 'triceps', 'brzuch']]
];
export function musclesFor(ex) {
  const f = fold(ex);
  for (const [re, p, s] of RULES) if (re.test(f)) return [p, s];
  return [[], []];
}
// trening bez serii (np. BJJ, bieganie): liczymy po rodzaju, jak 3 serie na główne partie
const KIND = [
  [/push/, ['klatka', 'barki', 'triceps']], [/pull/, ['plecy', 'biceps', 'kaptury']],
  [/nogi|legs|dol/, ['czworoglowe', 'posladki', 'dwuglowe', 'lydki']], [/gora|upper/, ['klatka', 'plecy', 'barki', 'biceps', 'triceps']],
  [/fbw|cale cialo|full/, ['klatka', 'plecy', 'barki', 'czworoglowe', 'posladki', 'dwuglowe']],
  [/biegan|spacer/, ['czworoglowe', 'dwuglowe', 'lydki', 'posladki']], [/rower/, ['czworoglowe', 'posladki', 'lydki']],
  [/plywan/, ['plecy', 'barki', 'klatka', 'triceps']],
  [/bjj|zapas|mma|judo/, ['plecy', 'przedramiona', 'brzuch', 'posladki', 'biceps']], [/boks|kickbox|muay/, ['barki', 'brzuch', 'lydki', 'triceps']],
  [/crossfit|cardio/, ['czworoglowe', 'barki', 'brzuch']]
];
const pad = n => String(n).padStart(2, '0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function weekStart(d = new Date()) { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return dkey(x) }

// items: [{ date, ex }] (serie) i/lub [{ date, kind, noSets: true }] (treningi bez serii)
export function weekStats(items) {
  const ws = weekStart(), t = new Date(), today = dkey(t); t.setDate(t.getDate() - 1); const yday = dkey(t);
  const st = Object.fromEntries(Object.keys(MUSCLES).map(k => [k, { sets: 0, last: '' }]));
  const add = (m, v, date) => { const o = st[m]; o.sets += v; if (v >= 1 && date > o.last) o.last = date };
  for (const it of items) {
    if (!it.date || it.date < ws) continue;
    if (it.noSets) { const f = fold(it.kind); const r = KIND.find(([re]) => re.test(f)); if (r) r[1].forEach(m => add(m, 3, it.date)); continue }
    const [p, s] = musclesFor(it.ex);
    p.forEach(m => add(m, 1, it.date)); s.forEach(m => add(m, 0.5, it.date));
  }
  for (const k in st) st[k].rest = st[k].last === today || st[k].last === yday;
  return st;
}

// --- rysunek: sylwetka z przodu i z tyłu ---
const SIL = `<circle cx="60" cy="16" r="11"/><rect x="55" y="25" width="10" height="9" rx="3"/>
  <path d="M36 36 Q60 30 84 36 L90 52 L86 118 Q60 126 34 118 L30 52 Z"/>
  <rect x="17" y="44" width="14" height="44" rx="7"/><rect x="89" y="44" width="14" height="44" rx="7"/>
  <rect x="15" y="86" width="12" height="40" rx="6"/><rect x="93" y="86" width="12" height="40" rx="6"/>
  <rect x="38" y="116" width="20" height="68" rx="9"/><rect x="62" y="116" width="20" height="68" rx="9"/>
  <rect x="40" y="182" width="16" height="56" rx="7"/><rect x="64" y="182" width="16" height="56" rx="7"/>`;
const FRONT = [
  ['barki', '<ellipse cx="33" cy="47" rx="9" ry="8"/><ellipse cx="87" cy="47" rx="9" ry="8"/>'],
  ['klatka', '<path d="M42 50 Q51 45 59 49 L59 66 Q50 70 42 64 Z"/><path d="M78 50 Q69 45 61 49 L61 66 Q70 70 78 64 Z"/>'],
  ['biceps', '<ellipse cx="24" cy="70" rx="6" ry="13"/><ellipse cx="96" cy="70" rx="6" ry="13"/>'],
  ['przedramiona', '<ellipse cx="21" cy="104" rx="5" ry="15"/><ellipse cx="99" cy="104" rx="5" ry="15"/>'],
  ['brzuch', '<rect x="50" y="70" width="20" height="42" rx="6"/>'],
  ['czworoglowe', '<ellipse cx="48" cy="148" rx="9" ry="28"/><ellipse cx="72" cy="148" rx="9" ry="28"/>'],
  ['lydki', '<ellipse cx="48" cy="205" rx="6" ry="18"/><ellipse cx="72" cy="205" rx="6" ry="18"/>']
];
const BACK = [
  ['kaptury', '<path d="M48 36 L60 30 L72 36 L66 50 L54 50 Z"/>'],
  ['barki', '<ellipse cx="33" cy="47" rx="9" ry="8"/><ellipse cx="87" cy="47" rx="9" ry="8"/>'],
  ['plecy', '<path d="M42 52 L57 54 L57 92 Q48 92 42 78 Z"/><path d="M78 52 L63 54 L63 92 Q72 92 78 78 Z"/>'],
  ['triceps', '<ellipse cx="24" cy="70" rx="6" ry="13"/><ellipse cx="96" cy="70" rx="6" ry="13"/>'],
  ['przedramiona', '<ellipse cx="21" cy="104" rx="5" ry="15"/><ellipse cx="99" cy="104" rx="5" ry="15"/>'],
  ['ledzwie', '<rect x="52" y="94" width="16" height="18" rx="5"/>'],
  ['posladki', '<ellipse cx="50" cy="126" rx="11" ry="11"/><ellipse cx="70" cy="126" rx="11" ry="11"/>'],
  ['dwuglowe', '<ellipse cx="48" cy="158" rx="8" ry="22"/><ellipse cx="72" cy="158" rx="8" ry="22"/>'],
  ['lydki', '<ellipse cx="48" cy="205" rx="7" ry="17"/><ellipse cx="72" cy="205" rx="7" ry="17"/>']
];
const fillFor = o => {
  if (!o.sets) return '#3a3b42';
  const f = Math.min(1, o.sets / TARGET);
  return `rgb(255 90 54 / ${(0.3 + 0.7 * f).toFixed(2)})`;
};
const fig = (parts, st, label) => `<figure class="mm-fig"><svg viewBox="0 0 120 244" role="img" aria-label="${label}">
  <g class="mm-sil">${SIL}</g>
  ${parts.map(([k, d]) => `<g class="mm-m" data-m="${k}" fill="${fillFor(st[k])}">${d}</g>`).join('')}
  </svg><figcaption>${label}</figcaption></figure>`;
const serie = n => { n = Math.round(n * 2) / 2; const w = n === 1 ? 'seria' : (Math.floor(n) === n && n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) ? 'serie' : 'serii'; return String(n).replace('.', ',') + ' ' + w };

export function muscleMapHTML(st, { mine = true, name = '' } = {}) {
  const keys = Object.keys(MUSCLES);
  const done = keys.filter(k => st[k].sets >= TARGET);
  const todo = keys.filter(k => st[k].sets < TARGET).sort((a, b) => st[a].sets - st[b].sets);
  const any = keys.some(k => st[k].sets > 0);
  const li = (l, cls) => l.map(k => `<button type="button" class="mm-c ${cls}" data-m="${k}">${esc(MUSCLES[k])}${st[k].sets ? ` <small>${serie(st[k].sets)}</small>` : ''}</button>`).join('');
  return `<div class="mm">
    <div class="mm-figs">${fig(FRONT, st, 'Przód')}${fig(BACK, st, 'Tył')}</div>
    <div class="mm-leg"><span><i style="background:#3a3b42"></i>0</span><span><i style="background:rgb(255 90 54/.45)"></i>trochę</span><span><i style="background:#ff5a36"></i>${TARGET}+ serii</span></div>
    <p class="mm-info" aria-live="polite">${any ? 'Stuknij mięsień, żeby zobaczyć liczbę serii.' : mine ? 'W tym tygodniu jeszcze nic. Zapisz serie, a mapa się zapełni.' : `${esc(name || 'Ta osoba')} nie opublikował(a) w tym tygodniu treningu z seriami.`}</p>
    ${done.length ? `<div class="mm-g"><b>Rozjebane</b><div>${li(done, 'ok')}</div></div>` : ''}
    ${todo.length ? `<div class="mm-g"><b>${mine ? 'Możesz jeszcze przypierdolić' : 'Może jeszcze przypierdolić'}</b><div>${li(todo, 'todo')}</div></div>` : ''}
  </div>`;
}
// kliknięcie mięśnia: opis pod rysunkiem (działa w każdym kontenerze z mapą)
document.addEventListener('click', e => {
  const m = e.target.closest('.mm [data-m]'); if (!m) return;
  const box = m.closest('.mm'), st = box && box._st; if (!st) return;
  const k = m.dataset.m, o = st[k];
  box.querySelectorAll('.mm-m').forEach(g => g.classList.toggle('sel', g.dataset.m === k));
  box.querySelector('.mm-info').textContent = `${MUSCLES[k]}: ${o.sets ? serie(o.sets) : 'brak serii'} w tym tygodniu (cel ok. ${TARGET})${o.sets >= TARGET ? ' · rozjebane 💪' : '.'}`;
});
export function mountMap(el, st, opts) { el.innerHTML = muscleMapHTML(st, opts); el.querySelector('.mm')._st = st }

// --- Twoja mapa w zakładce Trening (z serii zapisanych w telefonie) ---
const K = window.KIS;
function drawMine() {
  const el = document.getElementById('mm-body'); if (!el || !K) return;
  const ws = weekStart();
  mountMap(el, weekStats(K.allSets().filter(s => s.date >= ws).map(s => ({ date: s.date, ex: s.ex }))), { mine: true });
}
addEventListener('kis-change', drawMine);
addEventListener('kis-view', e => { if (e.detail === 'trening') drawMine() });
drawMine();
