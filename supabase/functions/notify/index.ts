// Supabase Edge Function "notify": powiadomienia push o nowym treningu dla całej ekipy.
// GET  -> { publicKey }  (klucz VAPID dla telefonu; klucze tworzą się same przy pierwszym użyciu)
// POST { workout_id }    (wysyła autor treningu zaraz po publikacji; każdy trening tylko raz)
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function admin() {
  const url = Deno.env.get('SUPABASE_URL');
  let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!key) { // nowe klucze: SUPABASE_SECRET_KEYS = {"nazwa": "sb_secret_..."}
    try { const o = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); key = String(o.default || Object.values(o)[0] || '') } catch { /* brak */ }
  }
  if (!url || !key) throw new Error('Funkcja nie ma dostępu do klucza serwisowego Supabase.');
  return createClient(url, key, { auth: { persistSession: false } });
}

async function vapid(db: any) {
  const { data } = await db.from('app_secrets').select('k,v').in('k', ['vapid_public', 'vapid_private']);
  const m = new Map((data || []).map((r: any) => [r.k, r.v]));
  if (m.get('vapid_public') && m.get('vapid_private')) return { pub: m.get('vapid_public') as string, priv: m.get('vapid_private') as string };
  const k = webpush.generateVAPIDKeys();
  const ins = await db.from('app_secrets').upsert([{ k: 'vapid_public', v: k.publicKey }, { k: 'vapid_private', v: k.privateKey }]);
  if (ins.error) throw ins.error;
  return { pub: k.publicKey, priv: k.privateKey };
}

const female = (p: any) => /(ska|cka|dzka)$/i.test(String(p?.last_name || '').trim());

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const db = admin();
    const keys = await vapid(db);
    if (req.method === 'GET') return json({ publicKey: keys.pub });
    if (req.method !== 'POST') return json({ error: 'Tylko GET albo POST' }, 405);

    // kto wywołuje
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who, error: ue } = await db.auth.getUser(jwt);
    if (ue || !who?.user) return json({ error: 'Nie zalogowano.' }, 401);
    const uid = who.user.id;

    const { workout_id } = await req.json();
    const { data: w } = await db.from('workouts').select('id,user_id,kind,gym,created_at,notified_at').eq('id', workout_id).maybeSingle();
    if (!w || w.user_id !== uid) return json({ error: 'To nie Twój trening.' }, 403);
    if (w.notified_at) return json({ sent: 0, info: 'Już powiadomiono.' });
    if (Date.now() - new Date(w.created_at).getTime() > 6 * 3600e3) return json({ sent: 0, info: 'Za stary trening.' });
    await db.from('workouts').update({ notified_at: new Date().toISOString() }).eq('id', w.id);

    const { data: p } = await db.from('profiles').select('first_name,last_name,name').eq('id', uid).maybeSingle();
    const name = p?.first_name ? `${p.first_name} ${p.last_name || ''}`.trim() : (p?.name || 'Ktoś z ekipy');
    const body = `${name} właśnie ${female(p) ? 'odjebała' : 'odjebał'} kawał dobrej roboty 💪` + ([w.kind, w.gym].filter(Boolean).length ? `\n${[w.kind, w.gym].filter(Boolean).join(' · ')}` : '');

    const { data: subs } = await db.from('push_subs').select('endpoint,p256dh,auth,user_id').neq('user_id', uid);
    webpush.setVapidDetails('https://maksczecharowski-hash.github.io/Gruszczynscy/', keys.pub, keys.priv);
    const payload = JSON.stringify({ title: 'Gruszczyńscy', body, url: './#ekipa', tag: 'trening-' + w.id });
    let sent = 0;
    const dead: string[] = [];
    await Promise.all((subs || []).map(async (s: any) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600 });
        sent++;
      } catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.endpoint) }
    }));
    if (dead.length) await db.from('push_subs').delete().in('endpoint', dead);
    return json({ sent, removed: dead.length });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
