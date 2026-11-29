-- ============================================================================
-- نُظم POS SaaS — Production Multi-Tenant Schema, RLS & Atomic RPC Migration
-- ============================================================================
-- Security & Performance Principles:
-- 1. Zero USING (true) on internal/operational tables.
-- 2. Private schema SECURITY DEFINER helpers prevent RLS infinite recursion.
-- 3. All FK columns & tenant/branch filters indexed.
-- 4. Public QR Menu uses constrained SECURITY DEFINER RPCs (server-computed prices).
-- 5. Anti-Privilege Escalation: Managers can manage 'cashier' rows only.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Private helper schema (never exposed via PostgREST Data API)
CREATE SCHEMA IF NOT EXISTS private;

-- ============================================================================
-- 2. CORE PLATFORM & TENANT TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.plan_matrix (
  plan_id text PRIMARY KEY CHECK (plan_id IN ('free', 'basic', 'pro', 'enterprise')),
  monthly_price numeric(12, 3) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  max_staff integer NOT NULL DEFAULT 2 CHECK (max_staff >= 1),
  max_branches integer NOT NULL DEFAULT 1 CHECK (max_branches >= 1),
  max_products integer NOT NULL DEFAULT 15 CHECK (max_products >= 1),
  features jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_ar text NOT NULL,
  name_en text NOT NULL DEFAULT '',
  business_type text NOT NULL DEFAULT 'مطعم وكافيه',
  logo_url text NOT NULL DEFAULT '',
  logo_emoji text NOT NULL DEFAULT '🌿',
  primary_color text NOT NULL DEFAULT '#1E4D3B',
  accent_color text NOT NULL DEFAULT '#D97706',
  vat_number text NOT NULL DEFAULT '',
  cr_number text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  footer_note text NOT NULL DEFAULT 'شكراً لزيارتكم ونتمنى لكم وجبة شهية!',
  currency_code text NOT NULL DEFAULT 'SAR',
  currency_symbol text NOT NULL DEFAULT 'ر.س',
  vat_mode text NOT NULL DEFAULT 'exclusive' CHECK (vat_mode IN ('exclusive', 'inclusive', 'none')),
  vat_rate numeric(5, 2) NOT NULL DEFAULT 15.00 CHECK (vat_rate >= 0),
  table_count integer NOT NULL DEFAULT 12 CHECK (table_count >= 1 AND table_count <= 200),
  plan_id text NOT NULL DEFAULT 'pro' REFERENCES public.plan_matrix(plan_id),
  subscription_status text NOT NULL DEFAULT 'active' CHECK (subscription_status IN ('active', 'trial', 'suspended', 'expired')),
  expires_at date NOT NULL DEFAULT (current_date + interval '180 days')::date,
  feature_overrides jsonb,
  max_branches_override integer,
  max_products_override integer,
  max_staff_override integer,
  monthly_price_override numeric(12, 3),
  menu_design jsonb NOT NULL DEFAULT '{}'::jsonb,
  qr_design jsonb NOT NULL DEFAULT '{}'::jsonb,
  zatca_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  active_branch_id uuid,
  sound_enabled boolean NOT NULL DEFAULT true,
  pos_lang_mode text NOT NULL DEFAULT 'both' CHECK (pos_lang_mode IN ('ar', 'en', 'both')),
  kds_lang_mode text NOT NULL DEFAULT 'both' CHECK (kds_lang_mode IN ('ar', 'en', 'both')),
  menu_lang_mode text NOT NULL DEFAULT 'both' CHECK (menu_lang_mode IN ('ar', 'en', 'both')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  is_main boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS branches_tenant_id_idx ON public.branches (tenant_id);

CREATE TABLE IF NOT EXISTS public.staff_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL,
  username text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'manager', 'cashier')),
  pin_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, username)
);
CREATE INDEX IF NOT EXISTS staff_members_tenant_id_idx ON public.staff_members (tenant_id);
CREATE INDEX IF NOT EXISTS staff_members_branch_id_idx ON public.staff_members (branch_id);
CREATE INDEX IF NOT EXISTS staff_members_auth_user_id_idx ON public.staff_members (auth_user_id);

-- Safe view omitting pin_hash (security_invoker preserves caller RLS)
CREATE OR REPLACE VIEW public.staff_members_safe
WITH (security_invoker = true) AS
SELECT
  id, tenant_id, branch_id, auth_user_id, name, username, role, active, permissions, created_at, updated_at
FROM public.staff_members;

-- ============================================================================
-- 3. MENU, INVENTORY & BOM TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name_ar text NOT NULL,
  name_en text NOT NULL DEFAULT '',
  emoji text NOT NULL DEFAULT '🍽️',
  sort_order integer NOT NULL DEFAULT 1,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS categories_tenant_sort_idx ON public.categories (tenant_id, sort_order);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  name_ar text NOT NULL,
  name_en text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  barcode text NOT NULL DEFAULT '',
  emoji text NOT NULL DEFAULT '🍽️',
  image_url text NOT NULL DEFAULT '',
  price numeric(12, 3) NOT NULL DEFAULT 0 CHECK (price >= 0),
  cost numeric(12, 3) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  calories integer,
  tags jsonb NOT NULL DEFAULT '{"spicy":false,"isNew":false,"veg":false}'::jsonb,
  allergens text[] NOT NULL DEFAULT ARRAY[]::text[],
  modifiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  removals jsonb NOT NULL DEFAULT '[]'::jsonb,
  available boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS products_tenant_id_idx ON public.products (tenant_id);
CREATE INDEX IF NOT EXISTS products_category_id_idx ON public.products (category_id);
CREATE INDEX IF NOT EXISTS products_tenant_barcode_idx ON public.products (tenant_id, barcode) WHERE barcode <> '';

CREATE TABLE IF NOT EXISTS public.raw_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'مواد خام',
  unit text NOT NULL DEFAULT 'حبة',
  current_stock numeric(14, 3) NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
  min_threshold numeric(14, 3) NOT NULL DEFAULT 0 CHECK (min_threshold >= 0),
  unit_cost numeric(12, 3) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS raw_materials_tenant_branch_idx ON public.raw_materials (tenant_id, branch_id);

