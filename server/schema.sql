-- Run in a Supabase project as its administrator.
begin;

create table if not exists public.pfc_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  payload jsonb not null default '{"schema":1,"settings":{},"people":[],"rates":[],"shifts":[],"materials":[],"moves":[],"equipment":[],"volume":[],"tasks":[],"plans":[]}'::jsonb,
  revision integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.pfc_members (
  workspace_id uuid not null references public.pfc_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  can_edit boolean not null default false,
  primary key (workspace_id, user_id)
);

alter table public.pfc_workspaces enable row level security;
alter table public.pfc_members enable row level security;

revoke all on public.pfc_workspaces, public.pfc_members from public, anon, authenticated;
grant select on public.pfc_workspaces, public.pfc_members to authenticated;

drop policy if exists pfc_read_membership on public.pfc_members;
create policy pfc_read_membership on public.pfc_members for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists pfc_read_workspace on public.pfc_workspaces;
create policy pfc_read_workspace on public.pfc_workspaces for select to authenticated
  using (exists (
    select 1 from public.pfc_members m
    where m.workspace_id = pfc_workspaces.id and m.user_id = (select auth.uid())
  ));

create or replace function public.pfc_save(workspace_id uuid, expected_revision integer, data jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  next_revision integer;
begin
  if actor is null or not exists (
    select 1 from public.pfc_members m
    where m.workspace_id = pfc_save.workspace_id and m.user_id = actor and m.can_edit
  ) then
    raise exception 'Workspace edit denied' using errcode = '42501';
  end if;
  if jsonb_typeof(data) is distinct from 'object' or data->'schema' is distinct from '1'::jsonb or octet_length(data::text) > 4000000 then
    raise exception 'Invalid workspace data' using errcode = '22023';
  end if;
  update public.pfc_workspaces w
     set payload = data, revision = w.revision + 1, updated_at = now(), updated_by = actor
   where w.id = pfc_save.workspace_id and w.revision = expected_revision
   returning revision into next_revision;
  if next_revision is null then
    raise exception 'Workspace revision conflict' using errcode = '40001';
  end if;
  return next_revision;
end;
$$;

revoke all on function public.pfc_save(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.pfc_save(uuid, integer, jsonb) to authenticated;
commit;
