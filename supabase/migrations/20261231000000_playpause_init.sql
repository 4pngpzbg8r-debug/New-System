-- PLAYPAUSE Operating System — Consolidated Idempotent Supabase Schema Migration
-- Safe to run repeatedly on empty or partially initialized Supabase/PostgreSQL databases.
-- Creates all operational tables, authoritative public.user_roles, public.pp_exec_sql RPC bridge,
-- RLS policies (using non-recursive security-definer helpers), Realtime publications, and defaults.

create extension if not exists "pgcrypto";

-- ───────────────────────── Roles & core state ─────────────────────────

do $$
begin
  if not exists (
    select 1
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'pp_role'
  ) then
    create type public.pp_role as enum ('management', 'kids_cashier', 'cafe_cashier');
  end if;
end
$$;

create table if not exists public.app_state (
  id integer primary key,
  setup_complete boolean not null default false,
  memberships_enabled boolean not null default false,
  pricing_version integer not null default 1
);

create table if not exists public.pricing_config (
  id integer primary key,
  currency char(3) not null default 'EGP',
  timezone text not null default 'Africa/Cairo',
  interval_minutes smallint not null default 30,
  interval_rates jsonb not null default '[]',
  promotions jsonb not null default '[]',
  membership_enabled boolean not null default false,
  membership_discount_percent numeric not null default 0,
  sibling_discount_percent numeric default 10,
  companion_free_count smallint default 1,
  companion_fee_minor bigint default 5000,
  overtime_grace_minutes smallint default 15,
  overtime_half_hour_minor bigint,
  cafe_service_enabled boolean not null default false,
  cafe_service_percent numeric(5,2) not null default 12,
  cafe_vat_enabled boolean not null default false,
  cafe_vat_percent numeric(5,2) not null default 14,
  cafe_charges_version integer not null default 1,
  kids_vat_enabled boolean not null default false,
  kids_vat_percent numeric(5,2) not null default 14,
  custom_packages jsonb not null default '[]'::jsonb,
  free_time_promotions jsonb not null default '[]'::jsonb,
  version integer not null default 1
);

alter table public.pricing_config
  add column if not exists cafe_service_enabled boolean not null default false,
  add column if not exists cafe_service_percent numeric(5,2) not null default 12,
  add column if not exists cafe_vat_enabled boolean not null default false,
  add column if not exists cafe_vat_percent numeric(5,2) not null default 14,
  add column if not exists cafe_charges_version integer not null default 1,
  add column if not exists kids_vat_enabled boolean not null default false,
  add column if not exists kids_vat_percent numeric(5,2) not null default 14,
  add column if not exists custom_packages jsonb not null default '[]'::jsonb,
  add column if not exists free_time_promotions jsonb not null default '[]'::jsonb;

-- ───────────────────────── Identity & team ─────────────────────────

create table if not exists public.app_users (
  id uuid primary key,
  email text,
  username text unique,
  display_name text not null,
  role text not null check (role in ('management','kids_cashier','cafe_cashier')),
  active boolean not null default true,
  is_owner boolean not null default false,
  permissions_json jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.pp_role not null,
  unique (user_id, role)
);

-- Backfill authoritative role rows for any pre-existing app_users records
insert into public.user_roles (user_id, role)
select u.id, u.role::public.pp_role
from public.app_users u
where exists (select 1 from auth.users a where a.id = u.id)
on conflict (user_id, role) do nothing;

create table if not exists public.user_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text not null check (role in ('management','kids_cashier','cafe_cashier')),
  invited_by uuid not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- Assign access when an auth.users record is created:
-- first account becomes owner; an active invitation match assigns its role;
-- everyone else starts inactive until a manager activates them.
create or replace function public.playpause_on_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pending record;
  has_owner boolean;
  assigned_role text;
  is_active boolean;
  owner_flag boolean;
  derived_username text;
