/**
 * Cloudflare Worker Cron — Supabase Free-Tier Keep-Alive
 * يمنع إيقاف مشروع Supabase المجاني بعد 7 أيام خمول عبر استعلام خفيف كل 4 أيام.
 */
export default {
  async scheduled(_event, env, _ctx) {
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      console.warn('[KeepAlive] Missing SUPABASE_URL or SUPABASE_ANON_KEY');
      return;
    }

    const endpoint = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/plan_matrix?select=plan_id&limit=1`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      },
    });

    if (!res.ok) {
      console.error(`[KeepAlive] Supabase ping failed with HTTP ${res.status}`);
    } else {
      console.log(`[KeepAlive] Supabase ping OK (${res.status}) at ${new Date().toISOString()}`);
    }
  },

  async fetch(_request, env) {
    return new Response(
      JSON.stringify({
        service: 'nuzum-pos-supabase-keepalive',
        configured: Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY),
        schedule: '0 3 */4 * *',
      }),
      { headers: { 'content-type': 'application/json; charset=utf-8' } }
    );
  },
};
