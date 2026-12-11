-- ============================================================
-- tréximo — Migração 004: Avatar Vetorial, Personal Records (PRs) e Traçado GPS
-- ============================================================

-- 1. Configuração de avatar vetorial e Personal Records (5K/10K/21K/42K) em profiles
alter table public.profiles
    add column if not exists avatar_config jsonb not null default '{"icon":"runner","color":"#CAFF33"}'::jsonb;

alter table public.profiles
    add column if not exists personal_records jsonb not null default '{}'::jsonb;

-- 2. Traçado GPS (array de {lat, lng}) nas corridas gravadas
alter table public.runs
    add column if not exists route_points jsonb not null default '[]'::jsonb;
