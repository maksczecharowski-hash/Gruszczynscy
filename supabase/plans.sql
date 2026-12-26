-- Gruszczyńscy: wybór planu przez założyciela ekipy (pakiet osób + okres płatności).
-- Bezpieczne do uruchomienia wiele razy. Wymaga billing.sql.

-- Pakiet: 5, 10 albo 0 (bez limitu). Puste = dobierany automatycznie wg liczby osób.
alter table public.teams add column if not exists plan_size int check (plan_size in (0, 5, 10));

-- Cena: pakiet × okres (3 mies. = 2,7 × cena miesięczna, 12 mies. = 10 ×).
create or replace function public.plan_price(size int, months int) returns int
  language sql immutable set search_path = public as
$$ select (case size when 5 then 29 when 10 then 49 else 79 end)
        * (case months when 1 then 10 when 3 then 27 else 100 end) / 10 $$;

create table if not exists public.plan_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  size int not null check (size in (0, 5, 10)),
  months int not null check (months in (1, 3, 12)),
  price int not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists plan_requests_team_idx on public.plan_requests (team_id, created_at desc);
alter table public.plan_requests enable row level security;
drop policy if exists "zalozyciel widzi zgloszenia" on public.plan_requests;
create policy "zalozyciel widzi zgloszenia" on public.plan_requests for select to authenticated
  using (team_id in (select id from public.teams where owner = (select auth.uid())));
grant select on public.plan_requests to authenticated;

-- Założyciel wysyła zgłoszenie (cenę liczy baza, nie aplikacja).
create or replace function public.request_plan(tid uuid, size int, months int) returns public.plan_requests
  language plpgsql volatile security definer set search_path = public as
$$ declare t public.teams; n int; r public.plan_requests; begin
  select * into t from public.teams where id = tid;
  if t.id is null or t.owner is distinct from auth.uid() then raise exception 'Plan może wybrać tylko założyciel ekipy.'; end if;
  if size not in (0, 5, 10) or months not in (1, 3, 12) then raise exception 'Nieprawidłowy plan.'; end if;
  select count(*) into n from public.team_members where team_id = tid;
  if size > 0 and n > size then raise exception 'Ekipa ma % osób, a ten pakiet jest do %. Wybierz większy.', n, size; end if;
  update public.plan_requests set status = 'cancelled', decided_at = now() where team_id = tid and status = 'pending';
  insert into public.plan_requests (team_id, user_id, size, months, price)
    values (tid, auth.uid(), size, months, public.plan_price(size, months)) returning * into r;
  return r;
end $$;

create or replace function public.cancel_plan_request(rid uuid) returns void
  language plpgsql volatile security definer set search_path = public as
$$ begin
  update public.plan_requests q set status = 'cancelled', decided_at = now()
    where q.id = rid and q.status = 'pending' and q.team_id in (select id from public.teams where owner = auth.uid());
end $$;

-- Administrator: lista zgłoszeń i decyzje.
create or replace function public.admin_requests()
  returns table (id uuid, team_id uuid, team_name text, members int, size int, months int, price int, created_at timestamptz)
  language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  return query select q.id, q.team_id, t.name, (select count(*)::int from public.team_members m where m.team_id = q.team_id),
    q.size, q.months, q.price, q.created_at
    from public.plan_requests q join public.teams t on t.id = q.team_id where q.status = 'pending' order by q.created_at;
end $$;

create or replace function public.admin_decide(rid uuid, approve boolean) returns timestamptz
  language plpgsql volatile security definer set search_path = public as
$$ declare q public.plan_requests; r timestamptz; begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  select * into q from public.plan_requests where id = rid and status = 'pending';
  if q.id is null then raise exception 'To zgłoszenie jest już zamknięte.'; end if;
  update public.plan_requests set status = case when approve then 'approved' else 'rejected' end, decided_at = now() where id = rid;
  if approve then
    update public.teams set plan_size = q.size,
      paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(months => q.months)
      where id = q.team_id returning paid_until into r;
  end if;
  return r;
end $$;

-- admin_teams z pakietem
drop function if exists public.admin_teams();
create or replace function public.admin_teams()
  returns table (id uuid, name text, members int, owner_name text, paid_until timestamptz, free_forever boolean, created_at timestamptz, plan_size int)
  language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Tylko dla administratora.'; end if;
  return query select t.id, t.name, (select count(*)::int from public.team_members m where m.team_id = t.id),
    coalesce(nullif(trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), ''), p.name), t.paid_until, t.free_forever, t.created_at, t.plan_size
    from public.teams t left join public.profiles p on p.id = t.owner order by t.paid_until nulls first;
end $$;

-- Dołączanie: pilnuje limitu osób w wybranym pakiecie.
create or replace function public.join_team(join_code text) returns public.teams
  language plpgsql security definer set search_path = public as
$$ declare t public.teams;
begin
  if auth.uid() is null then raise exception 'Najpierw się zaloguj.'; end if;
  select * into t from public.teams where code = upper(regexp_replace(coalesce(join_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if t.id is null then raise exception 'Nie ma ekipy z takim kodem. Sprawdź kod.'; end if;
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
  return t;
end $$;

revoke execute on function public.request_plan(uuid, int, int), public.cancel_plan_request(uuid), public.admin_requests(),
  public.admin_decide(uuid, boolean), public.admin_teams(), public.join_team(text) from public, anon;
grant execute on function public.request_plan(uuid, int, int), public.cancel_plan_request(uuid), public.admin_requests(),
  public.admin_decide(uuid, boolean), public.admin_teams(), public.join_team(text), public.plan_price(int, int) to authenticated;
