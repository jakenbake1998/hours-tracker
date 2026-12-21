-- Hours Tracker update 2: overtime + notes. Paste into Supabase → SQL Editor → Run. Safe to run twice.
alter table public.jobs    add column if not exists notes text;
alter table public.jobs    add column if not exists overtime jsonb;   -- {"auto": true, "after1": 10, "rate1": 1.5, "after2": 12, "rate2": 2}
alter table public.entries add column if not exists ot_rate numeric;  -- whole entry at this multiplier (rush, weekend), e.g. 1.5
notify pgrst, 'reload schema';
select 'Hours Tracker update 2 ready' as result;
