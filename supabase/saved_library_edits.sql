-- Saved generated emojis, plus rename and delete of saved items, for Pro.
-- Apply this in the Supabase SQL editor AFTER supabase/saved_icons.sql.
-- Do not run it from the app. Safe to run more than once.
--
-- 1. kind: a saved row is a generated icon or a generated emoji. Existing
--    rows become 'icon'.
-- 2. Update (rename, and the Brand Kit rewrite of saved icons): own rows
--    only, while the user is an active Pro. saved_icons.sql has no update
--    policy, so without this file both are refused by row level security.
-- 3. Delete: own rows only, while the user is an active Pro. This replaces
--    the delete-own policy from saved_icons.sql (Free users do not get
--    delete or rename).

alter table public.saved_icons
  add column if not exists kind text not null default 'icon';

alter table public.saved_icons
  drop constraint if exists saved_icons_kind_check;
alter table public.saved_icons
  add constraint saved_icons_kind_check check (kind in ('icon', 'emoji'));

drop policy if exists saved_icons_update_pro on public.saved_icons;
create policy saved_icons_update_pro
  on public.saved_icons
  for update
  to authenticated
  using (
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
  )
  with check (
    auth.uid() = user_id
    and char_length(name) between 1 and 120
  );

drop policy if exists saved_icons_delete_own on public.saved_icons;
drop policy if exists saved_icons_delete_pro on public.saved_icons;
create policy saved_icons_delete_pro
  on public.saved_icons
  for delete
  to authenticated
  using (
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
