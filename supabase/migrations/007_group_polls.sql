-- ============================================================
-- tréximo — Migração 007: Sondagens em Tempo Real no Chat do Grupo
-- (group_polls + group_poll_votes + Realtime + RLS seguro)
-- ============================================================

-- 1. Tabela de sondagens do grupo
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

-- 2. Tabela de votos (1 voto por utilizador por sondagem, atualizável)
create table if not exists public.group_poll_votes (
    poll_id uuid not null references public.group_polls (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    option_index integer not null check (option_index >= 0 and option_index <= 3),
    created_at timestamptz not null default now(),
    primary key (poll_id, user_id)
);

create index if not exists group_poll_votes_poll_idx
    on public.group_poll_votes (poll_id);

-- 3. Ativar Realtime em group_polls e group_poll_votes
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

-- 4. RLS seguro (apenas membros do mesmo grupo)
alter table public.group_polls enable row level security;
alter table public.group_poll_votes enable row level security;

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
