import type { PublicMenuBundle, PublicOrderStatusRow, WaiterCallType } from '../../contracts/types';
import { generateUuidV4 } from '../../services/crypto';

export interface MinimalSupabaseCfg {
  url: string;
  anonKey: string;
}

const RUNTIME_CFG_KEY = 'nuzum_runtime_supabase_cfg_v1';

export function readPublicSupabaseCfg(): MinimalSupabaseCfg | null {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

  let url = envUrl;
  let anonKey = envKey;
  try {
    const raw = localStorage.getItem(RUNTIME_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MinimalSupabaseCfg>;
      url = (parsed.url || envUrl).trim();
      anonKey = (parsed.anonKey || envKey).trim();
    }
  } catch {
    // Ignore storage restriction
  }

  url = url.replace(/\/+$/, '');
  if (!url || !anonKey || !url.startsWith('http')) return null;
  return { url, anonKey };
}

export async function fetchPublicMenuBundle(slug: string): Promise<PublicMenuBundle | null> {
  const cfg = readPublicSupabaseCfg();
  if (cfg && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const res = await fetch(`${cfg.url}/rest/v1/rpc/get_public_menu_bundle`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.anonKey,
          Authorization: `Bearer ${cfg.anonKey}`,
        },
        body: JSON.stringify({ p_slug: slug }),
      });
      if (res.ok) {
        const data = (await res.json()) as PublicMenuBundle | null;
        if (data) return data;
      }
    } catch {
      // Fallback to local preview if offline or preview sandbox
    }
  }

  // Lazy dynamic fallback ONLY when Supabase is unconfigured or offline preview mode
  const { db, seedInitialDemoDataIfEmpty } = await import('../../db/dexie');
  await db.open();
  await seedInitialDemoDataIfEmpty();

  const allTenants = await db.tenants.toArray();
  const tenant =
    allTenants.find((t) => t.slug.toLowerCase() === slug.trim().toLowerCase()) ||
    allTenants.find((t) => t.id === slug) ||
    null;
  if (!tenant) return null;

  const [branches, categories, products, coupons] = await Promise.all([
    db.branches.where('tenant_id').equals(tenant.id).toArray(),
    db.categories.where('tenant_id').equals(tenant.id).toArray(),
    db.products.where('tenant_id').equals(tenant.id).toArray(),
    db.coupons.where('tenant_id').equals(tenant.id).toArray(),
  ]);

  categories.sort((a, b) => a.sort_order - b.sort_order);
  products.sort((a, b) => a.name_ar.localeCompare(b.name_ar, 'ar'));

  return {
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name_ar: tenant.name_ar,
      name_en: tenant.name_en,
      logo_url: tenant.logo_url,
      logo_emoji: tenant.logo_emoji,
      primary_color: tenant.primary_color,
      accent_color: tenant.accent_color,
      footer_note: tenant.footer_note,
      currency_code: tenant.currency_code,
      currency_symbol: tenant.currency_symbol,
      vat_mode: tenant.vat_mode,
      vat_rate: tenant.vat_rate,
      table_count: tenant.table_count,
      plan_id: tenant.plan_id,
      subscription_status: tenant.subscription_status,
      menu_design: tenant.menu_design,
      active_branch_id:
        tenant.active_branch_id || branches.find((b) => b.is_main)?.id || branches[0]?.id || '',
    },
    branches: branches.filter((b) => b.active).map((b) => ({ id: b.id, name: b.name, active: b.active })),
    categories: categories.filter((c) => c.active),
    products: products.map((p) => ({ ...p, cost: 0 })),
    coupons: coupons
      .filter((c) => c.active)
      .map((c) => ({
        id: c.id,
        code: c.code,
        type: c.type,
        value: c.value,
        min_order: c.min_order,
        expires_at: c.expires_at,
        active: c.active,
      })),
  };
}

