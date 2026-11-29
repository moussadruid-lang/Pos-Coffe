import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PaginationBar } from '../../components/ui';
import { TABLE_PAGINATION_SIZE } from '../../contracts/constants';
import { exportCsvFile, formatDateTime, triggerElementPrint } from '../../services/formatters';
import {
  computeManagementKpis,
  formatAmountNumber,
  formatMoney,
  getCurrencyInfo,
  roundMoney,
} from '../../services/mathEngine';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { useFinanceStore } from '../../stores/financeStore';
import { useOpsStore } from '../../stores/opsStore';
import { useUiStore } from '../../stores/uiStore';
import { ProductFormModal } from '../saas-hub/ProductFormModal';

type PeriodKey = 'today' | 'yesterday' | 'week' | 'month' | 'custom' | 'all';
type SubTab = 'breakdown' | 'insights' | 'catalog';
type SortKey = 'qty_desc' | 'profit_desc' | 'rev_desc' | 'margin_asc' | 'qty_asc';

function getDateOnly(iso: string): string {
  return String(iso || '').slice(0, 10);
}

export function ManagementPage() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const categories = useCatalogStore((s) => s.categories);
  const products = useCatalogStore((s) => s.products);
  const loadCatalog = useCatalogStore((s) => s.loadCatalog);

  const orders = useOpsStore((s) => s.orders);
  const creditNotes = useOpsStore((s) => s.creditNotes);
  const loadOps = useOpsStore((s) => s.loadOps);

  const purchases = useFinanceStore((s) => s.purchases);
  const expenses = useFinanceStore((s) => s.expenses);
  const loadFinance = useFinanceStore((s) => s.loadFinance);

  const showToast = useUiStore((s) => s.showToast);

  const todayIso = new Date().toISOString().split('T')[0];
  const yesterdayIso = new Date(Date.now() - 86400000).toISOString().split('T')[0];

  const [period, setPeriod] = useState<PeriodKey>('month');
  const [customFrom, setCustomFrom] = useState(`${todayIso.slice(0, 8)}01`);
  const [customTo, setCustomTo] = useState(todayIso);

  const [subTab, setSubTab] = useState<SubTab>('breakdown');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('qty_desc');
  const [page, setPage] = useState(1);
  const [editingProdId, setEditingProdId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeTenant) return;
    void loadCatalog(activeTenant.id, activeBranch?.id ?? null);
    void loadOps(activeTenant.id, activeBranch?.id ?? null);
    void loadFinance(activeTenant.id, activeBranch?.id ?? null);
  }, [activeTenant?.id, activeBranch?.id, loadCatalog, loadOps, loadFinance]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim().toLowerCase());
      setPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const isDateInPeriod = useMemo(() => {
    return (dateOrIso: string): boolean => {
      if (period === 'all') return true;
      const dStr = getDateOnly(dateOrIso);
      if (!dStr) return false;
      if (period === 'today') return dStr === todayIso;
      if (period === 'yesterday') return dStr === yesterdayIso;
      if (period === 'week') {
        const weekAgo = new Date(Date.now() - 6 * 86400000).toISOString().split('T')[0];
        return dStr >= weekAgo && dStr <= todayIso;
      }
      if (period === 'month') {
        return dStr.slice(0, 7) === todayIso.slice(0, 7);
      }
      return (!customFrom || dStr >= customFrom) && (!customTo || dStr <= customTo);
    };
  }, [period, todayIso, yesterdayIso, customFrom, customTo]);

  const periodOrders = useMemo(
    () => orders.filter((o) => isDateInPeriod(o.created_at)),
    [orders, isDateInPeriod]
  );
  const periodReturns = useMemo(
    () => creditNotes.filter((c) => isDateInPeriod(c.created_at)),
    [creditNotes, isDateInPeriod]
  );
  const periodExpenses = useMemo(
    () => expenses.filter((e) => isDateInPeriod(e.expense_date)),
    [expenses, isDateInPeriod]
  );
  const periodPurchases = useMemo(
    () => purchases.filter((p) => isDateInPeriod(p.purchase_date)),
    [purchases, isDateInPeriod]
  );

  const dec = getCurrencyInfo(activeTenant?.currency_code || 'SAR').decimals;

  const kpis = useMemo(
    () =>
      computeManagementKpis({
        orders: periodOrders,
        creditNotes: periodReturns,
        expenses: periodExpenses,
        purchasesInPeriod: periodPurchases,
        allPurchasesForCashflow: purchases,
        isDateInPeriod,
        decimals: dec,
      }),
    [periodOrders, periodReturns, periodExpenses, periodPurchases, purchases, isDateInPeriod, dec]
  );

  const totalPieces = useMemo(() => {
    const sold = periodOrders.reduce(
      (sum, o) => sum + (o.items || []).reduce((s, it) => s + (it.qty || 0), 0),
      0
    );
    const returned = periodReturns.reduce(
      (sum, r) => sum + (r.items || []).reduce((s, it) => s + (it.qty || 0), 0),
      0
    );
    return Math.max(0, sold - returned);
  }, [periodOrders, periodReturns]);

  // Last 7 days lightweight SVG/CSS trend bars
  const last7Days = useMemo(() => {
    const days: Array<{ iso: string; label: string; sales: number; profit: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const iso = d.toISOString().split('T')[0];
      const dayOrders = orders.filter((o) => getDateOnly(o.created_at) === iso);
      const daySales = roundMoney(dayOrders.reduce((s, o) => s + o.total, 0), dec);
      const dayCogs = roundMoney(dayOrders.reduce((s, o) => s + o.total_cost, 0), dec);
      const dayExp = roundMoney(
        expenses.filter((e) => e.expense_date === iso).reduce((s, e) => s + e.amount, 0),
        dec
      );
      const label = d.toLocaleDateString('ar-SA', { weekday: 'short' });
      days.push({
        iso,
        label,
        sales: daySales,
        profit: Math.max(0, roundMoney(daySales - dayCogs - dayExp, dec)),
      });
    }
    return days;
  }, [orders, expenses, dec]);

  const maxDaySales = Math.max(1, ...last7Days.map((d) => d.sales));

  // Product Breakdown
  const productRows = useMemo(() => {
    const statsMap = new Map<string, { qty: number; rev: number; cost: number }>();
    for (const o of periodOrders) {
      for (const it of o.items || []) {
        const cur = statsMap.get(it.product_id) || { qty: 0, rev: 0, cost: 0 };
        cur.qty += it.qty;
        cur.rev = roundMoney(cur.rev + it.unit_price * it.qty, dec);
        cur.cost = roundMoney(cur.cost + it.unit_cost * it.qty, dec);
        statsMap.set(it.product_id, cur);
      }
    }
    for (const r of periodReturns) {
      for (const it of r.items || []) {
        const cur = statsMap.get(it.product_id) || { qty: 0, rev: 0, cost: 0 };
        cur.qty = Math.max(0, cur.qty - it.qty);
        cur.rev = Math.max(0, roundMoney(cur.rev - it.unit_price * it.qty, dec));
        cur.cost = Math.max(0, roundMoney(cur.cost - it.unit_cost * it.qty, dec));
        statsMap.set(it.product_id, cur);
      }
    }

    return products
      .filter((p) => {
        if (catFilter !== 'ALL' && p.category_id !== catFilter) return false;
        if (!debouncedQuery) return true;
        return `${p.name_ar} ${p.name_en}`.toLowerCase().includes(debouncedQuery);
      })
      .map((p) => {
        const st = statsMap.get(p.id) || { qty: 0, rev: 0, cost: 0 };
        const profit = roundMoney(st.rev - st.cost, dec);
        const unitMargin = p.price > 0 ? Math.round(((p.price - p.cost) / p.price) * 100) : 0;
        return { product: p, qty: st.qty, rev: st.rev, cost: st.cost, profit, unitMargin };
      })
      .sort((a, b) => {
        if (sortKey === 'profit_desc') return b.profit - a.profit;
        if (sortKey === 'rev_desc') return b.rev - a.rev;
        if (sortKey === 'margin_asc') return a.unitMargin - b.unitMargin;
        if (sortKey === 'qty_asc') return a.qty - b.qty;
        return b.qty - a.qty;
      });
  }, [products, periodOrders, periodReturns, catFilter, debouncedQuery, sortKey, dec]);

  // Operations Mix & Insights
  const opsMix = useMemo(() => {
    let cashTotal = 0;
    let cardTotal = 0;
    let posCount = 0;
    let qrCount = 0;
    const hoursCount = new Array(24).fill(0) as number[];

    for (const o of periodOrders) {
      if (o.payment_method === 'cash') cashTotal += o.total;
      else if (o.payment_method === 'card') cardTotal += o.total;
      else {
        cashTotal += o.cash_paid;
        cardTotal += o.card_paid;
      }
      if (o.source === 'QR') qrCount += 1;
      else posCount += 1;
      const hr = new Date(o.created_at).getHours();
      if (hr >= 0 && hr < 24) hoursCount[hr] += 1;
    }

    const totPay = cashTotal + cardTotal;
    const cashPct = totPay > 0 ? Math.round((cashTotal / totPay) * 100) : 0;
    const qrPct = periodOrders.length > 0 ? Math.round((qrCount / periodOrders.length) * 100) : 0;
    let peakHour = 12;
    let peakCount = 0;
    hoursCount.forEach((cnt, h) => {
      if (cnt > peakCount) {
        peakCount = cnt;
        peakHour = h;
      }
    });

    return { cashPct, cardPct: totPay > 0 ? 100 - cashPct : 0, posCount, qrCount, qrPct, peakHour, peakCount };
  }, [periodOrders]);

  if (!activeTenant) return null;

  const fmt = (v: number) =>
    formatMoney(v, activeTenant.currency_code, activeTenant.currency_symbol);

  const shareWhatsApp = () => {
    const lines = [
      `📊 *ملخص الأرباح — ${activeTenant.name_ar}*`,
      `🧾 الفواتير: ${periodOrders.length} (${totalPieces} قطعة)`,
      `💵 صافي المبيعات (بدون الضريبة): ${fmt(kpis.netSalesExVat)}`,
      `📦 تكلفة البضاعة (COGS): ${fmt(kpis.totalCogs)}`,
      `💸 المصروفات: ${fmt(kpis.totalExpenses)}`,
      `*💰 صافي الربح النهائي: ${fmt(kpis.netProfit)} (${kpis.profitMarginPct}%)*`,
      `🏛️ صافي الضريبة التقديري: ${fmt(kpis.netVatDue)}`,
    ].join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(lines)}`, '_blank', 'noopener,noreferrer');
  };

  const pagedBreakdown = productRows.slice(
    (page - 1) * TABLE_PAGINATION_SIZE,
    page * TABLE_PAGINATION_SIZE
  );

  return (
    <div id="printable-mgmt-report" className="space-y-5">
      {/* Header & Period Switcher */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-gray-900">
              📊 لوحة الإدارة والمبيعات والأرباح والتدفقات
            </h1>
            <p className="text-xs text-gray-500">
              تحليل صافي الربح (المبيعات − COGS − المصروفات)، ضريبة الإقرار التقديرية، وساعات الذروة
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={() => triggerElementPrint('printable-mgmt-report', 'print-a4')}
              className="btn btn-secondary btn-md"
            >
              🖨️ طباعة A4
            </button>
            <button type="button" onClick={shareWhatsApp} className="btn btn-primary btn-md">
              💬 ملخص واتساب
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="segmented-group overflow-x-auto max-w-full">
            {(
              [
                ['today', 'اليوم'],
                ['yesterday', 'أمس'],
                ['week', 'آخر 7 أيام'],
                ['month', 'هذا الشهر'],
                ['custom', 'فترة مخصصة'],
                ['all', 'الكل'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setPeriod(k);
                  setPage(1);
                }}
                className={`segmented-item ${period === k ? 'is-active' : ''}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {period === 'custom' && (
            <div className="flex items-center gap-2 text-xs">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
              <span>إلى</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
          )}
        </div>
      </div>

      {/* 5 Main KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">صافي المبيعات (قبل الضريبة)</span>
          <p className="text-xl font-extrabold text-gray-900 mt-1">{fmt(kpis.netSalesExVat)}</p>
          <p className="text-[11px] text-gray-400 mt-0.5">
            التحصيل الشامل: {fmt(kpis.grossCollectionsWithVat)}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">الفواتير والقطع</span>
          <p className="text-xl font-extrabold text-forest mt-1">{periodOrders.length} فاتورة</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {totalPieces} قطعة • متوسط: {fmt(kpis.avgTicketWithVat)}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">تكلفة البضاعة (COGS)</span>
          <p className="text-xl font-extrabold text-amber-700 mt-1">{fmt(kpis.totalCogs)}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            نسبة تكلفة الطعام: {kpis.foodCostPct}%
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">إجمالي المصروفات</span>
          <p className="text-xl font-extrabold text-rose-600 mt-1">{fmt(kpis.totalExpenses)}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">نسبة المصروفات: {kpis.expensePct}%</p>
        </div>

        <div
          className={`rounded-2xl p-4 text-white ${
            kpis.netProfit >= 0 ? 'bg-forest' : 'bg-rose-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white/85">صافي الربح النهائي</span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-white/20">
              {kpis.profitMarginPct}%
            </span>
          </div>
          <p className="text-xl font-extrabold mt-1">{fmt(kpis.netProfit)}</p>
          <p className="text-[11px] text-white/80 mt-0.5">المبيعات − COGS − المصروفات</p>
        </div>
      </div>

      {/* Accounting Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-gray-200 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-gray-700">🛒 مشتريات الفترة</span>
            <Link to="/purchases" className="text-[11px] font-bold text-forest hover:underline print:hidden">
              إدارة المشتريات ←
            </Link>
          </div>
          <p className="text-lg font-extrabold text-gray-900">{fmt(kpis.periodPurchasesTotal)}</p>
          <p className="text-[11px] text-gray-500">
            مدفوع: {fmt(kpis.periodPurchasesPaid)} • آجل: {fmt(kpis.periodPurchasesRemaining)}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-gray-200 space-y-1">
          <span className="text-xs font-extrabold text-gray-700 block">
            🏛️ صافي الإقرار الضريبي التقديري (VAT)
          </span>
          <p className="text-lg font-extrabold text-amber-700">{fmt(kpis.netVatDue)}</p>
          <p className="text-[11px] text-gray-500">
            مخرجات: {fmt(kpis.outputVat)} − مدخلات: {fmt(kpis.inputVat)}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-gray-200 space-y-1">
          <span className="text-xs font-extrabold text-gray-700 block">
            💵 التدفق النقدي التشغيلي الفعلي
          </span>
          <p className="text-lg font-extrabold text-forest">{fmt(kpis.netOperatingCashflow)}</p>
          <p className="text-[11px] text-gray-500">
            التحصيلات − دفعات المشتريات − المصروفات
          </p>
        </div>
      </div>

      {/* Zero-Dependency Lightweight Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm text-gray-900">
              📊 أداء آخر 7 أيام (المبيعات مقابل صافي الربح)
            </h3>
            <div className="flex items-center gap-3 text-[11px] font-bold">
              <span className="text-forest">■ المبيعات</span>
              <span className="text-amber-600">■ الربح</span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2 items-end h-36 pt-4 px-1 border-b border-gray-100">
            {last7Days.map((d) => {
              const hSales = Math.max(4, Math.round((d.sales / maxDaySales) * 100));
              const hProfit = Math.max(2, Math.round((d.profit / maxDaySales) * 100));
              return (
                <div key={d.iso} className="flex flex-col items-center gap-1 h-full justify-end">
                  <div className="flex items-end gap-1 h-24 w-full justify-center">
                    <div
                      className="w-3 sm:w-4 bg-forest rounded-t"
                      style={{ height: `${hSales}%` }}
                      title={`المبيعات: ${fmt(d.sales)}`}
                    />
                    <div
                      className="w-2.5 sm:w-3 bg-amberAccent rounded-t"
                      style={{ height: `${hProfit}%` }}
                      title={`الربح: ${fmt(d.profit)}`}
                    />
                  </div>
                  <span className="text-[10px] font-bold text-gray-500">{d.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 space-y-3 text-xs">
          <h3 className="font-extrabold text-sm text-gray-900">🧭 ملخص التشغيل للفترة</h3>
          <div className="space-y-2.5">
            <div>
              <div className="flex justify-between font-bold mb-1">
                <span>💵 نقدي ({opsMix.cashPct}%)</span>
                <span>💳 شبكة ({opsMix.cardPct}%)</span>
              </div>
              <div className="h-2.5 bg-blue-100 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-600" style={{ width: `${opsMix.cashPct}%` }} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="bg-stoneBg rounded-xl p-2.5 border border-gray-200">
                <span className="text-[11px] text-gray-500 font-bold">قنوات الطلب</span>
                <p className="font-extrabold text-gray-900 mt-0.5">
                  POS: {opsMix.posCount} • QR: {opsMix.qrCount} ({opsMix.qrPct}%)
                </p>
              </div>
              <div className="bg-stoneBg rounded-xl p-2.5 border border-gray-200">
                <span className="text-[11px] text-gray-500 font-bold">ساعة الذروة</span>
                <p className="font-extrabold text-forest mt-0.5">
                  {opsMix.peakCount > 0 ? `${opsMix.peakHour}:00 (${opsMix.peakCount} طلب)` : '--'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="segmented-group print:hidden">
        <button
          type="button"
          onClick={() => setSubTab('breakdown')}
          className={`segmented-item ${subTab === 'breakdown' ? 'is-active' : ''}`}
        >
          📈 هندسة المنيو وأرباح الأصناف
        </button>
        <button
          type="button"
          onClick={() => setSubTab('insights')}
          className={`segmented-item ${subTab === 'insights' ? 'is-active' : ''}`}
        >
          👥 أداء الموظفين والأقسام
        </button>
      </div>

      {subTab === 'breakdown' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 print:hidden">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="بحث باسم الصنف..."
                className="w-48 h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
              />
              <select
                value={catFilter}
                onChange={(e) => {
                  setCatFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
              >
                <option value="ALL">كل الأقسام</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name_ar}
                  </option>
                ))}
              </select>
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                className="h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold text-forest"
              >
                <option value="qty_desc">الأكثر مبيعاً</option>
                <option value="profit_desc">الأعلى ربحاً</option>
                <option value="rev_desc">الأعلى إيراداً</option>
                <option value="margin_asc">أقل هامش (تنبيه تسعير)</option>
                <option value="qty_asc">الأقل مبيعاً (راكدة)</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                exportCsvFile(
                  `أرباح-الأصناف-${todayIso}.csv`,
                  ['الصنف', 'سعر البيع', 'التكلفة', 'الكمية المباعة', 'الإيراد', 'إجمالي التكلفة', 'الربح', 'الهامش %'],
                  productRows.map((r) => [
                    r.product.name_ar,
                    r.product.price,
                    r.product.cost,
                    r.qty,
                    formatAmountNumber(r.rev, activeTenant.currency_code),
                    formatAmountNumber(r.cost, activeTenant.currency_code),
                    formatAmountNumber(r.profit, activeTenant.currency_code),
                    `${r.unitMargin}%`,
                  ])
                );
                showToast('✅ تم تصدير تقرير أرباح الأصناف إلى CSV', 'forest');
              }}
              className="btn btn-soft btn-sm"
            >
              ⬇️ تصدير Excel
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                  <th className="py-3 px-4">المنتج</th>
                  <th className="py-3 px-3">سعر البيع</th>
                  <th className="py-3 px-3">التكلفة</th>
                  <th className="py-3 px-3 text-center">الهامش</th>
                  <th className="py-3 px-3 text-center">المباع</th>
                  <th className="py-3 px-3">المبيعات</th>
                  <th className="py-3 px-4">صافي الربح</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                {pagedBreakdown.map((r) => (
                  <tr key={r.product.id} className="hover:bg-stoneBg/60">
                    <td className="py-3 px-4 font-extrabold text-gray-900 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setEditingProdId(r.product.id)}
                        className="hover:text-forest hover:underline text-right"
                      >
                        {r.product.emoji} {r.product.name_ar}
                      </button>
                    </td>
                    <td className="py-3 px-3 font-bold whitespace-nowrap">{fmt(r.product.price)}</td>
                    <td className="py-3 px-3 font-bold text-amber-700 whitespace-nowrap">
                      {fmt(r.product.cost)}
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                          r.unitMargin < 30
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {r.unitMargin}%
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center font-extrabold">{r.qty}</td>
                    <td className="py-3 px-3 font-bold whitespace-nowrap">{fmt(r.rev)}</td>
                    <td className="py-3 px-4 font-extrabold text-forest whitespace-nowrap">
                      {fmt(r.profit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={page} totalItems={productRows.length} onPageChange={setPage} />
        </div>
      )}

      {subTab === 'insights' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="p-4 border-b border-gray-100">
            <h3 className="font-extrabold text-base text-gray-900">👥 ملخص أداء الكاشيرين</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                  <th className="py-3 px-4">الكاشير / الموظف</th>
                  <th className="py-3 px-3 text-center">الفواتير</th>
                  <th className="py-3 px-3">إجمالي المبيعات</th>
                  <th className="py-3 px-3">آخر نشاط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                {Array.from(
                  periodOrders.reduce((map, o) => {
                    const name = o.cashier_name || 'كاشير';
                    const prev = map.get(name) || { count: 0, total: 0, lastAt: '' };
                    prev.count += 1;
                    prev.total = roundMoney(prev.total + o.total, dec);
                    if (o.created_at > prev.lastAt) prev.lastAt = o.created_at;
                    map.set(name, prev);
                    return map;
                  }, new Map<string, { count: number; total: number; lastAt: string }>())
                ).map(([name, info]) => (
                  <tr key={name} className="hover:bg-stoneBg/60">
                    <td className="py-3 px-4 font-extrabold text-gray-900">{name}</td>
                    <td className="py-3 px-3 text-center font-bold">{info.count}</td>
                    <td className="py-3 px-3 font-extrabold text-forest">{fmt(info.total)}</td>
                    <td className="py-3 px-3 text-xs text-gray-500">{formatDateTime(info.lastAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ProductFormModal
        open={Boolean(editingProdId)}
        onClose={() => setEditingProdId(null)}
        product={products.find((p) => p.id === editingProdId) || null}
      />
    </div>
  );
}

export default ManagementPage;
