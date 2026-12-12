-- Migration 012: Security hardening (strict RLS user attribution, Storage MIME/size limits & delete own, composite indexes)
-- Safe to run on existing Supabase projects.

-- 1. Harden Storage bucket 'treximo-photos': max 5 MB, images only, allow owner delete
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'treximo-photos';

drop policy if exists treximo_photos_delete_own on storage.objects;
create policy treximo_photos_delete_own on storage.objects
    for delete
    to authenticated
    using (
        bucket_id = 'treximo-photos'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

-- 2. Strict user_id / author_id attribution on inserts (no anonymous unattributable rows)
drop policy if exists runs_insert_own on public.runs;
create policy runs_insert_own on public.runs
    for insert to authenticated
    with check (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

drop policy if exists posts_insert_auth on public.posts;
create policy posts_insert_auth on public.posts
    for insert to authenticated
    with check (
        author_id = (select auth.uid())
        and group_code = public.get_my_group_code()
        and photo_url ~* '^https?://'
    );

drop policy if exists post_comments_insert_auth on public.post_comments;
create policy post_comments_insert_auth on public.post_comments
    for insert to authenticated
    with check (user_id = (select auth.uid()));

drop policy if exists post_comments_delete_own on public.post_comments;
create policy post_comments_delete_own on public.post_comments
    for delete to authenticated
    using (user_id = (select auth.uid()));

drop policy if exists group_messages_insert_same_group on public.group_messages;
create policy group_messages_insert_same_group on public.group_messages
    for insert to authenticated
    with check (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

drop policy if exists group_polls_insert_same_group on public.group_polls;
create policy group_polls_insert_same_group on public.group_polls
    for insert to authenticated
    with check (
        user_id = (select auth.uid())
        and group_code = public.get_my_group_code()
    );

-- 3. Performance composite indexes for group-scoped FY, check-ins, and monthly KM leaderboard
create index if not exists posts_group_created_idx
    on public.posts (group_code, created_at desc);

create index if not exists checkins_group_user_idx
    on public.checkins (group_code, user_id);

notify pgrst, 'reload schema';