CREATE TABLE IF NOT EXISTS public.product_recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES public.raw_materials(id) ON DELETE CASCADE,
  qty_per_unit numeric(12, 3) NOT NULL CHECK (qty_per_unit > 0),
  UNIQUE (product_id, material_id)
);
CREATE INDEX IF NOT EXISTS product_recipes_tenant_id_idx ON public.product_recipes (tenant_id);
CREATE INDEX IF NOT EXISTS product_recipes_material_id_idx ON public.product_recipes (material_id);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES public.raw_materials(id) ON DELETE CASCADE,
  material_name text NOT NULL DEFAULT '',
  unit text NOT NULL DEFAULT '',
  delta_qty numeric(14, 3) NOT NULL,
  balance_after numeric(14, 3),
  reason_type text NOT NULL CHECK (reason_type IN ('sale', 'purchase', 'return_restock', 'manual_adjust')),
  ref_id text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_movements_tenant_created_idx ON public.stock_movements (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_material_id_idx ON public.stock_movements (material_id);

-- ============================================================================
-- 4. SHIFTS, SALES, CREDIT NOTES, QR, KDS & CUSTOMER TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  shift_number text NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'closed')),
  opened_by_staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  opened_by_name text NOT NULL,
  closed_by_staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  closed_by_name text NOT NULL DEFAULT '',
  opening_cash numeric(12, 3) NOT NULL DEFAULT 0 CHECK (opening_cash >= 0),
  cash_movements jsonb NOT NULL DEFAULT '[]'::jsonb,
  expected_cash numeric(12, 3) NOT NULL DEFAULT 0,
  actual_cash numeric(12, 3),
  variance numeric(12, 3),
  z_snapshot jsonb,
  notes text NOT NULL DEFAULT '',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS shifts_tenant_branch_idx ON public.shifts (tenant_id, branch_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  shift_id uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  invoice_number text NOT NULL,
  pager_number text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'POS' CHECK (source IN ('POS', 'QR')),
  order_type text NOT NULL DEFAULT 'dine_in' CHECK (order_type IN ('dine_in', 'takeaway')),
  table_number text NOT NULL DEFAULT '',
  customer_name text NOT NULL DEFAULT '',
  customer_phone text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal numeric(12, 3) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  coupon_code text,
  loyalty_points_redeemed integer NOT NULL DEFAULT 0,
  vat_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  total numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total >= 0),
  total_cost numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'card', 'split')),
  cash_paid numeric(12, 3) NOT NULL DEFAULT 0 CHECK (cash_paid >= 0),
  card_paid numeric(12, 3) NOT NULL DEFAULT 0 CHECK (card_paid >= 0),
  cash_received numeric(12, 3) NOT NULL DEFAULT 0 CHECK (cash_received >= 0),
  cash_change numeric(12, 3) NOT NULL DEFAULT 0 CHECK (cash_change >= 0),
  cashier_staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  cashier_name text NOT NULL DEFAULT '',
  zatca_icv integer,
  zatca_uuid uuid,
  zatca_hash text,
  zatca_pih text,
  zatca_status text NOT NULL DEFAULT 'pending_report' CHECK (zatca_status IN ('pending_report', 'reported', 'cleared', 'failed')),
  zatca_xml text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_tenant_created_idx ON public.orders (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_shift_id_idx ON public.orders (shift_id);
CREATE INDEX IF NOT EXISTS orders_branch_id_idx ON public.orders (branch_id);

CREATE TABLE IF NOT EXISTS public.credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  shift_id uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  original_order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  original_invoice_number text NOT NULL DEFAULT '',
  credit_note_number text NOT NULL,
  reason text NOT NULL,
  refund_method text NOT NULL CHECK (refund_method IN ('cash', 'card')),
  restock_bom boolean NOT NULL DEFAULT false,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal numeric(12, 3) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_share numeric(12, 3) NOT NULL DEFAULT 0 CHECK (discount_share >= 0),
  vat_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  total numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total >= 0),
  total_cost numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  actor_staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  actor_name text NOT NULL DEFAULT '',
  zatca_icv integer,
  zatca_uuid uuid,
  zatca_hash text,
  zatca_pih text,
  zatca_status text NOT NULL DEFAULT 'pending_report' CHECK (zatca_status IN ('pending_report', 'reported', 'cleared', 'failed')),
  zatca_xml text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_notes_tenant_created_idx ON public.credit_notes (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS credit_notes_original_order_idx ON public.credit_notes (original_order_id);

CREATE TABLE IF NOT EXISTS public.qr_pending_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  table_number text NOT NULL DEFAULT '1',
  customer_name text NOT NULL DEFAULT '',
  customer_phone text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  coupon_code text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal numeric(12, 3) NOT NULL DEFAULT 0,
  discount_amount numeric(12, 3) NOT NULL DEFAULT 0,
  vat_amount numeric(12, 3) NOT NULL DEFAULT 0,
  total numeric(12, 3) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  pager_number text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qr_pending_orders_tenant_status_idx ON public.qr_pending_orders (tenant_id, branch_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.kds_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  invoice_number text NOT NULL,
  pager_number text NOT NULL DEFAULT '',
  order_type text NOT NULL DEFAULT 'dine_in' CHECK (order_type IN ('dine_in', 'takeaway')),
  table_number text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'ready', 'completed')),
  last_ring_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS kds_tickets_tenant_branch_status_idx ON public.kds_tickets (tenant_id, branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS kds_tickets_order_id_idx ON public.kds_tickets (order_id);

-- Zero-PII public pager status tracker (used ONLY for /m/:slug customer live pager Realtime)
CREATE TABLE IF NOT EXISTS public.public_order_status (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  qr_order_id uuid REFERENCES public.qr_pending_orders(id) ON DELETE CASCADE,
  kds_ticket_id uuid REFERENCES public.kds_tickets(id) ON DELETE SET NULL,
  pager_number text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'preparing', 'ready', 'completed')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS public_order_status_qr_idx ON public.public_order_status (qr_order_id);
CREATE INDEX IF NOT EXISTS public_order_status_kds_idx ON public.public_order_status (kds_ticket_id);

CREATE TABLE IF NOT EXISTS public.waiter_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  table_number text NOT NULL,
  call_type text NOT NULL CHECK (call_type IN ('waiter', 'bill', 'supplies')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS waiter_calls_tenant_status_idx ON public.waiter_calls (tenant_id, branch_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  type text NOT NULL CHECK (type IN ('percent', 'fixed')),
  value numeric(12, 3) NOT NULL CHECK (value > 0),
  min_order numeric(12, 3) NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  expires_at text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  uses_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS coupons_tenant_id_idx ON public.coupons (tenant_id);

CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  phone text NOT NULL,
  loyalty_points integer NOT NULL DEFAULT 0 CHECK (loyalty_points >= 0),
  redeemed_points integer NOT NULL DEFAULT 0 CHECK (redeemed_points >= 0),
  total_spent numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
  visits_count integer NOT NULL DEFAULT 0 CHECK (visits_count >= 0),
  last_order_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone)
);
CREATE INDEX IF NOT EXISTS customers_tenant_id_idx ON public.customers (tenant_id);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  vat_number text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS suppliers_tenant_id_idx ON public.suppliers (tenant_id);

CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  reference_number text NOT NULL,
  purchase_date date NOT NULL DEFAULT current_date,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  supplier_name text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'مواد خام ومكونات',
  vat_mode text NOT NULL DEFAULT 'exclusive' CHECK (vat_mode IN ('exclusive', 'inclusive', 'none')),
  vat_rate numeric(5, 2) NOT NULL DEFAULT 15.00,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal numeric(12, 3) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  vat_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  total numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  remaining_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  payment_status text NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
  payments jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchases_tenant_date_idx ON public.purchases (tenant_id, purchase_date DESC);

CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_event_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'تشغيلية',
  amount numeric(12, 3) NOT NULL CHECK (amount > 0),
  expense_date date NOT NULL DEFAULT current_date,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_tenant_date_idx ON public.expenses (tenant_id, expense_date DESC);

CREATE TABLE IF NOT EXISTS public.feedbacks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  qr_order_id uuid REFERENCES public.qr_pending_orders(id) ON DELETE SET NULL,
  pager_number text NOT NULL DEFAULT '',
  rating integer NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedbacks_tenant_created_idx ON public.feedbacks (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  actor_label text NOT NULL,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_tenant_created_idx ON public.audit_logs (tenant_id, created_at DESC);

-- ============================================================================
-- 5. PRIVATE SECURITY DEFINER HELPERS (ANTI-RECURSION & ANTI-ESCALATION)
-- ============================================================================

CREATE OR REPLACE FUNCTION private.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    (((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'super_admin'),
    false
  );
$$;

DROP FUNCTION IF EXISTS private.get_user_tenant_ids() CASCADE;
CREATE OR REPLACE FUNCTION private.get_user_tenant_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.tenant_id
  FROM public.staff_members sm
  WHERE sm.auth_user_id = (SELECT auth.uid())
    AND sm.active = true;
$$;

CREATE OR REPLACE FUNCTION private.get_user_role_for_tenant(p_tenant_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT sm.role
  FROM public.staff_members sm
  WHERE sm.tenant_id = p_tenant_id
    AND sm.auth_user_id = (SELECT auth.uid())
    AND sm.active = true
  LIMIT 1;
$$;

GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON FUNCTION private.is_super_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.get_user_tenant_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.get_user_role_for_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION private.get_user_tenant_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION private.get_user_role_for_tenant(uuid) TO authenticated;

-- ============================================================================
-- 6. ROW LEVEL SECURITY (STRICT MULTI-TENANT ISOLATION)
-- ============================================================================

ALTER TABLE public.plan_matrix ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raw_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_pending_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kds_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_order_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waiter_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedbacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- plan_matrix: authenticated read, super_admin write
DROP POLICY IF EXISTS plan_matrix_select_auth ON public.plan_matrix;
CREATE POLICY plan_matrix_select_auth ON public.plan_matrix
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS plan_matrix_admin_all ON public.plan_matrix;
CREATE POLICY plan_matrix_admin_all ON public.plan_matrix
  FOR ALL TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

-- tenants: members read/update own tenant (cannot change plan/status unless super_admin)
DROP POLICY IF EXISTS tenants_select_member ON public.tenants;
CREATE POLICY tenants_select_member ON public.tenants
  FOR SELECT TO authenticated
  USING (id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()));

DROP POLICY IF EXISTS tenants_insert_admin ON public.tenants;
CREATE POLICY tenants_insert_admin ON public.tenants
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_super_admin()));

DROP POLICY IF EXISTS tenants_update_owner_or_admin ON public.tenants;
CREATE POLICY tenants_update_owner_or_admin ON public.tenants
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.is_super_admin())
    OR (id IN (SELECT private.get_user_tenant_ids()) AND (SELECT private.get_user_role_for_tenant(id)) = 'owner')
  )
  WITH CHECK (
    (SELECT private.is_super_admin())
    OR (id IN (SELECT private.get_user_tenant_ids()) AND (SELECT private.get_user_role_for_tenant(id)) = 'owner')
  );

