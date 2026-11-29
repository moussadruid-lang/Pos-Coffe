import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { DisplayLangMode } from '../../contracts/constants';
import { db, seedInitialDemoDataIfEmpty } from '../../db/dexie';
import { smartTranslateFoodPhraseEn, uiLabel } from '../../services/bilingual';
import { subscribeTenantOpsRealtime } from '../../services/realtime';
import { playPagerChime } from '../../services/sound';
import { useAuthStore } from '../../stores/authStore';
import { useOpsStore } from '../../stores/opsStore';

export function StandaloneKdsPage() {
  const { tenantSlug = 'al-asalah' } = useParams();
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const kdsTickets = useOpsStore((s) => s.kdsTickets);
  const loadOps = useOpsStore((s) => s.loadOps);
  const advanceKdsTicketStatus = useOpsStore((s) => s.advanceKdsTicketStatus);
  const ringKdsTicketPager = useOpsStore((s) => s.ringKdsTicketPager);

  const [resolvedTenantId, setResolvedTenantId] = useState<string>('');
  const [storeName, setStoreName] = useState<string>('');
  const [langMode, setLangMode] = useState<DisplayLangMode>('both');

  useEffect(() => {
    void (async () => {
      await db.open();
      await seedInitialDemoDataIfEmpty();
      const allTenants = await db.tenants.toArray();
      const t =
        allTenants.find((x) => x.slug.toLowerCase() === tenantSlug.toLowerCase()) || activeTenant;
      if (t) {
        setResolvedTenantId(t.id);
        setStoreName(t.name_ar);
        setLangMode(t.kds_lang_mode || 'both');
        await loadOps(t.id, t.active_branch_id ?? null);
      }
    })();
  }, [tenantSlug, activeTenant, loadOps]);

  useEffect(() => {
    if (!resolvedTenantId) return;
    return subscribeTenantOpsRealtime({
      tenantId: resolvedTenantId,
      onSyncEvent: (tbl) => {
        if (tbl === 'kds_tickets' || tbl === 'orders') {
          void loadOps(resolvedTenantId, null);
        }
      },
    });
  }, [resolvedTenantId, loadOps]);

  const pending = kdsTickets.filter((k) => k.status === 'pending');
  const preparing = kdsTickets.filter((k) => k.status === 'preparing');
  const ready = kdsTickets.filter((k) => k.status === 'ready');

  return (
    <div className="min-h-screen bg-stoneBg p-4 space-y-4">
      <div className="bg-forest text-white rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="text-2xl">👨‍🍳</span>
          <div>
            <h1 className="font-extrabold text-base">
              شاشة تحضير المطبخ المستقلة (KDS) — {storeName}
            </h1>
            <p className="text-xs text-white/80">تحديث لحظي تلقائي مع الكاشير</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="segmented-group">
            {(['ar', 'en', 'both'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLangMode(m)}
                className={`segmented-item !h-8 !px-2.5 ${langMode === m ? 'is-active' : ''}`}
              >
                {m === 'ar' ? 'عربي' : m === 'en' ? 'EN' : 'مزدوج'}
              </button>
            ))}
          </div>
          <Link to="/kds" className="btn btn-secondary btn-sm">
            العودة للإدارة
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {(
          [
            ['pending', '🕒 طلبات جديدة', pending, 'bg-amber-50/70 border-amber-200'],
            ['preparing', '🔥 قيد التحضير', preparing, 'bg-blue-50/70 border-blue-200'],
            ['ready', '🔔 جاهز للاستلام', ready, 'bg-emerald-50/70 border-emerald-200'],
          ] as const
        ).map(([colKey, title, items, colCls]) => (
          <div key={colKey} className={`rounded-2xl p-3.5 border ${colCls} space-y-3 min-h-[380px]`}>
            <div className="flex items-center justify-between border-b border-black/10 pb-2">
              <h2 className="font-extrabold text-sm text-gray-900">{title}</h2>
              <span className="px-2.5 py-0.5 rounded-full bg-white border border-gray-200 text-xs font-extrabold">
                {items.length}
              </span>
            </div>

            {items.length === 0 ? (
              <p className="py-12 text-center text-xs text-gray-400 font-bold">لا توجد طلبات</p>
            ) : (
              items.map((k) => (
                <div key={k.id} className="bg-white rounded-2xl p-3.5 border border-gray-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-1 rounded-xl bg-forest text-white font-mono text-xs font-extrabold">
                      📟 {k.pager_number}
                    </span>
                    <span className="text-[11px] font-bold text-gray-600 bg-stoneBg px-2 py-0.5 rounded-lg">
                      {k.order_type === 'dine_in' ? `🍽️ طاولة ${k.table_number}` : '🛍️ سفري'}
                    </span>
                  </div>

                  <div className="space-y-1.5 py-2 border-y border-gray-100 text-xs">
                    {k.items.map((i, idx) => (
                      <div key={`${i.cart_key}_${idx}`} className="flex items-start justify-between gap-2">
                        <div className="font-extrabold text-gray-900">
                          {i.emoji} {uiLabel(i.name_ar, i.name_en, langMode)}
                          {i.modifiers?.map((m) => (
                            <span key={m.id} className="block text-[11px] text-emerald-700 pr-2">
                              + {uiLabel(m.name_ar, m.name_en || smartTranslateFoodPhraseEn(m.name_ar), langMode)}
                            </span>
                          ))}
                          {i.removals?.map((r) => (
                            <span key={r.id} className="block text-[11px] text-rose-700 pr-2">
                              🚫 {uiLabel(r.name_ar, r.name_en || smartTranslateFoodPhraseEn(r.name_ar), langMode)}
                            </span>
                          ))}
                          {i.item_note && (
                            <span className="block text-[11px] text-amber-800 pr-2">
                              📝 {i.item_note}
                            </span>
                          )}
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-forest-soft text-forest font-extrabold">
                          ×{i.qty}
                        </span>
                      </div>
                    ))}
                  </div>

                  {k.notes && (
                    <p className="text-[11px] font-bold text-amber-900 bg-amber-50 p-2 rounded-xl border border-amber-200">
                      📝 {k.notes}
                    </p>
                  )}

                  <div className="flex items-center gap-1.5">
                    {colKey === 'pending' && (
                      <button
                        type="button"
                        onClick={() => void advanceKdsTicketStatus(k.id, 'preparing')}
                        className="btn btn-primary btn-sm flex-1"
                      >
                        🔥 بدء التحضير
                      </button>
                    )}
                    {colKey === 'preparing' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await advanceKdsTicketStatus(k.id, 'ready');
                          playPagerChime(true);
                        }}
                        className="btn btn-accent btn-sm flex-1"
                      >
                        🔔 جاهز + رن البيجر
                      </button>
                    )}
                    {colKey === 'ready' && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await ringKdsTicketPager(k.id);
                            playPagerChime(true);
                          }}
                          className="btn btn-accent btn-sm flex-1"
                        >
                          🔔 رن البيجر
                        </button>
                        <button
                          type="button"
                          onClick={() => void advanceKdsTicketStatus(k.id, 'completed')}
                          className="btn btn-primary btn-sm flex-1"
                        >
                          ✅ تم التسليم
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default StandaloneKdsPage;
