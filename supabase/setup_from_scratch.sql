-- ============================================================
-- tréximo — Setup Completo de Raiz (1-Click para novo projeto Supabase)
-- Cola este ficheiro inteiro no SQL Editor de um projeto Supabase novo e executa.
-- Cria todas as tabelas, índices, triggers, RLS, Realtime e bucket público.
-- ============================================================

-- 1. PROFILES
create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text not null default 'Atleta',
    avatar_url text not null default '',
    username text not null default '',
    height_cm integer not null default 175 check (height_cm > 0),
    weight_kg numeric(5, 1) not null default 70 check (weight_kg > 0),
    pace_avg integer not null default 330 check (pace_avg > 0),
    athlete_level text not null default 'Iniciante',
    current_group_code text not null default 'TRX01',
    role text not null default 'member' check (role in ('member', 'captain')),
    avatar_config jsonb not null default '{"icon":"runner","color":"#CAFF33"}'::jsonb,
    personal_records jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

create index if not exists profiles_group_code_idx
    on public.profiles (current_group_code);

-- 2. CHECKINS
create table if not exists public.checkins (
    id bigint generated always as identity primary key,
    user_id uuid references auth.users (id) on delete cascade,
    group_code text not null,
    name text not null,
    pace text not null,
    training_date date not null default current_date,
    created_at timestamptz not null default now()
);

create index if not exists checkins_group_date_idx
    on public.checkins (group_code, training_date);

create index if not exists checkins_user_id_idx
    on public.checkins (user_id);

-- 3. ROULETTE SPINS (Realtime)
create table if not exists public.roulette_spins (
    group_code text primary key,
    chosen_name text not null,
    photo_url text,
    updated_at timestamptz not null default now()
);

-- Ativar Realtime na tabela roulette_spins
do $$
begin
    if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'roulette_spins'
    ) then
        alter publication supabase_realtime add table public.roulette_spins;
    end if;
end $$;

-- 4. TRAININGS (Home dinâmico)
create table if not exists public.trainings (
    group_code text primary key,
    title text not null default 'TREINO DE TERÇA',
    schedule_time text not null default '19:30',
    location text not null default 'Parque Eduardo VII',
    monthly_km numeric(10, 1) not null default 0 check (monthly_km >= 0),
    monthly_goal_km numeric(10, 1) not null default 1500 check (monthly_goal_km > 0),
    mission_text text,
    updated_by uuid references auth.users (id) on delete set null,
    updated_at timestamptz not null default now()
);

-- 4B. GROUP SCHEDULE (Calendário semanal)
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

-- 4C. RUNS (Tracker GPS)
create table if not exists public.runs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users (id) on delete cascade,
    group_code text not null,
    distance_km numeric(6, 2) not null check (distance_km >= 0),
    duration_sec integer not null check (duration_sec >= 0),
    avg_pace_sec integer not null default 0 check (avg_pace_sec >= 0),
    route_points jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

create index if not exists runs_group_idx
    on public.runs (group_code, created_at desc);

-- 5. POSTS & POST_LIKES (Feed FY real)
create table if not exists public.posts (
    id uuid primary key default gen_random_uuid(),
    group_code text not null,
    author_id uuid references auth.users (id) on delete set null,
    author_name text not null default 'Atleta',
    club_name text not null default 'tréximo Club',
    photo_url text not null,
    distance_km numeric(6, 2) not null default 5.0 check (distance_km >= 0),
    pace_label text not null default '5:15/KM',
    likes_count integer not null default 0 check (likes_count >= 0),
    created_at timestamptz not null default now()
);

create index if not exists posts_created_at_idx
    on public.posts (created_at desc);

create table if not exists public.post_likes (
    post_id uuid not null references public.posts (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (post_id, user_id)
);

create index if not exists post_likes_user_id_idx
    on public.post_likes (user_id);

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

create or replace function public.sync_post_likes_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        update public.posts set likes_count = likes_count + 1 where id = new.post_id;
        return new;
    elsif tg_op = 'DELETE' then
        update public.posts set likes_count = greatest(0, likes_count - 1) where id = old.post_id;
        return old;
    end if;
    return null;
end;
$$;

drop trigger if exists trg_post_likes_insert on public.post_likes;
create trigger trg_post_likes_insert
    after insert on public.post_likes
    for each row execute function public.sync_post_likes_count();

drop trigger if exists trg_post_likes_delete on public.post_likes;
create trigger trg_post_likes_delete
    after delete on public.post_likes
    for each row execute function public.sync_post_likes_count();

-- 6. STORAGE BUCKET PÚBLICO (treximo-photos)
insert into storage.buckets (id, name, public)
values ('treximo-photos', 'treximo-photos', true)
on conflict (id) do update set public = true;

drop policy if exists treximo_photos_public_read on storage.objects;
create policy treximo_photos_public_read on storage.objects
    for select
    to public
    using (bucket_id = 'treximo-photos');

drop policy if exists treximo_photos_auth_upload on storage.objects;
create policy treximo_photos_auth_upload on storage.objects
    for insert
    to authenticated
    with check (bucket_id = 'treximo-photos');

-- 7. ROW LEVEL SECURITY (RLS)
alter table public.profiles enable row level security;
alter table public.checkins enable row level security;
alter table public.roulette_spins enable row level security;
alter table public.trainings enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
    for select to authenticated using (id = (select auth.uid()));

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
    for insert to authenticated with check (id = (select auth.uid()) and role = 'member');

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
    for update to authenticated
    using (id = (select auth.uid()))
    with check (id = (select auth.uid()));

drop policy if exists checkins_select_same_group on public.checkins;
create policy checkins_select_same_group on public.checkins
    for select to authenticated
    using (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = checkins.group_code
        )
    );

drop policy if exists checkins_insert_same_group on public.checkins;
create policy checkins_insert_same_group on public.checkins
    for insert to authenticated
    with check (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = checkins.group_code
        )
    );

drop policy if exists roulette_all_same_group on public.roulette_spins;
create policy roulette_all_same_group on public.roulette_spins
    for all to authenticated
    using (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = roulette_spins.group_code
        )
    )
    with check (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = roulette_spins.group_code
        )
    );

drop policy if exists trainings_all_same_group on public.trainings;
create policy trainings_all_same_group on public.trainings
    for all to authenticated
    using (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = trainings.group_code
        )
    )
    with check (
        exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.current_group_code = trainings.group_code
        )
    );

drop policy if exists posts_select_auth on public.posts;
create policy posts_select_auth on public.posts
    for select to authenticated using (true);

drop policy if exists posts_insert_auth on public.posts;
create policy posts_insert_auth on public.posts
    for insert to authenticated with check (author_id is null or author_id = (select auth.uid()));

drop policy if exists post_likes_own on public.post_likes;
create policy post_likes_own on public.post_likes
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

alter table public.group_schedule enable row level security;
alter table public.post_comments enable row level security;
alter table public.runs enable row level security;

drop policy if exists group_schedule_same_group on public.group_schedule;
create policy group_schedule_same_group on public.group_schedule
    for all to authenticated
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
