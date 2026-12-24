-- Brand kit, team collections, and API keys for Pro.
-- Apply this in the Supabase SQL editor. Do not run it from the app.
--
-- is_active_pro reads profiles as the function owner so the policy still
-- works when a user can select only their own profile row.
-- For live team updates, team_items is added to the supabase_realtime
-- publication. In the dashboard, Realtime must be enabled for that table
-- if the publication command is skipped.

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

create table if not exists public.brand_kits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  color text not null,
  background text not null default 'transparent' check (background in ('transparent', 'white', 'black')),
  updated_at timestamptz not null default now()
);

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  join_code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  primary key (team_id, user_id)
);

create table if not exists public.team_items (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  item_key text not null,
  item_type text not null check (item_type in ('emoji', 'icon', 'symbol', 'svg')),
  name text,
  svg text,
  added_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (team_id, item_key)
);

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  key_hash text not null unique,
  key_prefix text not null,
  created_at timestamptz not null default now()
);

create or replace function public.is_team_member(tid uuid, uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.team_id = tid and m.user_id = uid
  );
$$;

alter table public.brand_kits enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_items enable row level security;
alter table public.api_keys enable row level security;

drop policy if exists brand_kits_own on public.brand_kits;
create policy brand_kits_own
  on public.brand_kits
  for all
  to authenticated
  using (user_id = auth.uid() and public.is_active_pro(auth.uid()))
  with check (user_id = auth.uid() and public.is_active_pro(auth.uid()));

drop policy if exists teams_member_select on public.teams;
create policy teams_member_select
  on public.teams
  for select
  to authenticated
  using (owner_id = auth.uid() or public.is_team_member(id, auth.uid()));

drop policy if exists teams_owner_insert on public.teams;
create policy teams_owner_insert
  on public.teams
  for insert
  to authenticated
  with check (owner_id = auth.uid() and public.is_active_pro(auth.uid()));

drop policy if exists team_members_select on public.team_members;
create policy team_members_select
  on public.team_members
  for select
  to authenticated
  using (public.is_team_member(team_id, auth.uid()));

drop policy if exists team_members_insert_self on public.team_members;
create policy team_members_insert_self
  on public.team_members
  for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_active_pro(auth.uid()));

drop policy if exists team_items_member on public.team_items;
create policy team_items_member
  on public.team_items
  for all
  to authenticated
  using (public.is_team_member(team_id, auth.uid()))
  with check (
    public.is_active_pro(auth.uid())
    and public.is_team_member(team_id, auth.uid())
  );

drop policy if exists api_keys_own on public.api_keys;
create policy api_keys_own
  on public.api_keys
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_active_pro(auth.uid()));

create or replace function public.join_team(code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  tid uuid;
begin
  if auth.uid() is null or not public.is_active_pro(auth.uid()) then
    raise exception 'Pro required';
  end if;
  select id into tid from public.teams where join_code = code;
  if tid is null then
    raise exception 'Unknown team code';
  end if;
  insert into public.team_members (team_id, user_id, role)
  values (tid, auth.uid(), 'member')
  on conflict do nothing;
  return tid;
end;
$$;

grant execute on function public.join_team(text) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.team_items;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
