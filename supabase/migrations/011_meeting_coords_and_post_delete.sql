-- ============================================================
-- Migração 011: Coordenadas de Ponto de Encontro e Remoção de Posts Próprios
-- ============================================================

alter table public.trainings
    add column if not exists location_lat double precision,
    add column if not exists location_lng double precision;

drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts
    for delete to authenticated
    using (author_id = (select auth.uid()));

notify pgrst, 'reload schema';
