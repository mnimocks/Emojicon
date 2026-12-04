-- Email notice for new feedback. Apply this in the Supabase SQL editor
-- AFTER supabase/feedback.sql. Do not run it from the app. Safe to run more
-- than once.
--
-- notified_at is set by /api/feedback-notify (service role) when it claims a
-- row to email, so each row is emailed at most once. Visitors cannot set it:
-- the insert policy below requires it to be empty. There is still no select
-- or update policy for visitors.

alter table public.feedback
  add column if not exists notified_at timestamptz;

drop policy if exists feedback_insert_anyone on public.feedback;
create policy feedback_insert_anyone
  on public.feedback
  for insert
  to anon, authenticated
  with check (
    kind in ('bug', 'feature')
    and char_length(body) between 1 and 4000
    and (user_id is null or auth.uid() = user_id)
    and notified_at is null
  );
