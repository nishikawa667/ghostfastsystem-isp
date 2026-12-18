-- ISP notices and scheduled subscriber cut-offs.
-- Expiry processing runs from the existing authenticated agent heartbeat.
-- No RouterOS token, scheduler, interface, WAN, PPPoE, or ticket service is changed.

create table if not exists public.isp_notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 120),
  body text not null check (char_length(body) between 2 and 2000),
  target_type text not null default 'all' check (target_type in ('all','hotspot','pppoe','customer')),
  customer_id uuid references public.isp_customers(id) on delete set null,
  published_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint isp_notices_customer_target_check check (
    (target_type = 'customer' and customer_id is not null)
    or (target_type <> 'customer' and customer_id is null)
  )
);
create index if not exists isp_notices_published_idx on public.isp_notices(published_at desc, expires_at);
create index if not exists isp_notices_customer_idx on public.isp_notices(customer_id, published_at desc);
alter table public.isp_notices enable row level security;
revoke all on public.isp_notices from anon, authenticated;
grant all on public.isp_notices to service_role;

create or replace function public.agent_queue_expired_customer_cuts(p_token text, p_router_key text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'extensions', 'pg_temp'
as $function$
declare
  v_queued integer := 0;
begin
  if p_token is null or p_router_key is null or not exists (
    select 1 from private.router_agent_tokens t
    where t.router_key = p_router_key and t.enabled
      and t.token_hash = digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  with due_customers as (
    update public.isp_customers c
    set status = 'pending', updated_at = now()
    where c.service_type in ('hotspot','pppoe')
      and c.status = 'active'
      and c.expires_at is not null
      and c.expires_at <= now()
      and c.username is not null and c.username <> ''
    returning c.id, c.username, c.service_type
  )
  insert into public.router_commands (router_key, command, payload)
  select p_router_key, 'customer_status',
    jsonb_build_object('customer_id', d.id, 'username', d.username,
      'service_type', d.service_type, 'disabled', true, 'scheduled_expiry', true)
  from due_customers d
  where d.username is not null and d.username <> '';
  get diagnostics v_queued = row_count;
  return jsonb_build_object('ok', true, 'queued', v_queued);
end;
$function$;
revoke all on function public.agent_queue_expired_customer_cuts(text, text) from public;
grant execute on function public.agent_queue_expired_customer_cuts(text, text) to anon, authenticated;
