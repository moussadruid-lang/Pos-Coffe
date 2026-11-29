import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Modal, PaginationBar } from '../../components/ui';
import { TABLE_PAGINATION_SIZE, type DisplayLangMode } from '../../contracts/constants';
import type { KdsTicket, RawMaterial } from '../../contracts/types';
import { db, writeWithOutbox } from '../../db/dexie';
import { smartTranslateFoodPhraseEn, uiLabel } from '../../services/bilingual';
import { hasSubscriptionFeature } from '../../services/entitlements';
import { exportCsvFile, formatDateTime } from '../../services/formatters';
import {
  calculateMaxProduciblePortions,
  calculateRecipeBomCost,
  formatAmountNumber,
  formatMoney,
  getCurrencyInfo,
  roundMoney,
} from '../../services/mathEngine';
import { subscribeTenantOpsRealtime } from '../../services/realtime';
import { playPagerChime } from '../../services/sound';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { useOpsStore } from '../../stores/opsStore';
import { useUiStore } from '../../stores/uiStore';
import { ProductFormModal } from '../saas-hub/ProductFormModal';

type KdsSubTab = 'kds' | 'pager' | 'inventory' | 'recipes';

export function KdsInventoryPage() {
  const navigate = useNavigate();
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const activeStaff = useAuthStore((s) => s.activeStaff);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const isSuperAdmin = useAuthStore((s) => s.isSuperAdmin);
  const openFeatureLockedModal = useAuthStore((s) => s.openFeatureLockedModal);

  const products = useCatalogStore((s) => s.products);
  const rawMaterials = useCatalogStore((s) => s.rawMaterials);
  const productRecipes = useCatalogStore((s) => s.productRecipes);
  const stockMovements = useCatalogStore((s) => s.stockMovements);
  const loadCatalog = useCatalogStore((s) => s.loadCatalog);
  const saveRawMaterial = useCatalogStore((s) => s.saveRawMaterial);
  const adjustRawMaterialStock = useCatalogStore((s) => s.adjustRawMaterialStock);
  const deleteRawMaterial = useCatalogStore((s) => s.deleteRawMaterial);

  const kdsTickets = useOpsStore((s) => s.kdsTickets);
  const loadOps = useOpsStore((s) => s.loadOps);
  const advanceKdsTicketStatus = useOpsStore((s) => s.advanceKdsTicketStatus);
  const ringKdsTicketPager = useOpsStore((s) => s.ringKdsTicketPager);

  const showToast = useUiStore((s) => s.showToast);
  const openConfirm = useUiStore((s) => s.openConfirm);

  const hasKdsFeature =
    isSuperAdmin || hasSubscriptionFeature(activeTenant, planMatrix, 'kdsPager');
  const hasBomFeature =
    isSuperAdmin || hasSubscriptionFeature(activeTenant, planMatrix, 'inventoryBom');

  const [tab, setTab] = useState<KdsSubTab>(hasKdsFeature ? 'kds' : 'inventory');
  const [langMode, setLangMode] = useState<DisplayLangMode>('both');
  const [historyOpen, setHistoryOpen] = useState(false);

  // Inventory search/filter/pagination
  const [invSearch, setInvSearch] = useState('');
  const [debouncedInvQuery, setDebouncedInvQuery] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [invPage, setInvPage] = useState(1);
  const [recipesPage, setRecipesPage] = useState(1);

  // Material modal
  const [matModalOpen, setMatModalOpen] = useState(false);
  const [editingMat, setEditingMat] = useState<RawMaterial | null>(null);
  const [matName, setMatName] = useState('');
  const [matCategory, setMatCategory] = useState('لحوم ودواجن');
  const [matUnit, setMatUnit] = useState('كجم');
  const [matStock, setMatStock] = useState('0');
  const [matMin, setMatMin] = useState('5');
  const [matCost, setMatCost] = useState('0');

  // Stock Adjust modal
  const [adjustMat, setAdjustMat] = useState<RawMaterial | null>(null);
  const [adjustVal, setAdjustVal] = useState('0');
  const [adjustNote, setAdjustNote] = useState('');

  // BOM product editor modal
  const [editingProductId, setEditingProductId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeTenant) return;
    setLangMode(activeTenant.kds_lang_mode || 'both');
    void loadCatalog(activeTenant.id, activeBranch?.id ?? null);
    void loadOps(activeTenant.id, activeBranch?.id ?? null);
  }, [activeTenant?.id, activeBranch?.id, loadCatalog, loadOps]);

  useEffect(() => {
    if (!activeTenant) return;
    return subscribeTenantOpsRealtime({
      tenantId: activeTenant.id,
      onSyncEvent: (tbl) => {
        if (tbl === 'kds_tickets' || tbl === 'orders') {
          void loadOps(activeTenant.id, activeBranch?.id ?? null);
          playPagerChime(activeTenant.sound_enabled ?? true);
        }
      },
    });
  }, [activeTenant?.id, activeBranch?.id, activeTenant?.sound_enabled, loadOps]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedInvQuery(invSearch.trim().toLowerCase());
      setInvPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [invSearch]);

  const lowMaterials = useMemo(
    () =>
      rawMaterials.filter((m) => Number(m.current_stock) <= Number(m.min_threshold)),
    [rawMaterials]
  );

  const filteredMaterials = useMemo(() => {
    return rawMaterials.filter((m) => {
      if (lowOnly && Number(m.current_stock) > Number(m.min_threshold)) return false;
      if (!debouncedInvQuery) return true;
      return `${m.name} ${m.category} ${m.unit}`.toLowerCase().includes(debouncedInvQuery);
    });
  }, [rawMaterials, lowOnly, debouncedInvQuery]);

  if (!activeTenant || !activeBranch || !activeStaff) return null;

  const dec = getCurrencyInfo(activeTenant.currency_code).decimals;
  const fmt = (v: number) =>
    formatMoney(v, activeTenant.currency_code, activeTenant.currency_symbol);

  const pending = kdsTickets.filter((k) => k.status === 'pending');
  const preparing = kdsTickets.filter((k) => k.status === 'preparing');
  const ready = kdsTickets.filter((k) => k.status === 'ready');
  const completed = kdsTickets.filter((k) => k.status === 'completed');

  const totalInvValue = roundMoney(
    rawMaterials.reduce(
      (s, m) => s + (Number(m.current_stock) || 0) * (Number(m.unit_cost) || 0),
      0
    ),
    dec
  );

  const pagedMats = filteredMaterials.slice(
    (invPage - 1) * TABLE_PAGINATION_SIZE,
    invPage * TABLE_PAGINATION_SIZE
  );
  const pagedProds = products.slice(
    (recipesPage - 1) * TABLE_PAGINATION_SIZE,
    recipesPage * TABLE_PAGINATION_SIZE
  );

  const switchTab = (next: KdsSubTab) => {
    if ((next === 'kds' || next === 'pager') && !hasKdsFeature) {
      openFeatureLockedModal('kdsPager');
      return;
    }
    if ((next === 'inventory' || next === 'recipes') && !hasBomFeature) {
      openFeatureLockedModal('inventoryBom');
      return;
    }
    setTab(next);
  };

  const handleLangChange = async (m: DisplayLangMode) => {
    setLangMode(m);
    const updated = { ...activeTenant, kds_lang_mode: m, updated_at: new Date().toISOString() };
    useAuthStore.setState({ activeTenant: updated });
    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
  };

  const openMaterialForm = (mat: RawMaterial | null = null) => {
    setEditingMat(mat);
    if (mat) {
      setMatName(mat.name);
      setMatCategory(mat.category);
      setMatUnit(mat.unit);
      setMatStock(String(mat.current_stock));
      setMatMin(String(mat.min_threshold));
      setMatCost(String(mat.unit_cost));
    } else {
      setMatName('');
      setMatCategory('لحوم ودواجن');
      setMatUnit('كجم');
      setMatStock('0');
      setMatMin('5');
      setMatCost('0');
    }
    setMatModalOpen(true);
  };

  const handleSaveMaterial = async (e: FormEvent) => {
    e.preventDefault();
    if (!matName.trim()) return;
    await saveRawMaterial({
      id: editingMat?.id,
      tenantId: activeTenant.id,
      branchId: activeBranch.id,
      name: matName,
      category: matCategory,
      unit: matUnit,
      current_stock: Number(matStock) || 0,
      min_threshold: Number(matMin) || 0,
      unit_cost: Number(matCost) || 0,
    });
    setMatModalOpen(false);
    showToast('✅ تم حفظ المادة الخام بنجاح', 'forest');
  };

  const handleSaveAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustMat) return;
    await adjustRawMaterialStock({
      materialId: adjustMat.id,
      newStock: Number(adjustVal) || 0,
      note: adjustNote,
      actorName: activeStaff.name,
    });
    setAdjustMat(null);
    showToast('⚖️ تم تحديث الرصيد وتسجيل حركة المخزون', 'forest');
  };

  const renderTicketCard = (k: KdsTicket) => {
    const mins = Math.max(0, Math.floor((Date.now() - new Date(k.created_at).getTime()) / 60000));
    const timerCls =
      mins >= 15
        ? 'bg-rose-600 text-white'
        : mins >= 8
        ? 'bg-amberAccent text-white'
        : 'bg-stoneBg text-gray-700';

    return (
      <div key={k.id} className="bg-white rounded-2xl p-3.5 border border-gray-200 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="px-2.5 py-1 rounded-xl bg-forest text-white font-mono text-xs font-extrabold">
              📟 {k.pager_number}
            </span>
            <span className="text-[11px] font-bold text-gray-600 bg-stoneBg px-2 py-0.5 rounded-lg">
              {k.order_type === 'dine_in' ? `🍽️ طاولة ${k.table_number || '1'}` : '🛍️ سفري'}
            </span>
          </div>
          <span className={`px-2 py-0.5 rounded-lg text-[11px] font-extrabold ${timerCls}`}>
            ⏱ {mins} د
          </span>
        </div>

        <div className="text-[11px] font-mono text-gray-400">#{k.invoice_number}</div>

        <div className="space-y-2 py-2 border-y border-gray-100 text-xs">
          {k.items.map((item, idx) => (
            <div key={`${item.cart_key}_${idx}`} className="flex items-start justify-between gap-2">
              <div className="min-w-0 font-extrabold text-gray-900">
                <div>
                  {item.emoji} {uiLabel(item.name_ar, item.name_en, langMode)}
                </div>
                {item.modifiers?.map((m) => (
                  <div key={m.id} className="text-[11px] text-emerald-700 pr-2">
                    + {uiLabel(m.name_ar, m.name_en || smartTranslateFoodPhraseEn(m.name_ar), langMode)}
                  </div>
                ))}
                {item.removals?.map((r) => (
                  <div key={r.id} className="text-[11px] text-rose-700 pr-2">
                    🚫 {uiLabel(r.name_ar, r.name_en || smartTranslateFoodPhraseEn(r.name_ar), langMode)}
                  </div>
                ))}
                {item.item_note && (
                  <div className="text-[11px] text-amber-800 pr-2">📝 {item.item_note}</div>
                )}
              </div>
              <span className="px-2.5 py-0.5 rounded-md bg-forest-soft text-forest font-extrabold text-sm shrink-0">
                ×{item.qty}
              </span>
            </div>
          ))}
        </div>

        {k.notes && (
          <p className="text-[11px] font-bold text-amber-900 bg-amber-50 px-2.5 py-1.5 rounded-xl border border-amber-200">
            📝 {k.notes}
          </p>
        )}

        <div className="flex items-center gap-1.5">
          {k.status === 'pending' && (
            <button
              type="button"
              onClick={() => void advanceKdsTicketStatus(k.id, 'preparing')}
              className="btn btn-primary btn-sm flex-1"
            >
              🔥 بدء التحضير
            </button>
          )}
          {k.status === 'preparing' && (
            <>
              <button
                type="button"
                onClick={() => void advanceKdsTicketStatus(k.id, 'pending')}
                className="btn btn-secondary btn-icon-sm"
                title="إرجاع للانتظار"
              >
                ↩️
              </button>
              <button
                type="button"
                onClick={async () => {
                  await advanceKdsTicketStatus(k.id, 'ready');
                  playPagerChime(activeTenant.sound_enabled ?? true);
                }}
                className="btn btn-accent btn-sm flex-1"
              >
                🔔 جاهز + رن البيجر
              </button>
            </>
          )}
          {k.status === 'ready' && (
            <>
              <button
                type="button"
                onClick={() => void advanceKdsTicketStatus(k.id, 'preparing')}
                className="btn btn-secondary btn-icon-sm"
                title="إرجاع للتحضير"
              >
                ↩️
              </button>
              <button
                type="button"
                onClick={async () => {
                  await ringKdsTicketPager(k.id);
                  playPagerChime(activeTenant.sound_enabled ?? true);
                  showToast(`🔔 تم تنبيه بيجر #${k.pager_number}`, 'forest');
                }}
                className="btn btn-accent btn-sm flex-1"
              >
                🔔 رنّ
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
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-gray-900">
            👨‍🍳 المخزون والوصفات (BOM) وشاشة المطبخ (KDS) والبيجر
          </h1>
          <p className="text-xs text-gray-500">
            ربط الأصناف بالمواد الخام، خصم تلقائي عند البيع مع تنبيه النواقص، شاشة تحضير المطبخ المباشرة، ونداء البيجر
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/kds-screen/${activeTenant.slug}`} className="btn btn-secondary btn-md">
            <span>🖥️</span>
            <span>شاشة المطبخ (مستقلة)</span>
          </Link>
          <Link to={`/tv-pager/${activeTenant.slug}`} className="btn btn-secondary btn-md">
            <span>📟</span>
            <span>شاشة النداء TV</span>
          </Link>
          {hasBomFeature && (
            <button
              type="button"
              onClick={() => openMaterialForm(null)}
              className="btn btn-primary btn-md"
            >
              <span>➕</span>
              <span>مادة خام جديدة</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="segmented-group overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={() => switchTab('kds')}
          className={`segmented-item ${tab === 'kds' ? 'is-active' : ''}`}
        >
          👨‍🍳 شاشة تحضير المطبخ ({pending.length + preparing.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('pager')}
          className={`segmented-item ${tab === 'pager' ? 'is-active' : ''}`}
        >
          📟 لوحة نداء البيجر ({ready.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('inventory')}
          className={`segmented-item ${tab === 'inventory' ? 'is-active' : ''}`}
        >
          📦 المخزون وتنبيه النواقص ({lowMaterials.length})
        </button>
        <button
          type="button"
          onClick={() => switchTab('recipes')}
          className={`segmented-item ${tab === 'recipes' ? 'is-active' : ''}`}
        >
          📋 وصفات الأصناف (BOM)
        </button>
      </div>

      {/* TAB 1: KDS Board */}
      {tab === 'kds' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl px-4 py-2.5 border border-gray-200 flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-xs font-extrabold text-gray-800">
              🌐 لغة شاشة تحضير المطبخ (KDS) للشيف:
            </span>
            <div className="flex items-center gap-2">
              <div className="segmented-group">
                {(
                  [
                    ['ar', 'عربي'],
                    ['en', 'English'],
                    ['both', 'مزدوج'],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => void handleLangChange(m)}
                    className={`segmented-item !h-8 !px-2.5 ${langMode === m ? 'is-active' : ''}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              {completed.length > 0 && (
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="btn btn-soft btn-sm"
                >
                  📜 المكتمل ({completed.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => playPagerChime(true)}
                className="btn btn-secondary btn-icon-sm"
                title="اختبار صوت التنبيه"
              >
                🔊
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <div className="bg-amber-50/60 rounded-2xl p-3.5 border border-amber-200 space-y-3 min-h-[320px]">
              <div className="flex items-center justify-between pb-2 border-b border-amber-200">
                <h3 className="font-extrabold text-sm text-amber-900">🕒 طلبات جديدة</h3>
                <span className="px-2 py-0.5 rounded-full bg-amberAccent text-white text-xs font-extrabold">
                  {pending.length}
                </span>
              </div>
              {pending.length === 0 ? (
                <p className="text-center text-xs text-gray-400 py-10">لا توجد طلبات بالانتظار</p>
              ) : (
                pending.map(renderTicketCard)
              )}
            </div>

            <div className="bg-blue-50/60 rounded-2xl p-3.5 border border-blue-200 space-y-3 min-h-[320px]">
              <div className="flex items-center justify-between pb-2 border-b border-blue-200">
                <h3 className="font-extrabold text-sm text-blue-900">🔥 قيد التحضير الآن</h3>
                <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-xs font-extrabold">
                  {preparing.length}
                </span>
              </div>
              {preparing.length === 0 ? (
                <p className="text-center text-xs text-gray-400 py-10">لا توجد طلبات قيد التحضير</p>
              ) : (
                preparing.map(renderTicketCard)
              )}
            </div>

            <div className="bg-emerald-50/60 rounded-2xl p-3.5 border border-emerald-200 space-y-3 min-h-[320px]">
              <div className="flex items-center justify-between pb-2 border-b border-emerald-200">
                <h3 className="font-extrabold text-sm text-emerald-900">✅ جاهز للاستلام</h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-extrabold">
                  {ready.length}
                </span>
              </div>
              {ready.length === 0 ? (
                <p className="text-center text-xs text-gray-400 py-10">لا توجد طلبات جاهزة بعد</p>
              ) : (
                ready.map(renderTicketCard)
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Pager Board */}
      {tab === 'pager' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white rounded-3xl p-5 border-2 border-blue-200 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="font-extrabold text-base text-blue-900">⏳ قيد التحضير (Preparing)</h3>
              <span className="px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-extrabold">
                {pending.length + preparing.length}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[...pending, ...preparing].map((k) => (
                <div
                  key={k.id}
                  className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5 text-center space-y-1"
                >
                  <p className="font-mono text-2xl font-extrabold text-blue-900">{k.pager_number}</p>
                  <p className="text-[11px] font-bold text-blue-700">
                    {k.order_type === 'dine_in' ? `طاولة ${k.table_number}` : 'سفري'}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-forest text-white rounded-3xl p-5 border-4 border-amberAccent space-y-4">
            <div className="flex items-center justify-between border-b border-white/15 pb-3">
              <h3 className="font-extrabold text-base">🔔 جاهز للاستلام الآن (Ready)</h3>
              <span className="px-3 py-1 rounded-full bg-amberAccent text-white text-xs font-extrabold">
                {ready.length}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {ready.map((k) => (
                <div
                  key={k.id}
                  className="bg-white/15 border-2 border-amberAccent rounded-2xl p-3.5 text-center space-y-2"
                >
                  <p className="font-mono text-3xl font-extrabold text-white">{k.pager_number}</p>
                  <p className="text-xs font-bold text-amber-200">
                    {k.order_type === 'dine_in' ? `طاولة ${k.table_number}` : 'استلام'}
                  </p>
                  <div className="flex items-center justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await ringKdsTicketPager(k.id);
                        playPagerChime(true);
                      }}
                      className="btn btn-accent btn-sm"
                    >
                      🔔 نداء
                    </button>
                    <button
                      type="button"
                      onClick={() => void advanceKdsTicketStatus(k.id, 'completed')}
                      className="btn btn-secondary btn-sm"
                    >
                      تسليم
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Raw Materials Inventory */}
      {tab === 'inventory' && (
        <div className="space-y-4">
          {lowMaterials.length > 0 && (
            <div className="bg-rose-50 border-2 border-rose-300 rounded-2xl p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-rose-800 font-extrabold text-sm">
                  🚨 تنبيه نواقص المخزون ({lowMaterials.length} مادة خام عند الحد الأدنى أو نفدت)
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/purchases')}
                  className="btn btn-danger-solid btn-sm"
                >
                  🛒 إنشاء فاتورة مشتريات للتوريد
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {lowMaterials.map((m) => (
                  <span
                    key={m.id}
                    className="px-2.5 py-1 rounded-xl bg-white border border-rose-300 text-rose-800 text-xs font-extrabold"
                  >
                    ⚠️ {m.name}: متبقي {m.current_stock} {m.unit}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-gray-200">
              <span className="text-xs font-bold text-gray-500">إجمالي المواد الخام المسجلة</span>
              <p className="text-xl font-extrabold text-gray-900 mt-1">{rawMaterials.length} مادة</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-gray-200">
              <span className="text-xs font-bold text-gray-500">مواد منخفضة / نفدت</span>
              <p className="text-xl font-extrabold text-rose-600 mt-1">{lowMaterials.length} نواقص</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-gray-200">
              <span className="text-xs font-bold text-gray-500">القيمة التقديرية للمخزون</span>
              <p className="text-xl font-extrabold text-forest mt-1">{fmt(totalInvValue)}</p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <span className="absolute inset-y-0 right-3 flex items-center text-gray-400 text-xs pointer-events-none">
                  🔍
                </span>
                <input
                  type="text"
                  value={invSearch}
                  onChange={(e) => setInvSearch(e.target.value)}
                  placeholder="بحث في المواد الخام..."
                  className="w-full h-9 pr-8 pl-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-forest"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLowOnly((v) => !v)}
                  className={`btn btn-sm ${lowOnly ? 'btn-danger-solid' : 'btn-secondary'}`}
                >
                  ⚠️ النواقص فقط
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const today = new Date().toISOString().split('T')[0];
                    exportCsvFile(
                      `جرد-المخزون-${today}.csv`,
                      ['المادة الخام', 'الفئة', 'الرصيد الحالي', 'الوحدة', 'الحد الأدنى', 'تكلفة الوحدة', 'القيمة'],
                      filteredMaterials.map((m) => [
                        m.name,
                        m.category,
                        m.current_stock,
                        m.unit,
                        m.min_threshold,
                        formatAmountNumber(m.unit_cost, activeTenant.currency_code),
                        formatAmountNumber(roundMoney(m.current_stock * m.unit_cost), activeTenant.currency_code),
                      ])
                    );
                    showToast('✅ تم تصدير جرد المخزون إلى CSV', 'forest');
                  }}
                  className="btn btn-soft btn-sm"
                >
                  ⬇️ تصدير Excel
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                    <th className="py-3 px-4">المادة الخام</th>
                    <th className="py-3 px-3">الفئة</th>
                    <th className="py-3 px-3 text-center">الرصيد الحالي</th>
                    <th className="py-3 px-3 text-center">الحد الأدنى</th>
                    <th className="py-3 px-3">تكلفة الوحدة</th>
                    <th className="py-3 px-3">القيمة</th>
                    <th className="py-3 px-3 text-center">الحالة</th>
                    <th className="py-3 px-4 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                  {pagedMats.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-gray-400 font-bold">
                        لا توجد مواد خام مطابقة
                      </td>
                    </tr>
                  ) : (
                    pagedMats.map((m) => {
                      const isOut = Number(m.current_stock) <= 0;
                      const isLow = Number(m.current_stock) <= Number(m.min_threshold);
                      const val = roundMoney(m.current_stock * m.unit_cost, dec);
                      return (
                        <tr key={m.id} className="hover:bg-stoneBg/60">
                          <td className="py-3 px-4 font-extrabold text-gray-900">{m.name}</td>
                          <td className="py-3 px-3 text-gray-500 font-semibold">{m.category || '-'}</td>
                          <td
                            className={`py-3 px-3 text-center font-extrabold whitespace-nowrap ${
                              isLow ? 'text-rose-600' : 'text-forest'
                            }`}
                          >
                            {m.current_stock} {m.unit}
                          </td>
                          <td className="py-3 px-3 text-center text-gray-500 font-bold whitespace-nowrap">
                            {m.min_threshold} {m.unit}
                          </td>
                          <td className="py-3 px-3 font-bold text-gray-700 whitespace-nowrap">
                            {fmt(m.unit_cost)}
                          </td>
                          <td className="py-3 px-3 font-extrabold text-gray-900 whitespace-nowrap">
                            {fmt(val)}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {isOut ? (
                              <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">
                                نفد المخزون
                              </span>
                            ) : isLow ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold">
                                ⚠️ منخفض
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-extrabold">
                                ✓ متوفر
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <div className="tbl-actions">
                              <button
                                type="button"
                                onClick={() => {
                                  setAdjustMat(m);
                                  setAdjustVal(String(m.current_stock));
                                  setAdjustNote('');
                                }}
                                className="btn btn-soft btn-sm"
                              >
                                ⚖️ تسوية
                              </button>
                              <button
                                type="button"
                                onClick={() => openMaterialForm(m)}
                                className="btn btn-secondary btn-sm"
                              >
                                تعديل
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openConfirm({
                                    title: 'حذف مادة خام',
                                    message: `هل تريد حذف «${m.name}» من مستودع الفرع؟`,
                                    danger: true,
                                    onConfirm: async () => {
                                      await deleteRawMaterial(m.id, activeTenant.id);
                                      showToast('🗑️ تم حذف المادة الخام', 'amber');
                                    },
                                  })
                                }
                                className="btn btn-danger btn-sm"
                              >
                                حذف
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <PaginationBar
              page={invPage}
              totalItems={filteredMaterials.length}
              onPageChange={setInvPage}
            />
          </div>

          {/* Recent Stock Movements Strip */}
          {stockMovements.length > 0 && (
            <div className="bg-white rounded-2xl p-4 border border-gray-200 space-y-2">
              <h4 className="text-xs font-extrabold text-gray-800">📜 أحدث حركات سجل المخزون:</h4>
              <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                {stockMovements.slice(0, 15).map((mov) => (
                  <div
                    key={mov.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-stoneBg rounded-xl px-3 py-1.5 border border-gray-200"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono font-extrabold ${
                          mov.delta_qty < 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {mov.delta_qty > 0 ? `+${mov.delta_qty}` : mov.delta_qty}
                      </span>
                      <strong className="text-gray-900">{mov.material_name}</strong>
                      <span className="text-gray-500">{mov.note}</span>
                    </div>
                    <span className="text-[10px] text-gray-400">
                      {formatDateTime(mov.created_at)} • {mov.actor_name}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: BOM Recipes */}
      {tab === 'recipes' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                  <th className="py-3 px-4">الصنف</th>
                  <th className="py-3 px-3">مكونات الوصفة (BOM)</th>
                  <th className="py-3 px-3">تكلفة الوصفة</th>
                  <th className="py-3 px-3">التكلفة المسجلة</th>
                  <th className="py-3 px-3 text-center">الإنتاج المتاح</th>
                  <th className="py-3 px-4 text-center">تعديل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                {pagedProds.map((p) => {
                  const rec = productRecipes.filter((r) => r.product_id === p.id);
                  const bomCost = calculateRecipeBomCost(rec, rawMaterials, dec);
                  const maxPortions = calculateMaxProduciblePortions(rec, rawMaterials);
                  return (
                    <tr key={p.id} className="hover:bg-stoneBg/60">
                      <td className="py-3 px-4 font-extrabold text-gray-900 whitespace-nowrap">
                        {p.emoji} {p.name_ar}
                      </td>
                      <td className="py-3 px-3">
                        {rec.length === 0 ? (
                          <span className="text-xs text-gray-400">غير مربوط بوصفة</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {rec.map((r) => {
                              const mat = rawMaterials.find((m) => m.id === r.material_id);
                              return mat ? (
                                <span
                                  key={r.id}
                                  className="px-2 py-0.5 rounded-md bg-stoneBg border border-gray-200 text-[10px] font-bold"
                                >
                                  {mat.name}: {r.qty_per_unit} {mat.unit}
                                </span>
                              ) : null;
                            })}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-extrabold text-forest whitespace-nowrap">
                        {rec.length > 0 ? fmt(bomCost) : '-'}
                      </td>
                      <td className="py-3 px-3 font-bold text-amber-700 whitespace-nowrap">
                        {fmt(p.cost)}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {maxPortions === null ? (
                          <span className="text-xs text-gray-400">-</span>
                        ) : (
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                              maxPortions <= 5
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {maxPortions} وجبة
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setEditingProductId(p.id)}
                          className="btn btn-soft btn-sm"
                        >
                          📋 تعديل الوصفة
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={recipesPage}
            totalItems={products.length}
            onPageChange={setRecipesPage}
          />
        </div>
      )}

      {/* Completed KDS History / Recall Modal */}
      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={`📜 الطلبات المكتملة اليوم (${completed.length})`}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-2 max-h-[55vh] overflow-y-auto">
          {completed.map((k) => (
            <div
              key={k.id}
              className="bg-stoneBg rounded-xl p-3 border border-gray-200 flex items-center justify-between gap-2 text-xs"
            >
              <div>
                <p className="font-extrabold text-gray-900">
                  📟 {k.pager_number} • #{k.invoice_number}
                </p>
                <p className="text-[11px] text-gray-500">
                  {k.items.map((i) => `${i.name_ar} ×${i.qty}`).join('، ')}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await advanceKdsTicketStatus(k.id, 'ready');
                  setHistoryOpen(false);
                  showToast(`↩️ تم استرجاع الطلب #${k.pager_number} لشاشة التحضير`, 'forest');
                }}
                className="btn btn-soft btn-sm shrink-0"
              >
                ↩️ استرجاع
              </button>
            </div>
          ))}
        </div>
      </Modal>

      {/* Add/Edit Material Modal */}
      <Modal
        open={matModalOpen}
        onClose={() => setMatModalOpen(false)}
        title={editingMat ? 'تعديل مادة خام' : 'إضافة مادة خام جديدة'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveMaterial} className="space-y-3 text-xs">
          <div>
            <label className="font-bold text-gray-700 block mb-1">اسم المادة الخام *</label>
            <input
              type="text"
              required
              value={matName}
              onChange={(e) => setMatName(e.target.value)}
              placeholder="مثال: لحم أنجوس طازج"
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-gray-700 block mb-1">التصنيف</label>
              <input
                type="text"
                value={matCategory}
                onChange={(e) => setMatCategory(e.target.value)}
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">الوحدة *</label>
              <input
                type="text"
                required
                value={matUnit}
                onChange={(e) => setMatUnit(e.target.value)}
                placeholder="كجم / لتر / حبة"
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="font-bold text-gray-700 block mb-1">الرصيد الحالي</label>
              <input
                type="number"
                min="0"
                step="0.001"
                dir="ltr"
                value={matStock}
                onChange={(e) => setMatStock(e.target.value)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-extrabold"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">الحد الأدنى</label>
              <input
                type="number"
                min="0"
                step="0.001"
                dir="ltr"
                value={matMin}
                onChange={(e) => setMatMin(e.target.value)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">التكلفة / وحدة</label>
              <input
                type="number"
                min="0"
                step="0.01"
                dir="ltr"
                value={matCost}
                onChange={(e) => setMatCost(e.target.value)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 pt-2">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              💾 حفظ المادة
            </button>
            <button type="button" onClick={() => setMatModalOpen(false)} className="btn btn-ghost btn-md">
              إلغاء
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustMat)}
        onClose={() => setAdjustMat(null)}
        title={`⚖️ تسوية رصيد: ${adjustMat?.name || ''}`}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={handleSaveAdjust} className="space-y-3 text-xs">
          <div>
            <label className="font-bold text-gray-700 block mb-1">
              الرصيد الفعلي الجديد ({adjustMat?.unit}) *
            </label>
            <input
              type="number"
              required
              min="0"
              step="0.001"
              dir="ltr"
              value={adjustVal}
              onChange={(e) => setAdjustVal(e.target.value)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-base font-extrabold text-forest"
            />
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">السبب (اختياري)</label>
            <input
              type="text"
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              placeholder="مثال: جرد نهاية اليوم / هالك"
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              ✓ اعتماد التسوية
            </button>
            <button type="button" onClick={() => setAdjustMat(null)} className="btn btn-ghost btn-md">
              إلغاء
            </button>
          </div>
        </form>
      </Modal>

      {/* Linked Product + BOM Modal */}
      <ProductFormModal
        open={Boolean(editingProductId)}
        onClose={() => setEditingProductId(null)}
        product={products.find((p) => p.id === editingProductId) || null}
      />
    </div>
  );
}

export default KdsInventoryPage;
