-- ============================================================
-- trexo — Setup & Alinhamento Completo (Idempotente)
-- Seguro para correr no SQL Editor tanto num projeto Supabase NOVO
-- como num projeto EXISTENTE: cria tabelas/colunas em falta, índices,
-- triggers, RLS (incluindo update/delete em checkins), Realtime e Storage.
-- ============================================================

-- 1. PROFILES
create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text not null default 'Atleta',
    first_name text not null default '',
    last_name text not null default '',
    nickname text not null default '',
    nationality text not null default '',
    birth_date date,
    avatar_url text not null default '',
    username text not null default '',
    height_cm integer check (height_cm is null or height_cm > 0),
    weight_kg numeric(5, 1) check (weight_kg is null or weight_kg > 0),
    pace_avg integer not null default 330 check (pace_avg > 0),
    athlete_level text not null default 'Iniciante',
    current_group_code text not null default '',
    role text not null default 'member' check (role in ('member', 'admin', 'owner', 'captain')),
    avatar_config jsonb not null default '{"icon":"initials","color":"#145EFF","photoUrl":""}'::jsonb,
    personal_records jsonb not null default '{}'::jsonb,
    shoes jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

-- Garantir colunas em tabelas já existentes
alter table public.profiles
    drop constraint if exists profiles_role_check;

alter table public.profiles
    add column if not exists role text not null default 'member';

alter table public.profiles
    add constraint profiles_role_check
    check (role in ('member', 'admin', 'owner', 'captain'));

-- Altura e Peso opcionais no onboarding (editáveis no Perfil de Atleta)
alter table public.profiles
    alter column height_cm drop not null,
    alter column height_cm drop default,
    alter column weight_kg drop not null,
    alter column weight_kg drop default;

alter table public.profiles
    drop constraint if exists profiles_height_cm_check,
    drop constraint if exists profiles_weight_kg_check;

alter table public.profiles
    add constraint profiles_height_cm_check
        check (height_cm is null or (height_cm >= 100 and height_cm <= 250)),
    add constraint profiles_weight_kg_check
        check (weight_kg is null or (weight_kg >= 30 and weight_kg <= 220));

-- 1B. GROUPS & GROUP_MEMBERS
create table if not exists public.groups (
    code text primary key,
    name text not null,
    created_by uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now()
);

create table if not exists public.group_members (
    group_code text not null references public.groups (code) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    role text not null default 'member' check (role in ('owner', 'admin', 'member')),
    joined_at timestamptz not null default now(),
    primary key (group_code, user_id)
);

create index if not exists group_members_user_idx
    on public.group_members (user_id);

create index if not exists group_members_group_role_idx
    on public.group_members (group_code, role);

alter table public.profiles
    add column if not exists avatar_config jsonb not null default '{"icon":"runner","color":"#00D68F"}'::jsonb;

alter table public.profiles
    add column if not exists personal_records jsonb not null default '{}'::jsonb;

alter table public.profiles
    add column if not exists shoes jsonb not null default '[]'::jsonb;

alter table public.profiles
    add column if not exists first_name text not null default '',
    add column if not exists last_name text not null default '',
    add column if not exists nickname text not null default '',
    add column if not exists nationality text not null default '',
    add column if not exists birth_date date;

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

create index if not exists checkins_group_user_idx
    on public.checkins (group_code, user_id);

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
    location_lat double precision,
    location_lng double precision,
    updated_by uuid references auth.users (id) on delete set null,
    updated_at timestamptz not null default now()
);

alter table public.trainings
    add column if not exists mission_text text;

alter table public.trainings
    add column if not exists torch_holder_name text;

alter table public.trainings
    add column if not exists torch_updated_at timestamptz;

alter table public.trainings
    add column if not exists location_lat double precision,
    add column if not exists location_lng double precision;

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
    club_name text not null default 'Trexo Club',
    photo_url text not null,
    distance_km numeric(6, 2) not null default 5.0 check (distance_km >= 0),
    pace_label text not null default '5:15/KM',
    challenge_prompt text,
    is_late boolean not null default false,
    late_by_sec integer not null default 0 check (late_by_sec >= 0),
    captured_at timestamptz,
    likes_count integer not null default 0 check (likes_count >= 0),
    created_at timestamptz not null default now()
);

