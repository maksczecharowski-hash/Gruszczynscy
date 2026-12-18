// Doradca celów: liczy kalorie i makro (Mifflin-St Jeor × aktywność, korekta pod cel) i ustawia je jako cele.
// Dane doradcy zostają w telefonie (localStorage), nie trafiają do profilu.
const $ = i => document.getElementById(i);
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } };
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : NaN };
const r5 = n => Math.round(n / 5) * 5, r10 = n => Math.round(n / 10) * 10;
const fmt = n => Math.round(n).toLocaleString('pl-PL');

const ACT = [
  [1.2, 'Mało ruchu', 'praca przy biurku, prawie bez treningów'],
  [1.375, 'Lekka aktywność', '1–3 treningi w tygodniu'],
  [1.55, 'Średnia aktywność', '3–5 treningów w tygodniu'],
  [1.725, 'Duża aktywność', '6–7 treningów w tygodniu'],
  [1.9, 'Bardzo duża', 'ciężka praca fizyczna i treningi']
];
const GOALS = [['cut', 'Schudnąć'], ['keep', 'Utrzymać wagę'], ['bulk', 'Zbudować masę']];

export function calc({ sex, age, w, h, act, goal }) {
  const bmr = 10 * w + 6.25 * h - 5 * age + (sex === 'k' ? -161 : 5);
  const tdee = bmr * act;
  let kcal = goal === 'cut' ? Math.max(tdee * 0.8, tdee - 700) : goal === 'bulk' ? Math.min(tdee * 1.1, tdee + 400) : tdee;
  kcal = Math.max(kcal, sex === 'k' ? 1200 : 1500);
  kcal = r10(kcal);
  const prot = r5(w * (goal === 'cut' ? 2 : 1.8));
  const fat = r5(Math.max(w * 0.8, kcal * 0.25 / 9));
  const carb = Math.max(0, r5((kcal - prot * 4 - fat * 9) / 4));
  return { bmr: Math.round(bmr), tdee: r10(tdee), kcal, prot, carb, fat };
}

function prefill() {
  let st = {}; try { st = JSON.parse(LS.get('kis-adv') || '{}') } catch {}
  let me = {}; try { me = JSON.parse(LS.get('kis-me') || '{}') || {} } catch {}
  return { sex: st.sex || '', age: st.age || '', w: me.weight_kg || st.w || '', h: me.height_cm || st.h || '', act: st.act || 1.55, goal: st.goal || '' };
}

