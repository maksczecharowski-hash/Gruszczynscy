-- Gruszczyńscy: kod ekipy zmieniający się co 2 minuty + link zaproszenia ważny 7 dni.
-- Bezpieczne do uruchomienia wiele razy. Wymaga teams.sql, billing.sql i plans.sql.

-- Tajny klucz ekipy, z którego liczy się bieżący kod. Członkowie go nie widzą.
alter table public.teams add column if not exists code_secret text not null default replace(gen_random_uuid()::text, '-', '');
revoke select on public.teams from authenticated;
grant select (id, name, code, owner, paid_until, free_forever, created_at, plan_size) on public.teams to authenticated;

-- Kod dla danego 2-minutowego okna czasu (6 znaków bez mylących liter i cyfr).
create or replace function public.rolling_code(secret text, win bigint) returns text
  language sql immutable set search_path = public as
$$ select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(decode(md5(secret || ':' || win), 'hex'), i) % 32), 1), '' order by i)
   from generate_series(0, 5) i $$;
create or replace function public.code_window() returns bigint
  language sql stable set search_path = public as $$ select floor(extract(epoch from now()) / 120)::bigint $$;

-- Bieżący kod: tylko dla członków ekipy.
create or replace function public.current_team_code(tid uuid) returns json
  language plpgsql stable security definer set search_path = public as
$$ declare s text; w bigint := public.code_window(); begin
  if not exists (select 1 from public.team_members where team_id = tid and user_id = auth.uid()) then raise exception 'Nie należysz do tej ekipy.'; end if;
  select code_secret into s from public.teams where id = tid;
  return json_build_object('code', public.rolling_code(s, w), 'expires_at', to_timestamp((w + 1) * 120));
end $$;

-- Linki zaproszeń ważne 7 dni.
create table if not exists public.team_invites (
  token text primary key,
  team_id uuid not null references public.teams on delete cascade,
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days'
);
create index if not exists team_invites_team_idx on public.team_invites (team_id);
alter table public.team_invites enable row level security;

create or replace function public.create_invite(tid uuid) returns json
  language plpgsql volatile security definer set search_path = public as
$$ declare abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; tok text; e timestamptz; begin
  if not exists (select 1 from public.team_members where team_id = tid and user_id = auth.uid()) then raise exception 'Nie należysz do tej ekipy.'; end if;
  delete from public.team_invites where expires_at < now();
  loop
    tok := '';
    for i in 1..10 loop tok := tok || substr(abc, 1 + floor(random() * 32)::int, 1); end loop;
    exit when not exists (select 1 from public.team_invites where token = tok);
  end loop;
  insert into public.team_invites (token, team_id) values (tok, tid) returning expires_at into e;
  return json_build_object('token', tok, 'expires_at', e);
end $$;

-- Dołączanie: bieżący kod (lub poprzedni, jako krótka rezerwa) albo ważny link.
create or replace function public.join_team(join_code text) returns public.teams
  language plpgsql security definer set search_path = public as
$$ declare t public.teams; c text := upper(regexp_replace(coalesce(join_code, ''), '[^A-Za-z0-9]', '', 'g')); w bigint := public.code_window();
begin
  if auth.uid() is null then raise exception 'Najpierw się zaloguj.'; end if;
  if char_length(c) = 10 then
    select tm.* into t from public.team_invites i join public.teams tm on tm.id = i.team_id where i.token = c and i.expires_at > now();
    if t.id is null then raise exception 'Ten link zaproszenia wygasł. Poproś o nowy.'; end if;
  elsif char_length(c) = 6 then
    select * into t from public.teams where public.rolling_code(code_secret, w) = c or public.rolling_code(code_secret, w - 1) = c limit 1;
    if t.id is null then raise exception 'Kod jest nieaktualny albo błędny. Kod zmienia się co 2 minuty, poproś o bieżący.'; end if;
  else
    raise exception 'Nie ma ekipy z takim kodem. Sprawdź kod.';
  end if;
  if not exists (select 1 from public.team_members where team_id = t.id and user_id = auth.uid()) then
    if (select count(*) from public.team_members where user_id = auth.uid()) >= 10 then
      raise exception 'Możesz być najwyżej w 10 ekipach.';
    end if;
    if coalesce(t.plan_size, 0) > 0 and not t.free_forever
       and (select count(*) from public.team_members where team_id = t.id) >= t.plan_size then
      raise exception 'Ekipa jest pełna (pakiet do % osób). Poproś założyciela o większy pakiet.', t.plan_size;
    end if;
  end if;
  insert into public.team_members (team_id, user_id) values (t.id, auth.uid()) on conflict do nothing;
  t.code_secret := null;
  return t;
end $$;

-- „Wygeneruj nowy kod”: nowy tajny klucz, wszystkie kody i linki przestają działać.
create or replace function public.regen_team_code(tid uuid) returns text
  language plpgsql security definer set search_path = public as
$$ begin
  if not exists (select 1 from public.teams where id = tid and owner = auth.uid()) then raise exception 'Tylko założyciel ekipy może zmienić kod.'; end if;
  update public.teams set code_secret = replace(gen_random_uuid()::text, '-', '') where id = tid;
  delete from public.team_invites where team_id = tid;
  return public.rolling_code((select code_secret from public.teams where id = tid), public.code_window());
end $$;

-- create_team bez zwracania tajnego klucza
create or replace function public.create_team(team_name text) returns public.teams
  language plpgsql security definer set search_path = public as
$$ declare t public.teams;
begin
  if auth.uid() is null then raise exception 'Najpierw się zaloguj.'; end if;
  if char_length(trim(coalesce(team_name, ''))) < 2 then raise exception 'Nazwa ekipy musi mieć co najmniej 2 znaki.'; end if;
  if (select count(*) from public.team_members where user_id = auth.uid()) >= 10 then raise exception 'Możesz być najwyżej w 10 ekipach.'; end if;
  insert into public.teams (name, code, owner) values (left(trim(team_name), 40), public.new_team_code(), auth.uid()) returning * into t;
  insert into public.team_members (team_id, user_id) values (t.id, auth.uid());
  t.code_secret := null;
  return t;
end $$;

revoke execute on function public.current_team_code(uuid), public.create_invite(uuid), public.join_team(text),
  public.regen_team_code(uuid), public.create_team(text), public.rolling_code(text, bigint) from public, anon;
grant execute on function public.current_team_code(uuid), public.create_invite(uuid), public.join_team(text),
  public.regen_team_code(uuid), public.create_team(text) to authenticated;
revoke execute on function public.rolling_code(text, bigint) from authenticated;

-- Wyzwalacz Supabase włączający RLS w nowych tabelach nie powinien być wywoływalny z API.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
