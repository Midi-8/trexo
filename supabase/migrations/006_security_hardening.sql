-- ============================================================
-- tréximo — Migração 006: Hardening de Segurança (RLS, Storage & RPCs)
-- 1. Bloqueia auto-promoção de role em profiles
-- 2. Protege dados biométricos (height_cm/weight_kg) via RPC get_group_members()
-- 3. Restringe update/delete de checkins ao próprio user_id
-- 4. Restringe edição de trainings/group_schedule e disparo da roleta a capitães
-- 5. RPC seguro increment_group_monthly_km() para qualquer membro somar KM de corrida
-- 6. Isola uploads no Storage treximo-photos por pasta {user_id}/ sem overwrite
-- ============================================================

-- 1. Funções auxiliares SECURITY DEFINER (sem recursão RLS)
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

-- 2. RPC seguro para listar apenas campos públicos dos colegas do mesmo grupo
-- (nunca expõe height_cm, weight_kg nem personal_records privados)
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

-- 3. RPC seguro para qualquer membro somar KM da sua corrida GPS ao total mensal do grupo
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

-- 4. Profiles: apenas o próprio pode ler/editar o perfil completo, e nunca alterar o próprio role
drop policy if exists profiles_select_same_group on public.profiles;
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
    for select to authenticated
    using (id = (select auth.uid()));

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
    for insert to authenticated
    with check (id = (select auth.uid()) and role = 'member');

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
    for update to authenticated
    using (id = (select auth.uid()))
    with check (
        id = (select auth.uid())
        and role = public.get_my_role()
    );

-- 5. Checkins: leitura no mesmo grupo; insert/update/delete apenas do próprio user_id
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

-- 6. Trainings: leitura para todo o grupo; escrita apenas pelo Capitão
drop policy if exists trainings_all_same_group on public.trainings;
drop policy if exists trainings_select_same_group on public.trainings;
drop policy if exists trainings_upsert_group_member on public.trainings;
drop policy if exists trainings_captain_write on public.trainings;

create policy trainings_select_same_group on public.trainings
    for select to authenticated
    using (group_code = public.get_my_group_code());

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

-- 7. Group Schedule: leitura para todo o grupo; escrita apenas pelo Capitão
drop policy if exists group_schedule_same_group on public.group_schedule;
drop policy if exists group_schedule_select_same_group on public.group_schedule;
drop policy if exists group_schedule_captain_write on public.group_schedule;

create policy group_schedule_select_same_group on public.group_schedule
    for select to authenticated
    using (group_code = public.get_my_group_code());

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

-- 8. Roulette Spins: leitura para o grupo; disparo pelo Capitão; foto pelo escolhido ou Capitão
drop policy if exists roulette_all_same_group on public.roulette_spins;
drop policy if exists roulette_select_same_group on public.roulette_spins;
drop policy if exists roulette_captain_insert on public.roulette_spins;
drop policy if exists roulette_captain_or_chosen_update on public.roulette_spins;

create policy roulette_select_same_group on public.roulette_spins
    for select to authenticated
    using (group_code = public.get_my_group_code());

create policy roulette_captain_insert on public.roulette_spins
    for insert to authenticated
    with check (
        group_code = public.get_my_group_code()
        and public.get_my_role() = 'captain'
    );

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

-- 9. Storage treximo-photos: cada utilizador só faz upload na sua própria pasta {user_id}/ sem overwrite
drop policy if exists treximo_photos_auth_upload on storage.objects;
drop policy if exists treximo_photos_auth_update on storage.objects;

create policy treximo_photos_auth_upload on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'treximo-photos'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );
