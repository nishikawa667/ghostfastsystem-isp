create or replace function public.agent_complete_command(p_token text, p_id uuid, p_status text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'extensions', 'pg_temp'
as $function$
declare
  v_key text;
  v_count integer;
  v_command text;
  v_payload jsonb;
begin
  if p_status not in ('done','failed') then raise exception 'invalid_status'; end if;
  select router_key, command, payload into v_key, v_command, v_payload
  from public.router_commands where id=p_id;
  if v_key is null or not exists(
    select 1 from private.router_agent_tokens t
    where t.router_key=v_key and t.enabled
      and t.token_hash=digest(convert_to(p_token,'UTF8'),'sha256')
  ) then raise exception 'unauthorized' using errcode='42501'; end if;

  update public.router_commands
  set status=p_status,result=coalesce(p_result,'null'::jsonb),completed_at=now()
  where id=p_id and router_key=v_key and status in ('pending','sent');
  get diagnostics v_count=row_count;

  if v_count=1 and v_command='customer_create' then
    update public.isp_customers
    set status=case when p_status='done' then 'active' else 'pending' end, updated_at=now()
    where id=(v_payload->>'customer_id')::uuid;
  elsif v_count=1 and v_command='customer_status' and p_status='done' then
    update public.isp_customers
    set status=case when coalesce((v_payload->>'disabled')::boolean,false) then 'suspended' else 'active' end,
        updated_at=now()
    where id=(v_payload->>'customer_id')::uuid;
  elsif v_count=1 and v_command='customer_update' then
    update public.isp_customers
    set status=case when p_status='done' then 'active' else 'pending' end, updated_at=now()
    where id=(v_payload->>'customer_id')::uuid;
  elsif v_count=1 and v_command='customer_delete' then
    if p_status='done' then
      delete from public.isp_customers where id=(v_payload->>'customer_id')::uuid;
    else
      update public.isp_customers set status='pending',updated_at=now()
      where id=(v_payload->>'customer_id')::uuid;
    end if;
  end if;

  return jsonb_build_object('ok',v_count=1);
end;
$function$;
