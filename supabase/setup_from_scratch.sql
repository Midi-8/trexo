-- ============================================================
-- tréximo — Setup & Alinhamento Completo (Idempotente)
-- Seguro para correr no SQL Editor tanto num projeto Supabase NOVO
-- como num projeto EXISTENTE: cria tabelas/colunas em falta, índices,
-- triggers, RLS (incluindo update/delete em checkins), Realtime e Storage.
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
    current_group_code text not null default '',
    role text not null default 'member' check (role in ('member', 'captain')),
    avatar_config jsonb not null default '{"icon":"runner","color":"#00E8B2"}'::jsonb,
    personal_records jsonb not null default '{}'::jsonb,
    shoes jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

-- Garantir colunas em tabelas já existentes
alter table public.profiles
    add column if not exists role text not null default 'member'
    check (role in ('member', 'captain'));

alter table public.profiles
    add column if not exists avatar_config jsonb not null default '{"icon":"runner","color":"#00E8B2"}'::jsonb;

alter table public.profiles
    add column if not exists personal_records jsonb not null default '{}'::jsonb;

alter table public.profiles
    add column if not exists shoes jsonb not null default '[]'::jsonb;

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

alter table public.checkins
    add column if not exists user_id uuid references auth.users (id) on delete cascade;

alter table public.checkins
    add column if not exists training_date date not null default current_date;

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
    title text not null default '',
    schedule_time text not null default '',
    location text not null default '',
    monthly_km numeric(10, 1) not null default 0 check (monthly_km >= 0),
    monthly_goal_km numeric(10, 1) not null default 100 check (monthly_goal_km > 0),
    mission_text text,
    torch_holder_name text,
    torch_updated_at timestamptz,
    updated_by uuid references auth.users (id) on delete set null,
    updated_at timestamptz not null default now()
);

alter table public.trainings
    add column if not exists mission_text text;

alter table public.trainings
    add column if not exists torch_holder_name text;

alter table public.trainings
    add column if not exists torch_updated_at timestamptz;

-- 4B. GROUP SCHEDULE (Calendário semanal)
create table if not exists public.group_schedule (
    id uuid primary key default gen_random_uuid(),
    group_code text not null,
    day_short text not null default 'TER',
    title text not null,
    schedule_time text not null default '',
    location text not null default '',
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
    splits jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

alter table public.runs
    add column if not exists route_points jsonb not null default '[]'::jsonb;

alter table public.runs
    add column if not exists splits jsonb not null default '[]'::jsonb;

create index if not exists runs_group_idx
    on public.runs (group_code, created_at desc);

create index if not exists runs_user_idx
    on public.runs (user_id, created_at desc);

-- 5. POSTS, POST_LIKES & POST_COMMENTS (Feed FY real)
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

-- 5B. GROUP MESSAGES (Chat ao vivo do grupo)
create table if not exists public.group_messages (
    id uuid primary key default gen_random_uuid(),
    group_code text not null,
    user_id uuid references auth.users (id) on delete set null,
    author_name text not null default 'Atleta',
    body text not null check (char_length(trim(body)) > 0 and char_length(body) <= 500),
    created_at timestamptz not null default now()
);

create index if not exists group_messages_group_created_idx
    on public.group_messages (group_code, created_at desc);

do $$
begin
    if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'group_messages'
    ) then
        alter publication supabase_realtime add table public.group_messages;
    end if;
end $$;

-- 5C. GROUP POLLS & VOTES (Sondagens ao vivo no chat)
create table if not exists public.group_polls (
    id uuid primary key default gen_random_uuid(),
    group_code text not null,
    user_id uuid references auth.users (id) on delete set null,
    author_name text not null default 'Atleta',
    question text not null check (char_length(trim(question)) > 0 and char_length(question) <= 160),
    options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 4),
    created_at timestamptz not null default now()
);

create index if not exists group_polls_group_created_idx
    on public.group_polls (group_code, created_at desc);

create table if not exists public.group_poll_votes (
    poll_id uuid not null references public.group_polls (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    option_index integer not null check (option_index >= 0 and option_index <= 3),
    created_at timestamptz not null default now(),
    primary key (poll_id, user_id)
);

create index if not exists group_poll_votes_poll_idx
    on public.group_poll_votes (poll_id);

do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_polls'
    ) then
        alter publication supabase_realtime add table public.group_polls;
    end if;

    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_poll_votes'
    ) then
        alter publication supabase_realtime add table public.group_poll_votes;
    end if;