DROP POLICY IF EXISTS tenants_delete_admin ON public.tenants;
CREATE POLICY tenants_delete_admin ON public.tenants
  FOR DELETE TO authenticated
  USING ((SELECT private.is_super_admin()));

-- staff_members: tenant isolated + strict anti-privilege escalation for managers
DROP POLICY IF EXISTS staff_select_tenant ON public.staff_members;
CREATE POLICY staff_select_tenant ON public.staff_members
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()));

DROP POLICY IF EXISTS staff_insert_rbac ON public.staff_members;
CREATE POLICY staff_insert_rbac ON public.staff_members
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_super_admin())
    OR (
      tenant_id IN (SELECT private.get_user_tenant_ids())
      AND (
        (SELECT private.get_user_role_for_tenant(tenant_id)) = 'owner'
        OR ((SELECT private.get_user_role_for_tenant(tenant_id)) = 'manager' AND role = 'cashier')
      )
    )
  );

DROP POLICY IF EXISTS staff_update_rbac ON public.staff_members;
CREATE POLICY staff_update_rbac ON public.staff_members
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.is_super_admin())
    OR (
      tenant_id IN (SELECT private.get_user_tenant_ids())
      AND (
        (SELECT private.get_user_role_for_tenant(tenant_id)) = 'owner'
        OR ((SELECT private.get_user_role_for_tenant(tenant_id)) = 'manager' AND role = 'cashier')
      )
    )
  )
  WITH CHECK (
    (SELECT private.is_super_admin())
    OR (
      tenant_id IN (SELECT private.get_user_tenant_ids())
      AND (
        (SELECT private.get_user_role_for_tenant(tenant_id)) = 'owner'
        OR ((SELECT private.get_user_role_for_tenant(tenant_id)) = 'manager' AND role = 'cashier')
      )
    )
  );

