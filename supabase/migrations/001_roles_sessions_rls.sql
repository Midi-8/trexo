-- ============================================================
-- tréximo — Migração 001: Roles de Capitão, Datas de Treino e RLS
-- Executar no SQL Editor do projeto Supabase quando quiseres ativar
-- controlo de acesso por perfil e isolamento por grupo.
-- ============================================================

-- 1. Papel do utilizador no perfil ('member' | 'captain')
alter table public.profiles
    add column if not exists role text not null default 'member'
    check (role in ('member', 'captain'));

create index if not exists profiles_group_code_idx
    on public.profiles (current_group_code);

-- 2. Associar check-ins ao user_id e à data do treino
alter table public.checkins
    add column if not exists user_id uuid references auth.users (id) on delete cascade;

alter table public.checkins
    add column if not exists training_date date not null default current_date;

create index if not exists checkins_group_date_idx
    on public.checkins (group_code, training_date);

create index if not exists checkins_user_id_idx
    on public.checkins (user_id);

-- Impede check-ins duplicados do mesmo atleta no mesmo dia e grupo
create unique index if not exists checkins_unique_user_per_day_idx
    on public.checkins (group_code, training_date, user_id)
    where user_id is not null;

-- 3. Ativar Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.checkins enable row level security;
alter table public.roulette_spins enable row level security;

-- 4. Políticas RLS para profiles
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
    for select
    to authenticated
    using (id = (select auth.uid()));

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
    for insert
    to authenticated
    with check (
        id = (select auth.uid())
        and role = 'member'
    );

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
    for update
    to authenticated
    using (id = (select auth.uid()))
    with check (
        id = (select auth.uid())
        and role = (
            select p.role
            from public.profiles p
            where p.id = (select auth.uid())
        )
    );

-- 5. Políticas RLS para checkins (visível apenas a membros do mesmo grupo)
drop policy if exists checkins_select_same_group on public.checkins;
create policy checkins_select_same_group on public.checkins
    for select
    to authenticated
    using (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = checkins.group_code
        )
    );

drop policy if exists checkins_insert_same_group on public.checkins;
create policy checkins_insert_same_group on public.checkins
    for insert
    to authenticated
    with check (
        (user_id is null or user_id = (select auth.uid()))
        and exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = checkins.group_code
        )
    );

-- 6. Políticas RLS para roulette_spins
-- Leitura para qualquer membro do grupo; disparo (photo_url is null) apenas pelo capitão;
-- atualização da foto permitida ao atleta sorteado do grupo.
drop policy if exists roulette_select_same_group on public.roulette_spins;
create policy roulette_select_same_group on public.roulette_spins
    for select
    to authenticated
    using (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = roulette_spins.group_code
        )
    );

drop policy if exists roulette_captain_insert on public.roulette_spins;
create policy roulette_captain_insert on public.roulette_spins
    for insert
    to authenticated
    with check (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.role = 'captain'
              and p.current_group_code = roulette_spins.group_code
        )
    );

drop policy if exists roulette_captain_or_chosen_update on public.roulette_spins;
create policy roulette_captain_or_chosen_update on public.roulette_spins
    for update
    to authenticated
    using (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = roulette_spins.group_code
              and (p.role = 'captain' or p.full_name = roulette_spins.chosen_name)
        )
    )
    with check (
        exists (
            select 1
            from public.profiles p
            where p.id = (select auth.uid())
              and p.current_group_code = roulette_spins.group_code
              and (p.role = 'captain' or (p.full_name = roulette_spins.chosen_name and roulette_spins.photo_url is not null))
        )
    );

-- ============================================================
-- Para promover a tua conta a Capitão depois de correr a migração:
-- update public.profiles set role = 'captain' where username = 'teu_username';
-- ============================================================
