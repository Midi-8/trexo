-- ============================================================
-- Migração 009: Fluxo de Grupos (Criar / Entrar) e Permissões (Criador, Admin, Corredor)
-- ============================================================

-- 1. Tabela de Grupos
create table if not exists public.groups (
    code text primary key,
    name text not null,
    created_by uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now()
);

-- 2. Tabela de Membros e Papéis por Grupo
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

-- 3. Permitir novos papéis em profiles.role (mantendo retrocompatibilidade com 'captain')
alter table public.profiles
    drop constraint if exists profiles_role_check;

alter table public.profiles
    add constraint profiles_role_check
    check (role in ('member', 'admin', 'owner', 'captain'));

-- 4. Backfill idempotente para grupos e membros existentes
insert into public.groups (code, name, created_by)
select distinct
    p.current_group_code,
    coalesce(nullif(trim(t.title), ''), 'Grupo ' || p.current_group_code),
    (
        select p2.id from public.profiles p2
        where p2.current_group_code = p.current_group_code
          and p2.role in ('owner', 'captain')
        order by p2.created_at asc
        limit 1
    )
from public.profiles p
left join public.trainings t on t.group_code = p.current_group_code
where coalesce(trim(p.current_group_code), '') <> ''
on conflict (code) do nothing;

insert into public.group_members (group_code, user_id, role)
select
    p.current_group_code,
    p.id,
    case
        when p.role in ('owner', 'captain') then 'owner'
        when p.role = 'admin' then 'admin'
        else 'member'
    end
from public.profiles p
join public.groups g on g.code = p.current_group_code
where coalesce(trim(p.current_group_code), '') <> ''
on conflict (group_code, user_id) do nothing;

-- Garantir que todo o grupo existente tem pelo menos um criador
update public.group_members gm
set role = 'owner'
where gm.user_id = (
    select gm2.user_id
    from public.group_members gm2
    where gm2.group_code = gm.group_code
    order by (gm2.role = 'owner') desc, (gm2.role = 'admin') desc, gm2.joined_at asc
    limit 1
)
and not exists (
    select 1 from public.group_members gm3
    where gm3.group_code = gm.group_code and gm3.role = 'owner'
);

-- 5. RLS em groups e group_members
alter table public.groups enable row level security;
alter table public.group_members enable row level security;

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

-- 6. Helpers SECURITY DEFINER para papéis no grupo ativo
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

-- 7. Atualizar policies de escrita administrativa (Criador + Admins)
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

