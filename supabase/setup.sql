-- Kalorie i serie: wspólne treningi ekipy.
-- Wklej całość w Supabase → SQL Editor → New query i kliknij Run.
-- Można uruchomić ponownie: nic się nie zdubluje.

-- Profile: imię, nazwisko i zdjęcie widoczne dla ekipy
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 90),
  first_name text check (char_length(first_name) <= 40),
  last_name text check (char_length(last_name) <= 50),
  avatar_path text,
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists first_name text check (char_length(first_name) <= 40);
alter table public.profiles add column if not exists last_name text check (char_length(last_name) <= 50);
alter table public.profiles add column if not exists avatar_path text;

-- Opublikowane treningi
create table if not exists public.workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  done_on date not null default current_date,
  gym text check (char_length(gym) <= 80),
  note text check (char_length(note) <= 500),
  photo_path text,
  created_at timestamptz not null default now()
);
create index if not exists workouts_created_idx on public.workouts (created_at desc);

-- Serie w treningu
create table if not exists public.sets (
  id uuid primary key default gen_random_uuid(),
  workout_id uuid not null references public.workouts on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  exercise text not null check (char_length(exercise) between 1 and 60),
  weight numeric not null default 0 check (weight >= 0 and weight < 1000),
  reps int not null check (reps between 1 and 500),
  position int not null default 0
);
create index if not exists sets_workout_idx on public.sets (workout_id);

-- Zasady dostępu: zalogowani widzą wszystko, zmieniać mogą tylko swoje
alter table public.profiles enable row level security;
alter table public.workouts enable row level security;
alter table public.sets enable row level security;

drop policy if exists "czytaj profile" on public.profiles;
create policy "czytaj profile" on public.profiles for select to authenticated using (true);
drop policy if exists "swoj profil" on public.profiles;
create policy "swoj profil" on public.profiles for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "czytaj treningi" on public.workouts;
create policy "czytaj treningi" on public.workouts for select to authenticated using (true);
drop policy if exists "swoje treningi" on public.workouts;
create policy "swoje treningi" on public.workouts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "czytaj serie" on public.sets;
create policy "czytaj serie" on public.sets for select to authenticated using (true);
drop policy if exists "swoje serie" on public.sets;
create policy "swoje serie" on public.sets for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (
    select 1 from public.workouts w where w.id = workout_id and w.user_id = auth.uid()));

-- Zdjęcia: prywatny folder, widoczny tylko dla zalogowanych
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "czytaj zdjecia" on storage.objects;
create policy "czytaj zdjecia" on storage.objects for select to authenticated
  using (bucket_id = 'photos');
drop policy if exists "wgraj swoje zdjecie" on storage.objects;
create policy "wgraj swoje zdjecie" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "usun swoje zdjecie" on storage.objects;
create policy "usun swoje zdjecie" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Kalendarz: planowane treningi (kiedy, w jakich godzinach, jaki trening)
create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  start_time time not null,
  end_time time,
  kind text not null check (char_length(kind) between 1 and 30),
  gym text check (char_length(gym) <= 80),
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  check (end_time is null or end_time > start_time)
);
create index if not exists plans_day_idx on public.plans (day, start_time);

-- Kto dołącza do czyjego treningu
create table if not exists public.plan_joins (
  plan_id uuid not null references public.plans on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (plan_id, user_id)
);

alter table public.plans enable row level security;
alter table public.plan_joins enable row level security;

drop policy if exists "czytaj plany" on public.plans;
create policy "czytaj plany" on public.plans for select to authenticated using (true);
drop policy if exists "swoje plany" on public.plans;
create policy "swoje plany" on public.plans for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "czytaj dolaczenia" on public.plan_joins;
create policy "czytaj dolaczenia" on public.plan_joins for select to authenticated using (true);
drop policy if exists "swoje dolaczenia" on public.plan_joins;
create policy "swoje dolaczenia" on public.plan_joins for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Dostęp aplikacji do tabel (potrzebne, gdy projekt nie nadaje go automatycznie)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.workouts, public.sets, public.plans, public.plan_joins to authenticated;
revoke all on public.profiles, public.workouts, public.sets, public.plans, public.plan_joins from anon;