DROP POLICY IF EXISTS staff_delete_rbac ON public.staff_members;
CREATE POLICY staff_delete_rbac ON public.staff_members
  FOR DELETE TO authenticated
  USING (
    (SELECT private.is_super_admin())
    OR (
      tenant_id IN (SELECT private.get_user_tenant_ids())
      AND (
        (SELECT private.get_user_role_for_tenant(tenant_id)) = 'owner'
        OR ((SELECT private.get_user_role_for_tenant(tenant_id)) = 'manager' AND role = 'cashier')
      )
    )
  );

-- Helper macro via explicit policies for all tenant-scoped tables
DO $$
DECLARE
  tbl text;
  tenant_tables text[] := ARRAY[
    'branches', 'categories', 'products', 'raw_materials', 'product_recipes',
    'stock_movements', 'shifts', 'orders', 'credit_notes', 'qr_pending_orders',
    'kds_tickets', 'waiter_calls', 'coupons', 'customers', 'suppliers',
    'purchases', 'expenses', 'feedbacks'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_tenant', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()))',
      tbl || '_select_tenant', tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_tenant', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()))',
      tbl || '_insert_tenant', tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_tenant', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin())) WITH CHECK (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()))',
      tbl || '_update_tenant', tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_tenant', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()))',
      tbl || '_delete_tenant', tbl
    );
  END LOOP;
END $$;

-- audit_logs: super_admin sees all; tenant owners/managers see their tenant logs
DROP POLICY IF EXISTS audit_logs_select_scoped ON public.audit_logs;
CREATE POLICY audit_logs_select_scoped ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_super_admin())
    OR (
      tenant_id IS NOT NULL
      AND tenant_id IN (SELECT private.get_user_tenant_ids())
      AND (SELECT private.get_user_role_for_tenant(tenant_id)) IN ('owner', 'manager')
    )
  );
DROP POLICY IF EXISTS audit_logs_insert_scoped ON public.audit_logs;
CREATE POLICY audit_logs_insert_scoped ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_super_admin())
    OR (tenant_id IS NOT NULL AND tenant_id IN (SELECT private.get_user_tenant_ids()))
  );

-- public_order_status: zero-PII status tracker readable by anon/authenticated for active pager tracking
DROP POLICY IF EXISTS public_order_status_select_recent ON public.public_order_status;
CREATE POLICY public_order_status_select_recent ON public.public_order_status
  FOR SELECT TO anon, authenticated
  USING (updated_at > now() - interval '24 hours');
DROP POLICY IF EXISTS public_order_status_write_auth ON public.public_order_status;
CREATE POLICY public_order_status_write_auth ON public.public_order_status
  FOR ALL TO authenticated
  USING (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()))
  WITH CHECK (tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin()));

-- ============================================================================
-- 7. ATOMIC RPC FUNCTIONS & PUBLIC QR MENU GATEWAY
-- ============================================================================

-- 7A. Public Menu Bundle (returns ONLY non-sensitive menu data for active restaurants)
CREATE OR REPLACE FUNCTION public.get_public_menu_bundle(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant public.tenants%ROWTYPE;
  v_branches jsonb;
  v_categories jsonb;
  v_products jsonb;
  v_coupons jsonb;
BEGIN
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE lower(slug) = lower(trim(p_slug))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'name', b.name, 'active', b.active
  ) ORDER BY b.is_main DESC, b.created_at ASC), '[]'::jsonb)
  INTO v_branches
  FROM public.branches b
  WHERE b.tenant_id = v_tenant.id AND b.active = true;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'tenant_id', c.tenant_id, 'name_ar', c.name_ar, 'name_en', c.name_en,
    'emoji', c.emoji, 'sort_order', c.sort_order, 'active', c.active
  ) ORDER BY c.sort_order ASC), '[]'::jsonb)
  INTO v_categories
  FROM public.categories c
  WHERE c.tenant_id = v_tenant.id AND c.active = true;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'tenant_id', p.tenant_id, 'category_id', p.category_id,
    'name_ar', p.name_ar, 'name_en', p.name_en, 'description', p.description,
    'barcode', p.barcode, 'emoji', p.emoji, 'image_url', p.image_url,
    'price', p.price, 'cost', 0, 'calories', p.calories,
    'tags', p.tags, 'allergens', p.allergens, 'modifiers', p.modifiers,
    'removals', p.removals, 'available', p.available, 'updated_at', p.updated_at
  ) ORDER BY p.name_ar ASC), '[]'::jsonb)
  INTO v_products
  FROM public.products p
  WHERE p.tenant_id = v_tenant.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', cp.id, 'code', cp.code, 'type', cp.type, 'value', cp.value,
    'min_order', cp.min_order, 'expires_at', cp.expires_at, 'active', cp.active
  )), '[]'::jsonb)
  INTO v_coupons
  FROM public.coupons cp
  WHERE cp.tenant_id = v_tenant.id AND cp.active = true;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object(
      'id', v_tenant.id,
      'slug', v_tenant.slug,
      'name_ar', v_tenant.name_ar,
      'name_en', v_tenant.name_en,
      'logo_url', v_tenant.logo_url,
      'logo_emoji', v_tenant.logo_emoji,
      'primary_color', v_tenant.primary_color,
      'accent_color', v_tenant.accent_color,
      'footer_note', v_tenant.footer_note,
      'currency_code', v_tenant.currency_code,
      'currency_symbol', v_tenant.currency_symbol,
      'vat_mode', v_tenant.vat_mode,
      'vat_rate', v_tenant.vat_rate,
      'table_count', v_tenant.table_count,
      'plan_id', v_tenant.plan_id,
      'subscription_status', v_tenant.subscription_status,
      'menu_design', v_tenant.menu_design,
      'active_branch_id', v_tenant.active_branch_id
    ),
    'branches', v_branches,
    'categories', v_categories,
    'products', v_products,
    'coupons', v_coupons
  );
END;
$$;

