-- Gruszczyńscy: funkcje ekip tylko dla zalogowanych (wg doradcy bezpieczeństwa Supabase). Wgrane 26.12.2026.
revoke execute on function public.create_team(text), public.join_team(text), public.my_team_ids(), public.new_team_code(), public.regen_team_code(uuid), public.shares_team(uuid) from public, anon;
grant execute on function public.create_team(text), public.join_team(text), public.my_team_ids(), public.regen_team_code(uuid), public.shares_team(uuid) to authenticated;
revoke execute on function public.new_team_code() from authenticated;
