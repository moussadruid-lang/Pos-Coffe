import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Modal, PaginationBar } from '../../components/ui';
import { TABLE_PAGINATION_SIZE, type VatMode } from '../../contracts/constants';
import type { Purchase, PurchaseItem, Supplier } from '../../contracts/types';
import { exportCsvFile, triggerElementPrint } from '../../services/formatters';
import {
  calculateTaxBreakdown,
  formatAmountNumber,
  formatMoney,
  getCurrencyInfo,
  roundMoney,
} from '../../services/mathEngine';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { useFinanceStore } from '../../stores/financeStore';
import { useUiStore } from '../../stores/uiStore';

const PURCHASE_CATEGORIES = [
  'مواد خام ومكونات',
  'أصناف جاهزة للبيع',
  'تغليف ومستهلكات',
  'معدات وأدوات',
  'أخرى',
];

export function PurchasesPage() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const activeStaff = useAuthStore((s) => s.activeStaff);

  const rawMaterials = useCatalogStore((s) => s.rawMaterials);
  const products = useCatalogStore((s) => s.products);
  const loadCatalog = useCatalogStore((s) => s.loadCatalog);

  const suppliers = useFinanceStore((s) => s.suppliers);
  const purchases = useFinanceStore((s) => s.purchases);
  const loadFinance = useFinanceStore((s) => s.loadFinance);
  const saveSupplier = useFinanceStore((s) => s.saveSupplier);
  const deleteSupplier = useFinanceStore((s) => s.deleteSupplier);
  const savePurchase = useFinanceStore((s) => s.savePurchase);
  const addPurchasePayment = useFinanceStore((s) => s.addPurchasePayment);
  const deletePurchase = useFinanceStore((s) => s.deletePurchase);

  const showToast = useUiStore((s) => s.showToast);
  const openConfirm = useUiStore((s) => s.openConfirm);

  const todayIso = new Date().toISOString().split('T')[0];

  const [tab, setTab] = useState<'invoices' | 'suppliers'>('invoices');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  // Purchase Modal
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [pDate, setPDate] = useState(todayIso);
  const [pSupplierId, setPSupplierId] = useState('');
  const [pCategory, setPCategory] = useState(PURCHASE_CATEGORIES[0]);
  const [pVatMode, setPVatMode] = useState<VatMode>('exclusive');
  const [pVatRate, setPVatRate] = useState('15');
  const [pPaidAmt, setPPaidAmt] = useState('');
  const [pPayMethod, setPPayMethod] = useState<'cash' | 'transfer' | 'card'>('transfer');
  const [pNotes, setPNotes] = useState('');
  const [pItems, setPItems] = useState<PurchaseItem[]>([]);

  // Supplier Modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [editingSup, setEditingSup] = useState<Supplier | null>(null);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supVat, setSupVat] = useState('');
  const [supNotes, setSupNotes] = useState('');

  // Settle Payment & Detail Preview Modals
  const [payingPurchase, setPayingPurchase] = useState<Purchase | null>(null);
  const [installmentAmt, setInstallmentAmt] = useState('');
  const [installmentMethod, setInstallmentMethod] = useState<'cash' | 'transfer' | 'card'>('transfer');
  const [installmentNote, setInstallmentNote] = useState('');
  const [previewPurchase, setPreviewPurchase] = useState<Purchase | null>(null);

  useEffect(() => {
    if (!activeTenant) return;
    void loadCatalog(activeTenant.id, activeBranch?.id ?? null);
    void loadFinance(activeTenant.id, activeBranch?.id ?? null);
  }, [activeTenant?.id, activeBranch?.id, loadCatalog, loadFinance]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim().toLowerCase());
      setPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const filteredPurchases = useMemo(() => {
    return purchases.filter((p) => {
      if (statusFilter !== 'ALL' && p.payment_status !== statusFilter) return false;
      if (catFilter !== 'ALL' && p.category !== catFilter) return false;
      if (!debouncedQuery) return true;
      return `${p.reference_number} ${p.supplier_name} ${p.notes}`
        .toLowerCase()
        .includes(debouncedQuery);
    });
  }, [purchases, statusFilter, catFilter, debouncedQuery]);

  const dec = getCurrencyInfo(activeTenant?.currency_code || 'SAR').decimals;

  const kpis = useMemo(() => {
    let total = 0;
    let vat = 0;
    let paid = 0;
    let rem = 0;
    let dueCount = 0;
    for (const p of purchases) {
      total = roundMoney(total + p.total, dec);
      vat = roundMoney(vat + p.vat_amount, dec);
      paid = roundMoney(paid + p.paid_amount, dec);
      rem = roundMoney(rem + p.remaining_amount, dec);
      if (p.remaining_amount > 0.01) dueCount += 1;
    }
    return { total, vat, paid, rem, dueCount };
  }, [purchases, dec]);

  if (!activeTenant || !activeBranch || !activeStaff) return null;

  const fmt = (v: number) =>
    formatMoney(v, activeTenant.currency_code, activeTenant.currency_symbol);

  const openNewPurchaseModal = () => {
    setPDate(todayIso);
    setPSupplierId(suppliers[0]?.id || '');
    setPCategory(PURCHASE_CATEGORIES[0]);
    setPVatMode(activeTenant.vat_mode === 'none' ? 'none' : 'exclusive');
    setPVatRate(String(activeTenant.vat_rate ?? 15));
    setPPaidAmt('');
    setPPayMethod('transfer');
    setPNotes('');
    setPItems([
      {
        name: rawMaterials[0]?.name || 'مادة خام',
        unit: rawMaterials[0]?.unit || 'كجم',
        qty: 1,
        unit_cost: rawMaterials[0]?.unit_cost || 25,
        line_total: rawMaterials[0]?.unit_cost || 25,
        linked_material_id: rawMaterials[0]?.id || null,
        linked_product_id: null,
        update_product_cost: false,
      },
    ]);
    setPurchaseModalOpen(true);
  };

  const draftItemsSum = roundMoney(
    pItems.reduce((s, it) => s + roundMoney(it.qty * it.unit_cost, dec), 0),
    dec
  );
  const draftTax = calculateTaxBreakdown(draftItemsSum, pVatMode, Number(pVatRate) || 0, dec);

  const handleSavePurchase = async (e: FormEvent) => {
    e.preventDefault();
    if (pItems.length === 0) return;
    const sup = suppliers.find((s) => s.id === pSupplierId) || null;
    const initialPaid = pPaidAmt === '' ? draftTax.grandTotal : Number(pPaidAmt) || 0;

    const pur = await savePurchase({
      tenantId: activeTenant.id,
      branchId: activeBranch.id,
      purchaseDate: pDate,
      supplierId: sup?.id || null,
      supplierName: sup?.name || 'مورد نقدي',
      category: pCategory,
      vatMode: pVatMode,
      vatRate: Number(pVatRate) || 0,
      items: pItems,
      initialPaidAmount: initialPaid,
      paymentMethod: pPayMethod,
      notes: pNotes,
      actorName: activeStaff.name,
      decimals: dec,
    });
    setPurchaseModalOpen(false);
    showToast(`🛒 تم اعتماد فاتورة المشتريات ${pur.reference_number}`, 'forest');
  };

  const openSupModal = (sup: Supplier | null = null) => {
    setEditingSup(sup);
    if (sup) {
      setSupName(sup.name);
      setSupPhone(sup.phone);
      setSupVat(sup.vat_number);
      setSupNotes(sup.notes);
    } else {
      setSupName('');
      setSupPhone('');
      setSupVat('');
      setSupNotes('');
    }
    setSupModalOpen(true);
  };

  const handleSaveSup = async (e: FormEvent) => {
    e.preventDefault();
    if (!supName.trim()) return;
    await saveSupplier({
      id: editingSup?.id,
      tenantId: activeTenant.id,
      name: supName,
      phone: supPhone,
      vat_number: supVat,
      notes: supNotes,
    });
    setSupModalOpen(false);
    showToast('✅ تم حفظ بيانات المورد', 'forest');
  };

  const pagedPurchases = filteredPurchases.slice(
    (page - 1) * TABLE_PAGINATION_SIZE,
    page * TABLE_PAGINATION_SIZE
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-gray-900">
            🛒 إدارة المشتريات والموردين والذمم الآجلة
          </h1>
          <p className="text-xs text-gray-500">
            تسجيل فواتير التوريد وتغذية مخزون المواد الخام آلياً ومتابعة ضريبة المدخلات (Input VAT)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (filteredPurchases.length === 0) return;
              exportCsvFile(
                `المشتريات-${todayIso}.csv`,
                ['رقم الفاتورة', 'التاريخ', 'المورد', 'التصنيف', 'قبل الضريبة', 'الضريبة', 'الإجمالي', 'المدفوع', 'المتبقي'],
                filteredPurchases.map((p) => [
                  p.reference_number,
                  p.purchase_date,
                  p.supplier_name,
                  p.category,
                  formatAmountNumber(p.subtotal, activeTenant.currency_code),
                  formatAmountNumber(p.vat_amount, activeTenant.currency_code),
                  formatAmountNumber(p.total, activeTenant.currency_code),
                  formatAmountNumber(p.paid_amount, activeTenant.currency_code),
                  formatAmountNumber(p.remaining_amount, activeTenant.currency_code),
                ])
              );
              showToast(`✅ تم تصدير ${filteredPurchases.length} فاتورة مشتريات`, 'forest');
            }}
            className="btn btn-secondary btn-md"
          >
            ⬇️ تصدير Excel
          </button>
          <button type="button" onClick={() => openSupModal(null)} className="btn btn-secondary btn-md">
            🤝 + مورد جديد
          </button>
          <button type="button" onClick={openNewPurchaseModal} className="btn btn-primary btn-md">
            ➕ فاتورة مشتريات جديدة
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">إجمالي المشتريات</span>
          <p className="text-xl font-extrabold text-gray-900 mt-1">{fmt(kpis.total)}</p>
          <p className="text-[11px] text-gray-400 mt-0.5">من {purchases.length} فاتورة</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">ضريبة المدخلات (Input VAT)</span>
          <p className="text-xl font-extrabold text-blue-700 mt-1">{fmt(kpis.vat)}</p>
          <p className="text-[11px] text-gray-400 mt-0.5">تُخصم من ضريبة المخرجات بالإقرار</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">المدفوع للموردين</span>
          <p className="text-xl font-extrabold text-emerald-700 mt-1">{fmt(kpis.paid)}</p>
          <p className="text-[11px] text-gray-400 mt-0.5">المبالغ المسددة فعلياً</p>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-gray-200">
          <span className="text-xs font-bold text-gray-500">الذمم الآجلة المتبقية</span>
          <p className="text-xl font-extrabold text-amber-700 mt-1">{fmt(kpis.rem)}</p>
          <p className="text-[11px] text-gray-400 mt-0.5">{kpis.dueCount} فواتير مستحقة</p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="segmented-group">
        <button
          type="button"
          onClick={() => setTab('invoices')}
          className={`segmented-item ${tab === 'invoices' ? 'is-active' : ''}`}
        >
          🧾 سجل فواتير المشتريات
        </button>
        <button
          type="button"
          onClick={() => setTab('suppliers')}
          className={`segmented-item ${tab === 'suppliers' ? 'is-active' : ''}`}
        >
          🤝 الموردون والذمم الآجلة ({suppliers.length})
        </button>
      </div>

      {/* TAB 1: Purchases Table */}
      {tab === 'invoices' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <span className="absolute inset-y-0 right-3 flex items-center text-gray-400 text-xs pointer-events-none">
                🔍
              </span>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="ابحث برقم الفاتورة أو المورد..."
                className="w-full h-9 pr-9 pl-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
              >
                <option value="ALL">كل حالات السداد</option>
                <option value="paid">✓ مدفوع</option>
                <option value="partial">⏳ جزئي</option>
                <option value="unpaid">📌 آجل</option>
              </select>
              <select
                value={catFilter}
                onChange={(e) => {
                  setCatFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
              >
                <option value="ALL">كل التصنيفات</option>
                {PURCHASE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                  <th className="py-3 px-4">رقم الفاتورة</th>
                  <th className="py-3 px-3">التاريخ</th>
                  <th className="py-3 px-3">المورد</th>
                  <th className="py-3 px-3">التصنيف</th>
                  <th className="py-3 px-3">الإجمالي</th>
                  <th className="py-3 px-3">المدفوع</th>
                  <th className="py-3 px-3">المتبقي</th>
                  <th className="py-3 px-3 text-center">الحالة</th>
                  <th className="py-3 px-4 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                {pagedPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-gray-400 font-bold">
                      لا توجد فواتير مشتريات مطابقة
                    </td>
                  </tr>
                ) : (
                  pagedPurchases.map((pur) => (
                    <tr key={pur.id} className="hover:bg-stoneBg/60">
                      <td className="py-3 px-4 font-mono font-extrabold text-forest whitespace-nowrap">
                        {pur.reference_number}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-gray-600 whitespace-nowrap">
                        {pur.purchase_date}
                      </td>
                      <td className="py-3 px-3 font-bold text-gray-900">{pur.supplier_name}</td>
                      <td className="py-3 px-3 text-xs text-gray-500">{pur.category}</td>
                      <td className="py-3 px-3 font-extrabold text-gray-900 whitespace-nowrap">
                        {fmt(pur.total)}
                      </td>
                      <td className="py-3 px-3 font-bold text-emerald-700 whitespace-nowrap">
                        {fmt(pur.paid_amount)}
                      </td>
                      <td className="py-3 px-3 font-bold text-amber-700 whitespace-nowrap">
                        {fmt(pur.remaining_amount)}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                            pur.payment_status === 'paid'
                              ? 'bg-emerald-50 text-emerald-700'
                              : pur.payment_status === 'partial'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {pur.payment_status === 'paid'
                            ? '✓ مدفوع'
                            : pur.payment_status === 'partial'
                            ? '⏳ جزئي'
                            : '📌 آجل'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="tbl-actions">
                          <button
                            type="button"
                            onClick={() => setPreviewPurchase(pur)}
                            className="btn btn-soft btn-sm"
                          >
                            عرض
                          </button>
                          {pur.remaining_amount > 0.01 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayingPurchase(pur);
                                setInstallmentAmt(String(pur.remaining_amount));
                                setInstallmentNote('');
                              }}
                              className="btn btn-accent btn-sm"
                            >
                              💵 سداد
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              openConfirm({
                                title: 'حذف فاتورة المشتريات',
                                message: `هل تريد حذف الفاتورة ${pur.reference_number}؟`,
                                danger: true,
                                onConfirm: async () => {
                                  await deletePurchase(pur.id, activeTenant.id);
                                  showToast('🗑️ تم حذف الفاتورة', 'amber');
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
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar page={page} totalItems={filteredPurchases.length} onPageChange={setPage} />
        </div>
      )}

      {/* TAB 2: Suppliers Directory */}
      {tab === 'suppliers' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                  <th className="py-3 px-4">اسم المورد</th>
                  <th className="py-3 px-3">الجوال / الضريبي</th>
                  <th className="py-3 px-3 text-center">الفواتير</th>
                  <th className="py-3 px-3">إجمالي المشتريات</th>
                  <th className="py-3 px-3">المدفوع</th>
                  <th className="py-3 px-3">المتبقي له</th>
                  <th className="py-3 px-4 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                {suppliers.map((s) => {
                  const sOrders = purchases.filter((p) => p.supplier_id === s.id);
                  const tot = roundMoney(sOrders.reduce((acc, o) => acc + o.total, 0), dec);
                  const paid = roundMoney(sOrders.reduce((acc, o) => acc + o.paid_amount, 0), dec);
                  const rem = roundMoney(sOrders.reduce((acc, o) => acc + o.remaining_amount, 0), dec);
                  return (
                    <tr key={s.id} className="hover:bg-stoneBg/60">
                      <td className="py-3 px-4 font-extrabold text-gray-900">{s.name}</td>
                      <td className="py-3 px-3 text-xs font-mono text-gray-500">
                        {s.phone || '-'} {s.vat_number ? `• ${s.vat_number}` : ''}
                      </td>
                      <td className="py-3 px-3 text-center font-bold">{sOrders.length}</td>
                      <td className="py-3 px-3 font-extrabold text-gray-900">{fmt(tot)}</td>
                      <td className="py-3 px-3 font-bold text-emerald-700">{fmt(paid)}</td>
                      <td className="py-3 px-3 font-extrabold text-amber-700">{fmt(rem)}</td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="tbl-actions">
                          <button
                            type="button"
                            onClick={() => openSupModal(s)}
                            className="btn btn-secondary btn-sm"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openConfirm({
                                title: 'حذف مورد',
                                message: `هل تريد حذف «${s.name}»؟`,
                                danger: true,
                                onConfirm: async () => {
                                  await deleteSupplier(s.id, activeTenant.id);
                                  showToast('🗑️ تم حذف المورد', 'amber');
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
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* New Purchase Invoice Modal */}
      <Modal
        open={purchaseModalOpen}
        onClose={() => setPurchaseModalOpen(false)}
        title="🛒 تسجيل فاتورة مشتريات / توريد"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSavePurchase} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="font-bold text-gray-700 block mb-1">المورد:</label>
              <select
                value={pSupplierId}
                onChange={(e) => setPSupplierId(e.target.value)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              >
                <option value="">مورد مباشر</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">التاريخ:</label>
              <input
                type="date"
                required
                value={pDate}
                onChange={(e) => setPDate(e.target.value)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">التصنيف:</label>
              <select
                value={pCategory}
                onChange={(e) => setPCategory(e.target.value)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              >
                {PURCHASE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">نظام الضريبة:</label>
              <select
                value={pVatMode}
                onChange={(e) => setPVatMode(e.target.value as VatMode)}
                className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              >
                <option value="exclusive">تُضاف ({pVatRate}%)</option>
                <option value="inclusive">مشمولة في السعر</option>
                <option value="none">بدون ضريبة</option>
              </select>
            </div>
          </div>

          <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-gray-800">بنود الفاتورة وربط المخزون:</span>
              <button
                type="button"
                onClick={() =>
                  setPItems((prev) => [
                    ...prev,
                    {
                      name: '',
                      unit: 'كجم',
                      qty: 1,
                      unit_cost: 0,
                      line_total: 0,
                      linked_material_id: null,
                      linked_product_id: null,
                      update_product_cost: false,
                    },
                  ])
                }
                className="btn btn-soft btn-sm"
              >
                + بند جديد
              </button>
            </div>

            {pItems.map((it, idx) => (
              <div key={idx} className="bg-white rounded-xl p-2 border border-gray-200 space-y-1.5">
                <div className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    type="text"
                    required
                    value={it.name}
                    onChange={(e) =>
                      setPItems((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                      )
                    }
                    placeholder="اسم الصنف المورّد"
                    className="col-span-5 h-8 px-2 bg-stoneBg border border-gray-200 rounded-lg font-bold"
                  />
                  <input
                    type="number"
                    required
                    min="0.001"
                    step="0.001"
                    dir="ltr"
                    value={it.qty}
                    onChange={(e) =>
                      setPItems((prev) =>
                        prev.map((x, i) => {
                          if (i !== idx) return x;
                          const q = Number(e.target.value) || 0;
                          return { ...x, qty: q, line_total: roundMoney(q * x.unit_cost, dec) };
                        })
                      )
                    }
                    placeholder="الكمية"
                    className="col-span-2 h-8 px-1.5 bg-stoneBg border border-gray-200 rounded-lg text-center font-bold"
                  />
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={it.unit_cost}
                    onChange={(e) =>
                      setPItems((prev) =>
                        prev.map((x, i) => {
                          if (i !== idx) return x;
                          const c = Number(e.target.value) || 0;
                          return { ...x, unit_cost: c, line_total: roundMoney(x.qty * c, dec) };
                        })
                      )
                    }
                    placeholder="سعر الوحدة"
                    className="col-span-4 h-8 px-1.5 bg-stoneBg border border-gray-200 rounded-lg text-center font-extrabold text-forest"
                  />
                  <button
                    type="button"
                    onClick={() => setPItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 btn btn-danger btn-icon-sm !w-full !h-8"
                  >
                    ✕
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={it.linked_material_id || ''}
                    onChange={(e) => {
                      const matId = e.target.value || null;
                      const mat = rawMaterials.find((m) => m.id === matId);
                      setPItems((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                linked_material_id: matId,
                                name: mat ? mat.name : x.name,
                                unit: mat ? mat.unit : x.unit,
                              }
                            : x
                        )
                      );
                    }}
                    className="h-8 px-2 bg-stoneBg border border-gray-200 rounded-lg text-[11px] font-bold"
                  >
                    <option value="">-- لا تربط بمادة خام --</option>
                    {rawMaterials.map((m) => (
                      <option key={m.id} value={m.id}>
                        📦 زيادة مخزون: {m.name} ({m.unit})
                      </option>
                    ))}
                  </select>

                  <select
                    value={it.linked_product_id || ''}
                    onChange={(e) => {
                      const pid = e.target.value || null;
                      setPItems((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? { ...x, linked_product_id: pid, update_product_cost: Boolean(pid) }
                            : x
                        )
                      );
                    }}
                    className="h-8 px-2 bg-stoneBg border border-gray-200 rounded-lg text-[11px] font-bold"
                  >
                    <option value="">-- تحديث تكلفة صنف بيع (اختياري) --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        🍔 {p.name_ar}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="font-bold text-gray-700 block mb-1">
                المدفوع الآن (اتركه فارغاً = كامل):
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                dir="ltr"
                value={pPaidAmt}
                onChange={(e) => setPPaidAmt(e.target.value)}
                placeholder={String(draftTax.grandTotal)}
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-extrabold text-forest"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">وسيلة الدفع:</label>
              <select
                value={pPayMethod}
                onChange={(e) => setPPayMethod(e.target.value as 'cash' | 'transfer' | 'card')}
                className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              >
                <option value="transfer">🏦 تحويل بنكي</option>
                <option value="cash">💵 نقدي من الخزنة</option>
                <option value="card">💳 بطاقة</option>
              </select>
            </div>
            <div className="bg-forest-soft rounded-xl px-3 py-1.5 border border-forest/20 flex flex-col justify-center">
              <span className="text-[10px] text-forest font-bold">
                الضريبة: {fmt(draftTax.vatAmount)}
              </span>
              <strong className="text-sm font-extrabold text-forest">
                الإجمالي: {fmt(draftTax.grandTotal)}
              </strong>
            </div>
          </div>

          <input
            type="text"
            value={pNotes}
            onChange={(e) => setPNotes(e.target.value)}
            placeholder="ملاحظات إضافية على الفاتورة..."
            className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
          />

          <div className="flex items-center gap-2 pt-1">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              ✅ اعتماد فاتورة المشتريات وتحديث المخزون
            </button>
            <button
              type="button"
              onClick={() => setPurchaseModalOpen(false)}
              className="btn btn-ghost btn-md"
            >
              إلغاء
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Modal */}
      <Modal
        open={supModalOpen}
        onClose={() => setSupModalOpen(false)}
        title={editingSup ? 'تعديل بيانات المورد' : '+ إضافة مورد جديد'}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={handleSaveSup} className="space-y-3 text-xs">
          <div>
            <label className="font-bold text-gray-700 block mb-1">اسم المورد *</label>
            <input
              type="text"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            />
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">رقم الجوال</label>
            <input
              type="tel"
              dir="ltr"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-mono font-bold"
            />
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">الرقم الضريبي</label>
            <input
              type="text"
              dir="ltr"
              value={supVat}
              onChange={(e) => setSupVat(e.target.value)}
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-mono font-bold"
            />
          </div>
          <input
            type="text"
            value={supNotes}
            onChange={(e) => setSupNotes(e.target.value)}
            placeholder="ملاحظات التوريد..."
            className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl"
          />
          <div className="flex items-center gap-2 pt-2">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              💾 حفظ المورد
            </button>
            <button type="button" onClick={() => setSupModalOpen(false)} className="btn btn-ghost btn-md">
              إلغاء
            </button>
          </div>
        </form>
      </Modal>

      {/* Installment Payment Modal */}
      <Modal
        open={Boolean(payingPurchase)}
        onClose={() => setPayingPurchase(null)}
        title={`💵 سداد دفعة — ${payingPurchase?.reference_number || ''}`}
        maxWidthClass="max-w-sm"
      >
        {payingPurchase && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await addPurchasePayment({
                purchaseId: payingPurchase.id,
                amount: Number(installmentAmt) || 0,
                method: installmentMethod,
                date: todayIso,
                note: installmentNote,
                decimals: dec,
              });
              setPayingPurchase(null);
              showToast('✅ تم تسجيل سداد الدفعة وتحديث الرصيد', 'forest');
            }}
            className="space-y-3 text-xs"
          >
            <p className="font-bold text-gray-700">
              المورد: <strong>{payingPurchase.supplier_name}</strong> • المتبقي:{' '}
              <strong className="text-amber-700">{fmt(payingPurchase.remaining_amount)}</strong>
            </p>
            <input
              type="number"
              required
              min="0.1"
              max={payingPurchase.remaining_amount}
              step="0.01"
              dir="ltr"
              value={installmentAmt}
              onChange={(e) => setInstallmentAmt(e.target.value)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-base font-extrabold text-forest"
            />
            <select
              value={installmentMethod}
              onChange={(e) => setInstallmentMethod(e.target.value as 'cash' | 'transfer' | 'card')}
              className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            >
              <option value="transfer">تحويل بنكي</option>
              <option value="cash">نقدي</option>
              <option value="card">بطاقة</option>
            </select>
            <input
              type="text"
              value={installmentNote}
              onChange={(e) => setInstallmentNote(e.target.value)}
              placeholder="ملاحظة الدفع..."
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl"
            />
            <div className="flex items-center gap-2">
              <button type="submit" className="btn btn-primary btn-md flex-1">
                ✓ تأكيد السداد
              </button>
              <button
                type="button"
                onClick={() => setPayingPurchase(null)}
                className="btn btn-ghost btn-md"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Purchase Detail A4 Modal */}
      <Modal
        open={Boolean(previewPurchase)}
        onClose={() => setPreviewPurchase(null)}
        title={`📄 تفاصيل فاتورة المشتريات ${previewPurchase?.reference_number || ''}`}
        maxWidthClass="max-w-md"
      >
        {previewPurchase && (
          <div className="space-y-3 text-xs">
            <div id="printable-purchase-a4" className="bg-white p-3 rounded-2xl border border-gray-200 space-y-2.5">
              <div className="border-b border-gray-200 pb-2 flex justify-between">
                <div>
                  <h3 className="font-extrabold text-sm">{activeTenant.name_ar}</h3>
                  <p className="text-gray-500">المورد: {previewPurchase.supplier_name}</p>
                </div>
                <div className="text-left font-mono">
                  <strong>{previewPurchase.reference_number}</strong>
                  <p className="text-gray-500">{previewPurchase.purchase_date}</p>
                </div>
              </div>
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500">
                    <th className="py-1">البند</th>
                    <th className="py-1 text-center">الكمية</th>
                    <th className="py-1 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {previewPurchase.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 font-bold">{it.name}</td>
                      <td className="py-1.5 text-center">{it.qty} {it.unit}</td>
                      <td className="py-1.5 text-left font-bold">{fmt(it.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="border-t border-gray-200 pt-2 space-y-1">
                <div className="flex justify-between"><span>الصافي:</span><strong>{fmt(previewPurchase.subtotal)}</strong></div>
                <div className="flex justify-between"><span>الضريبة:</span><strong>{fmt(previewPurchase.vat_amount)}</strong></div>
                <div className="flex justify-between font-extrabold text-forest text-sm"><span>الإجمالي:</span><strong>{fmt(previewPurchase.total)}</strong></div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => triggerElementPrint('printable-purchase-a4', 'print-a4')}
                className="btn btn-primary btn-md"
              >
                🖨️ طباعة A4
              </button>
              <button
                type="button"
                onClick={() => setPreviewPurchase(null)}
                className="btn btn-ghost btn-md"
              >
                إغلاق
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default PurchasesPage;