-- 7B. Submit Sanitized Public QR Order (Server-side price & VAT verification)
CREATE OR REPLACE FUNCTION public.submit_public_qr_order(
  p_client_event_id uuid,
  p_tenant_slug text,
  p_branch_id uuid,
  p_table_number text,
  p_customer_name text,
  p_customer_phone text,
  p_notes text,
  p_coupon_code text,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant public.tenants%ROWTYPE;
  v_branch_id uuid;
  v_existing public.qr_pending_orders%ROWTYPE;
  v_existing_status_id uuid;
  v_item jsonb;
  v_prod public.products%ROWTYPE;
  v_qty integer;
  v_mod_sum numeric(12, 3);
  v_unit_price numeric(12, 3);
  v_unit_cost numeric(12, 3);
  v_resolved_items jsonb := '[]'::jsonb;
  v_subtotal numeric(12, 3) := 0;
  v_discount numeric(12, 3) := 0;
  v_after_disc numeric(12, 3) := 0;
  v_vat numeric(12, 3) := 0;
  v_total numeric(12, 3) := 0;
  v_coupon public.coupons%ROWTYPE;
  v_qr_id uuid;
  v_status_id uuid;
  v_selected_mods jsonb;
  v_selected_rems jsonb;
BEGIN
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE lower(slug) = lower(trim(p_tenant_slug))
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TENANT_NOT_FOUND';
  END IF;

  IF v_tenant.subscription_status IN ('suspended', 'expired') OR v_tenant.expires_at < current_date THEN
    RAISE EXCEPTION 'TENANT_SUBSCRIPTION_INACTIVE';
  END IF;

  -- Idempotency check
  SELECT * INTO v_existing
  FROM public.qr_pending_orders
  WHERE client_event_id = p_client_event_id
  LIMIT 1;

  IF FOUND THEN
    SELECT id INTO v_existing_status_id
    FROM public.public_order_status
    WHERE qr_order_id = v_existing.id
    LIMIT 1;
    RETURN jsonb_build_object(
      'qr_order_id', v_existing.id,
      'status_id', v_existing_status_id,
      'subtotal', v_existing.subtotal,
      'discount_amount', v_existing.discount_amount,
      'vat_amount', v_existing.vat_amount,
      'total', v_existing.total
    );
  END IF;

  -- Resolve branch
  SELECT id INTO v_branch_id
  FROM public.branches
  WHERE tenant_id = v_tenant.id AND active = true AND (p_branch_id IS NULL OR id = p_branch_id)
  ORDER BY is_main DESC, created_at ASC
  LIMIT 1;

  IF v_branch_id IS NULL THEN
    RAISE EXCEPTION 'BRANCH_NOT_FOUND';
  END IF;

  -- Validate & price items server-side
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_prod
    FROM public.products
    WHERE id = (v_item ->> 'product_id')::uuid
      AND tenant_id = v_tenant.id
      AND available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PRODUCT_UNAVAILABLE';
    END IF;

    v_qty := greatest(1, least(50, coalesce((v_item ->> 'qty')::integer, 1)));

    SELECT coalesce(sum((m ->> 'price')::numeric), 0),
           coalesce(jsonb_agg(m), '[]'::jsonb)
    INTO v_mod_sum, v_selected_mods
    FROM jsonb_array_elements(v_prod.modifiers) m
    WHERE (m ->> 'id') = ANY (
      SELECT jsonb_array_elements_text(coalesce(v_item -> 'modifier_ids', '[]'::jsonb))
    );

    SELECT coalesce(jsonb_agg(r), '[]'::jsonb)
    INTO v_selected_rems
    FROM jsonb_array_elements(v_prod.removals) r
    WHERE (r ->> 'id') = ANY (
      SELECT jsonb_array_elements_text(coalesce(v_item -> 'removal_ids', '[]'::jsonb))
    );

    v_unit_price := round(v_prod.price + coalesce(v_mod_sum, 0), 3);
    v_unit_cost := v_prod.cost;
    v_subtotal := round(v_subtotal + (v_unit_price * v_qty), 3);

    v_resolved_items := v_resolved_items || jsonb_build_array(jsonb_build_object(
      'cart_key', v_prod.id::text,
      'product_id', v_prod.id,
      'name_ar', v_prod.name_ar,
      'name_en', v_prod.name_en,
      'emoji', v_prod.emoji,
      'qty', v_qty,
      'unit_price', v_unit_price,
      'unit_cost', v_unit_cost,
      'modifiers', coalesce(v_selected_mods, '[]'::jsonb),
      'removals', coalesce(v_selected_rems, '[]'::jsonb),
      'item_note', left(coalesce(v_item ->> 'item_note', ''), 160)
    ));
  END LOOP;

  -- Coupon validation
  IF p_coupon_code IS NOT NULL AND trim(p_coupon_code) <> '' THEN
    SELECT * INTO v_coupon
    FROM public.coupons
    WHERE tenant_id = v_tenant.id
      AND upper(code) = upper(trim(p_coupon_code))
      AND active = true
    LIMIT 1;
    IF FOUND AND v_subtotal >= v_coupon.min_order THEN
      IF v_coupon.type = 'percent' THEN
        v_discount := round(v_subtotal * (least(100, v_coupon.value) / 100.0), 3);
      ELSE
        v_discount := round(least(v_subtotal, v_coupon.value), 3);
      END IF;
    END IF;
  END IF;

  v_after_disc := greatest(0, round(v_subtotal - v_discount, 3));
  IF v_tenant.vat_mode = 'none' OR v_tenant.vat_rate <= 0 THEN
    v_vat := 0;
    v_total := v_after_disc;
  ELSIF v_tenant.vat_mode = 'inclusive' THEN
    v_vat := round(v_after_disc - (v_after_disc / (1 + (v_tenant.vat_rate / 100.0))), 3);
    v_total := v_after_disc;
  ELSE
    v_vat := round(v_after_disc * (v_tenant.vat_rate / 100.0), 3);
    v_total := round(v_after_disc + v_vat, 3);
  END IF;

  INSERT INTO public.qr_pending_orders (
    client_event_id, tenant_id, branch_id, table_number, customer_name, customer_phone,
    notes, coupon_code, items, subtotal, discount_amount, vat_amount, total, status
  )
  VALUES (
    p_client_event_id, v_tenant.id, v_branch_id, left(trim(p_table_number), 24),
    left(trim(coalesce(p_customer_name, '')), 100), left(trim(coalesce(p_customer_phone, '')), 32),
    left(trim(coalesce(p_notes, '')), 400), nullif(upper(trim(coalesce(p_coupon_code, ''))), ''),
    v_resolved_items, v_subtotal, v_discount, v_vat, v_total, 'pending'
  )
  RETURNING id INTO v_qr_id;

  INSERT INTO public.public_order_status (tenant_id, qr_order_id, status)
  VALUES (v_tenant.id, v_qr_id, 'pending')
  RETURNING id INTO v_status_id;

  RETURN jsonb_build_object(
    'qr_order_id', v_qr_id,
    'status_id', v_status_id,
    'subtotal', v_subtotal,
    'discount_amount', v_discount,
    'vat_amount', v_vat,
    'total', v_total
  );
END;
$$;

-- 7C. Submit Public Waiter Call
CREATE OR REPLACE FUNCTION public.submit_public_waiter_call(
  p_tenant_slug text,
  p_branch_id uuid,
  p_table_number text,
  p_call_type text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant_id uuid;
  v_branch_id uuid;
  v_call_id uuid;
BEGIN
  IF p_call_type NOT IN ('waiter', 'bill', 'supplies') THEN
    RAISE EXCEPTION 'INVALID_CALL_TYPE';
  END IF;

  SELECT id INTO v_tenant_id
  FROM public.tenants
  WHERE lower(slug) = lower(trim(p_tenant_slug))
    AND subscription_status NOT IN ('suspended', 'expired')
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'TENANT_NOT_FOUND';
  END IF;

  SELECT id INTO v_branch_id
  FROM public.branches
  WHERE tenant_id = v_tenant_id AND active = true AND (p_branch_id IS NULL OR id = p_branch_id)
  ORDER BY is_main DESC, created_at ASC
  LIMIT 1;

  INSERT INTO public.waiter_calls (tenant_id, branch_id, table_number, call_type, status)
  VALUES (v_tenant_id, v_branch_id, left(trim(p_table_number), 24), p_call_type, 'open')
  RETURNING id INTO v_call_id;

  RETURN v_call_id;
END;
$$;

-- 7D. Atomic POS Sale Processing (Idempotent + BOM Deduction + KDS Ticket + Customer Loyalty)
CREATE OR REPLACE FUNCTION public.process_pos_sale(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_client_event_id uuid := (p_payload ->> 'client_event_id')::uuid;
  v_tenant_id uuid := (p_payload ->> 'tenant_id')::uuid;
  v_branch_id uuid := (p_payload ->> 'branch_id')::uuid;
  v_existing_id uuid;
  v_order_id uuid;
  v_kds_id uuid;
  v_item jsonb;
  v_rec record;
  v_deduct numeric(14, 3);
  v_new_stock numeric(14, 3);
  v_phone text := trim(coalesce(p_payload ->> 'customer_phone', ''));
  v_cust_name text := trim(coalesce(p_payload ->> 'customer_name', ''));
  v_total numeric(12, 3) := coalesce((p_payload ->> 'total')::numeric, 0);
  v_earned_pts integer := greatest(0, floor(v_total / 10)::integer);
  v_redeemed_pts integer := greatest(0, coalesce((p_payload ->> 'loyalty_points_redeemed')::integer, 0));
  v_coupon_code text := nullif(trim(coalesce(p_payload ->> 'coupon_code', '')), '');
BEGIN
  IF NOT (v_tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin())) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_TENANT';
  END IF;

  -- Idempotent lookup
  SELECT id INTO v_existing_id
  FROM public.orders
  WHERE client_event_id = v_client_event_id
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('order_id', v_existing_id, 'deduplicated', true);
  END IF;

  INSERT INTO public.orders (
    id, client_event_id, tenant_id, branch_id, shift_id, invoice_number, pager_number,
    source, order_type, table_number, customer_name, customer_phone, notes, items,
    subtotal, discount_amount, coupon_code, loyalty_points_redeemed, vat_amount, total, total_cost,
    payment_method, cash_paid, card_paid, cash_received, cash_change,
    cashier_staff_id, cashier_name, zatca_icv, zatca_uuid, zatca_hash, zatca_pih, zatca_status, zatca_xml, created_at
  )
  VALUES (
    coalesce((p_payload ->> 'id')::uuid, gen_random_uuid()),
    v_client_event_id,
    v_tenant_id,
    v_branch_id,
    nullif(p_payload ->> 'shift_id', '')::uuid,
    p_payload ->> 'invoice_number',
    coalesce(p_payload ->> 'pager_number', ''),
    coalesce(p_payload ->> 'source', 'POS'),
    coalesce(p_payload ->> 'order_type', 'dine_in'),
    coalesce(p_payload ->> 'table_number', ''),
    v_cust_name,
    v_phone,
    coalesce(p_payload ->> 'notes', ''),
    coalesce(p_payload -> 'items', '[]'::jsonb),
    coalesce((p_payload ->> 'subtotal')::numeric, 0),
    coalesce((p_payload ->> 'discount_amount')::numeric, 0),
    v_coupon_code,
    v_redeemed_pts,
    coalesce((p_payload ->> 'vat_amount')::numeric, 0),
    v_total,
    coalesce((p_payload ->> 'total_cost')::numeric, 0),
    coalesce(p_payload ->> 'payment_method', 'cash'),
    coalesce((p_payload ->> 'cash_paid')::numeric, 0),
    coalesce((p_payload ->> 'card_paid')::numeric, 0),
    coalesce((p_payload ->> 'cash_received')::numeric, 0),
    coalesce((p_payload ->> 'cash_change')::numeric, 0),
    nullif(p_payload ->> 'cashier_staff_id', '')::uuid,
    coalesce(p_payload ->> 'cashier_name', ''),
    (p_payload ->> 'zatca_icv')::integer,
    nullif(p_payload ->> 'zatca_uuid', '')::uuid,
    p_payload ->> 'zatca_hash',
    p_payload ->> 'zatca_pih',
    coalesce(p_payload ->> 'zatca_status', 'pending_report'),
    p_payload ->> 'zatca_xml',
    coalesce((p_payload ->> 'created_at')::timestamptz, now())
  )
  RETURNING id INTO v_order_id;

  -- Create KDS ticket atomically
  INSERT INTO public.kds_tickets (
    tenant_id, branch_id, order_id, invoice_number, pager_number, order_type, table_number, notes, items, status
  )
  VALUES (
    v_tenant_id, v_branch_id, v_order_id, p_payload ->> 'invoice_number',
    coalesce(p_payload ->> 'pager_number', ''),
    coalesce(p_payload ->> 'order_type', 'dine_in'),
    coalesce(p_payload ->> 'table_number', ''),
    coalesce(p_payload ->> 'notes', ''),
    coalesce(p_payload -> 'items', '[]'::jsonb),
    'pending'
  )
  RETURNING id INTO v_kds_id;

  -- Deduct BOM inventory
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_payload -> 'items', '[]'::jsonb)) LOOP
    FOR v_rec IN
      SELECT pr.material_id, pr.qty_per_unit, rm.name AS material_name, rm.unit, rm.current_stock
      FROM public.product_recipes pr
      JOIN public.raw_materials rm ON rm.id = pr.material_id
      WHERE pr.tenant_id = v_tenant_id
        AND pr.product_id = (v_item ->> 'product_id')::uuid
        AND rm.branch_id = v_branch_id
    LOOP
      v_deduct := round(v_rec.qty_per_unit * coalesce((v_item ->> 'qty')::numeric, 0), 3);
      IF v_deduct > 0 THEN
        v_new_stock := greatest(0, round(v_rec.current_stock - v_deduct, 3));
        UPDATE public.raw_materials
        SET current_stock = v_new_stock, updated_at = now()
        WHERE id = v_rec.material_id;

        INSERT INTO public.stock_movements (
          tenant_id, branch_id, material_id, material_name, unit, delta_qty, balance_after, reason_type, ref_id, actor_name, note
        )
        VALUES (
          v_tenant_id, v_branch_id, v_rec.material_id, v_rec.material_name, v_rec.unit,
          -v_deduct, v_new_stock, 'sale', p_payload ->> 'invoice_number',
          coalesce(p_payload ->> 'cashier_name', ''),
          'خصم تلقائي لبيع ' || coalesce(v_item ->> 'name_ar', '')
        );
      END IF;
    END LOOP;
  END LOOP;

  -- Update coupon uses count
  IF v_coupon_code IS NOT NULL THEN
    UPDATE public.coupons
    SET uses_count = uses_count + 1
    WHERE tenant_id = v_tenant_id AND upper(code) = upper(v_coupon_code);
  END IF;

  -- Upsert customer loyalty points
  IF v_phone <> '' THEN
    INSERT INTO public.customers (tenant_id, name, phone, loyalty_points, redeemed_points, total_spent, visits_count, last_order_at)
    VALUES (v_tenant_id, v_cust_name, v_phone, v_earned_pts, v_redeemed_pts, v_total, 1, now())
    ON CONFLICT (tenant_id, phone) DO UPDATE
    SET
      name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE public.customers.name END,
      loyalty_points = greatest(0, public.customers.loyalty_points + v_earned_pts - v_redeemed_pts),
      redeemed_points = public.customers.redeemed_points + v_redeemed_pts,
      total_spent = public.customers.total_spent + v_total,
      visits_count = public.customers.visits_count + 1,
      last_order_at = now();
  END IF;

  RETURN jsonb_build_object('order_id', v_order_id, 'kds_ticket_id', v_kds_id, 'deduplicated', false);
