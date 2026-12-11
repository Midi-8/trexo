-- ============================================================
-- tréximo — Migração 010: Telemetria BeReal no Feed (posts) e
-- Campos Físicos Opcionais no Onboarding (profiles.height_cm / weight_kg)
-- ============================================================

-- 1. Metadados do momento BeReal nos posts do Feed FY
alter table public.posts
    add column if not exists challenge_prompt text,
    add column if not exists is_late boolean not null default false,
    add column if not exists late_by_sec integer not null default 0 check (late_by_sec >= 0),
    add column if not exists captured_at timestamptz not null default now();

-- 2. Tornar altura e peso opcionais em profiles (onboarding sem fricção)
alter table public.profiles
    alter column height_cm drop not null,
    alter column height_cm drop default,
    alter column weight_kg drop not null,
    alter column weight_kg drop default;

alter table public.profiles
    drop constraint if exists profiles_height_cm_check,
    drop constraint if exists profiles_weight_kg_check;

alter table public.profiles
    add constraint profiles_height_cm_check check (height_cm is null or height_cm > 0),
    add constraint profiles_weight_kg_check check (weight_kg is null or weight_kg > 0);
