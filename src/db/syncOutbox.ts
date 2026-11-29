import type { SupabaseClient } from '@supabase/supabase-js';
import type { SyncEntityType, SyncOutboxItem } from '../contracts/types';
import { getSupabaseClient } from '../services/supabaseClient';
import { db } from './dexie';

const ENTITY_TABLE_MAP: Record<SyncEntityType, string> = {
  tenant: 'tenants',
  branch: 'branches',
  staff_member: 'staff_members',
  category: 'categories',
  product: 'products',
  raw_material: 'raw_materials',
  product_recipe: 'product_recipes',
  stock_movement: 'stock_movements',
  shift: 'shifts',
  order: 'orders',
  credit_note: 'credit_notes',
  qr_pending_order: 'qr_pending_orders',
  kds_ticket: 'kds_tickets',
  waiter_call: 'waiter_calls',
  coupon: 'coupons',
  customer: 'customers',
  supplier: 'suppliers',
  purchase: 'purchases',
  expense: 'expenses',
  feedback: 'feedbacks',
  audit_log: 'audit_logs',
};

export interface SyncRunSummary {
  processed: number;
  succeeded: number;
  failed: number;
  remaining: number;
  lastError: string | null;
}

const BACKOFF_BASE_MS = 1500;
const BACKOFF_MAX_MS = 60_000;

export function computeNextRetryDelayMs(retryCount: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(2, Math.max(0, retryCount)));
}

function isPermanentPgError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('violates check constraint') ||
    lower.includes('violates foreign key constraint') ||
    lower.includes('permission denied') ||
    lower.includes('row-level security policy') ||
    lower.includes('unauthorized_tenant')
  );
}

async function dispatchOutboxItem(client: SupabaseClient, item: SyncOutboxItem): Promise<void> {
  if (item.operation === 'rpc') {
    const rpcName = item.rpc_name;
    if (!rpcName) throw new Error('Missing rpc_name in outbox item');
    const { error } = await client.rpc(rpcName, { p_payload: item.payload });
    if (error) throw new Error(error.message);
    return;
  }

  const tableName = ENTITY_TABLE_MAP[item.entity_type];
  if (!tableName) {
    throw new Error(`Unsupported entity_type: ${item.entity_type}`);
  }

  if (item.operation === 'delete') {
    const targetId = String(item.payload.id || '');
    if (!targetId) return;
    const { error } = await client.from(tableName).delete().eq('id', targetId);
    if (error) throw new Error(error.message);
    return;
  }

  // Upsert with client_event_id or id conflict key
  const onConflict =
    item.entity_type === 'order' ||
    item.entity_type === 'credit_note' ||
    item.entity_type === 'purchase' ||
    item.entity_type === 'expense' ||
    item.entity_type === 'qr_pending_order'
      ? 'client_event_id'
      : 'id';

  const { error } = await client.from(tableName).upsert(item.payload, { onConflict });
  if (error) throw new Error(error.message);
}

let activeFlushPromise: Promise<SyncRunSummary> | null = null;

/**
 * Processes pending items in `sync_outbox` in strict FIFO order with exponential backoff
 * and idempotent `client_event_id` deduplication.
 */
export async function flushSyncOutbox(forceIgnoreBackoff = false): Promise<SyncRunSummary> {
  if (activeFlushPromise) return activeFlushPromise;

  activeFlushPromise = (async () => {
    const client = getSupabaseClient();
    const allPendingCount = await db.sync_outbox.count();

    if (!client || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        remaining: allPendingCount,
        lastError: client ? 'الجهاز غير متصل بالإنترنت' : 'الوضع المحلي مفعل (بدون Supabase)',
      };
    }

    // Ensure authenticated session exists before pushing protected tenant rows
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session) {
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        remaining: allPendingCount,
        lastError: 'جلسة Supabase غير مفعلة — محفوظ محلياً بأمان',
      };
    }

    const now = Date.now();
    const queue = await db.sync_outbox.orderBy('id').toArray();
    const eligible = queue.filter((q) => forceIgnoreBackoff || q.next_retry_at <= now);

    let processed = 0;
    let succeeded = 0;
    let failed = 0;
    let lastError: string | null = null;

    for (const item of eligible) {
      if (item.id === undefined) continue;
      processed += 1;

      await db.sync_outbox.update(item.id, { status: 'syncing' });
      try {
        await dispatchOutboxItem(client, item);
        await db.sync_outbox.delete(item.id);
        succeeded += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sync failed';
        lastError = msg;
        failed += 1;

        const nextRetryCount = item.retry_count + 1;
        const delay = isPermanentPgError(msg) ? 60 * 60 * 1000 : computeNextRetryDelayMs(nextRetryCount);

        await db.sync_outbox.update(item.id, {
          status: 'failed',
          retry_count: nextRetryCount,
          last_error: msg,
          next_retry_at: Date.now() + delay,
        });

        // If network dropped mid-batch, stop immediately to preserve FIFO order
        if (!isPermanentPgError(msg) && typeof navigator !== 'undefined' && !navigator.onLine) {
          break;
        }
      }
    }

    const remaining = await db.sync_outbox.count();
    return { processed, succeeded, failed, remaining, lastError };
  })();

  try {
    return await activeFlushPromise;
  } finally {
    activeFlushPromise = null;
  }
}

export async function getOutboxStats(): Promise<{
  total: number;
  pending: number;
  failed: number;
  items: SyncOutboxItem[];
}> {
  const items = await db.sync_outbox.orderBy('id').reverse().limit(50).toArray();
  const total = await db.sync_outbox.count();
  const failed = items.filter((i) => i.status === 'failed').length;
  const pending = Math.max(0, total - failed);
  return { total, pending, failed, items };
}