END;
$$;

-- 7E. Atomic Credit Note (Return + Optional BOM Restock)
CREATE OR REPLACE FUNCTION public.process_credit_note(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_client_event_id uuid := (p_payload ->> 'client_event_id')::uuid;
  v_tenant_id uuid := (p_payload ->> 'tenant_id')::uuid;
  v_branch_id uuid := (p_payload ->> 'branch_id')::uuid;
  v_existing_id uuid;
  v_cn_id uuid;
  v_restock boolean := coalesce((p_payload ->> 'restock_bom')::boolean, false);
  v_item jsonb;
  v_rec record;
  v_add numeric(14, 3);
  v_new_stock numeric(14, 3);
BEGIN
  IF NOT (v_tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin())) THEN
    RAISE EXCEPTION 'UNAUTHORIZED_TENANT';
  END IF;

  SELECT id INTO v_existing_id FROM public.credit_notes WHERE client_event_id = v_client_event_id LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('credit_note_id', v_existing_id, 'deduplicated', true);
  END IF;

  INSERT INTO public.credit_notes (
    id, client_event_id, tenant_id, branch_id, shift_id, original_order_id, original_invoice_number,
    credit_note_number, reason, refund_method, restock_bom, items,
    subtotal, discount_share, vat_amount, total, total_cost,
    actor_staff_id, actor_name, zatca_icv, zatca_uuid, zatca_hash, zatca_pih, zatca_status, zatca_xml, created_at
  )
  VALUES (
    coalesce((p_payload ->> 'id')::uuid, gen_random_uuid()),
    v_client_event_id,
    v_tenant_id,
    v_branch_id,
    nullif(p_payload ->> 'shift_id', '')::uuid,
    (p_payload ->> 'original_order_id')::uuid,
    coalesce(p_payload ->> 'original_invoice_number', ''),
    p_payload ->> 'credit_note_number',
    coalesce(p_payload ->> 'reason', 'مرتجع'),
    coalesce(p_payload ->> 'refund_method', 'cash'),
    v_restock,
    coalesce(p_payload -> 'items', '[]'::jsonb),
    coalesce((p_payload ->> 'subtotal')::numeric, 0),
    coalesce((p_payload ->> 'discount_share')::numeric, 0),
    coalesce((p_payload ->> 'vat_amount')::numeric, 0),
    coalesce((p_payload ->> 'total')::numeric, 0),
    coalesce((p_payload ->> 'total_cost')::numeric, 0),
    nullif(p_payload ->> 'actor_staff_id', '')::uuid,
    coalesce(p_payload ->> 'actor_name', ''),
    (p_payload ->> 'zatca_icv')::integer,
    nullif(p_payload ->> 'zatca_uuid', '')::uuid,
    p_payload ->> 'zatca_hash',
    p_payload ->> 'zatca_pih',
    coalesce(p_payload ->> 'zatca_status', 'pending_report'),
    p_payload ->> 'zatca_xml',
    coalesce((p_payload ->> 'created_at')::timestamptz, now())
  )
  RETURNING id INTO v_cn_id;

  IF v_restock THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_payload -> 'items', '[]'::jsonb)) LOOP
      FOR v_rec IN
        SELECT pr.material_id, pr.qty_per_unit, rm.name AS material_name, rm.unit, rm.current_stock
        FROM public.product_recipes pr
        JOIN public.raw_materials rm ON rm.id = pr.material_id
        WHERE pr.tenant_id = v_tenant_id
          AND pr.product_id = (v_item ->> 'product_id')::uuid
          AND rm.branch_id = v_branch_id
      LOOP
        v_add := round(v_rec.qty_per_unit * coalesce((v_item ->> 'qty')::numeric, 0), 3);
        IF v_add > 0 THEN
          v_new_stock := round(v_rec.current_stock + v_add, 3);
          UPDATE public.raw_materials SET current_stock = v_new_stock, updated_at = now() WHERE id = v_rec.material_id;
          INSERT INTO public.stock_movements (
            tenant_id, branch_id, material_id, material_name, unit, delta_qty, balance_after, reason_type, ref_id, actor_name, note
          )
          VALUES (
            v_tenant_id, v_branch_id, v_rec.material_id, v_rec.material_name, v_rec.unit,
            v_add, v_new_stock, 'return_restock', p_payload ->> 'credit_note_number',
            coalesce(p_payload ->> 'actor_name', ''),
            'إرجاع مخزون لمرتجع ' || coalesce(v_item ->> 'name_ar', '')
          );
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('credit_note_id', v_cn_id, 'deduplicated', false);
END;
$$;

