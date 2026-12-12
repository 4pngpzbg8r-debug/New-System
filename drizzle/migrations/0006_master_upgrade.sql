-- PLAYPAUSE OS Master System Upgrade Migration (idempotent, non-destructive)

-- 1. Kids Area 14% VAT configuration alongside Café 12% service charge & 14% VAT
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS kids_vat_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kids_vat_percent numeric(5,2) NOT NULL DEFAULT 14;

-- 2. Kids Area ticket notes & transaction-effective VAT snapshot
ALTER TABLE public.kids_tickets
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS vat_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vat_percent numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_minor bigint NOT NULL DEFAULT 0;

-- 3. Recipe preparation specifications / notes
ALTER TABLE public.inventory_recipes
  ADD COLUMN IF NOT EXISTS notes text;

-- 4. Inventory low-stock alert acknowledgment tracking (prevents alert spam)
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS low_stock_acknowledged_at timestamptz,
  ADD COLUMN IF NOT EXISTS low_stock_acknowledged_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS low_stock_acknowledged_version integer NOT NULL DEFAULT 0;

-- 5. Membership card fields: child full name, age, unique code, optional photo key
ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS child_name text,
  ADD COLUMN IF NOT EXISTS child_age smallint,
  ADD COLUMN IF NOT EXISTS member_code text,
  ADD COLUMN IF NOT EXISTS photo_key text;

CREATE UNIQUE INDEX IF NOT EXISTS memberships_member_code_uidx
  ON public.memberships (lower(member_code))
  WHERE member_code IS NOT NULL;

-- 6. Ensure inventory & pricing tables broadcast via Supabase Realtime for multi-device sync
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_items;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_recipes;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.pricing_config;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
