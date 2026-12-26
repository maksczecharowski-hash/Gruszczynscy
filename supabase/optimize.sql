-- Gruszczyńscy: optymalizacja bazy (wg zasad Supabase Postgres Best Practices).
-- Wgrane do bazy 26.12.2026.
-- Bezpieczne do uruchomienia wiele razy. Nie zmienia tego, kto co widzi: tylko przyspiesza.
-- Wymaga wcześniejszego setup.sql i teams.sql.

-- 1) RLS: auth.uid() liczone raz na zapytanie, a nie dla każdego wiersza.
drop policy if exists "czytaj profile" on public.profiles;
create policy "czytaj profile" on public.profiles for select to authenticated using (id = (select auth.uid()) or public.shares_team(id));
drop policy if exists "swoj profil" on public.profiles;
create policy "swoj profil" on public.profiles for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
drop policy if exists "czytaj treningi" on public.workouts;
create policy "czytaj treningi" on public.workouts for select to authenticated
  using (user_id = (select auth.uid()) or team_id in (select public.my_team_ids()));
drop policy if exists "swoje treningi" on public.workouts;
create policy "swoje treningi" on public.workouts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (team_id is null or team_id in (select public.my_team_ids())));
drop policy if exists "swoje serie" on public.sets;
create policy "swoje serie" on public.sets for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.workouts w where w.id = workout_id and w.user_id = (select auth.uid())));
drop policy if exists "wgraj swoje zdjecie" on storage.objects;
create policy "wgraj swoje zdjecie" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "usun swoje zdjecie" on storage.objects;
create policy "usun swoje zdjecie" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "czytaj plany" on public.plans;
create policy "czytaj plany" on public.plans for select to authenticated
  using (user_id = (select auth.uid()) or team_id in (select public.my_team_ids()));
drop policy if exists "swoje plany" on public.plans;
create policy "swoje plany" on public.plans for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (team_id is null or team_id in (select public.my_team_ids())));
drop policy if exists "swoje dolaczenia" on public.plan_joins;
create policy "swoje dolaczenia" on public.plan_joins for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.plans p where p.id = plan_id));
drop policy if exists "tylko swoje dane" on public.private_data;
create policy "tylko swoje dane" on public.private_data for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "swoje reakcje" on public.reactions;
create policy "swoje reakcje" on public.reactions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.workouts w where w.id = workout_id));
drop policy if exists "swoje komentarze" on public.comments;
create policy "swoje komentarze" on public.comments for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.workouts w where w.id = workout_id));
drop policy if exists "swoje subskrypcje" on public.push_subs;
create policy "swoje subskrypcje" on public.push_subs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "zalozyciel zmienia" on public.teams;
create policy "zalozyciel zmienia" on public.teams for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
drop policy if exists "wyjscie z ekipy" on public.team_members;
create policy "wyjscie z ekipy" on public.team_members for delete to authenticated
  using (user_id = (select auth.uid()) or team_id in (select id from public.teams where owner = (select auth.uid())));

-- 2) Indeksy na kolumnach używanych w zasadach RLS i w historii profilu.
create index if not exists workouts_user_idx on public.workouts (user_id, created_at desc);
create index if not exists sets_user_idx on public.sets (user_id);
create index if not exists plans_user_idx on public.plans (user_id);
create index if not exists plan_joins_user_idx on public.plan_joins (user_id);
create index if not exists reactions_user_idx on public.reactions (user_id);
create index if not exists comments_user_idx on public.comments (user_id);
create index if not exists push_subs_user_idx on public.push_subs (user_id);
create index if not exists teams_owner_idx on public.teams (owner);