alter table public.posts
    add column if not exists challenge_prompt text,
    add column if not exists is_late boolean not null default false,
    add column if not exists late_by_sec integer not null default 0,
    add column if not exists captured_at timestamptz;

create index if not exists posts_created_at_idx
    on public.posts (created_at desc);

create index if not exists posts_group_created_idx
    on public.posts (group_code, created_at desc);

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

-- 6. STORAGE BUCKET PÚBLICO (treximo-photos, máx 5 MB, apenas imagens)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'treximo-photos',
    'treximo-photos',
    true,
    5242880,
    array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
    set public = true,
        file_size_limit = 5242880,
        allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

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

drop policy if exists treximo_photos_delete_own on storage.objects;
create policy treximo_photos_delete_own on storage.objects
    for delete
    to authenticated
    using (
        bucket_id = 'treximo-photos'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

-- 7. ROW LEVEL SECURITY (RLS)
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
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

create or replace function public.get_my_group_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(
        (
            select gm.role
            from public.group_members gm
            join public.profiles p on p.id = gm.user_id
            where gm.user_id = (select auth.uid())
              and gm.group_code = p.current_group_code
            limit 1
        ),
        (
            select p.role
            from public.profiles p
            where p.id = (select auth.uid())
            limit 1
        ),
        'member'
    );
$$;

create or replace function public.is_group_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.get_my_group_role() in ('owner', 'admin', 'captain');
$$;

grant execute on function public.get_my_group_role() to authenticated;
grant execute on function public.is_group_admin() to authenticated;

drop function if exists public.get_group_members();
create or replace function public.get_group_members()
returns table (
    id uuid,
    full_name text,
    athlete_level text,
    pace_avg integer,
    role text,
    avatar_url text,
    avatar_config jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
    select
        p.id,
        p.full_name,
        p.athlete_level,
        p.pace_avg,
        coalesce(gm.role, p.role, 'member') as role,
        p.avatar_url,
        p.avatar_config
    from public.profiles p
    left join public.group_members gm
        on gm.user_id = p.id and gm.group_code = p.current_group_code
    where p.current_group_code <> ''
      and p.current_group_code = public.get_my_group_code()
    order by
        case coalesce(gm.role, p.role, 'member')
            when 'owner' then 0
            when 'captain' then 0
            when 'admin' then 1
            else 2
        end asc,
        p.full_name asc;
$$;

grant execute on function public.get_group_members() to authenticated;

create or replace function public.get_my_group_info()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_code text;
    v_name text;
    v_created_by uuid;
    v_role text;
    v_count integer;
begin
    if v_uid is null then return null; end if;
    select current_group_code into v_code from public.profiles where id = v_uid limit 1;
    if coalesce(trim(v_code), '') = '' then return null; end if;
    select g.name, g.created_by into v_name, v_created_by from public.groups g where g.code = v_code limit 1;
    v_role := public.get_my_group_role();
    select count(*)::integer into v_count from public.group_members gm where gm.group_code = v_code;
    return jsonb_build_object(
        'code', v_code,
        'name', coalesce(v_name, 'Grupo ' || v_code),
        'created_by', v_created_by,
        'my_role', coalesce(v_role, 'member'),
        'members_count', coalesce(v_count, 1)
    );
end;
$$;

grant execute on function public.get_my_group_info() to authenticated;

create or replace function public.create_group(p_name text, p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_name text := trim(coalesce(p_name, ''));
    v_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '[^A-Za-z0-9_-]', '', 'g'));
    v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    v_i integer;
    v_attempts integer := 0;
begin
    if v_uid is null then raise exception 'Sessão inválida.'; end if;
    if char_length(v_name) < 2 or char_length(v_name) > 48 then
        raise exception 'O nome do grupo deve ter entre 2 e 48 caracteres.';
    end if;
    if v_code <> '' then
        v_code := left(v_code, 16);
        if char_length(v_code) < 3 then raise exception 'O código do grupo deve ter pelo menos 3 caracteres.'; end if;
        if exists (select 1 from public.groups g where g.code = v_code) then
            raise exception 'Este código de grupo já está em uso.';
        end if;
    else
        loop
            v_attempts := v_attempts + 1;
            v_code := 'TRX';
            for v_i in 1..4 loop
                v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::integer, 1);
            end loop;
            exit when not exists (select 1 from public.groups g where g.code = v_code);
            if v_attempts > 20 then raise exception 'Não foi possível gerar um código único.'; end if;
        end loop;
    end if;
    insert into public.groups (code, name, created_by) values (v_code, v_name, v_uid);
    insert into public.group_members (group_code, user_id, role) values (v_code, v_uid, 'owner')
        on conflict (group_code, user_id) do update set role = 'owner';
    update public.profiles set current_group_code = v_code, role = 'owner' where id = v_uid;
    return public.get_my_group_info();