-- Rodzaj i czas treningu (np. BJJ, 90 min) — trening może nie mieć serii
alter table public.workouts add column if not exists kind text check (char_length(kind) <= 30);
alter table public.workouts add column if not exists duration_min int check (duration_min between 1 and 600);

-- Waga i wzrost w profilu (widoczne dla zalogowanych)
alter table public.profiles add column if not exists weight_kg numeric(5,1) check (weight_kg between 30 and 300);
alter table public.profiles add column if not exists height_cm int check (height_cm between 100 and 250);
alter table public.profiles add column if not exists body_updated_at timestamptz;

-- Automatyczna kopia w chmurze: prywatne dane (posiłki, serie, cele) — widzi je tylko właściciel
create table if not exists public.private_data (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.private_data enable row level security;
drop policy if exists "tylko swoje dane" on public.private_data;
create policy "tylko swoje dane" on public.private_data for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.private_data to authenticated;
revoke all on public.private_data from anon;

-- Filmiki z treningu (do 15 s, do 50 MB) w tym samym folderze co zdjęcia
alter table public.workouts add column if not exists video_path text;
update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm']
  where id = 'photos';

-- Reakcje: lubię to i serce
create table if not exists public.reactions (
  workout_id uuid not null references public.workouts on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('like', 'heart')),
  created_at timestamptz not null default now(),
  primary key (workout_id, user_id, kind)
);
-- Komentarze
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  workout_id uuid not null references public.workouts on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists comments_workout_idx on public.comments (workout_id, created_at);
alter table public.reactions enable row level security;
alter table public.comments enable row level security;
drop policy if exists "czytaj reakcje" on public.reactions;
create policy "czytaj reakcje" on public.reactions for select to authenticated using (true);
drop policy if exists "swoje reakcje" on public.reactions;
create policy "swoje reakcje" on public.reactions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "czytaj komentarze" on public.comments;
create policy "czytaj komentarze" on public.comments for select to authenticated using (true);
drop policy if exists "swoje komentarze" on public.comments;
create policy "swoje komentarze" on public.comments for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.reactions, public.comments to authenticated;
revoke all on public.reactions, public.comments from anon;

-- Powiadomienia push o nowych treningach
alter table public.workouts add column if not exists notified_at timestamptz;
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "swoje subskrypcje" on public.push_subs;
create policy "swoje subskrypcje" on public.push_subs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subs to authenticated;
revoke all on public.push_subs from anon;
-- Klucze do powiadomień (tworzy je sama funkcja notify; niedostępne dla aplikacji)
create table if not exists public.app_secrets (k text primary key, v text not null);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;

-- Dystans dla biegania, roweru, pływania, spaceru
alter table public.workouts add column if not exists distance_km numeric(6,2) check (distance_km > 0 and distance_km < 1000);

-- Plan: kilka siłowni w jednym planie (dłuższe pole gym)
alter table public.plans drop constraint if exists plans_gym_check;
alter table public.plans add constraint plans_gym_check check (char_length(gym) <= 300);

-- Dropset: zrzuty ciężaru w serii, np. [[80,6],[60,6]]
alter table public.sets add column if not exists drops jsonb;

-- Powiadomienia o polubieniach, komentarzach i planach: każde zdarzenie wysyła się tylko raz
create table if not exists public.notif_log (k text primary key, at timestamptz not null default now());
alter table public.notif_log enable row level security;
revoke all on public.notif_log from anon, authenticated;

-- Ekipy (osobne grupy znajomych z kodem zaproszenia): uruchom też plik supabase/teams.sql
-- Posty z jedzeniem: uruchom też plik supabase/meals.sql
