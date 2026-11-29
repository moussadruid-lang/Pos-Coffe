import { create } from 'zustand';
import { flushSyncOutbox, getOutboxStats, type SyncRunSummary } from '../db/syncOutbox';
import type { SyncOutboxItem } from '../contracts/types';

interface SyncState {
  online: boolean;
  isSyncing: boolean;
  pendingCount: number;
  failedCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  recentItems: SyncOutboxItem[];
  refreshStats: () => Promise<void>;
  syncNow: (force?: boolean) => Promise<SyncRunSummary>;
  setOnline: (online: boolean) => void;
}

export const useSyncStore = create<SyncState>((set, get) => ({
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isSyncing: false,
  pendingCount: 0,
  failedCount: 0,
  lastSyncedAt: null,
  lastError: null,
  recentItems: [],

  setOnline: (online) => set({ online }),

  refreshStats: async () => {
    try {
      const stats = await getOutboxStats();
      set({
        pendingCount: stats.total,
        failedCount: stats.failed,
        recentItems: stats.items,
      });
    } catch {
      // Ignore if IndexedDB not yet initialized
    }
  },

  syncNow: async (force = false) => {
    set({ isSyncing: true });
    try {
      const summary = await flushSyncOutbox(force);
      await get().refreshStats();
      set({
        isSyncing: false,
        lastError: summary.lastError,
        lastSyncedAt: summary.succeeded > 0 ? new Date().toISOString() : get().lastSyncedAt,
      });
      return summary;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      set({ isSyncing: false, lastError: msg });
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        remaining: get().pendingCount,
        lastError: msg,
      };
    }
  },
}));