begin
  select exists (select 1 from public.app_users where is_owner) into has_owner;
  if not has_owner then
    assigned_role := 'management';
    is_active := true;
    owner_flag := true;
  else
    select * into pending
      from public.user_invites
      where lower(email) = lower(new.email) and accepted_at is null and expires_at > now()
      order by created_at desc limit 1;
    if found then
      assigned_role := pending.role;
      is_active := true;
      owner_flag := false;
      update public.user_invites set accepted_at = now() where id = pending.id;
    else
      assigned_role := 'kids_cashier';
      is_active := false;
      owner_flag := false;
    end if;
  end if;

  derived_username := nullif(
    regexp_replace(lower(coalesce(new.raw_user_meta_data->>'username', '')), '[^a-z0-9._-]', '', 'g'),
    ''
  );

  insert into public.app_users (id, email, username, display_name, role, active, is_owner)
  values (
    new.id,
    lower(new.email),
    derived_username,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    assigned_role,
    is_active,
    owner_flag
  )
  on conflict (id) do update
    set display_name = excluded.display_name,
        username = coalesce(public.app_users.username, excluded.username),
        updated_at = now();

  insert into public.user_roles (user_id, role)
  values (new.id, assigned_role::public.pp_role)
  on conflict (user_id, role) do nothing;

  if owner_flag then
    update public.app_state set setup_complete = true where id = 1;
  end if;

  return new;
end;
$$;

drop trigger if exists playpause_on_auth_user_created on auth.users;
create trigger playpause_on_auth_user_created
after insert on auth.users
for each row execute function public.playpause_on_auth_user_created();

-- Security-definer helpers used by RLS policies (bypass RLS cleanly).
create or replace function public.pp_is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.app_users where id = auth.uid() and active);
$$;

create or replace function public.pp_has_any_role(roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role::text = any(roles)
  );
$$;