export async function submitPublicQrOrderRest(params: {
  tenantId: string;
  tenantSlug: string;
  branchId: string;
  tableNumber: string;
  customerName: string;
  customerPhone: string;
  notes: string;
  couponCode: string | null;
  subtotal: number;
  discountAmount: number;
  vatAmount: number;
  total: number;
  items: Array<{
    cart_key: string;
    product_id: string;
    name_ar: string;
    name_en: string;
    emoji: string;
    qty: number;
    unit_price: number;
    modifiers: Array<{ id: string; name_ar: string; name_en: string; price: number }>;
    removals: Array<{ id: string; name_ar: string; name_en: string }>;
    item_note: string;
  }>;
}): Promise<{ qr_order_id: string; status_id: string | null; pager_number: string }> {
  const clientEventId = generateUuidV4();
  const cfg = readPublicSupabaseCfg();

  if (cfg && typeof navigator !== 'undefined' && navigator.onLine) {
    const res = await fetch(`${cfg.url}/rest/v1/rpc/submit_public_qr_order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
      },
      body: JSON.stringify({
        p_client_event_id: clientEventId,
        p_tenant_slug: params.tenantSlug,
        p_branch_id: params.branchId || null,
        p_table_number: params.tableNumber,
        p_customer_name: params.customerName,
        p_customer_phone: params.customerPhone,
        p_notes: params.notes,
        p_coupon_code: params.couponCode,
        p_items: params.items.map((i) => ({
          product_id: i.product_id,
          qty: i.qty,
          modifier_ids: i.modifiers.map((m) => m.id),
          removal_ids: i.removals.map((r) => r.id),
          item_note: i.item_note,
        })),
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt || 'تعذر إرسال الطلب إلى المطعم');
    }
    const out = (await res.json()) as { qr_order_id: string; status_id: string | null };
    return {
      qr_order_id: out.qr_order_id,
      status_id: out.status_id,
      pager_number: 'QR',
    };
  }

  // Offline / Local Demo Mode fallback
  const { db, writeWithOutbox } = await import('../../db/dexie');
  const qrId = generateUuidV4();
  const pagerNum = String(100 + (Math.floor(Date.now() / 1000) % 800));
  await writeWithOutbox({
    table: db.qr_pending_orders,
    record: {
      id: qrId,
      client_event_id: clientEventId,
      tenant_id: params.tenantId,
      branch_id: params.branchId,
      table_number: params.tableNumber,
      customer_name: params.customerName,
      customer_phone: params.customerPhone,
      notes: params.notes,
      coupon_code: params.couponCode,
      items: params.items.map((i) => ({
        ...i,
        unit_cost: 0,
        modifiers: i.modifiers.map((m) => ({ ...m, cost: 0 })),
      })),
      subtotal: params.subtotal,
      discount_amount: params.discountAmount,
      vat_amount: params.vatAmount,
      total: params.total,
      status: 'pending' as const,
      pager_number: pagerNum,
      created_at: new Date().toISOString(),
    },
    tenantId: params.tenantId,
    entityType: 'qr_pending_order',
    clientEventId,
  });

  return { qr_order_id: qrId, status_id: null, pager_number: pagerNum };
}

export async function submitPublicWaiterCallRest(params: {
  tenantId: string;
  tenantSlug: string;
  branchId: string;
  tableNumber: string;
  callType: WaiterCallType;
}): Promise<void> {
  const cfg = readPublicSupabaseCfg();
  if (cfg && typeof navigator !== 'undefined' && navigator.onLine) {
    const res = await fetch(`${cfg.url}/rest/v1/rpc/submit_public_waiter_call`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
      },
      body: JSON.stringify({
        p_tenant_slug: params.tenantSlug,
        p_branch_id: params.branchId || null,
        p_table_number: params.tableNumber,
        p_call_type: params.callType,
      }),
    });
    if (res.ok) return;
  }

  const { db, writeWithOutbox } = await import('../../db/dexie');
  await writeWithOutbox({
    table: db.waiter_calls,
    record: {
      id: generateUuidV4(),
      tenant_id: params.tenantId,
      branch_id: params.branchId,
      table_number: params.tableNumber,
      call_type: params.callType,
      status: 'open' as const,
      created_at: new Date().toISOString(),
    },
    tenantId: params.tenantId,
    entityType: 'waiter_call',
  });
}

export async function submitPublicFeedbackRest(params: {
  tenantId: string;
  qrOrderId: string;
  pagerNumber: string;
  rating: number;
  comment: string;
}): Promise<void> {
  const cfg = readPublicSupabaseCfg();
  if (cfg && typeof navigator !== 'undefined' && navigator.onLine) {
    await fetch(`${cfg.url}/rest/v1/feedbacks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
      },
      body: JSON.stringify({
        tenant_id: params.tenantId,
        qr_order_id: params.qrOrderId,
        pager_number: params.pagerNumber,
        rating: params.rating,
        comment: params.comment,
      }),
    }).catch(() => undefined);
    return;
  }

  const { db, writeWithOutbox } = await import('../../db/dexie');
  await writeWithOutbox({
    table: db.feedbacks,
    record: {
      id: generateUuidV4(),
      tenant_id: params.tenantId,
      qr_order_id: params.qrOrderId,
      pager_number: params.pagerNumber,
      rating: params.rating,
      comment: params.comment,
      created_at: new Date().toISOString(),
    },
    tenantId: params.tenantId,
    entityType: 'feedback',
  });
}

/**
 * Dynamically imports `@supabase/supabase-js` ONLY AFTER customer order submission
 * so initial `/m/:slug` menu browsing never loads WebSocket/Auth client weight.
 * Closes cleanly upon order completion/rejection or tab background (`visibilitychange`).
 */
export async function subscribePublicPagerRealtime(params: {
  statusId: string;
  onStatusUpdate: (row: PublicOrderStatusRow) => void;
}): Promise<() => void> {
  const cfg = readPublicSupabaseCfg();
  if (!cfg || !params.statusId) {
    return () => undefined;
  }

  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let disposed = false;
  let channel = client
    .channel(`public_pager:${params.statusId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'public_order_status',
        filter: `id=eq.${params.statusId}`,
      },
      (payload) => {
        if (disposed || !payload.new) return;
        const row = payload.new as PublicOrderStatusRow;
        params.onStatusUpdate(row);
        if (row.status === 'completed' || row.status === 'rejected') {
          cleanup();
        }
      }
    )
    .subscribe();

  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      cleanup();
    }
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibility);
    if (channel) {
      void client.removeChannel(channel);
    }
  };

  document.addEventListener('visibilitychange', handleVisibility);
  return cleanup;
}
