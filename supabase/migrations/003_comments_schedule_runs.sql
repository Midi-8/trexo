-- ============================================================
-- tréximo — Migração 003: Comentários (post_comments), Calendário Semanal
-- (group_schedule), Corridas (runs) e Missão Personalizada em trainings
-- ============================================================

-- 1. Missão personalizada do grupo em trainings
alter table public.trainings
    add column if not exists mission_text text;

-- 2. Calendário semanal de treinos por grupo
create table if not exists public.group_schedule (
    id uuid primary key default gen_random_uuid(),
    group_code text not null,
    day_short text not null default 'TER',
    title text not null,
    schedule_time text not null default '19:30',
    location text not null default 'Parque Eduardo VII',
    sort_order integer not null default 0,
    created_at timestamptz not null default now()
);

create index if not exists group_schedule_group_idx
    on public.group_schedule (group_code, sort_order);

-- 3. Comentários em posts do Feed FY
create table if not exists public.post_comments (
    id uuid primary key default gen_random_uuid(),
    post_id uuid not null references public.posts (id) on delete cascade,
    user_id uuid references auth.users (id) on delete set null,
    author_name text not null default 'Atleta',
    body text not null check (char_length(trim(body)) > 0 and char_length(body) <= 280),
    created_at timestamptz not null default now()
);

create index if not exists post_comments_post_id_idx
    on public.post_comments (post_id, created_at asc);

-- 4. Registo de corridas GPS (Run Tracker)
create table if not exists public.runs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users (id) on delete cascade,
    group_code text not null,
    distance_km numeric(6, 2) not null check (distance_km >= 0),
    duration_sec integer not null check (duration_sec >= 0),
    avg_pace_sec integer not null default 0 check (avg_pace_sec >= 0),
    created_at timestamptz not null default now()
);

create index if not exists runs_group_idx
    on public.runs (group_code, created_at desc);

create index if not exists runs_user_idx
    on public.runs (user_id, created_at desc);

-- 5. RLS
alter table public.group_schedule enable row level security;
alter table public.post_comments enable row level security;
alter table public.runs enable row level security;

drop policy if exists group_schedule_same_group on public.group_schedule;
create policy group_schedule_same_group on public.group_schedule
    for all
    to authenticated
    using (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = group_schedule.group_code
        )
    )
    with check (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = group_schedule.group_code
        )
    );

drop policy if exists post_comments_select_auth on public.post_comments;
create policy post_comments_select_auth on public.post_comments
    for select to authenticated using (true);

drop policy if exists post_comments_insert_auth on public.post_comments;
create policy post_comments_insert_auth on public.post_comments
    for insert to authenticated
    with check (user_id is null or user_id = (select auth.uid()));

drop policy if exists runs_select_same_group on public.runs;
create policy runs_select_same_group on public.runs
    for select to authenticated
    using (
        user_id = (select auth.uid())
        or exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = runs.group_code
        )
    );

drop policy if exists runs_insert_own on public.runs;
create policy runs_insert_own on public.runs
    for insert to authenticated
    with check (user_id is null or user_id = (select auth.uid()));
