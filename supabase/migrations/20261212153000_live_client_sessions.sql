alter table public.routers
  add column if not exists active_hotspot_sessions jsonb not null default '[]'::jsonb,
  add column if not exists active_pppoe_sessions jsonb not null default '[]'::jsonb,
  add column if not exists sessions_seen_at timestamptz;

create or replace function public.agent_sessions_update(p_token text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'extensions', 'pg_temp'
as $function$
declare
  v_key text;
begin
  v_key := coalesce(nullif(p_payload->>'router_key', ''), 'rb3011-main');

  if p_token is null or not exists (
    select 1
    from private.router_agent_tokens t
    where t.router_key = v_key
      and t.enabled
      and t.token_hash = digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  if jsonb_typeof(p_payload->'hotspot_sessions') <> 'array'
     or jsonb_typeof(p_payload->'pppoe_sessions') <> 'array' then
    raise exception 'invalid_sessions_payload' using errcode = '22023';
  end if;

  update public.routers
  set active_hotspot_sessions = p_payload->'hotspot_sessions',
      active_pppoe_sessions = p_payload->'pppoe_sessions',
      sessions_seen_at = now(),
      updated_at = now()
  where router_key = v_key;

  if not found then
    raise exception 'router_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'ok', true,
    'hotspot_count', jsonb_array_length(p_payload->'hotspot_sessions'),
    'pppoe_count', jsonb_array_length(p_payload->'pppoe_sessions')
  );
end;
$function$;

revoke all on function public.agent_sessions_update(text, jsonb) from public;
grant execute on function public.agent_sessions_update(text, jsonb) to anon, authenticated;
