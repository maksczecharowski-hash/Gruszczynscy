// Skaner kodów kreskowych produktów: aparat (albo zdjęcie kodu / wpisany numer)
// -> baza Open Food Facts -> wartości na 100 g -> wpisane w formularz posiłku.

const $ = i => document.getElementById(i);
const r1 = n => Math.round(n * 10) / 10;
const pl = n => r1(n).toLocaleString('pl-PL');
const LS = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch {} } };
const msg = t => { $('sc-msg').textContent = t };

let stream = null, controls = null, timer = null, busy = false, prod = null, zx = null;
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

async function zxing() {
  if (zx) return zx;
  const m = await import('./zxing.mjs');
  const hints = new Map([[m.DecodeHintType.POSSIBLE_FORMATS, [m.BarcodeFormat.EAN_13, m.BarcodeFormat.EAN_8, m.BarcodeFormat.UPC_A, m.BarcodeFormat.UPC_E, m.BarcodeFormat.CODE_128]], [m.DecodeHintType.TRY_HARDER, true]]);
  zx = new m.BrowserMultiFormatReader(hints);
  return zx;
}

async function openScan() {
  $('scan').hidden = false; document.body.classList.add('locked');
  $('scan-t').textContent = 'Uruchamiam aparat…';
  $('scan-code').value = '';
  const v = $('scan-v');
  try {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      v.srcObject = stream; await v.play();
      const det = new BarcodeDetector({ formats: FORMATS });
      $('scan-t').textContent = 'Nakieruj aparat na kod kreskowy';
      const loop = async () => {
        if (!stream) return;
        try { const c = await det.detect(v); if (c.length) return found(c[0].rawValue) } catch {}
        timer = setTimeout(loop, 150);
      };
      loop();
    } else {
      const reader = await zxing();
      controls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' }, audio: false }, v, res => { if (res) found(res.getText()) });
      $('scan-t').textContent = 'Nakieruj aparat na kod kreskowy';
    }
  } catch (e) {
    $('scan-t').textContent = 'Brak dostępu do aparatu. Zezwól na aparat w ustawieniach albo zrób zdjęcie kodu lub wpisz numer spod kodu.';
  }
}
function stopScan() {
  clearTimeout(timer);
  if (controls) { try { controls.stop() } catch {} controls = null }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null }
  $('scan-v').srcObject = null;
  $('scan').hidden = true; document.body.classList.remove('locked');
}
async function found(code) {
  if (busy) return;
  busy = true;
  try { navigator.vibrate && navigator.vibrate(60) } catch {}
  stopScan();
  await lookup(code);
  busy = false;
}

async function lookup(raw) {
  const code = String(raw || '').replace(/\D/g, '');
  if (code.length < 8) { msg('To nie wygląda na kod kreskowy produktu. Spróbuj jeszcze raz.'); return }
  msg('Szukam produktu ' + code + '…');
  $('prod').hidden = true;
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_pl,generic_name_pl,brands,nutriments,serving_quantity,quantity&lc=pl`);
    const j = await r.json();
    if (j.status !== 1 || !j.product) { msg(`Nie ma produktu ${code} w bazie Open Food Facts. Wpisz wartości z etykiety ręcznie.`); return }
    const p = j.product, n = p.nutriments || {};
    let kcal = n['energy-kcal_100g'];
    if (kcal == null && n['energy_100g'] != null) kcal = n['energy_100g'] / 4.184;
    const name = String(p.product_name_pl || p.product_name || p.generic_name_pl || 'Produkt ' + code).trim();
    const brand = String(p.brands || '').split(',')[0].trim();
    prod = { code, name: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name, kcal: +kcal || 0, p: +n.proteins_100g || 0, c: +n.carbohydrates_100g || 0, f: +n.fat_100g || 0, hasKcal: kcal != null };
    const last = JSON.parse(LS.get('kis-sc-g') || '{}')[code];
    $('p-g').value = last || Math.round(+p.serving_quantity) || 100;
    $('prod-n').textContent = prod.name;
    $('prod-i').textContent = prod.hasKcal ? `Na 100 g: ${Math.round(prod.kcal)} kcal · B ${pl(prod.p)} g · W ${pl(prod.c)} g · T ${pl(prod.f)} g` : 'Ten produkt nie ma w bazie wartości odżywczych. Wpisz je z etykiety.';
    $('prod').hidden = false;
    msg('');
    apply();
    $('p-g').focus(); $('p-g').select();
  } catch { msg('Brak połączenia z bazą produktów. Spróbuj ponownie, gdy będziesz online.') }
}
function apply() {
  if (!prod) return;
  const g = parseFloat(String($('p-g').value).replace(',', '.')) || 0, k = g / 100;
  $('m-name').value = `${prod.name}, ${g} g`.slice(0, 120);
  if (prod.hasKcal) {
    $('m-kcal').value = Math.round(prod.kcal * k);
    $('m-p').value = r1(prod.p * k) || '';
    $('m-c').value = r1(prod.c * k) || '';
    $('m-f').value = r1(prod.f * k) || '';
  }
}
function clearProd() { prod = null; $('prod').hidden = true }

$('scan-btn').onclick = openScan;
$('scan-x').onclick = stopScan;
$('scan-f').addEventListener('submit', e => { e.preventDefault(); const c = $('scan-code').value; if (c.trim()) found(c) });
$('scan-photo').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  $('scan-t').textContent = 'Odczytuję kod ze zdjęcia…';
  try {
    const reader = await zxing(), url = URL.createObjectURL(f);
    const res = await reader.decodeFromImageUrl(url);
    URL.revokeObjectURL(url);
    found(res.getText());
  } catch { $('scan-t').textContent = 'Nie widzę kodu na zdjęciu. Zrób zdjęcie bliżej, ostro i z kodem na środku, albo wpisz numer.' }
});
$('p-g').addEventListener('input', () => {
  apply();
  if (prod) { try { const m = JSON.parse(LS.get('kis-sc-g') || '{}'); m[prod.code] = $('p-g').value; LS.set('kis-sc-g', JSON.stringify(m)) } catch {} }
});
$('mf').addEventListener('submit', () => setTimeout(() => { clearProd(); msg('') }, 0));
$('m-cancel').addEventListener('click', () => { clearProd(); msg('') });
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('scan').hidden) stopScan() });