// first: pokazane po założeniu konta (przycisk „Pomiń”); onDone(applied:boolean)
export function openAdvisor({ first = false, onDone } = {}) {
  let el = $('adv');
  if (!el) { el = document.createElement('div'); el.id = 'adv'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Doradca celów'); document.body.append(el) }
  const v = prefill();
  el.innerHTML = `<div class="adv-in"><form id="adv-f" class="g-card" autocomplete="off" novalidate>
    <h1>${first ? 'Ustalmy Twoje cele' : 'Doradca celów'}</h1>
    <p class="note" style="flex:1 1 100%;margin:0">Policzę, ile kalorii i makroskładników potrzebujesz, i ustawię je jako Twoje cele. Wagę i wzrost wpiszę też do Twojego profilu (widzi je ekipa). Wiek i płeć zostają tylko w tym telefonie.</p>
    <div class="grow"><span class="lbl2">Płeć (do wzoru)</span><div class="seg adv-seg" data-k="sex"><button type="button" data-v="m" class="${v.sex === 'm' ? 'on' : ''}">Mężczyzna</button><button type="button" data-v="k" class="${v.sex === 'k' ? 'on' : ''}">Kobieta</button></div></div>
    <label>Wiek<input id="adv-age" type="number" inputmode="numeric" min="14" max="90" value="${v.age}" placeholder="lata"></label>
    <label>Waga (kg)<input id="adv-w" type="text" inputmode="decimal" value="${v.w}" placeholder="np. 82"></label>
    <label>Wzrost (cm)<input id="adv-h" type="number" inputmode="numeric" min="130" max="230" value="${v.h}" placeholder="np. 183"></label>
    <div class="grow"><span class="lbl2">Aktywność fizyczna</span><div class="adv-act" data-k="act">${ACT.map(([f, t, d]) => `<button type="button" data-v="${f}" class="${+v.act === f ? 'on' : ''}"><b>${t}</b><small>${d}</small></button>`).join('')}</div></div>
    <div class="grow"><span class="lbl2">Twój cel</span><div class="seg adv-seg" data-k="goal">${GOALS.map(([k, t]) => `<button type="button" data-v="${k}" class="${v.goal === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="adv-res" id="adv-res" aria-live="polite"></div>
    <div class="btns">${first ? '<button type="button" id="adv-skip">Pomiń</button>' : '<button type="button" id="adv-skip">Anuluj</button>'}<button class="pri" id="adv-go">Ustaw te cele</button></div>
    <p class="note" style="flex:1 1 100%;margin:0">To orientacyjne wyliczenie, nie porada lekarska. Cele zawsze możesz zmienić w Ustawieniach.</p>
  </form></div>`;
  el.hidden = false; document.body.classList.add('locked');
  const state = { sex: v.sex, act: +v.act, goal: v.goal };
  const read = () => ({ ...state, age: num($('adv-age').value), w: num($('adv-w').value), h: num($('adv-h').value) });
  const valid = x => x.sex && x.goal && x.age >= 14 && x.age <= 90 && x.w >= 35 && x.w <= 250 && x.h >= 130 && x.h <= 230;
  const draw = () => {
    const x = read(), box = $('adv-res');
    if (!valid(x)) {
      const miss = [!x.sex && 'płeć', !(x.age >= 14 && x.age <= 90) && 'wiek (14–90)', !(x.w >= 35 && x.w <= 250) && 'wagę', !(x.h >= 130 && x.h <= 230) && 'wzrost', !x.goal && 'cel'].filter(Boolean);
      box.innerHTML = `<p class="note" style="margin:0">Uzupełnij: ${miss.join(', ')}.</p>`; $('adv-go').disabled = true; return;
    }
    const r = calc(x); $('adv-go').disabled = false;
    box.innerHTML = `<div class="adv-k"><b>${fmt(r.kcal)}</b><span>kcal dziennie</span></div>
      <div class="adv-m"><div><b>${r.prot} g</b><span>białko</span></div><div><b>${r.carb} g</b><span>węgle</span></div><div><b>${r.fat} g</b><span>tłuszcz</span></div></div>
      <p class="note" style="margin:8px 0 0">Spalasz ok. ${fmt(r.tdee)} kcal dziennie (podstawa ${fmt(r.bmr)} kcal × aktywność).${x.goal === 'cut' ? ' Na redukcji jesz mniej, żeby chudnąć ok. 0,5–0,7 kg tygodniowo.' : x.goal === 'bulk' ? ' Na masie jesz trochę więcej, żeby przybierać powoli, głównie mięśnie.' : ''}${x.age < 18 ? ' Jesteś niepełnoletni: przed dietą odchudzającą porozmawiaj z lekarzem lub dietetykiem.' : ''}</p>`;
  };
  el.querySelectorAll('[data-k]').forEach(g => g.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    state[g.dataset.k] = g.dataset.k === 'act' ? +b.dataset.v : b.dataset.v; draw();
  }));
  ['adv-age', 'adv-w', 'adv-h'].forEach(i => $(i).addEventListener('input', draw));
  const close = applied => { el.hidden = true; if ([...document.querySelectorAll('#gate,#sheet,#set-sheet')].every(x => x.hidden)) document.body.classList.remove('locked'); onDone && onDone(applied) };
  $('adv-skip').onclick = () => close(false);
  $('adv-f').onsubmit = e => {
    e.preventDefault();
    const x = read(); if (!valid(x)) return;
    const r = calc(x);
    LS.set('kis-adv', JSON.stringify({ sex: x.sex, age: x.age, w: x.w, h: x.h, act: x.act, goal: x.goal }));
    window.KIS.setGoals({ goal: r.kcal, prot: r.prot, carb: r.carb, fat: r.fat });
    dispatchEvent(new CustomEvent('kis-body', { detail: { w: x.w, h: x.h } }));
    close(true);
  };
  draw();
}