-- Service-role-only SQL execution bridge used by the hosted runtime when direct PostgreSQL TCP is unavailable.
create or replace function public.pp_exec_sql(query text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  q text := regexp_replace(btrim(query), ';\s*$', '');
  lowered text := lower(q);
  result jsonb := '[]'::jsonb;
  rec record;
begin
  if lowered ~ '^\s*(select|with|values|table)\M' or lowered ~ '\mreturning\M' then
    for rec in execute q loop
      result := result || jsonb_build_array(to_jsonb(rec));
    end loop;
  else
    execute q;
  end if;
  return result;
end;
$fn$;

revoke all on function public.pp_exec_sql(text) from public;
revoke all on function public.pp_exec_sql(text) from anon, authenticated;
grant execute on function public.pp_exec_sql(text) to service_role;

-- ───────────────────────── Kids Area ─────────────────────────

create table if not exists public.kids_daily_sequences (
  business_date date primary key,
  last_number integer not null default 0
);

create table if not exists public.kids_tickets (
  id uuid primary key,
  code bigint,
  business_date date,
  daily_number integer,
  invoice_number text,
  customer_id uuid,
  child_name text not null,
  child_age smallint,
  parent_name text,
  parent_phone text,
  siblings smallint not null default 0,
  sibling_names_json jsonb not null default '[]',
  supervisors smallint not null default 1,
  companion_count smallint,
  duration_minutes smallint not null,
  started_at timestamptz not null,
  expected_end_at timestamptz not null,
  expiration_notified_at timestamptz,
  checked_out_at timestamptz,
  status text not null default 'active' check (status in ('active','checked_out','cancelled','refunded')),
  base_minor bigint not null default 0,
  discount_minor bigint not null default 0,
  total_minor bigint not null default 0,
  paid_minor bigint not null default 0,
  currency char(3) not null,
  membership_id uuid,
  shift_id uuid not null,
  overtime_billed_intervals integer not null default 0,
  pricing_snapshot jsonb not null default '{}',
  receipt_snapshot_json jsonb,
  notes text,
  vat_enabled boolean not null default false,
  vat_percent numeric(5,2) not null default 0,
  vat_minor bigint not null default 0,
  created_by uuid not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.kids_tickets
  add column if not exists notes text,
  add column if not exists vat_enabled boolean not null default false,
  add column if not exists vat_percent numeric(5,2) not null default 0,
  add column if not exists vat_minor bigint not null default 0;

create index if not exists kids_tickets_started_idx on public.kids_tickets (started_at desc);
create index if not exists kids_tickets_started_at_idx on public.kids_tickets (started_at desc);
create index if not exists kids_tickets_status_idx on public.kids_tickets (status, expected_end_at);
create index if not exists kids_tickets_parent_phone_idx on public.kids_tickets (parent_phone);

create table if not exists public.ticket_overtime_charges (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null,
  interval_number integer not null,
  amount_minor bigint not null,
  currency char(3) not null,
  grace_minutes smallint not null,
  snapshot_json jsonb not null default '{}',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (ticket_id, interval_number)
);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  notes text,
  child_names_json jsonb not null default '[]'::jsonb,
  visit_count integer not null default 1,
  last_visit_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.customers
  add column if not exists child_names_json jsonb not null default '[]'::jsonb,
  add column if not exists visit_count integer not null default 1,
  add column if not exists last_visit_at timestamptz;

create index if not exists customers_phone_idx on public.customers (phone);
create index if not exists customers_name_idx on public.customers (name);

create table if not exists public.membership_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  price_minor bigint not null,
  currency char(3) not null,
  validity_days smallint not null,
  discount_percent numeric not null,
  covered_children smallint not null default 1,
  usage_limit integer,
  active boolean not null default true,
  version integer not null default 1,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  plan_id uuid not null,
  previous_membership_id uuid,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active','suspended','cancelled')),
  uses_count integer not null default 0,
  plan_snapshot jsonb not null default '{}',
  child_name text,
  child_age smallint,
  member_code text,
  photo_key text,
  created_by uuid,
  created_at timestamptz not null default now()
);

alter table public.memberships
  add column if not exists child_name text,
  add column if not exists child_age smallint,
  add column if not exists member_code text,
  add column if not exists photo_key text;

create unique index if not exists memberships_member_code_uidx
  on public.memberships (lower(member_code))
  where member_code is not null;

create table if not exists public.membership_versions (
  membership_id uuid primary key,
  version integer not null default 1
);

-- ───────────────────────── Café ─────────────────────────

create table if not exists public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  name_ar text,
  image_key text,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.menu_categories
  add column if not exists image_key text;

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null,
  name text not null,
  name_ar text,
  description text,
  price_minor bigint not null,
  currency char(3) not null,
  variants_json jsonb not null default '[]',
  addons_json jsonb not null default '[]',
  image_key text,
  active boolean not null default true,
  version integer not null default 1,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists menu_items_category_idx on public.menu_items (category_id);

create table if not exists public.cafe_tables (
  id integer generated always as identity primary key,
  label text not null unique,
  sort_order integer not null default 0,
  table_number integer,
  capacity integer not null default 4,
  reserved boolean not null default false,
  pos_x double precision,
  pos_y double precision,
  rotation double precision not null default 0,
  table_type text not null default 'round',
  status_override text,
  locked boolean not null default false,
  reservation_json jsonb,
  active boolean not null default true,
  version integer not null default 1,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.cafe_tables
  add column if not exists table_number integer,
  add column if not exists capacity integer not null default 4,
  add column if not exists reserved boolean not null default false,
  add column if not exists pos_x double precision,
  add column if not exists pos_y double precision,
  add column if not exists rotation double precision not null default 0,
  add column if not exists table_type text not null default 'round',
  add column if not exists status_override text,
  add column if not exists locked boolean not null default false,
  add column if not exists reservation_json jsonb;

create table if not exists public.cafe_floor_layout_meta (
  id integer primary key,
  layout_locked boolean not null default false,
  layout_version integer not null default 1,
  history_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default current_timestamp,
  updated_by uuid
);

create table if not exists public.cafe_daily_sequences (
  business_date date primary key,
  last_number integer not null default 0
);

create table if not exists public.cafe_orders (
  id uuid primary key default gen_random_uuid(),
  station_label text,
  table_id integer,
  status text not null default 'open' check (status in ('open','sent','preparing','ready','served','paid','cancelled','refunded')),
  subtotal_minor bigint not null default 0,
  discount_minor bigint not null default 0,
  total_minor bigint not null default 0,
  paid_minor bigint not null default 0,
  currency char(3) not null,
  shift_id uuid not null,
  version integer not null default 1,
  created_by uuid not null,
  updated_by uuid,
  idempotency_key text,
  payment_method text,
  created_at timestamptz not null default now(),
  invoice_number text,
  order_number text,
  daily_number integer,
  code bigint,
  settled_at timestamptz,
  receipt_snapshot_json jsonb,
  service_charge_enabled boolean not null default false,
  service_charge_percent numeric(5,2) not null default 0,
  service_charge_minor bigint not null default 0,
  vat_enabled boolean not null default false,
  vat_percent numeric(5,2) not null default 0,
  vat_minor bigint not null default 0,
  notes text,
  order_type varchar(16) not null default 'dine_in',
  customer_name varchar(120),
  customer_phone varchar(40),
  takeaway_number varchar(32)
);

alter table public.cafe_orders
  add column if not exists service_charge_enabled boolean not null default false,
  add column if not exists service_charge_percent numeric(5,2) not null default 0,
  add column if not exists service_charge_minor bigint not null default 0,
  add column if not exists vat_enabled boolean not null default false,
  add column if not exists vat_percent numeric(5,2) not null default 0,
  add column if not exists vat_minor bigint not null default 0,
  add column if not exists notes text,
  add column if not exists order_type varchar(16) not null default 'dine_in',
  add column if not exists customer_name varchar(120),
  add column if not exists customer_phone varchar(40),
  add column if not exists takeaway_number varchar(32),
  add column if not exists order_number text,
  add column if not exists daily_number integer,
  add column if not exists code bigint;

create index if not exists cafe_orders_status_idx on public.cafe_orders (status, created_at desc);
create index if not exists cafe_orders_created_at_idx on public.cafe_orders (created_at desc);

create table if not exists public.cafe_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  menu_item_id uuid not null,
  name_snapshot text not null,
  category_snapshot text not null,
  quantity integer not null,
  unit_minor bigint not null,
  line_minor bigint not null,
  modifiers_snapshot jsonb not null default '[]',
  notes text,
  voided boolean not null default false,
  recipe_snapshot_json jsonb,
  recipe_deducted_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.cafe_order_items
  add column if not exists voided boolean not null default false;

create index if not exists cafe_order_items_order_idx on public.cafe_order_items (order_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  business_type text not null,
  business_id uuid not null,
  shift_id uuid,
  kind text not null check (kind in ('payment','refund')),
  amount_minor bigint not null,
  currency char(3) not null,
  method text not null check (method in ('cash','instapay','card','other')),
  idempotency_key text,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists payments_shift_idx on public.payments (shift_id, created_at);
create index if not exists payments_created_div_idx on public.payments (created_at desc, business_type);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  area text not null check (area in ('kids','cafe')),
  status text not null default 'open' check (status in ('open','closed')),
  currency char(3) not null,
  opened_by uuid not null,
  closed_by uuid,
  opening_float_minor bigint not null default 0,
  expected_minor bigint not null default 0,
  actual_minor bigint,
  variance_minor bigint,
  expected_instapay_minor bigint,
  actual_instapay_minor bigint,
  instapay_variance_minor bigint,
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists shifts_area_status_idx on public.shifts (area, status, opened_at desc);

create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null,
  direction text not null check (direction in ('in','out')),
  amount_minor bigint not null,
  currency char(3) not null,
  reason text not null,
  idempotency_key text,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Inventory ─────────────────────────

create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null,
  quantity numeric(12,3) not null default 0,
  reorder_level numeric(12,3),
  active boolean not null default true,
  version integer not null default 1,
  category text,
  sku text unique,
  supplier text,
  description text,
  cost_minor bigint,
  cost_currency char(3) default 'EGP',
  image_key text,
  low_stock_acknowledged_at timestamptz,
  low_stock_acknowledged_by uuid references public.app_users(id) on delete set null,
  low_stock_acknowledged_version integer not null default 0,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.inventory_items
  add column if not exists low_stock_acknowledged_at timestamptz,
  add column if not exists low_stock_acknowledged_by uuid references public.app_users(id) on delete set null,
  add column if not exists low_stock_acknowledged_version integer not null default 0;

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  delta_milli bigint not null,
  before_milli bigint not null,
  after_milli bigint not null,
  reason text not null,
  idempotency_key text,
  created_by uuid not null,
  movement_type text not null,
  order_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists inventory_movements_item_idx on public.inventory_movements (item_id, created_at desc);

create table if not exists public.inventory_recipes (
  id uuid primary key default gen_random_uuid(),
  menu_item_id uuid not null,
  version integer not null,
  waste_percent numeric not null default 0,
  notes text,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (menu_item_id, version)
);

alter table public.inventory_recipes
  add column if not exists notes text;

create table if not exists public.inventory_recipe_lines (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null,
  inventory_item_id uuid not null,
  amount numeric(12,3) not null,
  unit text not null,
  waste_percent numeric not null default 0
);

create table if not exists public.inventory_stocktakes (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'draft' check (status in ('draft','finalized')),
  notes text,
  version integer not null default 1,
  created_by uuid not null,
  finalized_by uuid,
  created_at timestamptz not null default now(),
  finalized_at timestamptz
);

create table if not exists public.inventory_stocktake_lines (
  id uuid primary key default gen_random_uuid(),
  stocktake_id uuid not null,
  inventory_item_id uuid not null,
  expected_milli bigint not null,
  expected_version integer not null,
  counted_milli bigint,
  reason text,
  unique (stocktake_id, inventory_item_id)
);

-- ───────────────────────── Messaging ─────────────────────────

create table if not exists public.team_messages (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('team','kids','cafe','direct')),
  body text not null,
  audience_json jsonb not null default '[]',
  sender_id uuid not null,
  recipient_id uuid,
  conversation_key text not null,
  idempotency_key text,
  created_at timestamptz not null default now()
);

create table if not exists public.team_message_reads (
  message_id uuid not null,
  user_id uuid not null,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- ───────────────────────── Imports, audit, sync, AI, approvals ─────────────────────────

create table if not exists public.menu_imports (
  id uuid primary key default gen_random_uuid(),
  filename text not null,
  source_sha256 char(64) not null,
  status text not null default 'draft' check (status in ('draft','failed','applied','cancelled')),
  extracted_count integer not null default 0,
  summary_json jsonb not null default '{}',
  version integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz
);

create table if not exists public.menu_import_items (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null,
  extracted_json jsonb not null default '{}',
  action text not null default 'review' check (action in ('add','update','deactivate','ignore','review')),
  match_menu_item_id uuid,
  confidence numeric not null default 0,
  warnings_json jsonb not null default '[]',
  version integer not null default 1,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  action text not null,
  entity text not null,
  entity_id text not null,
  before_json jsonb,
  after_json jsonb,
  department text,
  category text not null default 'business',
  device_id text,
  device_name text,
  actor_username text,
  actor_role text,
  result text not null default 'success',
  failure_reason text,
  correlation_id text,
  created_at timestamptz not null default now()
);

alter table public.audit_log
  add column if not exists department text,
  add column if not exists category text not null default 'business',
  add column if not exists device_id text,
  add column if not exists device_name text,
  add column if not exists actor_username text,
  add column if not exists actor_role text,
  add column if not exists result text not null default 'success',
  add column if not exists failure_reason text,
  add column if not exists correlation_id text;

create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);
create index if not exists audit_log_action_idx on public.audit_log (action);
create index if not exists audit_log_department_idx on public.audit_log (department);

create table if not exists public.event_log (
  id uuid primary key default gen_random_uuid(),
  entity text not null,
  entity_id text not null,
  action text not null,
  payload_json jsonb not null default '{}',
  audience_json jsonb not null default '[]',
  audience_users_json jsonb not null default '[]',
  actor_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_event_log_created_at_desc on public.event_log (created_at desc);

create table if not exists public.idempotency_records (
  idempotency_key text primary key,
  actor_id uuid not null,
  operation text not null,
  response_json jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.pp_approval_requests (
  id text primary key,
  action_type text not null,
  entity_type text not null,
  entity_id text not null,
  reference_label text,
  original_amount_minor integer not null default 0,
  adjusted_amount_minor integer not null default 0,
  delta_minutes integer,
  reason text not null,
  status text not null default 'pending',
  requested_by text not null,
  requested_by_name text,
  requested_at timestamptz not null default now(),
  decided_by text,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text
);

create table if not exists public.pp_kitchen_print_events (
  id uuid primary key,
  order_id uuid not null,
  print_kind text not null default 'initial',
  items_json jsonb not null default '[]'::jsonb,
  notes text,
  table_label text,
  order_number text,
  printed_by uuid references public.app_users(id) on delete set null,
  printed_by_name text,
  printed_at timestamptz not null default now()
);
create index if not exists pp_kitchen_print_events_order_idx
  on public.pp_kitchen_print_events (order_id, printed_at desc);

create table if not exists public.pp_ai_preferences (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  voice_profile text not null default 'male',
  auto_speak boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.pp_ai_conversations (
  id uuid primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  role text not null,
  content text not null,
  tool_calls_json jsonb,
  status text not null default 'completed',
  created_at timestamptz not null default now()
);
create index if not exists pp_ai_conversations_user_idx
  on public.pp_ai_conversations (user_id, created_at desc);

-- ───────────────────────── Grants ─────────────────────────

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all tables in schema public to postgres;
grant all on all sequences in schema public to postgres, service_role;
grant all on all functions in schema public to postgres;
grant select on public.cafe_floor_layout_meta, public.pp_approval_requests, public.pp_kitchen_print_events to authenticated;
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges in schema public grant all on tables to postgres;
alter default privileges in schema public grant all on sequences to postgres;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'sandbox_exec') then
    execute 'grant all on all tables in schema public to sandbox_exec';
    execute 'grant all on all sequences in schema public to sandbox_exec';
    execute 'grant all on all functions in schema public to sandbox_exec';
  end if;
end
$grants$;

-- ───────────────────────── Row Level Security ─────────────────────────

do $$
declare
  tbl text;
  rls_tables text[] := array[
    'app_state',
    'pricing_config',
    'app_users',
    'user_roles',
    'user_invites',
    'kids_daily_sequences',
    'kids_tickets',
    'ticket_overtime_charges',
    'customers',
    'membership_plans',
    'memberships',
    'membership_versions',
    'menu_categories',
    'menu_items',
    'cafe_tables',
    'cafe_floor_layout_meta',
    'cafe_daily_sequences',
    'cafe_orders',
    'cafe_order_items',
    'payments',
    'shifts',
    'cash_movements',
    'inventory_items',
    'inventory_movements',
    'inventory_recipes',
    'inventory_recipe_lines',
    'inventory_stocktakes',
    'inventory_stocktake_lines',
    'team_messages',
    'team_message_reads',
    'menu_imports',
    'menu_import_items',
    'audit_log',
    'event_log',
    'idempotency_records',
    'pp_approval_requests',
    'pp_kitchen_print_events',
    'pp_ai_preferences',
    'pp_ai_conversations'
  ];
begin
  foreach tbl in array rls_tables loop
    execute format('alter table public.%I enable row level security', tbl);
  end loop;
end
$$;

do $$
declare
  t text;
  mgmt_tables text[] := array[
    'kids_tickets','ticket_overtime_charges','kids_daily_sequences','customers',
    'membership_plans','memberships','membership_versions','menu_categories',
    'menu_items','cafe_tables','cafe_orders','cafe_order_items','payments',
    'shifts','cash_movements','inventory_items','inventory_movements',
    'inventory_recipes','inventory_recipe_lines','inventory_stocktakes',
    'inventory_stocktake_lines','menu_imports','menu_import_items','audit_log',
    'app_users','user_invites'
  ];
  kids_tables text[] := array[
    'kids_tickets','ticket_overtime_charges','customers',
    'membership_plans','memberships','membership_versions'
  ];
  cafe_tables_arr text[] := array[
    'menu_categories','menu_items','cafe_tables','cafe_orders','cafe_order_items','payments'
  ];
  shared_tables text[] := array[
    'shifts','cash_movements','team_message_reads','pricing_config','app_state'
  ];
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_roles' and policyname = 'user_roles_self_read') then
    create policy user_roles_self_read on public.user_roles for select to authenticated using (auth.uid() = user_id);
  end if;

  foreach t in array mgmt_tables loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'pp_mgmt_read_all') then
      execute format('create policy pp_mgmt_read_all on public.%I for select to authenticated using (public.pp_has_any_role(array[''management'']))', t);
    end if;
  end loop;

  foreach t in array kids_tables loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'pp_kids_area_read') then
      execute format('create policy pp_kids_area_read on public.%I for select to authenticated using (public.pp_has_any_role(array[''kids_cashier'']))', t);
    end if;
  end loop;

  foreach t in array cafe_tables_arr loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'pp_cafe_area_read') then
      execute format('create policy pp_cafe_area_read on public.%I for select to authenticated using (public.pp_has_any_role(array[''cafe_cashier'']))', t);
    end if;
  end loop;

  foreach t in array shared_tables loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'pp_active_read') then
      execute format('create policy pp_active_read on public.%I for select to authenticated using (public.pp_is_active_user())', t);
    end if;
  end loop;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'team_messages' and policyname = 'pp_team_messages_read') then
    create policy pp_team_messages_read
      on public.team_messages
      for select
      to authenticated
      using (
        sender_id = auth.uid()
        or recipient_id = auth.uid()
        or (
          recipient_id is null
          and (
            channel = 'team'
            or (channel = 'kids' and public.pp_has_any_role(array['management','kids_cashier']))
            or (channel = 'cafe' and public.pp_has_any_role(array['management','cafe_cashier']))
          )
        )
      );
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'cafe_floor_layout_meta' and policyname = 'pp_cafe_layout_meta_read') then
    create policy pp_cafe_layout_meta_read
      on public.cafe_floor_layout_meta
      for select
      to authenticated
      using (public.pp_has_any_role(array['management','cafe_cashier']));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'pp_approval_requests' and policyname = 'pp_approval_requests_read') then
    create policy pp_approval_requests_read
      on public.pp_approval_requests
      for select
      to authenticated
      using (public.pp_has_any_role(array['management']) or requested_by = auth.uid()::text);
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'pp_kitchen_print_events' and policyname = 'pp_kitchen_print_events_read') then
    create policy pp_kitchen_print_events_read
      on public.pp_kitchen_print_events
      for select
      to authenticated
      using (public.pp_has_any_role(array['management','cafe_cashier']));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'pp_ai_conversations' and policyname = 'pp_ai_conversations_self_read') then
    create policy pp_ai_conversations_self_read
      on public.pp_ai_conversations
      for select
      to authenticated
      using (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'pp_ai_preferences' and policyname = 'pp_ai_preferences_self_read') then
    create policy pp_ai_preferences_self_read
      on public.pp_ai_preferences
      for select
      to authenticated
      using (user_id = auth.uid());
  end if;
