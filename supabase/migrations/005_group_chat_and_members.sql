-- ============================================================
-- tréximo — Migração 005: Chat do Grupo em Tempo Real (group_messages)
-- e visualização segura de membros do mesmo grupo
-- ============================================================

-- 1. Função auxiliar SECURITY DEFINER (evita recursão infinita em RLS de profiles)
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

-- Permitir que membros vejam o nome/nível/pace dos colegas do mesmo grupo
drop policy if exists profiles_select_same_group on public.profiles;
create policy profiles_select_same_group on public.profiles
    for select to authenticated
    using (
        id = (select auth.uid())
        or (
            current_group_code <> ''
            and current_group_code = public.get_my_group_code()
        )
    );

-- 2. Tabela de mensagens do chat do grupo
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

-- 3. Ativar Realtime na tabela group_messages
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

-- 4. RLS em group_messages (apenas membros do mesmo grupo)
alter table public.group_messages enable row level security;

drop policy if exists group_messages_select_same_group on public.group_messages;
create policy group_messages_select_same_group on public.group_messages
    for select to authenticated
    using (
        group_code = public.get_my_group_code()
    );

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
