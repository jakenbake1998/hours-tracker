-- Hours Tracker: database setup. Paste all of this into Supabase → SQL Editor → Run. Safe to run twice.

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text,
  color text,
  created_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  title text not null,
  billing text not null default 'flat' check (billing in ('flat','hourly','none')),
  fee numeric,
  rate numeric,
  status text not null default 'unpaid' check (status in ('paid','unpaid','partial','never')),
  owed_left numeric,
  legacy_name text unique,
  created_at timestamptz not null default now()
);

create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  start_at timestamptz not null,
  end_at timestamptz,            -- empty while clocked in
  breaks jsonb not null default '[]'::jsonb,  -- [{"start": iso, "end": iso or null}]
  comment text,
  legacy_key text unique,
  created_at timestamptz not null default now()
);
create index if not exists entries_job_idx on public.entries(job_id);
create index if not exists entries_start_idx on public.entries(start_at desc);

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb
);


-- update 2: overtime + notes
alter table public.jobs    add column if not exists notes text;
alter table public.jobs    add column if not exists overtime jsonb;
alter table public.entries add column if not exists ot_rate numeric;

-- Only the first account ever created (Jake's) can see or change anything.
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select auth.uid() is not null
     and auth.uid() = (select id from auth.users order by created_at asc limit 1);
$$;
revoke all on function public.is_owner() from public;
grant execute on function public.is_owner() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['clients','jobs','entries','settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

select 'Hours Tracker tables ready' as result;
