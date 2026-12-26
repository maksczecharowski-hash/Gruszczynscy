// Supabase Edge Function "notify": powiadomienia push dla ekipy.
// GET  -> { publicKey }  (klucz VAPID dla telefonu; klucze tworzą się same przy pierwszym użyciu)
// POST { workout_id }                    nowy trening -> cała ekipa (każdy trening raz)
// POST { type: 'like', workout_id }      polubienie -> autor treningu
// POST { type: 'comment', comment_id }   komentarz -> autor treningu
// POST { type: 'plan', plan_ids: [] }    nowy termin w planie -> cała ekipa
// Każde zdarzenie wysyła się tylko raz (tabela notif_log) i tylko gdy naprawdę je zrobił wywołujący.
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

const MALE_A = /^(kuba|barnaba|kosma|bonawentura|jarema|zawisza|boryna|sasza|misza|nikita|ilja)$/i;
const female = (p: any) => {
  const ln = String(p?.last_name || '').trim(), fn = String(p?.first_name || '').trim();
  if (/(ska|cka|dzka)$/i.test(ln)) return true;
  if (/(ski|cki|dzki)$/i.test(ln)) return false;
  return /a$/i.test(fn) && !MALE_A.test(fn);
};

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

    const body = await req.json().catch(() => ({}));
    const type = body.type || 'workout';
    webpush.setVapidDetails('https://maksczecharowski-hash.github.io/Gruszczynscy/', keys.pub, keys.priv);

    const { data: p } = await db.from('profiles').select('first_name,last_name,name').eq('id', uid).maybeSingle();
    const name = p?.first_name ? `${p.first_name} ${p.last_name || ''}`.trim() : (p?.name || 'Ktoś z ekipy');
    const fem = female(p), first = p?.first_name || name;

    // raz na zdarzenie: wpis do dziennika; konflikt = już wysłane
    const once = async (k: string) => { const r = await db.from('notif_log').insert({ k }); return !r.error };
    // ekipa: komu wysłać nowy trening / plan (gdy ekipy są włączone, tylko członkom tej ekipy)
    async function teamOf(teamId: string | null): Promise<string[] | null> {
      if (!teamId) return null;
      const { data, error } = await db.from('team_members').select('user_id').eq('team_id', teamId);
      return error ? null : (data || []).map((x: any) => x.user_id);
    }
    // wysyłka: do konkretnych osób albo do wszystkich oprócz siebie
    async function send(to: string[] | null, msg: { body: string, url: string, tag: string }, ttl = 6 * 3600) {
      if (to && !to.filter(x => x !== uid).length) return json({ sent: 0 });
      let q = db.from('push_subs').select('endpoint,p256dh,auth,user_id');
      q = to ? q.in('user_id', to.filter(x => x !== uid)) : q.neq('user_id', uid);
      const { data: subs } = await q;
      const payload = JSON.stringify({ title: 'Gruszczyńscy', ...msg });
      let sent = 0; const dead: string[] = [];
      await Promise.all((subs || []).map(async (s: any) => {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: ttl }); sent++ }
        catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.endpoint) }
      }));
      if (dead.length) await db.from('push_subs').delete().in('endpoint', dead);
      return json({ sent, removed: dead.length });
    }
    const what = (w: any) => [w?.kind, w?.gym].filter(Boolean).join(' · ');

    if (type === 'like') {
      const { data: w } = await db.from('workouts').select('id,user_id,kind,gym,type').eq('id', body.workout_id).maybeSingle();
      if (!w || w.user_id === uid) return json({ sent: 0 });
      const { data: rx } = await db.from('reactions').select('kind').eq('workout_id', w.id).eq('user_id', uid).limit(1);
      if (!rx?.length) return json({ error: 'Brak polubienia.' }, 403);
      if (!(await once(`like:${w.id}:${uid}`))) return json({ sent: 0, info: 'Już powiadomiono.' });
      return send([w.user_id], { body: `❤️ ${first} ${fem ? 'polubiła' : 'polubił'} ${w.type === 'meal' ? 'Twój post z jedzeniem 🍽️' : 'Twój trening'}` + (w.type !== 'meal' && what(w) ? `\n${what(w)}` : ''), url: './#ekipa', tag: 'like-' + w.id });
    }
    if (type === 'comment') {
      const { data: c } = await db.from('comments').select('id,user_id,workout_id,body').eq('id', body.comment_id).maybeSingle();
      if (!c || c.user_id !== uid) return json({ error: 'To nie Twój komentarz.' }, 403);
      const { data: w } = await db.from('workouts').select('id,user_id,type').eq('id', c.workout_id).maybeSingle();
      if (!w || w.user_id === uid) return json({ sent: 0 });
      if (!(await once(`comment:${c.id}`))) return json({ sent: 0, info: 'Już powiadomiono.' });
      const t = String(c.body).replace(/\s+/g, ' ').trim();
      return send([w.user_id], { body: `💬 ${first} ${fem ? 'skomentowała' : 'skomentował'} ${w.type === 'meal' ? 'Twoje jedzenie' : 'Twój trening'}:\n„${t.length > 90 ? t.slice(0, 88) + '…' : t}”`, url: './#ekipa', tag: 'cm-' + c.id });
    }
    if (type === 'plan') {
      const ids = (Array.isArray(body.plan_ids) ? body.plan_ids : []).slice(0, 10);
      const { data: pl } = await db.from('plans').select('id,user_id,day,start_time,end_time,kind,gym,created_at,team_id').in('id', ids).eq('user_id', uid).order('start_time');
      const fresh = (pl || []).filter((x: any) => Date.now() - new Date(x.created_at).getTime() < 3600e3);
      if (!fresh.length) return json({ error: 'Brak nowego planu.' }, 403);
      if (!(await once(`plan:${fresh[0].id}`))) return json({ sent: 0, info: 'Już powiadomiono.' });
      const D = ['niedz.', 'pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.'], d = new Date(fresh[0].day + 'T12:00:00Z');
      const day = `${D[d.getUTCDay()]} ${d.getUTCDate()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const hm = (t: string) => String(t || '').slice(0, 5);
      const slots = fresh.map((x: any) => hm(x.start_time) + (x.end_time ? '–' + hm(x.end_time) : '')).join(', ');
      const gyms = String(fresh[0].gym || '').split('|').map((g: string) => g.trim()).filter(Boolean).join(' lub ');
      return send(await teamOf(fresh[0].team_id), { body: `📅 ${first} może iść na trening\n${[day + ' ' + slots, fresh[0].kind, gyms].filter(Boolean).join(' · ')}`, url: './#plan', tag: 'plan-' + fresh[0].id }, 24 * 3600);
    }

    // nowy trening (jak dotąd)
    const { data: w } = await db.from('workouts').select('id,user_id,kind,gym,created_at,notified_at,team_id').eq('id', body.workout_id).maybeSingle();
    if (!w || w.user_id !== uid) return json({ error: 'To nie Twój trening.' }, 403);
    if (w.notified_at) return json({ sent: 0, info: 'Już powiadomiono.' });
    if (Date.now() - new Date(w.created_at).getTime() > 6 * 3600e3) return json({ sent: 0, info: 'Za stary trening.' });
    await db.from('workouts').update({ notified_at: new Date().toISOString() }).eq('id', w.id);
    return send(await teamOf(w.team_id), { body: `${name} właśnie ${fem ? 'odjebała' : 'odjebał'} kawał dobrej roboty 💪` + (what(w) ? `\n${what(w)}` : ''), url: './#ekipa', tag: 'trening-' + w.id });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
