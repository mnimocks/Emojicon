-- Pro users save generated icons here. The navbar search reads name.
-- Apply this in the Supabase SQL editor. Do not run it from the app.
--
-- favorites cannot hold these icons: it stores item_key + item_type for an
-- emoji character, a Font Awesome class, or a symbol, and the Icons grid
-- looks those keys up in the built-in catalog. There is no column for SVG.

create table if not exists public.saved_icons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  svg text not null,
  created_at timestamptz not null default now()
);

create index if not exists saved_icons_user_created_idx
  on public.saved_icons (user_id, created_at desc);

alter table public.saved_icons enable row level security;

drop policy if exists saved_icons_select_own on public.saved_icons;
create policy saved_icons_select_own
  on public.saved_icons
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Insert only for the signed-in user, and only while profiles.tier is an
-- active Pro plan. The user must already be able to select their own
-- profiles row (the site does this today).
drop policy if exists saved_icons_insert_pro on public.saved_icons;
create policy saved_icons_insert_pro
  on public.saved_icons
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and (
          p.tier = 'pro_lifetime'
          or (
            p.tier in ('pro_monthly', 'pro_annual')
            and (p.tier_expires_at is null or p.tier_expires_at > now())
          )
        )
    )
  );

drop policy if exists saved_icons_delete_own on public.saved_icons;
create policy saved_icons_delete_own
  on public.saved_icons
  for delete
  to authenticated
  using (auth.uid() = user_id);
