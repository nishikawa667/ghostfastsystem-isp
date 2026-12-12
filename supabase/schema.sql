-- GHOSTFASTSYSTEM ISP initial schema
create extension if not exists pgcrypto;
create table if not exists public.routers (
 id uuid primary key default gen_random_uuid(), router_key text not null unique,
 identity text, version text, uptime text, cpu integer not null default 0,
 memory_free bigint not null default 0, interfaces jsonb not null default '[]'::jsonb, agent_version text,
 online boolean not null default false, is_primary boolean not null default false,
 last_seen timestamptz, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.routers add column if not exists agent_version text;
create unique index if not exists routers_one_primary on public.routers(is_primary) where is_primary=true;
create table if not exists public.router_commands (
 id uuid primary key default gen_random_uuid(), router_key text not null references public.routers(router_key) on update cascade on delete cascade,
 command text not null, payload jsonb not null default '{}'::jsonb,
 status text not null default 'pending' check(status in ('pending','sent','done','failed','cancelled')),
 result jsonb, created_at timestamptz not null default now(), completed_at timestamptz
);
create index if not exists router_commands_pending_idx on public.router_commands(router_key,status,created_at);
create table if not exists public.isp_plans (
 id uuid primary key default gen_random_uuid(), name text not null,
 download_mbps numeric(10,2) not null check(download_mbps>0), upload_mbps numeric(10,2) not null check(upload_mbps>0),
 burst_download_mbps numeric(10,2), burst_upload_mbps numeric(10,2), price numeric(12,2) not null default 0,
 active boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.isp_customers (
 id uuid primary key default gen_random_uuid(), full_name text not null, document_number text, phone text,
 service_type text not null check(service_type in ('hotspot','pppoe','static_ip')),
 username text, password_secret text, ip_address inet, mac_address macaddr,
 plan_id uuid references public.isp_plans(id) on delete set null,
 status text not null default 'active' check(status in ('active','suspended','pending','cancelled')),
 expires_at timestamptz, notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists isp_customers_username_unique on public.isp_customers(username) where username is not null;
create table if not exists public.router_audit (
 id uuid primary key default gen_random_uuid(), router_key text, actor text not null default 'system',
 action text not null, details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
alter table public.routers enable row level security;
alter table public.router_commands enable row level security;
alter table public.isp_plans enable row level security;
alter table public.isp_customers enable row level security;
alter table public.router_audit enable row level security;
revoke all on public.routers,public.router_commands,public.isp_plans,public.isp_customers,public.router_audit from anon,authenticated;
grant all on public.routers,public.router_commands,public.isp_plans,public.isp_customers,public.router_audit to service_role;
