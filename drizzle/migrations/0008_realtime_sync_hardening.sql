-- 0008_realtime_sync_hardening.sql
-- Ensures every table subscribed by PLAYPAUSE OS clients is published to
-- Supabase Realtime and protected by non-recursive role-scoped RLS policies.

-- 1. Enable RLS on operational tables added in earlier upgrades (idempotent)
ALTER TABLE public.cafe_floor_layout_meta ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pp_approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pp_kitchen_print_events ENABLE ROW LEVEL SECURITY;

-- 2. Non-recursive SELECT policies using security-definer helpers
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'cafe_floor_layout_meta'
      AND policyname = 'pp_cafe_layout_meta_read'
  ) THEN
    CREATE POLICY pp_cafe_layout_meta_read
      ON public.cafe_floor_layout_meta
      FOR SELECT
      TO authenticated
      USING (pp_has_any_role(ARRAY['management'::text, 'cafe_cashier'::text]));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pp_approval_requests'
      AND policyname = 'pp_approval_requests_read'
  ) THEN
    CREATE POLICY pp_approval_requests_read
      ON public.pp_approval_requests
      FOR SELECT
      TO authenticated
      USING (
        pp_has_any_role(ARRAY['management'::text])
        OR requested_by = auth.uid()::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pp_kitchen_print_events'
      AND policyname = 'pp_kitchen_print_events_read'
  ) THEN
    CREATE POLICY pp_kitchen_print_events_read
      ON public.pp_kitchen_print_events
      FOR SELECT
      TO authenticated
      USING (pp_has_any_role(ARRAY['management'::text, 'cafe_cashier'::text]));
  END IF;
END $$;

-- 3. Add missing subscribed tables to supabase_realtime publication (idempotent)
DO $$
DECLARE
  tbl TEXT;
  missing_tables TEXT[] := ARRAY[
    'app_state',
    'app_users',
    'team_message_reads',
    'cafe_floor_layout_meta',
    'inventory_recipe_lines'
  ];
BEGIN
  FOREACH tbl IN ARRAY missing_tables LOOP
    IF EXISTS (
      SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = tbl
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- 4. Index on event_log(created_at DESC) for fast lightweight /api/sync/version cursor checks
CREATE INDEX IF NOT EXISTS idx_event_log_created_at_desc
  ON public.event_log (created_at DESC);
