-- ============================================================
-- tréximo — Migração 002: Home Dinâmico (trainings), Feed Real (posts & post_likes)
-- Executar no SQL Editor do Supabase (requer as tabelas base profiles/checkins/roulette_spins).
-- ============================================================

-- 1. Tabela de treinos e métricas por grupo (Home 100% dinâmico)
create table if not exists public.trainings (
    group_code text primary key,
    title text not null default 'TREINO DE TERÇA',
    schedule_time text not null default '19:30',
    location text not null default 'Parque Eduardo VII',
    monthly_km numeric(10, 1) not null default 0 check (monthly_km >= 0),
    monthly_goal_km numeric(10, 1) not null default 1500 check (monthly_goal_km > 0),
    updated_by uuid references auth.users (id) on delete set null,
    updated_at timestamptz not null default now()
);

-- 2. Tabela de posts do Feed FY (fotos da roleta e treinos)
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

create index if not exists posts_group_code_idx
    on public.posts (group_code, created_at desc);

-- 3. Tabela de likes por utilizador (impede likes duplicados)
create table if not exists public.post_likes (
    post_id uuid not null references public.posts (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (post_id, user_id)
);

create index if not exists post_likes_user_id_idx
    on public.post_likes (user_id);

-- Trigger para manter posts.likes_count sincronizado automaticamente
create or replace function public.sync_post_likes_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        update public.posts
        set likes_count = likes_count + 1
        where id = new.post_id;
        return new;
    elsif tg_op = 'DELETE' then
        update public.posts
        set likes_count = greatest(0, likes_count - 1)
        where id = old.post_id;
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

-- 4. Ativar RLS
alter table public.trainings enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;

-- Políticas para trainings
drop policy if exists trainings_select_same_group on public.trainings;
create policy trainings_select_same_group on public.trainings
    for select
    to authenticated
    using (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = trainings.group_code
        )
    );

drop policy if exists trainings_upsert_group_member on public.trainings;
create policy trainings_upsert_group_member on public.trainings
    for all
    to authenticated
    using (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = trainings.group_code
        )
    )
    with check (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = trainings.group_code
        )
    );

-- Políticas para posts (Feed FY visível a todos os atletas autenticados)
drop policy if exists posts_select_authenticated on public.posts;
create policy posts_select_authenticated on public.posts
    for select
    to authenticated
    using (true);

drop policy if exists posts_insert_authenticated on public.posts;
create policy posts_insert_authenticated on public.posts
    for insert
    to authenticated
    with check (
        author_id is null or author_id = (select auth.uid())
    );

-- Políticas para post_likes
drop policy if exists post_likes_select_own on public.post_likes;
create policy post_likes_select_own on public.post_likes
    for select
    to authenticated
    using (user_id = (select auth.uid()));

drop policy if exists post_likes_insert_own on public.post_likes;
create policy post_likes_insert_own on public.post_likes
    for insert
    to authenticated
    with check (user_id = (select auth.uid()));

drop policy if exists post_likes_delete_own on public.post_likes;
create policy post_likes_delete_own on public.post_likes
    for delete
    to authenticated
    using (user_id = (select auth.uid()));
