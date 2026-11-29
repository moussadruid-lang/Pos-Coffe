import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface RuntimeSupabaseConfig {
  url: string;
  anonKey: string;
  autoSync: boolean;
}

const RUNTIME_CFG_KEY = 'nuzum_runtime_supabase_cfg_v1';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

export function getRuntimeSupabaseConfig(): RuntimeSupabaseConfig {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const envKey = (
    (import.meta.env.VITE_SUPABASE_ANON_KEY ||
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined
  )?.trim() || '';

  try {
    const raw = localStorage.getItem(RUNTIME_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RuntimeSupabaseConfig>;
      return {
        url: (parsed.url || envUrl).trim().replace(/\/+$/, ''),
        anonKey: (parsed.anonKey || envKey).trim(),
        autoSync: parsed.autoSync ?? true,
      };
    }
  } catch {
    // Ignore storage read errors in restricted modes
  }

  return {
    url: envUrl.replace(/\/+$/, ''),
    anonKey: envKey,
    autoSync: true,
  };
}

export function saveRuntimeSupabaseConfig(cfg: RuntimeSupabaseConfig): void {
  const normalized: RuntimeSupabaseConfig = {
    url: cfg.url.trim().replace(/\/+$/, ''),
    anonKey: cfg.anonKey.trim(),
    autoSync: Boolean(cfg.autoSync),
  };
  try {
    localStorage.setItem(RUNTIME_CFG_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore
  }
  cachedClient = null;
  cachedSignature = '';
}

export function isSupabaseConfigured(): boolean {
  const cfg = getRuntimeSupabaseConfig();
  return Boolean(cfg.url && cfg.anonKey && cfg.url.startsWith('http'));
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getRuntimeSupabaseConfig();
  if (!cfg.url || !cfg.anonKey || !cfg.url.startsWith('http')) {
    return null;
  }
  const sig = `${cfg.url}|${cfg.anonKey}`;
  if (cachedClient && cachedSignature === sig) {
    return cachedClient;
  }
  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    realtime: {
      params: {
        eventsPerSecond: 5,
      },
    },
  });
  cachedSignature = sig;
  return cachedClient;
}

export async function testSupabaseHealth(): Promise<{ ok: boolean; status?: number; error?: string }> {
  const cfg = getRuntimeSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    return { ok: false, error: 'بيانات المشروع غير مكتملة' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'الجهاز غير متصل بالإنترنت' };
  }
  try {
    const headers: Record<string, string> = { apikey: cfg.anonKey };
    if (!cfg.anonKey.startsWith('sb_publishable_')) {
      headers.Authorization = `Bearer ${cfg.anonKey}`;
    }
    const res = await fetch(`${cfg.url}/rest/v1/plan_matrix?select=plan_id&limit=1`, { headers });
    if (res.ok) return { ok: true, status: res.status };
    const text = await res.text();
    if (res.status === 404 && text.includes('PGRST205')) {
      return {
        ok: false,
        status: res.status,
        error: 'الخادم متصل، لكن يجب تنفيذ supabase/migrations/001_schema_rls_rpc.sql في SQL Editor أولاً.',
      };
    }
    return { ok: false, status: res.status, error: text || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}
