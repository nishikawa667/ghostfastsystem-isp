-- GHOSTFAST TICKETS: isolated voucher module for RB3011 ether8.
-- This migration is staged on a feature branch and is NOT applied to production.

create table if not exists public.gfs_ticket_packages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  duration_minutes integer not null check (duration_minutes between 1 and 10080),
  price numeric(12,2) not null default 0 check (price >= 0),
  download_mbps numeric(10,2) not null check (download_mbps > 0),
  upload_mbps numeric(10,2) not null check (upload_mbps > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gfs_ticket_settings (
  id smallint primary key default 1 check (id = 1),
  ether8_hotspot_ready boolean not null default false,
  agent_ticket_support_ready boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.gfs_ticket_settings (id, ether8_hotspot_ready)
values (1, false)
on conflict (id) do nothing;

create table if not exists public.gfs_tickets (
  id uuid primary key default gen_random_uuid(),
  router_key text not null references public.routers(router_key) on update cascade on delete restrict,
  package_id uuid not null references public.gfs_ticket_packages(id) on delete restrict,
  username text not null unique,
  password_secret text not null,
  duration_minutes integer not null check (duration_minutes between 1 and 10080),
  price numeric(12,2) not null check (price >= 0),
  download_mbps numeric(10,2) not null check (download_mbps > 0),
  upload_mbps numeric(10,2) not null check (upload_mbps > 0),
  status text not null default 'queued'
    check (status in ('queued','ready','active','expiring','expired','revoking','revoked','failed')),
  started_at timestamptz,
  expires_at timestamptz,
  command_id uuid,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.gfs_ticket_commands (
  id uuid primary key default gen_random_uuid(),
  router_key text not null references public.routers(router_key) on update cascade on delete cascade,
  ticket_id uuid not null references public.gfs_tickets(id) on delete cascade,
  command text not null check (command in ('ticket_create','ticket_expire','ticket_revoke')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','sent','done','failed','cancelled')),
  result jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  completed_at timestamptz
);
create index if not exists gfs_ticket_commands_pending_idx
  on public.gfs_ticket_commands(router_key, status, created_at);
create index if not exists gfs_ticket_commands_sent_idx
  on public.gfs_ticket_commands(router_key, status, sent_at);
create index if not exists gfs_tickets_status_expiry_idx
  on public.gfs_tickets(router_key, status, expires_at);
create index if not exists gfs_tickets_package_created_idx
  on public.gfs_tickets(package_id, created_at desc);

alter table public.gfs_ticket_packages enable row level security;
alter table public.gfs_ticket_settings enable row level security;
alter table public.gfs_tickets enable row level security;
alter table public.gfs_ticket_commands enable row level security;
revoke all on public.gfs_ticket_packages, public.gfs_ticket_settings, public.gfs_tickets, public.gfs_ticket_commands from anon, authenticated;
grant all on public.gfs_ticket_packages, public.gfs_ticket_settings, public.gfs_tickets, public.gfs_ticket_commands to service_role;

create or replace function public.agent_ticket_heartbeat(
  p_token text,
  p_router_key text,
  p_sessions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'extensions', 'pg_temp'
as $function$
declare
  v_started integer := 0;
  v_expiring integer := 0;
  v_ticket record;
  v_command_id uuid;
begin
  if p_token is null or not exists (
    select 1 from private.router_agent_tokens t
    where t.router_key = p_router_key and t.enabled
      and t.token_hash = digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  if jsonb_typeof(p_sessions) <> 'array' then
    raise exception 'invalid_sessions';
  end if;

  with active_names as (
    select distinct left(trim(coalesce(
      item->>'username', item->>'user', item->>'name', ''
    )), 64) as username
    from jsonb_array_elements(p_sessions) as session(item)
    where trim(coalesce(item->>'username', item->>'user', item->>'name', '')) <> ''
  )
  update public.gfs_tickets t
  set status = 'active',
      started_at = now(),
      expires_at = now() + make_interval(mins => t.duration_minutes),
      updated_at = now(),
      last_error = null
  from active_names a
  where t.router_key = p_router_key
    and t.username = a.username
    and t.status = 'ready'
    and t.started_at is null;

  get diagnostics v_started = row_count;

  for v_ticket in
    update public.gfs_tickets
    set status = 'expiring', updated_at = now()
    where router_key = p_router_key
      and status = 'active'
      and expires_at is not null
      and expires_at <= now()
    returning id, username
  loop
    insert into public.gfs_ticket_commands (router_key, ticket_id, command, payload)
    values (
      p_router_key,
      v_ticket.id,
      'ticket_expire',
      jsonb_build_object('ticket_id', v_ticket.id, 'username', v_ticket.username)
    )
    returning id into v_command_id;

    update public.gfs_tickets
    set command_id = v_command_id, updated_at = now()
    where id = v_ticket.id;

    v_expiring := v_expiring + 1;
  end loop;

  return jsonb_build_object('ok', true, 'started', v_started, 'expiring', v_expiring);
end;
$function$;

revoke all on function public.agent_ticket_heartbeat(text, text, jsonb) from public;
grant execute on function public.agent_ticket_heartbeat(text, text, jsonb) to anon, authenticated;

create or replace function public.agent_ticket_complete_command(
  p_token text,
  p_id uuid,
  p_status text,
  p_result jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'extensions', 'pg_temp'
as $function$
declare
  v_key text;
  v_ticket_id uuid;
  v_command text;
  v_count integer;
begin
  if p_status not in ('done','failed') then raise exception 'invalid_status'; end if;

  select router_key, ticket_id, command
  into v_key, v_ticket_id, v_command
  from public.gfs_ticket_commands
  where id = p_id;

  if v_key is null or not exists (
    select 1 from private.router_agent_tokens t
    where t.router_key = v_key and t.enabled
      and t.token_hash = digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  update public.gfs_ticket_commands
  set status = p_status,
      result = coalesce(p_result, 'null'::jsonb),
      completed_at = now()
  where id = p_id and router_key = v_key and status in ('pending','sent');
  get diagnostics v_count = row_count;

  if v_count = 1 and v_command = 'ticket_create' then
    update public.gfs_tickets
    set status = case when p_status = 'done' then 'ready' else 'failed' end,
        last_error = case when p_status = 'failed' then coalesce(p_result->>'message', 'routeros_command_failed') else null end,
        updated_at = now()
    where id = v_ticket_id;
  elsif v_count = 1 and v_command = 'ticket_expire' then
    update public.gfs_tickets
    set status = case when p_status = 'done' then 'expired' else 'active' end,
        command_id = null,
        last_error = case when p_status = 'failed' then coalesce(p_result->>'message', 'routeros_command_failed') else null end,
        updated_at = now()
    where id = v_ticket_id;
  elsif v_count = 1 and v_command = 'ticket_revoke' then
    update public.gfs_tickets
    set status = case
          when p_status = 'done' then 'revoked'
          when started_at is null then 'ready'
          else 'active'
        end,
        command_id = null,
        last_error = case when p_status = 'failed' then coalesce(p_result->>'message', 'routeros_command_failed') else null end,
        updated_at = now()
    where id = v_ticket_id;
  end if;

  return jsonb_build_object('ok', v_count = 1);
end;
$function$;

revoke all on function public.agent_ticket_complete_command(text, uuid, text, jsonb) from public;
grant execute on function public.agent_ticket_complete_command(text, uuid, text, jsonb) to anon, authenticated;


create or replace function public.agent_ticket_commands(
  p_token text,
  p_router_key text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'extensions', 'pg_temp'
as $function$
declare
  v_commands jsonb;
begin
  if p_token is null or not exists (
    select 1 from private.router_agent_tokens t
    where t.router_key = p_router_key and t.enabled
      and t.token_hash = digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  update public.gfs_ticket_commands
  set status = 'pending', sent_at = null
  where router_key = p_router_key
    and status = 'sent'
    and sent_at is not null
    and sent_at < now() - interval '2 minutes';

  with picked as (
    select id
    from public.gfs_ticket_commands
    where router_key = p_router_key
      and status = 'pending'
      and command in ('ticket_create','ticket_expire','ticket_revoke')
    order by created_at asc
    limit 10
    for update skip locked
  ), changed as (
    update public.gfs_ticket_commands c
    set status = 'sent', sent_at = now()
    from picked p
    where c.id = p.id
    returning c.id, c.command, c.payload
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('id', id, 'command', command, 'payload', payload)),
    '[]'::jsonb
  )
  into v_commands
  from changed;

  return jsonb_build_object('ok', true, 'commands', v_commands);
end;
$function$;

revoke all on function public.agent_ticket_commands(text, text) from public;
grant execute on function public.agent_ticket_commands(text, text) to anon, authenticated;
