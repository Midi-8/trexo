-- Migration 013: Extended athlete identity fields on profiles (first_name, last_name, nickname, nationality, birth_date)
-- Safe and idempotent on existing Supabase projects.

alter table public.profiles
    add column if not exists first_name text not null default '',
    add column if not exists last_name text not null default '',
    add column if not exists nickname text not null default '',
    add column if not exists nationality text not null default '',
    add column if not exists birth_date date;

notify pgrst, 'reload schema';