-- 8. RPCs seguras de gestão de grupos e corredores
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
    if v_uid is null then
        return null;
    end if;

    select current_group_code into v_code
    from public.profiles
    where id = v_uid
    limit 1;

    if coalesce(trim(v_code), '') = '' then
        return null;
    end if;

    select g.name, g.created_by
    into v_name, v_created_by
    from public.groups g
    where g.code = v_code
    limit 1;

    v_role := public.get_my_group_role();

    select count(*)::integer into v_count
    from public.group_members gm
    where gm.group_code = v_code;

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
    if v_uid is null then
        raise exception 'Sessão inválida.';
    end if;
    if char_length(v_name) < 2 or char_length(v_name) > 48 then
        raise exception 'O nome do grupo deve ter entre 2 e 48 caracteres.';
    end if;

    if v_code <> '' then
        v_code := left(v_code, 16);
        if char_length(v_code) < 3 then
            raise exception 'O código do grupo deve ter pelo menos 3 caracteres.';
        end if;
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
            if v_attempts > 20 then
                raise exception 'Não foi possível gerar um código único. Tenta novamente.';
            end if;
        end loop;
    end if;

    insert into public.groups (code, name, created_by)
    values (v_code, v_name, v_uid);

    insert into public.group_members (group_code, user_id, role)
    values (v_code, v_uid, 'owner')
    on conflict (group_code, user_id) do update set role = 'owner';

    update public.profiles
    set current_group_code = v_code,
        role = 'owner'
    where id = v_uid;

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
    if v_uid is null then
        raise exception 'Sessão inválida.';
    end if;
    if v_code = '' then
        raise exception 'Indica o código do grupo.';
    end if;

    if not exists (select 1 from public.groups g where g.code = v_code) then
        raise exception 'Grupo não encontrado. Confirma o código com quem te convidou.';
    end if;

    insert into public.group_members (group_code, user_id, role)
    values (v_code, v_uid, 'member')
    on conflict (group_code, user_id) do nothing;

    select gm.role into v_role
    from public.group_members gm
    where gm.group_code = v_code and gm.user_id = v_uid
    limit 1;

    update public.profiles
    set current_group_code = v_code,
        role = coalesce(v_role, 'member')
    where id = v_uid;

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
    if v_uid is null or coalesce(v_code, '') = '' then
        raise exception 'Grupo inválido.';
    end if;
    if v_my_role not in ('owner', 'captain') then
        raise exception 'Apenas o criador do grupo pode gerir permissões.';
    end if;
    if p_target_user_id is null or p_target_user_id = v_uid then
        raise exception 'Não podes alterar o teu próprio papel.';
    end if;
    if p_new_role not in ('admin', 'member') then
        raise exception 'Papel inválido.';
    end if;

    update public.group_members
    set role = p_new_role
    where group_code = v_code
      and user_id = p_target_user_id
      and role <> 'owner';

    if not found then
        raise exception 'Corredor não encontrado no grupo.';
    end if;

    update public.profiles
    set role = p_new_role
    where id = p_target_user_id
      and current_group_code = v_code;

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
    if v_uid is null or coalesce(v_code, '') = '' then
        raise exception 'Grupo inválido.';
    end if;
    if v_my_role not in ('owner', 'captain') then
        raise exception 'Apenas o criador do grupo pode remover corredores.';
    end if;
    if p_target_user_id is null or p_target_user_id = v_uid then
        raise exception 'Não podes remover-te a ti próprio por aqui.';
    end if;

    delete from public.group_members
    where group_code = v_code
      and user_id = p_target_user_id
      and role <> 'owner';

    if not found then
        raise exception 'Corredor não encontrado no grupo.';
    end if;

    delete from public.checkins
    where group_code = v_code
      and user_id = p_target_user_id;

    update public.profiles
    set current_group_code = '',
        role = 'member'
    where id = p_target_user_id
      and current_group_code = v_code;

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
    if v_uid is null or coalesce(v_code, '') = '' then
        raise exception 'Grupo inválido.';
    end if;
    if not public.is_group_admin() then
        raise exception 'Sem permissão para editar o grupo.';
    end if;
    if char_length(v_name) < 2 or char_length(v_name) > 48 then
        raise exception 'O nome do grupo deve ter entre 2 e 48 caracteres.';
    end if;

    update public.groups
    set name = v_name
    where code = v_code;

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
    if v_uid is null or coalesce(v_code, '') = '' then
        return true;
    end if;

    select (role = 'owner') into v_was_owner
    from public.group_members
    where group_code = v_code and user_id = v_uid
    limit 1;

    delete from public.group_members
    where group_code = v_code and user_id = v_uid;

    delete from public.checkins
    where group_code = v_code and user_id = v_uid;

    update public.profiles
    set current_group_code = '',
        role = 'member'
    where id = v_uid;

    if coalesce(v_was_owner, false) then
        select user_id into v_next_owner
        from public.group_members
        where group_code = v_code
        order by (role = 'admin') desc, joined_at asc
        limit 1;

        if v_next_owner is not null then
            update public.group_members
            set role = 'owner'
            where group_code = v_code and user_id = v_next_owner;

            update public.profiles
            set role = 'owner'
            where id = v_next_owner and current_group_code = v_code;
        end if;
    end if;

    return true;
end;
$$;

grant execute on function public.leave_group() to authenticated;

-- Forçar atualização imediata da schema cache do PostgREST
notify pgrst, 'reload schema';
