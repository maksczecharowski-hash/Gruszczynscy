-- EKIPY: każda grupa znajomych ma własną ekipę z kodem zaproszenia.
-- Widzisz tylko ludzi, treningi i plany ze swoich ekip. Wklej całość w Supabase → SQL Editor → Run.
-- Można uruchamiać wiele razy (nic się nie zdubluje).

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 40),
  code text not null unique check (code ~ '^[A-Z0-9]{6,10}$'),
  owner uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.team_members (
  team_id uuid not null references public.teams on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index if not exists team_members_user_idx on public.team_members (user_id);
alter table public.workouts add column if not exists team_id uuid references public.teams on delete cascade;
alter table public.plans add column if not exists team_id uuid references public.teams on delete cascade;
create index if not exists workouts_team_idx on public.workouts (team_id, created_at desc);
create index if not exists plans_team_idx on public.plans (team_id, day);

-- Pomocnicze (security definer, żeby zasady dostępu nie odwoływały się same do siebie)
create or replace function public.my_team_ids() returns setof uuid
  language sql stable security definer set search_path = public as
$$ select team_id from public.team_members where user_id = auth.uid() $$;
create or replace function public.shares_team(other uuid) returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.team_members a join public.team_members b on a.team_id = b.team_id
                  where a.user_id = auth.uid() and b.user_id = other) $$;
create or replace function public.new_team_code() returns text
  language plpgsql volatile security definer set search_path = public as
$$ declare abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text;
begin
  loop
    c := '';
    for i in 1..6 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from public.teams where code = c);
  end loop;
  return c;
end $$;
revoke all on function public.my_team_ids(), public.shares_team(uuid), public.new_team_code() from public;
grant execute on function public.my_team_ids(), public.shares_team(uuid) to authenticated;

-- Stwórz ekipę (zakładający od razu w niej jest)
create or replace function public.create_team(team_name text) returns public.teams
  language plpgsql security definer set search_path = public as
$$ declare t public.teams;
begin
  if auth.uid() is null then raise exception 'Najpierw się zaloguj.'; end if;
  if char_length(trim(coalesce(team_name, ''))) < 2 then raise exception 'Nazwa ekipy musi mieć co najmniej 2 znaki.'; end if;
  if (select count(*) from public.team_members where user_id = auth.uid()) >= 10 then raise exception 'Możesz być najwyżej w 10 ekipach.'; end if;
  insert into public.teams (name, code, owner) values (left(trim(team_name), 40), public.new_team_code(), auth.uid()) returning * into t;
  insert into public.team_members (team_id, user_id) values (t.id, auth.uid());
  return t;
end $$;
-- Dołącz kodem
create or replace function public.join_team(join_code text) returns public.teams
  language plpgsql security definer set search_path = public as
