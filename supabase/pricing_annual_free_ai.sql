-- Pro Annual, the $79 lifetime price, and two free AI generations.
-- Apply this in the Supabase SQL editor AFTER the earlier supabase/*.sql
-- files. Do not run it from the app. Safe to run more than once.
--
-- 1. profiles.tier may be free, pro_monthly, pro_annual, or pro_lifetime.
-- 2. is_active_pro treats pro_annual like pro_monthly: active while
--    tier_expires_at is null or still in the future.
-- 3. Saved-library policies that still inline the old monthly check are
--    rewritten to call is_active_pro.
-- 4. free_ai_generations_used counts signed-in Free generations. Only the
--    service role may call consume_free_ai_generation / refund_free_ai_generation.

do $$
declare
  conname text;
begin
  for conname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'profiles'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%tier%'
  loop
    execute format('alter table public.profiles drop constraint if exists %I', conname);
  end loop;
end $$;

alter table public.profiles
  add constraint profiles_tier_check
  check (tier in ('free', 'pro_monthly', 'pro_annual', 'pro_lifetime'));

alter table public.profiles
  add column if not exists free_ai_generations_used integer not null default 0;

alter table public.profiles
  drop constraint if exists profiles_free_ai_generations_used_check;
alter table public.profiles
  add constraint profiles_free_ai_generations_used_check
  check (free_ai_generations_used >= 0);

create or replace function public.is_active_pro(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = uid
      and (
        p.tier = 'pro_lifetime'
        or (
          p.tier in ('pro_monthly', 'pro_annual')
          and (p.tier_expires_at is null or p.tier_expires_at > now())
        )
      )
  );
$$;

drop policy if exists saved_icons_insert_pro on public.saved_icons;
create policy saved_icons_insert_pro
  on public.saved_icons
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.is_active_pro(auth.uid())
  );

drop policy if exists saved_icons_update_pro on public.saved_icons;
create policy saved_icons_update_pro
  on public.saved_icons
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and public.is_active_pro(auth.uid())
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
    and public.is_active_pro(auth.uid())
  );

create or replace function public.consume_free_ai_generation(p_user_id uuid, p_limit integer default 2)
returns table(reserved boolean, used integer, remaining integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  cap integer;
  new_used integer;
begin
  cap := greatest(coalesce(p_limit, 2), 0);

  begin
    insert into public.profiles (id, tier, free_ai_generations_used)
    values (p_user_id, 'free', 0)
    on conflict (id) do nothing;
  exception
    when others then
      null;
  end;

  update public.profiles
    set free_ai_generations_used = free_ai_generations_used + 1
    where id = p_user_id
      and free_ai_generations_used < cap
    returning free_ai_generations_used into new_used;

  if new_used is null then
    select coalesce(p.free_ai_generations_used, cap) into new_used
    from public.profiles p
    where p.id = p_user_id;
    reserved := false;
    used := coalesce(new_used, cap);
    remaining := greatest(cap - used, 0);
    return next;
    return;
  end if;

  reserved := true;
  used := new_used;
  remaining := greatest(cap - new_used, 0);
  return next;
end;
$$;

create or replace function public.refund_free_ai_generation(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_used integer;
begin
  update public.profiles
    set free_ai_generations_used = greatest(free_ai_generations_used - 1, 0)
    where id = p_user_id
    returning free_ai_generations_used into new_used;
  return coalesce(new_used, 0);
end;
$$;

revoke all on function public.consume_free_ai_generation(uuid, integer) from public;
revoke all on function public.consume_free_ai_generation(uuid, integer) from anon;
revoke all on function public.consume_free_ai_generation(uuid, integer) from authenticated;
grant execute on function public.consume_free_ai_generation(uuid, integer) to service_role;

revoke all on function public.refund_free_ai_generation(uuid) from public;
revoke all on function public.refund_free_ai_generation(uuid) from anon;
revoke all on function public.refund_free_ai_generation(uuid) from authenticated;
grant execute on function public.refund_free_ai_generation(uuid) to service_role;
