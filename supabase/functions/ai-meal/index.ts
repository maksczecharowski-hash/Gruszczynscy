// Supabase Edge Function "ai-meal": szacuje kalorie i makro ze zdjęcia lub opisu posiłku (Google Gemini).
// Klucz trzymany jako sekret GEMINI_API_KEY w Supabase (Edge Functions → Secrets), nigdy w aplikacji.
// Opcjonalnie GEMINI_MODEL wymusza konkretny model; bez niego funkcja sama wybiera model „flash”.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const API = 'https://generativelanguage.googleapis.com/v1beta';
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const PROMPT = `Jesteś dietetykiem. Oszacuj wartości odżywcze CAŁEGO posiłku widocznego na zdjęciu (lub opisanego tekstem).
Oceń wielkość porcji po talerzu, sztućcach i opakowaniach. Jeśli widać etykietę z tabelą wartości odżywczych, odczytaj ją.
Jeśli na zdjęciu nie ma jedzenia, ustaw kcal na 0 i napisz to w polu uwagi.
Odpowiedz wyłącznie obiektem JSON:
{"nazwa": krótka polska nazwa posiłku, "porcja": przyjęta wielkość porcji np. "ok. 350 g",
 "kcal": liczba, "bialko_g": liczba, "weglowodany_g": liczba, "tluszcz_g": liczba,
 "pewnosc": "niska" | "średnia" | "wysoka", "uwagi": jedno krótkie zdanie po polsku}`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    nazwa: { type: 'STRING' }, porcja: { type: 'STRING' },
    kcal: { type: 'NUMBER' }, bialko_g: { type: 'NUMBER' }, weglowodany_g: { type: 'NUMBER' }, tluszcz_g: { type: 'NUMBER' },
    pewnosc: { type: 'STRING', enum: ['niska', 'średnia', 'wysoka'] }, uwagi: { type: 'STRING' }
  },
  required: ['nazwa', 'porcja', 'kcal', 'bialko_g', 'weglowodany_g', 'tluszcz_g', 'pewnosc', 'uwagi']
};

let cached: string[] | null = null;
async function candidates(key: string): Promise<string[]> {
  const forced = Deno.env.get('GEMINI_MODEL');
  if (forced) return [forced.replace(/^models\//, '')];
  if (cached) return cached;
  const r = await fetch(`${API}/models?pageSize=1000`, { headers: { 'x-goog-api-key': key } });
  if (!r.ok) throw new Error(`Google odrzucił klucz (${r.status}). Sprawdź GEMINI_API_KEY.`);
  const j = await r.json();
  const ver = (n: string) => parseFloat((n.match(/(\d+(\.\d+)?)/) || ['0'])[0]);
  const list = (j.models || [])
    .filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m: any) => String(m.name).replace(/^models\//, ''))
    .filter((n: string) => /gemini/i.test(n) && /flash/i.test(n) && !/(tts|audio|image-gen|live|embedding|exp)/i.test(n));
  list.sort((a: string, b: string) =>
    (/preview/i.test(a) ? 1 : 0) - (/preview/i.test(b) ? 1 : 0) || // najpierw stabilne
    (/lite/i.test(a) ? 1 : 0) - (/lite/i.test(b) ? 1 : 0) ||       // potem pełny flash przed lite
    ver(b) - ver(a));                                               // najnowsza wersja
  cached = list.slice(0, 5);
  if (!cached.length) throw new Error('Brak dostępnego modelu Gemini Flash dla tego klucza.');
  return cached;
}

function parse(text: string) {
  const t = text.replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  const o = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  const n = (v: unknown) => Math.max(0, Math.round((Number(v) || 0) * 10) / 10);
  return {
    nazwa: String(o.nazwa || 'Posiłek').slice(0, 80), porcja: String(o.porcja || '').slice(0, 60),
    kcal: Math.round(n(o.kcal)), bialko_g: n(o.bialko_g), weglowodany_g: n(o.weglowodany_g), tluszcz_g: n(o.tluszcz_g),
    pewnosc: ['niska', 'średnia', 'wysoka'].includes(o.pewnosc) ? o.pewnosc : 'średnia', uwagi: String(o.uwagi || '').slice(0, 200)
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Tylko POST' }, 405);
  try {
    // tylko zalogowani użytkownicy aplikacji (działa też przy wyłączonym „Verify JWT”)
    const auth = req.headers.get('Authorization') || '', apikey = req.headers.get('apikey') || Deno.env.get('SUPABASE_ANON_KEY') || '';
    const me = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: auth, apikey } });
    if (!me.ok) return json({ error: 'Nie zalogowano.' }, 401);
    const key = Deno.env.get('GEMINI_API_KEY');
    if (!key) return json({ error: 'Brak sekretu GEMINI_API_KEY w Supabase.' }, 500);
    const { image, mime, text } = await req.json();
    if (!image && !text) return json({ error: 'Brak zdjęcia i opisu.' }, 400);
    if (image && String(image).length > 6_000_000) return json({ error: 'Zdjęcie jest za duże.' }, 413);
    const parts: unknown[] = [];
    if (image) parts.push({ inline_data: { mime_type: mime || 'image/jpeg', data: image } });
    parts.push({ text: PROMPT + (text ? `\nOpis od użytkownika: ${String(text).slice(0, 300)}` : '') });

    let last = '';
    for (const model of await candidates(key)) {
      for (const withSchema of [true, false]) {
        const generationConfig: Record<string, unknown> = { responseMimeType: 'application/json', temperature: 0.2 };
        if (withSchema) generationConfig.responseSchema = SCHEMA;
        const r = await fetch(`${API}/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig })
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          const out = (j.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('');
          if (!out) { last = j.promptFeedback?.blockReason ? 'Google zablokował to zdjęcie.' : 'Pusta odpowiedź AI.'; break }
          return json({ ...parse(out), model });
        }
        last = j.error?.message || `Błąd ${r.status}`;
        if (r.status === 400 && withSchema) continue;      // model nie przyjął schematu: spróbuj bez
        if (r.status === 429 && /limit: 0|free/i.test(last)) break; // model bez darmowego limitu: następny model
        if (r.status === 429) return json({ error: 'Wyczerpany darmowy limit AI na teraz. Spróbuj później.' }, 429);
        if (r.status === 404 || r.status === 403) break;     // niedostępny model: następny
        return json({ error: last }, 502);
      }
    }
    return json({ error: 'AI niedostępne: ' + last }, 502);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
