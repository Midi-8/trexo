-- ============================================================
-- Migração 008: Tocha do Grupo, Gestor de Ténis e Splits GPX
-- ============================================================

alter table public.trainings
    add column if not exists torch_holder_name text;

alter table public.trainings
    add column if not exists torch_updated_at timestamptz;

alter table public.profiles
    add column if not exists shoes jsonb not null default '[]'::jsonb;

alter table public.runs
    add column if not exists splits jsonb not null default '[]'::jsonb;