end $$;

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
drop policy if exists treximo_photos_auth_update on storage.objects;
create policy treximo_photos_auth_upload on storage.objects
    for insert
    to authenticated
    with check (
        bucket_id = 'treximo-photos'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

-- 7. ROW LEVEL SECURITY (RLS)
alter table public.profiles enable row level security;
alter table public.checkins enable row level security;
alter table public.roulette_spins enable row level security;
alter table public.trainings enable row level security;
alter table public.group_schedule enable row level security;
alter table public.runs enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.group_messages enable row level security;
alter table public.group_polls enable row level security;
alter table public.group_poll_votes enable row level security;

-- Helpers SECURITY DEFINER (evitam recursão em RLS e protegem role/biometria)
create or replace function public.get_my_group_code()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select current_group_code
    from public.profiles
    where id = (select auth.uid())
    limit 1;
$$;

create or replace function public.get_my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select role
    from public.profiles
    where id = (select auth.uid())
    limit 1;
$$;

create or replace function public.get_group_members()
returns table (
    id uuid,
    full_name text,
    athlete_level text,
    pace_avg integer,
    role text
)
language sql
stable
security definer
set search_path = ''
as $$
    select p.id, p.full_name, p.athlete_level, p.pace_avg, p.role
    from public.profiles p
    where p.current_group_code <> ''
      and p.current_group_code = public.get_my_group_code()
    order by (p.role = 'captain') desc, p.full_name asc;
$$;

grant execute on function public.get_group_members() to authenticated;

create or replace function public.increment_group_monthly_km(delta_km numeric)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_group text;
    v_next numeric;
begin
    if delta_km is null or delta_km <= 0 or delta_km > 250 then
        raise exception 'Valor de distância inválido';
    end if;

    v_group := public.get_my_group_code();
    if v_group is null or v_group = '' then
        return 0;
    end if;

    insert into public.trainings (group_code, title, schedule_time, location, monthly_km, monthly_goal_km, updated_by, updated_at)
    values (v_group, '', '', '', round(delta_km, 1), 100, (select auth.uid()), now())
    on conflict (group_code) do update
        set monthly_km = round(public.trainings.monthly_km + delta_km, 1),
            updated_at = now()
    returning monthly_km into v_next;

    return v_next;
end;
$$;

grant execute on function public.increment_group_monthly_km(numeric) to authenticated;

-- Profiles (apenas próprio, sem auto-promoção de role)
drop policy if exists profiles_select_same_group on public.profiles;
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
    for select to authenticated
    using (id = (select auth.uid()));

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
    for insert to authenticated with check (id = (select auth.uid()) and role = 'member');

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
    for update to authenticated
    using (id = (select auth.uid()))
    with check (
        id = (select auth.uid())
        and role = public.get_my_role()
    );

-- Checkins (leitura no grupo; escrita/remoção apenas pelo próprio user_id)
drop policy if exists checkins_select_same_group on public.checkins;
create policy checkins_select_same_group on public.checkins
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists checkins_insert_same_group on public.checkins;
create policy checkins_insert_same_group on public.checkins
    for insert to authenticated
    with check (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

drop policy if exists checkins_update_same_group on public.checkins;
drop policy if exists checkins_update_own on public.checkins;
create policy checkins_update_own on public.checkins
    for update to authenticated
    using (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    )
    with check (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

drop policy if exists checkins_delete_same_group on public.checkins;
drop policy if exists checkins_delete_own on public.checkins;
create policy checkins_delete_own on public.checkins
    for delete to authenticated
    using (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

-- Roulette Spins (disparo pelo capitão; foto pelo escolhido ou capitão)
drop policy if exists roulette_all_same_group on public.roulette_spins;
drop policy if exists roulette_select_same_group on public.roulette_spins;
create policy roulette_select_same_group on public.roulette_spins
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists roulette_captain_insert on public.roulette_spins;
create policy roulette_captain_insert on public.roulette_spins
    for insert to authenticated
    with check (
        group_code = public.get_my_group_code()
        and public.get_my_role() = 'captain'
    );

drop policy if exists roulette_captain_or_chosen_update on public.roulette_spins;
create policy roulette_captain_or_chosen_update on public.roulette_spins
    for update to authenticated
    using (
        group_code = public.get_my_group_code()
        and (
            public.get_my_role() = 'captain'
            or exists (
                select 1 from public.profiles p
                where p.id = (select auth.uid())
                  and p.full_name = roulette_spins.chosen_name
            )
        )
    )
    with check (
        group_code = public.get_my_group_code()
        and (
            public.get_my_role() = 'captain'
            or (
                roulette_spins.photo_url is not null
                and exists (
                    select 1 from public.profiles p
                    where p.id = (select auth.uid())
                      and p.full_name = roulette_spins.chosen_name
                )
            )
        )
    );

-- Trainings (leitura no grupo; escrita apenas pelo capitão)
drop policy if exists trainings_all_same_group on public.trainings;
drop policy if exists trainings_select_same_group on public.trainings;
create policy trainings_select_same_group on public.trainings
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists trainings_captain_write on public.trainings;
create policy trainings_captain_write on public.trainings
    for all to authenticated
    using (
        group_code = public.get_my_group_code()
        and public.get_my_role() = 'captain'
    )
    with check (
        group_code = public.get_my_group_code()
        and public.get_my_role() = 'captain'
    );

-- Group Schedule (leitura no grupo; escrita apenas pelo capitão)
drop policy if exists group_schedule_same_group on public.group_schedule;
drop policy if exists group_schedule_select_same_group on public.group_schedule;
create policy group_schedule_select_same_group on public.group_schedule
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists group_schedule_captain_write on public.group_schedule;
create policy group_schedule_captain_write on public.group_schedule
    for all to authenticated
    using (
        group_code = public.get_my_group_code()
        and public.get_my_role() = 'captain'
    )
    with check (
        group_code = public.get_my_group_code()
        and public.get_my_role() = 'captain'
    );

-- Runs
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

-- Posts, Likes & Comments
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

drop policy if exists post_comments_select_auth on public.post_comments;
create policy post_comments_select_auth on public.post_comments
    for select to authenticated using (true);

drop policy if exists post_comments_insert_auth on public.post_comments;
create policy post_comments_insert_auth on public.post_comments
    for insert to authenticated
    with check (user_id is null or user_id = (select auth.uid()));

-- Group Messages (Chat ao vivo do mesmo grupo)
drop policy if exists group_messages_select_same_group on public.group_messages;
create policy group_messages_select_same_group on public.group_messages
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists group_messages_insert_same_group on public.group_messages;
create policy group_messages_insert_same_group on public.group_messages
    for insert to authenticated
    with check (
        (user_id is null or user_id = (select auth.uid()))
        and group_code = public.get_my_group_code()
    );

drop policy if exists group_messages_delete_own on public.group_messages;
create policy group_messages_delete_own on public.group_messages
    for delete to authenticated
    using (user_id = (select auth.uid()));

-- Group Polls & Votes
drop policy if exists group_polls_select_same_group on public.group_polls;
create policy group_polls_select_same_group on public.group_polls
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists group_polls_insert_same_group on public.group_polls;
create policy group_polls_insert_same_group on public.group_polls
    for insert to authenticated
    with check (
        (user_id is null or user_id = (select auth.uid()))
        and group_code = public.get_my_group_code()
    );

drop policy if exists group_polls_delete_own on public.group_polls;
create policy group_polls_delete_own on public.group_polls
    for delete to authenticated
    using (user_id = (select auth.uid()));

drop policy if exists group_poll_votes_select_same_group on public.group_poll_votes;
create policy group_poll_votes_select_same_group on public.group_poll_votes
    for select to authenticated
    using (
        exists (
            select 1 from public.group_polls p
            where p.id = group_poll_votes.poll_id
              and p.group_code = public.get_my_group_code()
        )
    );

drop policy if exists group_poll_votes_write_own on public.group_poll_votes;
create policy group_poll_votes_write_own on public.group_poll_votes
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (
        user_id = (select auth.uid())
        and exists (
            select 1 from public.group_polls p
            where p.id = group_poll_votes.poll_id
              and p.group_code = public.get_my_group_code()
        )
    );

-- ============================================================
-- 8. PROMOVER A TUA CONTA A CAPITÃO (descomenta e substitui o email):
-- update public.profiles
-- set role = 'captain'
-- where id = (select id from auth.users where email = 'teu_email@gmail.com');
-- ============================================================
