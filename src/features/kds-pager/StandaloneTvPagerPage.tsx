import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { db, seedInitialDemoDataIfEmpty } from '../../db/dexie';
import { subscribeTenantOpsRealtime } from '../../services/realtime';
import { useAuthStore } from '../../stores/authStore';
import { useOpsStore } from '../../stores/opsStore';

export function StandaloneTvPagerPage() {
  const { tenantSlug = 'al-asalah' } = useParams();
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const kdsTickets = useOpsStore((s) => s.kdsTickets);
  const loadOps = useOpsStore((s) => s.loadOps);

  const [resolvedTenantId, setResolvedTenantId] = useState<string>('');
  const [storeName, setStoreName] = useState<string>('');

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
        await loadOps(t.id, t.active_branch_id ?? null);
      }
    })();
  }, [tenantSlug, activeTenant, loadOps]);

  useEffect(() => {
    if (!resolvedTenantId) return;
    return subscribeTenantOpsRealtime({
      tenantId: resolvedTenantId,
      onSyncEvent: (tbl) => {
        if (tbl === 'kds_tickets') {
          void loadOps(resolvedTenantId, null);
        }
      },
    });
  }, [resolvedTenantId, loadOps]);

  const prepList = kdsTickets.filter((k) => k.status === 'pending' || k.status === 'preparing');
  const readyList = kdsTickets.filter((k) => k.status === 'ready');

  return (
    <div className="min-h-screen bg-stoneBg p-4 sm:p-6 space-y-5">
      <div className="bg-forest text-white rounded-3xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-3xl">📺</span>
          <div>
            <h1 className="font-extrabold text-lg sm:text-xl">شاشة نداء الطلبات — {storeName}</h1>
            <p className="text-xs text-white/80">تحديث فوري لأرقام الطلبات الجاهزة للاستلام</p>
          </div>
        </div>
        <Link to="/kds" className="btn btn-secondary btn-sm">
          العودة للإدارة
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-3xl p-5 border-2 border-blue-200 space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h2 className="font-extrabold text-lg text-blue-900">⏳ قيد التحضير (Preparing)</h2>
            <span className="px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-extrabold">
              {prepList.length}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {prepList.length === 0 ? (
              <p className="col-span-full text-center text-xs text-gray-400 py-10">
                لا توجد طلبات قيد التحضير حالياً
              </p>
            ) : (
              prepList.map((k) => (
                <div
                  key={k.id}
                  className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-center space-y-1"
                >
                  <p className="font-mono text-2xl font-extrabold text-blue-900">{k.pager_number}</p>
                  <p className="text-[11px] font-bold text-blue-700">
                    {k.order_type === 'dine_in' ? `طاولة ${k.table_number}` : 'سفري'}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-forest text-white rounded-3xl p-5 border-4 border-amberAccent space-y-4">
          <div className="flex items-center justify-between border-b border-white/15 pb-3">
            <h2 className="font-extrabold text-lg">🔔 جاهز للاستلام الآن (Ready)</h2>
            <span className="px-3 py-1 rounded-full bg-amberAccent text-white text-xs font-extrabold">
              {readyList.length}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {readyList.length === 0 ? (
              <p className="col-span-full text-center text-xs text-white/75 py-10">
                ستظهر أرقام الطلبات الجاهزة هنا فور انتهاء المطبخ
              </p>
            ) : (
              readyList.map((k) => (
                <div
                  key={k.id}
                  className="bg-white/15 border-2 border-amberAccent rounded-2xl p-4 text-center space-y-1"
                >
                  <p className="font-mono text-3xl font-extrabold text-white tracking-wider">
                    {k.pager_number}
                  </p>
                  <p className="text-xs font-bold text-amber-200">
                    {k.order_type === 'dine_in' ? `طاولة ${k.table_number}` : 'جاهز للاستلام'}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default StandaloneTvPagerPage;
