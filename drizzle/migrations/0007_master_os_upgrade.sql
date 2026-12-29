-- PLAYPAUSE OS Master System Upgrade Migration 0007 (idempotent, non-destructive)

-- 1. Ensure Café floor plan tables 17..20 exist (preserving existing tables 1..16)
INSERT INTO public.cafe_tables (id, label, sort_order, active, version, table_number, capacity, reserved, rotation, table_type, locked)
OVERRIDING SYSTEM VALUE
VALUES
  (17, 'Table 17', 17, true, 1, 17, 4, false, 0, 'round', false),
  (18, 'Table 18', 18, true, 1, 18, 4, false, 0, 'round', false),
  (19, 'Table 19', 19, true, 1, 19, 4, false, 0, 'round', false),
  (20, 'Table 20', 20, true, 1, 20, 6, false, 0, 'booth', false)
ON CONFLICT (id) DO NOTHING;

-- 2. Custom packages & free-time promotions persistence on pricing_config
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS custom_packages jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS free_time_promotions jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 3. Structured audit metadata columns (department, category, device, actor snapshot, result, correlation)
ALTER TABLE public.audit_log
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'business',
  ADD COLUMN IF NOT EXISTS device_id text,
  ADD COLUMN IF NOT EXISTS device_name text,
  ADD COLUMN IF NOT EXISTS actor_username text,
  ADD COLUMN IF NOT EXISTS actor_role text,
  ADD COLUMN IF NOT EXISTS result text NOT NULL DEFAULT 'success',
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS correlation_id text;

-- 4. Customer CRM profile enrichment (multi-child names, visit counter, last visit)
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS child_names_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS visit_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_visit_at timestamptz;

-- 5. Kitchen / Bar preparation receipt print events (enables delta-only reprints)
CREATE TABLE IF NOT EXISTS public.pp_kitchen_print_events (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL,
  print_kind text NOT NULL DEFAULT 'initial',
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  table_label text,
  order_number text,
  printed_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  printed_by_name text,
  printed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pp_kitchen_print_events_order_idx
  ON public.pp_kitchen_print_events (order_id, printed_at DESC);

-- 6. PlayPause AI per-user voice & playback preferences
CREATE TABLE IF NOT EXISTS public.pp_ai_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  voice_profile text NOT NULL DEFAULT 'male',
  auto_speak boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7. PlayPause AI per-user conversation history
CREATE TABLE IF NOT EXISTS public.pp_ai_conversations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  role text NOT NULL,
  content text NOT NULL,
  tool_calls_json jsonb,
  status text NOT NULL DEFAULT 'completed',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pp_ai_conversations_user_idx
  ON public.pp_ai_conversations (user_id, created_at DESC);

-- 8. Performance indexes for permanent operational records & search
CREATE INDEX IF NOT EXISTS kids_tickets_started_at_idx ON public.kids_tickets (started_at DESC);
CREATE INDEX IF NOT EXISTS kids_tickets_parent_phone_idx ON public.kids_tickets (parent_phone);
CREATE INDEX IF NOT EXISTS cafe_orders_created_at_idx ON public.cafe_orders (created_at DESC);
CREATE INDEX IF NOT EXISTS cafe_orders_status_idx ON public.cafe_orders (status);
CREATE INDEX IF NOT EXISTS payments_created_div_idx ON public.payments (created_at DESC, business_type);
CREATE INDEX IF NOT EXISTS audit_log_created_at_idx ON public.audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_action_idx ON public.audit_log (action);
CREATE INDEX IF NOT EXISTS audit_log_department_idx ON public.audit_log (department);
CREATE INDEX IF NOT EXISTS customers_phone_idx ON public.customers (phone);
CREATE INDEX IF NOT EXISTS customers_name_idx ON public.customers (name);

-- 9. Enable Supabase Realtime publications for multi-device synchronization
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.pp_approval_requests;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.pp_kitchen_print_events;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cafe_orders;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.kids_tickets;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.customers;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.shifts;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