end;
$$;

grant execute on function public.create_group(text, text) to authenticated;

create or replace function public.join_group(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '[^A-Za-z0-9_-]', '', 'g'));
    v_role text;
begin
    if v_uid is null then raise exception 'Sessão inválida.'; end if;
    if v_code = '' then raise exception 'Indica o código do grupo.'; end if;
    if not exists (select 1 from public.groups g where g.code = v_code) then
        raise exception 'Grupo não encontrado. Confirma o código com quem te convidou.';
    end if;
    insert into public.group_members (group_code, user_id, role) values (v_code, v_uid, 'member')
        on conflict (group_code, user_id) do nothing;
    select gm.role into v_role from public.group_members gm where gm.group_code = v_code and gm.user_id = v_uid limit 1;
    update public.profiles set current_group_code = v_code, role = coalesce(v_role, 'member') where id = v_uid;
    return public.get_my_group_info();
end;
$$;

grant execute on function public.join_group(text) to authenticated;

create or replace function public.set_member_role(p_target_user_id uuid, p_new_role text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_code text := public.get_my_group_code();
    v_my_role text := public.get_my_group_role();
begin
    if v_uid is null or coalesce(v_code, '') = '' then raise exception 'Grupo inválido.'; end if;
    if v_my_role not in ('owner', 'captain') then raise exception 'Apenas o criador do grupo pode gerir permissões.'; end if;
    if p_target_user_id is null or p_target_user_id = v_uid then raise exception 'Não podes alterar o teu próprio papel.'; end if;
    if p_new_role not in ('admin', 'member') then raise exception 'Papel inválido.'; end if;
    update public.group_members set role = p_new_role where group_code = v_code and user_id = p_target_user_id and role <> 'owner';
    if not found then raise exception 'Corredor não encontrado no grupo.'; end if;
    update public.profiles set role = p_new_role where id = p_target_user_id and current_group_code = v_code;
    return true;
end;
$$;

grant execute on function public.set_member_role(uuid, text) to authenticated;

create or replace function public.remove_group_member(p_target_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_code text := public.get_my_group_code();
    v_my_role text := public.get_my_group_role();
begin
    if v_uid is null or coalesce(v_code, '') = '' then raise exception 'Grupo inválido.'; end if;
    if v_my_role not in ('owner', 'captain') then raise exception 'Apenas o criador do grupo pode remover corredores.'; end if;
    if p_target_user_id is null or p_target_user_id = v_uid then raise exception 'Não podes remover-te a ti próprio por aqui.'; end if;
    delete from public.group_members where group_code = v_code and user_id = p_target_user_id and role <> 'owner';
    if not found then raise exception 'Corredor não encontrado no grupo.'; end if;
    delete from public.checkins where group_code = v_code and user_id = p_target_user_id;
    update public.profiles set current_group_code = '', role = 'member' where id = p_target_user_id and current_group_code = v_code;
    return true;
end;
$$;

grant execute on function public.remove_group_member(uuid) to authenticated;

create or replace function public.update_group_name(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_code text := public.get_my_group_code();
    v_name text := trim(coalesce(p_name, ''));
begin
    if v_uid is null or coalesce(v_code, '') = '' then raise exception 'Grupo inválido.'; end if;
    if not public.is_group_admin() then raise exception 'Sem permissão para editar o grupo.'; end if;
    if char_length(v_name) < 2 or char_length(v_name) > 48 then
        raise exception 'O nome do grupo deve ter entre 2 e 48 caracteres.';
    end if;
    update public.groups set name = v_name where code = v_code;
    return public.get_my_group_info();
end;
$$;

grant execute on function public.update_group_name(text) to authenticated;

create or replace function public.leave_group()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid uuid := (select auth.uid());
    v_code text := public.get_my_group_code();
    v_was_owner boolean := false;
    v_next_owner uuid;
begin
    if v_uid is null or coalesce(v_code, '') = '' then return true; end if;
    select (role = 'owner') into v_was_owner from public.group_members where group_code = v_code and user_id = v_uid limit 1;
    delete from public.group_members where group_code = v_code and user_id = v_uid;
    delete from public.checkins where group_code = v_code and user_id = v_uid;
    update public.profiles set current_group_code = '', role = 'member' where id = v_uid;
    if coalesce(v_was_owner, false) then
        select user_id into v_next_owner from public.group_members where group_code = v_code order by (role = 'admin') desc, joined_at asc limit 1;
        if v_next_owner is not null then
            update public.group_members set role = 'owner' where group_code = v_code and user_id = v_next_owner;
            update public.profiles set role = 'owner' where id = v_next_owner and current_group_code = v_code;
        end if;
    end if;
    return true;
end;
$$;

grant execute on function public.leave_group() to authenticated;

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

drop policy if exists groups_select_same_group on public.groups;
create policy groups_select_same_group on public.groups
    for select to authenticated
    using (
        code = public.get_my_group_code()
        or exists (
            select 1 from public.group_members gm
            where gm.group_code = groups.code
              and gm.user_id = (select auth.uid())
        )
    );

drop policy if exists group_members_select_same_group on public.group_members;
create policy group_members_select_same_group on public.group_members
    for select to authenticated
    using (group_code = public.get_my_group_code());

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
        and public.is_group_admin()
    );

drop policy if exists roulette_captain_or_chosen_update on public.roulette_spins;
create policy roulette_captain_or_chosen_update on public.roulette_spins
    for update to authenticated
    using (
        group_code = public.get_my_group_code()
        and (
            public.is_group_admin()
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
            public.is_group_admin()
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

-- Trainings (leitura no grupo; escrita apenas pelo criador ou admins)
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
        and public.is_group_admin()
    )
    with check (
        group_code = public.get_my_group_code()
        and public.is_group_admin()
    );

-- Group Schedule (leitura no grupo; escrita apenas pelo criador ou admins)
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
        and public.is_group_admin()
    )
    with check (
        group_code = public.get_my_group_code()
        and public.is_group_admin()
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
    with check (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

-- Posts, Likes & Comments
drop policy if exists posts_select_auth on public.posts;
create policy posts_select_auth on public.posts
    for select to authenticated using (true);

drop policy if exists posts_insert_auth on public.posts;
create policy posts_insert_auth on public.posts
    for insert to authenticated
    with check (
        author_id = (select auth.uid())
        and group_code = public.get_my_group_code()
        and photo_url ~* '^https?://'
    );

drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts
    for delete to authenticated using (author_id = (select auth.uid()));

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
    with check (user_id = (select auth.uid()));

drop policy if exists post_comments_delete_own on public.post_comments;
create policy post_comments_delete_own on public.post_comments
    for delete to authenticated
    using (user_id = (select auth.uid()));

-- Group Messages (Chat ao vivo do mesmo grupo)
drop policy if exists group_messages_select_same_group on public.group_messages;
create policy group_messages_select_same_group on public.group_messages
    for select to authenticated
    using (group_code = public.get_my_group_code());

drop policy if exists group_messages_insert_same_group on public.group_messages;
create policy group_messages_insert_same_group on public.group_messages
    for insert to authenticated
    with check (
        user_id = (select auth.uid())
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
        user_id = (select auth.uid())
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

notify pgrst, 'reload schema';
