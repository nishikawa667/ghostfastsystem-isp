-- Keep customer-targeted notices from blocking customer deletion.
alter table public.isp_notices
  drop constraint if exists isp_notices_customer_target_check;
alter table public.isp_notices
  add constraint isp_notices_customer_target_check check (
    target_type = 'customer'
    or (target_type <> 'customer' and customer_id is null)
  );