$$ declare t public.teams;
begin
  if auth.uid() is null then raise exception 'Najpierw się zaloguj.'; end if;
  select * into t from public.teams where code = upper(regexp_replace(coalesce(join_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if t.id is null then raise exception 'Nie ma ekipy z takim kodem. Sprawdź kod.'; end if;
  if not exists (select 1 from public.team_members where team_id = t.id and user_id = auth.uid())
     and (select count(*) from public.team_members where user_id = auth.uid()) >= 10 then
    raise exception 'Możesz być najwyżej w 10 ekipach.';
  end if;
  insert into public.team_members (team_id, user_id) values (t.id, auth.uid()) on conflict do nothing;
  return t;
end $$;
-- Nowy kod (tylko założyciel; stary kod przestaje działać)
create or replace function public.regen_team_code(tid uuid) returns text
  language plpgsql security definer set search_path = public as
$$ declare c text;
begin
  if not exists (select 1 from public.teams where id = tid and owner = auth.uid()) then raise exception 'Tylko założyciel ekipy może zmienić kod.'; end if;
  c := public.new_team_code();
  update public.teams set code = c where id = tid;
  return c;
end $$;
revoke all on function public.create_team(text), public.join_team(text), public.regen_team_code(uuid) from public;
grant execute on function public.create_team(text), public.join_team(text), public.regen_team_code(uuid) to authenticated;

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
drop policy if exists "moje ekipy" on public.teams;
create policy "moje ekipy" on public.teams for select to authenticated using (id in (select public.my_team_ids()));
drop policy if exists "zalozyciel zmienia" on public.teams;
create policy "zalozyciel zmienia" on public.teams for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists "czlonkowie moich ekip" on public.team_members;
create policy "czlonkowie moich ekip" on public.team_members for select to authenticated using (team_id in (select public.my_team_ids()));
drop policy if exists "wyjscie z ekipy" on public.team_members;
create policy "wyjscie z ekipy" on public.team_members for delete to authenticated
  using (user_id = auth.uid() or team_id in (select id from public.teams where owner = auth.uid()));
grant select, update on public.teams to authenticated;
grant select, delete on public.team_members to authenticated;
revoke all on public.teams, public.team_members from anon;

-- Widoczność: tylko w obrębie wspólnych ekip
drop policy if exists "czytaj profile" on public.profiles;
create policy "czytaj profile" on public.profiles for select to authenticated using (id = auth.uid() or public.shares_team(id));

drop policy if exists "czytaj treningi" on public.workouts;
create policy "czytaj treningi" on public.workouts for select to authenticated
  using (user_id = auth.uid() or team_id in (select public.my_team_ids()));
drop policy if exists "swoje treningi" on public.workouts;
create policy "swoje treningi" on public.workouts for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and (team_id is null or team_id in (select public.my_team_ids())));

drop policy if exists "czytaj serie" on public.sets;
create policy "czytaj serie" on public.sets for select to authenticated
  using (exists (select 1 from public.workouts w where w.id = workout_id));

drop policy if exists "czytaj plany" on public.plans;
create policy "czytaj plany" on public.plans for select to authenticated
  using (user_id = auth.uid() or team_id in (select public.my_team_ids()));
drop policy if exists "swoje plany" on public.plans;
create policy "swoje plany" on public.plans for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and (team_id is null or team_id in (select public.my_team_ids())));

drop policy if exists "czytaj dolaczenia" on public.plan_joins;
create policy "czytaj dolaczenia" on public.plan_joins for select to authenticated
  using (exists (select 1 from public.plans p where p.id = plan_id));
drop policy if exists "swoje dolaczenia" on public.plan_joins;
create policy "swoje dolaczenia" on public.plan_joins for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.plans p where p.id = plan_id));

drop policy if exists "czytaj reakcje" on public.reactions;
create policy "czytaj reakcje" on public.reactions for select to authenticated
  using (exists (select 1 from public.workouts w where w.id = workout_id));
drop policy if exists "swoje reakcje" on public.reactions;
create policy "swoje reakcje" on public.reactions for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.workouts w where w.id = workout_id));

drop policy if exists "czytaj komentarze" on public.comments;
create policy "czytaj komentarze" on public.comments for select to authenticated
  using (exists (select 1 from public.workouts w where w.id = workout_id));
drop policy if exists "swoje komentarze" on public.comments;
create policy "swoje komentarze" on public.comments for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.workouts w where w.id = workout_id));

-- Obecne dane trafiają do pierwszej ekipy „Gruszczyńscy” (tylko raz, gdy nie ma jeszcze żadnej ekipy)
do $$ declare t uuid;
begin
  if not exists (select 1 from public.teams) and exists (select 1 from public.profiles) then
    insert into public.teams (name, code, owner)
      values ('Gruszczyńscy', public.new_team_code(), (select id from public.profiles order by created_at limit 1))
      returning id into t;
    insert into public.team_members (team_id, user_id) select t, id from public.profiles on conflict do nothing;
    update public.workouts set team_id = t where team_id is null;
    update public.plans set team_id = t where team_id is null;
  end if;
end $$;
