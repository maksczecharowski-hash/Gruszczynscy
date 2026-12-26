-- Gruszczyńscy: płatny dostęp dla ekip (30 dni próbnych, potem opłata za ekipę miesięcznie).
-- Bezpieczne do uruchomienia wiele razy. Wymaga teams.sql.
-- Administratora dopisuje się osobno: insert into public.app_admins(user_id) values ('<id konta>');

-- 1) Stan opłaty ekipy
alter table public.teams add column if not exists paid_until timestamptz default (now() + interval '30 days');
alter table public.teams alter column paid_until set default (now() + interval '30 days');
alter table public.teams add column if not exists free_forever boolean not null default false;
update public.teams set paid_until = now() + interval '30 days' where paid_until is null;

-- Członkowie nie mogą sami zmienić opłaty: założyciel może zmieniać tylko nazwę.
revoke update on public.teams from authenticated;
grant update (name) on public.teams to authenticated;

-- 2) Administrator i ustawienia aplikacji
create table if not exists public.app_admins (user_id uuid primary key references auth.users on delete cascade);
alter table public.app_admins enable row level security;
drop policy if exists "czy jestem adminem" on public.app_admins;
create policy "czy jestem adminem" on public.app_admins for select to authenticated using (user_id = (select auth.uid()));
grant select on public.app_admins to authenticated;

create table if not exists public.app_settings (k text primary key, v text not null default '');
alter table public.app_settings enable row level security;
drop policy if exists "czytaj ustawienia" on public.app_settings;
create policy "czytaj ustawienia" on public.app_settings for select to authenticated using (true);
grant select on public.app_settings to authenticated;
insert into public.app_settings(k, v) values ('pay_info', '') on conflict (k) do nothing;

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.app_admins where user_id = auth.uid()) $$;

-- 3) Aktywne ekipy (opłacone, w okresie próbnym albo darmowe)
create or replace function public.my_active_team_ids() returns setof uuid
  language sql stable security definer set search_path = public as
$$ select m.team_id from public.team_members m join public.teams t on t.id = m.team_id
   where m.user_id = auth.uid() and (t.free_forever or t.paid_until > now()) $$;

create or replace function public.shares_active_team(other uuid) returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.team_members a join public.team_members b on a.team_id = b.team_id
                  join public.teams t on t.id = a.team_id
                  where a.user_id = auth.uid() and b.user_id = other and (t.free_forever or t.paid_until > now())) $$;

-- Treści ekipy (posty, plany, zdjęcia) tylko w aktywnych ekipach. Swoje dane zawsze widać.
drop policy if exists "czytaj treningi" on public.workouts;
create policy "czytaj treningi" on public.workouts for select to authenticated
  using (user_id = (select auth.uid()) or team_id in (select public.my_active_team_ids()));
drop policy if exists "swoje treningi" on public.workouts;
create policy "swoje treningi" on public.workouts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (team_id is null or team_id in (select public.my_active_team_ids())));
drop policy if exists "czytaj plany" on public.plans;
create policy "czytaj plany" on public.plans for select to authenticated
  using (user_id = (select auth.uid()) or team_id in (select public.my_active_team_ids()));
drop policy if exists "swoje plany" on public.plans;
create policy "swoje plany" on public.plans for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (team_id is null or team_id in (select public.my_active_team_ids())));
drop policy if exists "czytaj zdjecia" on storage.objects;
create policy "czytaj zdjecia" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or ((storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and public.shares_active_team(((storage.foldername(name))[1])::uuid))));

-- 4) Funkcje administratora
create or replace function public.admin_teams()
  returns table (id uuid, name text, members int, owner_name text, paid_until timestamptz, free_forever boolean, created_at timestamptz)
  language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  return query select t.id, t.name, (select count(*)::int from public.team_members m where m.team_id = t.id),
    coalesce(nullif(trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), ''), p.name), t.paid_until, t.free_forever, t.created_at
    from public.teams t left join public.profiles p on p.id = t.owner order by t.paid_until nulls first;
end $$;

create or replace function public.admin_extend(tid uuid, days int) returns timestamptz
  language plpgsql volatile security definer set search_path = public as
$$ declare r timestamptz; begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  if days < -400 or days > 400 then raise exception 'Za duża zmiana.'; end if;
  update public.teams set paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(days => days)
    where id = tid returning paid_until into r;
  return r;
end $$;

create or replace function public.admin_set_free(tid uuid, on_off boolean) returns void
  language plpgsql volatile security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  update public.teams set free_forever = on_off where id = tid;
end $$;

create or replace function public.admin_set_pay_info(info text) returns void
  language plpgsql volatile security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  insert into public.app_settings(k, v) values ('pay_info', left(coalesce(info, ''), 500))
    on conflict (k) do update set v = excluded.v;
end $$;

revoke execute on function public.is_admin(), public.my_active_team_ids(), public.shares_active_team(uuid),
  public.admin_teams(), public.admin_extend(uuid, int), public.admin_set_free(uuid, boolean), public.admin_set_pay_info(text) from public, anon;
grant execute on function public.is_admin(), public.my_active_team_ids(), public.shares_active_team(uuid),
  public.admin_teams(), public.admin_extend(uuid, int), public.admin_set_free(uuid, boolean), public.admin_set_pay_info(text) to authenticated;
