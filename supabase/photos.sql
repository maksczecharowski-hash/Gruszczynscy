-- Gruszczyńscy: zdjęcia i filmiki widzi tylko autor i jego ekipa. Wgrane 26.12.2026.
drop policy if exists "czytaj zdjecia" on storage.objects;
create policy "czytaj zdjecia" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or ((storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and public.shares_team(((storage.foldername(name))[1])::uuid))));
