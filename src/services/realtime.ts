import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';

/**
 * Conserves Supabase free-tier Realtime connections (max 200 concurrent):
 * Opens ONE single multiplexed channel per active operational screen (`POS`, `KDS`, `TV Pager`)
 * scoped strictly to `tenant_id` and automatically unsubscribes on background/unmount.
 */
export function subscribeTenantOpsRealtime(params: {
  tenantId: string;
  onSyncEvent: (table: 'qr_pending_orders' | 'kds_tickets' | 'waiter_calls' | 'orders') => void;
}): () => void {
  const client = getSupabaseClient();
  if (!client || !params.tenantId) {
    return () => undefined;
  }

  let channel: RealtimeChannel | null = null;
  let disposed = false;

  const connect = () => {
    if (disposed || channel) return;
    channel = client
      .channel(`ops:${params.tenantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'qr_pending_orders', filter: `tenant_id=eq.${params.tenantId}` },
        () => params.onSyncEvent('qr_pending_orders')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'kds_tickets', filter: `tenant_id=eq.${params.tenantId}` },
        () => params.onSyncEvent('kds_tickets')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'waiter_calls', filter: `tenant_id=eq.${params.tenantId}` },
        () => params.onSyncEvent('waiter_calls')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `tenant_id=eq.${params.tenantId}` },
        () => params.onSyncEvent('orders')
      )
      .subscribe();
  };

  const disconnect = () => {
    if (!channel) return;
    const old = channel;
    channel = null;
    void client.removeChannel(old);
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      disconnect();
    } else {
      connect();
    }
  };

  connect();
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibility);
    disconnect();
  };
}
