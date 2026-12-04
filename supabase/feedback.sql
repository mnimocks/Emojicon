-- Bug reports and feature requests from the Feedback button.
-- Apply this in the Supabase SQL editor. Do not run it from the app.
--
-- There is no select policy. Signed-in and anonymous visitors can insert a
-- row, and they cannot read the table. Read submissions in the Supabase
-- Table Editor for public.feedback (the dashboard uses the service role).
-- Project: xljsrkreacyfdhdnsfix

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('bug', 'feature')),
  body text not null check (char_length(body) between 1 and 4000),
  page_url text,
  created_at timestamptz not null default now()
);

create index if not exists feedback_created_idx
  on public.feedback (created_at desc);

alter table public.feedback enable row level security;

drop policy if exists feedback_insert_anyone on public.feedback;
create policy feedback_insert_anyone
  on public.feedback
  for insert
  to anon, authenticated
  with check (
    kind in ('bug', 'feature')
    and char_length(body) between 1 and 4000
    and (user_id is null or auth.uid() = user_id)
  );
