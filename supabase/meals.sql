-- Posty z jedzeniem w ekipie: posiłki z dnia publikowane jak post (polubienia i komentarze działają tak samo).
-- Nie liczą się do treningów, rankingu ani odznak. Wklej w Supabase → SQL Editor → Run. Można uruchamiać wiele razy.
alter table public.workouts add column if not exists type text not null default 'workout';
alter table public.workouts drop constraint if exists workouts_type_check;
alter table public.workouts add constraint workouts_type_check check (type in ('workout', 'meal'));
alter table public.workouts add column if not exists meals jsonb;
alter table public.workouts drop constraint if exists workouts_meals_check;
alter table public.workouts add constraint workouts_meals_check check (meals is null or (jsonb_typeof(meals) = 'array' and jsonb_array_length(meals) <= 40));
alter table public.workouts add column if not exists meals_goal int check (meals_goal between 0 and 20000);
create index if not exists workouts_team_type_idx on public.workouts (team_id, type, created_at desc);