-- 7F. Verify Supervisor/Staff PIN securely without exposing pin_hash
CREATE OR REPLACE FUNCTION public.verify_staff_pin(
  p_tenant_id uuid,
  p_pin_hash text,
  p_require_supervisor boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff public.staff_members%ROWTYPE;
BEGIN
  IF NOT (p_tenant_id IN (SELECT private.get_user_tenant_ids()) OR (SELECT private.is_super_admin())) THEN
    RETURN jsonb_build_object('verified', false);
  END IF;

  SELECT * INTO v_staff
  FROM public.staff_members
  WHERE tenant_id = p_tenant_id
    AND active = true
    AND pin_hash = p_pin_hash
    AND (NOT p_require_supervisor OR role IN ('owner', 'manager'))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('verified', false);
  END IF;

  RETURN jsonb_build_object(
    'verified', true,
    'staff_id', v_staff.id,
    'staff_name', v_staff.name,
    'role', v_staff.role,
    'permissions', v_staff.permissions
  );
END;
$$;

-- 7G. Sync public_order_status automatically when KDS ticket updates
CREATE OR REPLACE FUNCTION public.sync_kds_to_public_order_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.public_order_status
  SET status = NEW.status,
      pager_number = CASE WHEN NEW.pager_number <> '' THEN NEW.pager_number ELSE pager_number END,
      updated_at = now()
  WHERE kds_ticket_id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_kds_public_status ON public.kds_tickets;
CREATE TRIGGER trg_sync_kds_public_status
  AFTER UPDATE OF status, pager_number ON public.kds_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_kds_to_public_order_status();

-- Grants for RPCs
GRANT EXECUTE ON FUNCTION public.get_public_menu_bundle(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_public_qr_order(uuid, text, uuid, text, text, text, text, text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_public_waiter_call(text, uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_pos_sale(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_credit_note(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_staff_pin(uuid, text, boolean) TO authenticated;

-- ============================================================================
-- 8. REALTIME PUBLICATION & STORAGE BUCKET (tenant-assets)
-- ============================================================================

DO $$
DECLARE
  rt_tbl text;
  rt_tables text[] := ARRAY[
    'orders',
    'qr_pending_orders',
    'waiter_calls',
    'kds_tickets',
    'public_order_status'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH rt_tbl IN ARRAY rt_tables LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = rt_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'tenant-assets',
  'tenant-assets',
  true,
  524288,
  ARRAY['image/webp', 'image/png', 'image/jpeg']
)
ON CONFLICT (id) DO NOTHING;

-- Storage policies: public read, tenant-scoped INSERT+SELECT+UPDATE+DELETE (folder = tenant_id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'tenant_assets_public_read'
  ) THEN
    CREATE POLICY tenant_assets_public_read ON storage.objects
      FOR SELECT TO anon, authenticated
      USING (bucket_id = 'tenant-assets');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'tenant_assets_insert_scoped'
  ) THEN
    CREATE POLICY tenant_assets_insert_scoped ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'tenant-assets'
        AND (
          (SELECT private.is_super_admin())
          OR ((storage.foldername(name))[1] IN (SELECT t::text FROM private.get_user_tenant_ids() AS t))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'tenant_assets_update_scoped'
  ) THEN
    CREATE POLICY tenant_assets_update_scoped ON storage.objects
      FOR UPDATE TO authenticated
      USING (
        bucket_id = 'tenant-assets'
        AND (
          (SELECT private.is_super_admin())
          OR ((storage.foldername(name))[1] IN (SELECT t::text FROM private.get_user_tenant_ids() AS t))
        )
      )
      WITH CHECK (
        bucket_id = 'tenant-assets'
        AND (
          (SELECT private.is_super_admin())
          OR ((storage.foldername(name))[1] IN (SELECT t::text FROM private.get_user_tenant_ids() AS t))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'tenant_assets_delete_scoped'
  ) THEN
    CREATE POLICY tenant_assets_delete_scoped ON storage.objects
      FOR DELETE TO authenticated
      USING (
        bucket_id = 'tenant-assets'
        AND (
          (SELECT private.is_super_admin())
          OR ((storage.foldername(name))[1] IN (SELECT t::text FROM private.get_user_tenant_ids() AS t))
        )
      );
  END IF;
END $$;

-- Seed default plan_matrix rows
INSERT INTO public.plan_matrix (plan_id, monthly_price, max_staff, max_branches, max_products, features)
VALUES
  ('free', 0, 2, 1, 15, '{"qrMenu":true,"menuDesigner":false,"kdsPager":false,"inventoryBom":false,"purchases":false,"expenses":true,"shiftsReturns":true,"couponsLoyalty":false,"walletPass":false,"feedbacks":false,"cloudZatca":false,"escPos":false}'::jsonb),
  ('basic', 149, 5, 2, 60, '{"qrMenu":true,"menuDesigner":true,"kdsPager":true,"inventoryBom":false,"purchases":true,"expenses":true,"shiftsReturns":true,"couponsLoyalty":false,"walletPass":false,"feedbacks":true,"cloudZatca":false,"escPos":false}'::jsonb),
  ('pro', 299, 15, 5, 300, '{"qrMenu":true,"menuDesigner":true,"kdsPager":true,"inventoryBom":true,"purchases":true,"expenses":true,"shiftsReturns":true,"couponsLoyalty":true,"walletPass":true,"feedbacks":true,"cloudZatca":true,"escPos":true}'::jsonb),
  ('enterprise', 599, 100, 50, 9999, '{"qrMenu":true,"menuDesigner":true,"kdsPager":true,"inventoryBom":true,"purchases":true,"expenses":true,"shiftsReturns":true,"couponsLoyalty":true,"walletPass":true,"feedbacks":true,"cloudZatca":true,"escPos":true}'::jsonb)
ON CONFLICT (plan_id) DO NOTHING;
