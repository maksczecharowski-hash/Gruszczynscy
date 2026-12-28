// Wybór ćwiczenia: rozwijana lista z wyszukiwaniem (Twoje ćwiczenia + gotowa lista).
import { listPicker } from './gyms.mjs';

const K = window.KIS;
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');

const CATALOG = {
  'Klatka': ['Wyciskanie leżąc', 'Wyciskanie na ławce skośnej', 'Wyciskanie na ławce skośnej na Smithie', 'Wyciskanie hantli leżąc', 'Wyciskanie hantli na skosie', 'Rozpiętki z hantlami', 'Rozpiętki na maszynie', 'Krzyżowanie linek (brama)', 'Pompki', 'Dipy (pompki na poręczach)', 'Dipy na maszynie'],
  'Plecy': ['Martwy ciąg', 'Martwy ciąg sumo', 'Martwy ciąg rumuński', 'Martwy ciąg na trap barze', 'Podciąganie nachwytem', 'Podciąganie podchwytem', 'Wiosłowanie sztangą', 'Wiosłowanie hantlem', 'Wiosłowanie na maszynie', 'Ściąganie drążka wyciągu górnego', 'Przyciąganie linki wyciągu dolnego', 'Szrugsy (unoszenie barków)'],
  'Nogi': ['Przysiad ze sztangą', 'Przysiad z pasem', 'Przysiad przedni', 'Przysiad bułgarski', 'Goblet squat', 'Wypychanie nogami na suwnicy', 'Wykroki', 'Prostowanie nóg na maszynie', 'Uginanie nóg na maszynie', 'Hip thrust', 'Wspięcia na palce (łydki)'],
  'Barki': ['Wyciskanie żołnierskie (OHP)', 'Wyciskanie hantli nad głowę', 'Wznosy bokiem', 'Wznosy w przód', 'Face pull', 'Odwrotne rozpiętki'],
  'Ramiona': ['Uginanie ramion ze sztangą', 'Uginanie ramion z hantlami', 'Uginanie ramion z hantlami na ławce skośnej', 'Uginanie ramion na warkoczu na wyciągu', 'Uginanie młotkowe', 'Wyciskanie francuskie', 'Prostowanie ramion na wyciągu górnym', 'Prostowanie ramion na wyciągu dolnym', 'Wyciskanie wąsko'],
  'Brzuch': ['Spięcia brzucha', 'Allahy', 'Unoszenie nóg w zwisie', 'Plank (deska)', 'Russian twist'],
  'Inne': ['Kettlebell swing', 'Burpees', 'Thruster']
};
const KEYS = {
  'Wyciskanie leżąc': 'ława ławka płaska bench sztanga klata', 'Wyciskanie na ławce skośnej': 'skos incline ława', 'Dipy na maszynie': 'dip dipsy poręcze maszyna triceps klata', 'Wiosłowanie na maszynie': 'wioslowanie maszyna row hammer plecy przyciąganie', 'Uginanie ramion z hantlami na ławce skośnej': 'biceps hantle handle skos skosie incline curl ławka', 'Uginanie ramion na warkoczu na wyciągu': 'biceps warkocz lina linka rope wyciąg wyciag młotkowe hammer', 'Allahy': 'spięcia na wyciągu klęcząc allachy allahy alahy allah brzuch wyciąg wyciag klęcząc kleczac crunch lina', 'Rozpiętki na maszynie': 'butterfly pec deck maszyna klata rozpietki fly', 'Wyciskanie na ławce skośnej na Smithie': 'skos skosie incline smith smitch suwnica maszyna ława', 'Wyciskanie hantli leżąc': 'ława hantle',
  'Martwy ciąg': 'mc deadlift', 'Martwy ciąg sumo': 'mc deadlift', 'Martwy ciąg rumuński': 'rdl mc', 'Martwy ciąg na trap barze': 'mc deadlift trap bar hex sztanga heksagonalna', 'Przysiad ze sztangą': 'squat przysiady',
  'Przysiad przedni': 'front squat', 'Przysiad z pasem': 'pas belt squat przysiady', 'Wyciskanie żołnierskie (OHP)': 'barki stojąc nad głowę', 'Podciąganie nachwytem': 'drążek pull up',
  'Podciąganie podchwytem': 'drążek chin up', 'Wypychanie nogami na suwnicy': 'suwnica leg press', 'Dipy (pompki na poręczach)': 'poręcze',
  'Uginanie ramion ze sztangą': 'biceps', 'Uginanie ramion z hantlami': 'biceps', 'Uginanie młotkowe': 'biceps hammer', 'Wyciskanie francuskie': 'triceps',
  'Prostowanie ramion na wyciągu górnym': 'triceps z góry linka drążek pushdown', 'Prostowanie ramion na wyciągu dolnym': 'triceps z dołu zza głowy linka', 'Wspięcia na palce (łydki)': 'łydki', 'Spięcia brzucha': 'brzuch brzuszki'
};
const LIST = Object.entries(CATALOG).flatMap(([cat, l]) => l.map(n => ({ n, a: cat, k: KEYS[n] || '' })));
const f1 = n => (+n || 0).toLocaleString('pl-PL', { maximumFractionDigits: 2 });

function items() {
  // Twoje ćwiczenia: od ostatnio robionych, z ostatnią serią
  const last = new Map();
  for (const s of K.allSets()) {
    if (!s.ex) continue;
    const k = fold(s.ex), o = last.get(k);
    if (!o || (s.date + String(s.t).padStart(15, '0')) > (o.date + String(o.t).padStart(15, '0'))) last.set(k, s);
  }
  const mine = [...last.values()].sort((a, b) => (b.date + String(b.t).padStart(15, '0')).localeCompare(a.date + String(a.t).padStart(15, '0')))
    .map(s => { const c = LIST.find(x => fold(x.n) === fold(s.ex)); return { n: s.ex, a: 'Twoje · ostatnio ' + (+s.w ? f1(s.w) + ' kg' : 'bez obc.') + ' × ' + (+s.r || 0), k: c ? c.a + ' ' + c.k : '' } });
  const seen = new Set(mine.map(x => fold(x.n)));
  return [...mine, ...LIST.filter(x => !seen.has(fold(x.n)))];
}

listPicker(document.getElementById('s-ex'), { items, newWord: 'nowego ćwiczenia' });