end
$$;

-- ───────────────────────── Realtime publication ─────────────────────────

alter table public.kids_tickets replica identity full;
alter table public.cafe_orders replica identity full;
alter table public.cafe_tables replica identity full;
alter table public.shifts replica identity full;
alter table public.payments replica identity full;
alter table public.team_messages replica identity full;

do $$
declare
  tbl text;
  rt_tables text[] := array[
    'app_state',
    'app_users',
    'pricing_config',
    'kids_tickets',
    'ticket_overtime_charges',
    'cafe_orders',
    'cafe_order_items',
    'cafe_tables',
    'cafe_floor_layout_meta',
    'shifts',
    'cash_movements',
    'team_messages',
    'team_message_reads',
    'menu_items',
    'menu_categories',
    'inventory_items',
    'inventory_movements',
    'inventory_recipes',
    'inventory_recipe_lines',
    'memberships',
    'customers',
    'payments',
    'pp_approval_requests',
    'pp_kitchen_print_events'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array rt_tables loop
      if exists (select 1 from pg_tables where schemaname = 'public' and tablename = tbl)
         and not exists (
           select 1 from pg_publication_tables
           where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
         ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end
$$;

-- ───────────────────────── Default seed rows ─────────────────────────

insert into public.app_state (id) values (1) on conflict (id) do nothing;

insert into public.pricing_config
  (id, currency, timezone, interval_minutes, interval_rates, promotions,
   membership_enabled, membership_discount_percent, sibling_discount_percent,
   companion_free_count, companion_fee_minor, overtime_grace_minutes, overtime_half_hour_minor, version)
values
  (1, 'EGP', 'Africa/Cairo', 30,
   '[{"interval":1,"priceMinor":9000,"enabled":true},{"interval":2,"priceMinor":18000,"enabled":true}]'::jsonb,
   '[]'::jsonb, false, 0, 10, 1, 5000, 15, null, 1)
on conflict (id) do nothing;

insert into public.cafe_floor_layout_meta (id, layout_locked, layout_version)
values (1, false, 1)
on conflict (id) do nothing;

insert into public.cafe_tables (label, sort_order, active, table_number, capacity, table_type)
select
  'Table ' || n,
  n,
  true,
  n,
  case when n >= 19 then 6 else 4 end,
  case when n >= 19 then 'booth' else 'round' end
from generate_series(1, 20) as n
on conflict (label) do nothing;

notify pgrst, 'reload schema';
