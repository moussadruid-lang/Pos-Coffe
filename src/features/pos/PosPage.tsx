import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DisplayLangMode } from '../../contracts/constants';
import type { Order, OrderItem, Product } from '../../contracts/types';
import { db, writeWithOutbox } from '../../db/dexie';
import { smartTranslateFoodPhraseEn, uiLabel } from '../../services/bilingual';
import { hasStaffPermission, hasSubscriptionFeature } from '../../services/entitlements';
import { getCustomerLoyaltyTier } from '../../services/formatters';
import {
  calculateMaxProduciblePortions,
  computeCashChange,
  computeCouponDiscountAmount,
  computeOrderTotals,
  computeShiftMetrics,
  formatMoney,
  getCurrencyInfo,
  roundMoney,
} from '../../services/mathEngine';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { selectActiveOpenShift, useOpsStore } from '../../stores/opsStore';
import { subscribeTenantOpsRealtime } from '../../services/realtime';
import { playPagerChime } from '../../services/sound';
import { usePosStore } from '../../stores/posStore';
import { useUiStore } from '../../stores/uiStore';
import { SupervisorPinModal } from '../auth/SupervisorPinModal';
import { CashMovementModal } from '../shifts-returns-staff/CashMovementModal';
import { CloseShiftModal } from '../shifts-returns-staff/CloseShiftModal';
import { OpenShiftModal } from '../shifts-returns-staff/OpenShiftModal';
import { HeldOrdersModal } from './HeldOrdersModal';
import { ProductCustomizationModal } from './ProductCustomizationModal';
import { QuickAvailabilityModal } from './QuickAvailabilityModal';
import { QuickItemModal } from './QuickItemModal';
import { ReceiptModal } from './ReceiptModal';
import { ShortcutsModal } from './ShortcutsModal';
import { TablePickerModal } from './TablePickerModal';

export function PosPage() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const activeStaff = useAuthStore((s) => s.activeStaff);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const isSuperAdmin = useAuthStore((s) => s.isSuperAdmin);
  const setPosLocked = useAuthStore((s) => s.setPosLocked);
  const openFeatureLockedModal = useAuthStore((s) => s.openFeatureLockedModal);
  const recordAuditEvent = useAuthStore((s) => s.recordAuditEvent);

  const categories = useCatalogStore((s) => s.categories);
  const products = useCatalogStore((s) => s.products);
  const rawMaterials = useCatalogStore((s) => s.rawMaterials);
  const productRecipes = useCatalogStore((s) => s.productRecipes);
  const loadCatalog = useCatalogStore((s) => s.loadCatalog);
  const toggleProductAvailability = useCatalogStore((s) => s.toggleProductAvailability);
  const validateCouponCode = useCatalogStore((s) => s.validateCouponCode);
  const findCustomerByPhone = useCatalogStore((s) => s.findCustomerByPhone);

  const shifts = useOpsStore((s) => s.shifts);
  const orders = useOpsStore((s) => s.orders);
  const creditNotes = useOpsStore((s) => s.creditNotes);
  const qrPendingOrders = useOpsStore((s) => s.qrPendingOrders);
  const kdsTickets = useOpsStore((s) => s.kdsTickets);
  const waiterCalls = useOpsStore((s) => s.waiterCalls);
  const heldOrders = useOpsStore((s) => s.heldOrders);
  const loadOps = useOpsStore((s) => s.loadOps);
  const openShift = useOpsStore((s) => s.openShift);
  const addCashMovement = useOpsStore((s) => s.addCashMovement);
  const closeShift = useOpsStore((s) => s.closeShift);
  const holdOrder = useOpsStore((s) => s.holdOrder);
  const removeHeldOrder = useOpsStore((s) => s.removeHeldOrder);
  const rejectQrPendingOrder = useOpsStore((s) => s.rejectQrPendingOrder);
  const ringPagerForOrder = useOpsStore((s) => s.ringPagerForOrder);
  const resolveWaiterCall = useOpsStore((s) => s.resolveWaiterCall);

  const cart = usePosStore((s) => s.cart);
  const orderType = usePosStore((s) => s.orderType);
  const tableNumber = usePosStore((s) => s.tableNumber);
  const customerName = usePosStore((s) => s.customerName);
  const customerPhone = usePosStore((s) => s.customerPhone);
  const notes = usePosStore((s) => s.notes);
  const paymentMethod = usePosStore((s) => s.paymentMethod);
  const cashPaid = usePosStore((s) => s.cashPaid);
  const cardPaid = usePosStore((s) => s.cardPaid);
  const cashReceived = usePosStore((s) => s.cashReceived);
  const discountMode = usePosStore((s) => s.discountMode);
  const discountInput = usePosStore((s) => s.discountInput);
  const appliedCoupon = usePosStore((s) => s.appliedCoupon);
  const pendingLoyaltyPoints = usePosStore((s) => s.pendingLoyaltyPoints);
  const isSubmittingSale = usePosStore((s) => s.isSubmittingSale);
  const lastReceiptOrder = usePosStore((s) => s.lastReceiptOrder);

  const addProductToCart = usePosStore((s) => s.addProductToCart);
  const updateItemQty = usePosStore((s) => s.updateItemQty);
  const setItemExactQty = usePosStore((s) => s.setItemExactQty);
  const removeItem = usePosStore((s) => s.removeItem);
  const applyCustomizedItemEdit = usePosStore((s) => s.applyCustomizedItemEdit);
  const clearCart = usePosStore((s) => s.clearCart);
  const loadHeldOrder = usePosStore((s) => s.loadHeldOrder);
  const loadQrPendingOrder = usePosStore((s) => s.loadQrPendingOrder);
  const setOrderType = usePosStore((s) => s.setOrderType);
  const setTableNumber = usePosStore((s) => s.setTableNumber);
  const setCustomerName = usePosStore((s) => s.setCustomerName);
  const setCustomerPhone = usePosStore((s) => s.setCustomerPhone);
  const setNotes = usePosStore((s) => s.setNotes);
  const setPaymentMethod = usePosStore((s) => s.setPaymentMethod);
  const setSplitCash = usePosStore((s) => s.setSplitCash);
  const setSplitCard = usePosStore((s) => s.setSplitCard);
  const setCashReceived = usePosStore((s) => s.setCashReceived);
  const setDiscountMode = usePosStore((s) => s.setDiscountMode);
  const setDiscountInput = usePosStore((s) => s.setDiscountInput);
  const applyCoupon = usePosStore((s) => s.applyCoupon);
  const clearCoupon = usePosStore((s) => s.clearCoupon);
  const setPendingLoyaltyPoints = usePosStore((s) => s.setPendingLoyaltyPoints);
  const completeSale = usePosStore((s) => s.completeSale);

  const showToast = useUiStore((s) => s.showToast);

  const [selectedCatId, setSelectedCatId] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [langMode, setLangMode] = useState<DisplayLangMode>('both');

  // UI toggles inside Checkout Panel
  const [shiftPopoverOpen, setShiftPopoverOpen] = useState(false);
  const [extraDetailsOpen, setExtraDetailsOpen] = useState(false);
  const [discountBarOpen, setDiscountBarOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [discountAuthorizedByPin, setDiscountAuthorizedByPin] = useState(false);
  const [pendingDiscountPinAction, setPendingDiscountPinAction] = useState<(() => void) | null>(null);

  // Modals state
  const [custModalProduct, setCustModalProduct] = useState<Product | null>(null);
  const [custModalCartItem, setCustModalCartItem] = useState<OrderItem | null>(null);
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [quickItemOpen, setQuickItemOpen] = useState(false);
  const [quickAvailOpen, setQuickAvailOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [openShiftOpen, setOpenShiftOpen] = useState(false);
  const [cashMoveOpen, setCashMoveOpen] = useState(false);
  const [closeShiftOpen, setCloseShiftOpen] = useState(false);
  const [receiptModalOrder, setReceiptModalOrder] = useState<Order | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const shiftPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeTenant) {
      setLangMode(activeTenant.pos_lang_mode || 'both');
      void loadCatalog(activeTenant.id, activeBranch?.id ?? null);
      void loadOps(activeTenant.id, activeBranch?.id ?? null);
    }
  }, [activeTenant?.id, activeBranch?.id, loadCatalog, loadOps]);

  useEffect(() => {
    if (!activeTenant) return;
    return subscribeTenantOpsRealtime({
      tenantId: activeTenant.id,
      onSyncEvent: (tbl) => {
        if (tbl === 'qr_pending_orders' || tbl === 'waiter_calls' || tbl === 'kds_tickets') {
          void loadOps(activeTenant.id, activeBranch?.id ?? null);
          if (tbl === 'qr_pending_orders' || tbl === 'waiter_calls') {
            playPagerChime(activeTenant.sound_enabled ?? true);
          }
        }
      },
    });
  }, [activeTenant?.id, activeBranch?.id, activeTenant?.sound_enabled, loadOps]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim().toLowerCase()), 150);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (shiftPopoverRef.current && !shiftPopoverRef.current.contains(e.target as Node)) {
        setShiftPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const activeOpenShift = useMemo(
    () => selectActiveOpenShift(shifts, activeBranch?.id ?? null),
    [shifts, activeBranch?.id]
  );

  const activeCategories = useMemo(
    () => categories.filter((c) => c.active),
    [categories]
  );

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (selectedCatId !== 'ALL' && p.category_id !== selectedCatId) return false;
      if (!debouncedQuery) return true;
      const haystack = `${p.name_ar} ${p.name_en} ${p.barcode}`.toLowerCase();
      return haystack.includes(debouncedQuery);
    });
  }, [products, selectedCatId, debouncedQuery]);

  const currencyInfo = getCurrencyInfo(activeTenant?.currency_code || 'SAR');
  const dec = currencyInfo.decimals;
  const currencySymbol = activeTenant?.currency_symbol || currencyInfo.symbol;

  const rawSubtotal = useMemo(
    () => cart.reduce((s, i) => s + roundMoney(i.unit_price * i.qty, dec), 0),
    [cart, dec]
  );

  const couponDiscount = useMemo(
    () => computeCouponDiscountAmount(appliedCoupon, rawSubtotal, dec),
    [appliedCoupon, rawSubtotal, dec]
  );

  const loyaltyDiscount = useMemo(
    () => roundMoney(pendingLoyaltyPoints * 0.5, dec),
    [pendingLoyaltyPoints, dec]
  );

  const totals = useMemo(() => {
    return computeOrderTotals({
      items: cart,
      discountMode,
      discountValue: discountInput,
      couponDiscount,
      loyaltyDiscount,
      vatMode: activeTenant?.vat_mode || 'exclusive',
      vatRate: activeTenant?.vat_rate ?? 15,
      decimals: dec,
    });
  }, [cart, discountMode, discountInput, couponDiscount, loyaltyDiscount, activeTenant?.vat_mode, activeTenant?.vat_rate, dec]);

  const openMetrics = useMemo(() => {
    if (!activeOpenShift) return null;
    return computeShiftMetrics(activeOpenShift, orders, creditNotes, dec);
  }, [activeOpenShift, orders, creditNotes, dec]);

  const matchedCustomer = useMemo(
    () => findCustomerByPhone(customerPhone),
    [customerPhone, findCustomerByPhone]
  );

  const hasCouponsFeature = hasSubscriptionFeature(activeTenant, planMatrix, 'couponsLoyalty');
  const canDiscount = isSuperAdmin || hasStaffPermission(activeStaff, 'canDiscount') || discountAuthorizedByPin;
  const canManageShift = isSuperAdmin || hasStaffPermission(activeStaff, 'canManageShift');

  const handleCheckout = async () => {
    if (!activeTenant || !activeBranch || !activeStaff) return;

    if (totals.manualDiscount > 0 && !canDiscount) {
      setPendingDiscountPinAction(() => () => void handleCheckout());
      return;
    }

    const res = await completeSale({
      tenant: activeTenant,
      branch: activeBranch,
      staff: activeStaff,
      allowTenantSync: isSuperAdmin || activeStaff.role === 'owner',
      onTenantZatcaUpdated: (updatedTenant) => {
        useAuthStore.setState((prev) => ({
          activeTenant:
            prev.activeTenant?.id === updatedTenant.id ? updatedTenant : prev.activeTenant,
        }));
      },
    });

    if (!res.ok || !res.order) {
      showToast(res.error || 'تعذر إتمام عملية البيع', 'rose');
      return;
    }

    setDiscountAuthorizedByPin(false);
    setCouponInput('');
    setReceiptModalOrder(res.order);
    showToast(
      `✅ تم إصدار الفاتورة #${res.order.invoice_number} • بيجر ${res.order.pager_number}`,
      'forest'
    );
  };

  const handleHoldCurrent = async () => {
    if (!activeTenant || !activeBranch) return;
    if (cart.length === 0) {
      showToast('⚠️ السلة فارغة — أضف أصنافاً قبل التعليق', 'amber');
      return;
    }
    await holdOrder({
      tenantId: activeTenant.id,
      branchId: activeBranch.id,
      orderType,
      tableNumber,
      customerName,
      customerPhone,
      notes,
      items: cart.map((i) => ({ ...i })),
    });
    clearCart();
    showToast('⏸️ تم تعليق الطلب بنجاح — اضغط معلق للاسترجاع', 'amber');
  };

  // Global Keyboard Shortcuts on POS screen (F2, /, F4, F8, F9, Ctrl+Enter, ?)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (e.key === 'F2' || (e.key === '/' && !inInput)) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        const latest = lastReceiptOrder || orders[0] || null;
        if (latest) setReceiptModalOrder(latest);
      } else if (e.key === 'F8') {
        e.preventDefault();
        void handleHoldCurrent();
      } else if (e.key === 'F9' || (e.ctrlKey && e.key === 'Enter')) {
        e.preventDefault();
        void handleCheckout();
      } else if (e.key === '?' && !inInput) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!activeTenant || !activeBranch || !activeStaff) return null;

  const fmt = (v: number) =>
    formatMoney(v, activeTenant.currency_code, activeTenant.currency_symbol);

  const handleLanguageChange = async (mode: DisplayLangMode) => {
    setLangMode(mode);
    const updated = { ...activeTenant, pos_lang_mode: mode, updated_at: new Date().toISOString() };
    useAuthStore.setState({ activeTenant: updated });
    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
  };

  const handleApplyCoupon = () => {
    if (!hasCouponsFeature) {
      openFeatureLockedModal('couponsLoyalty');
      return;
    }
    if (rawSubtotal <= 0) {
      showToast('⚠️ أضف أصنافاً للسلة أولاً قبل تطبيق الكوبون', 'amber');
      return;
    }
    const res = validateCouponCode(couponInput, rawSubtotal, hasCouponsFeature);
    if (!res.ok) {
      showToast(`⚠️ ${res.error}`, 'rose');
      return;
    }
    applyCoupon(res.coupon);
    showToast(`🎟️ تم تطبيق كود الخصم ${res.coupon.code}`, 'forest');
  };

  const cashChange =
    paymentMethod === 'cash' ? computeCashChange(totals.grandTotal, cashReceived, dec) : 0;

  return (
    <div className="space-y-3.5">
      {/* Compact 1-line Shift Utility Bar */}
      {!activeOpenShift ? (
        <div className="rounded-xl px-3.5 py-2 border border-rose-200 bg-rose-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-rose-900 font-extrabold">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            <span>
              {langMode === 'en'
                ? 'Shift Closed — Open a shift to start selling'
                : 'الوردية مغلقة — افتح وردية لبدء البيع'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpenShiftOpen(true)}
            className="btn btn-primary btn-sm"
          >
            <span>🟢</span>
            <span>{langMode === 'en' ? 'Open Shift' : 'فتح وردية'}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl px-3 py-2 border border-gray-200">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Clickable Shift Popover Trigger */}
            <div ref={shiftPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setShiftPopoverOpen((v) => !v)}
                className="btn btn-sm bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200"
                title="تفاصيل الوردية والرصيد المتوقع بالدرج"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span className="font-mono">{activeOpenShift.shift_number}</span>
                <span className="text-[10px]">▾</span>
              </button>

              {shiftPopoverOpen && openMetrics && (
                <div className="absolute right-0 mt-1.5 w-64 bg-white rounded-2xl shadow-xl border border-gray-200 p-3 z-40 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                    <span className="font-extrabold text-gray-900">
                      🟢 {activeOpenShift.shift_number}
                    </span>
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                      مفتوحة
                    </span>
                  </div>
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-gray-500">فُتحت بواسطة:</span>
                      <strong className="text-gray-800 truncate max-w-[130px]">
                        {activeOpenShift.opened_by_name}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">فواتير الوردية:</span>
                      <strong className="text-gray-800">{openMetrics.orders_count}</strong>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-gray-100">
                      <span className="text-gray-500">المتوقع بالدرج:</span>
                      <strong className="text-forest">{fmt(openMetrics.expected_cash)}</strong>
                    </div>
                  </div>
                  <div className="pt-1 border-t border-gray-100">
                    <Link
                      to="/shifts"
                      onClick={() => setShiftPopoverOpen(false)}
                      className="btn btn-ghost btn-sm w-full"
                    >
                      📋 تفاصيل الورديات
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                const latest = lastReceiptOrder || orders[0] || null;
                if (!latest) {
                  showToast('لا توجد فواتير مطبوعة بعد', 'amber');
                  return;
                }
                setReceiptModalOrder(latest);
              }}
              className="btn btn-secondary btn-sm"
            >
              <span>🖨️</span>
              <span>{langMode === 'en' ? 'Last Receipt' : 'آخر فاتورة'}</span>
            </button>

            <button
              type="button"
              onClick={() => setQuickAvailOpen(true)}
              className="btn btn-secondary btn-sm"
            >
              <span>🚫</span>
              <span>{langMode === 'en' ? "86'd" : 'التوفر'}</span>
            </button>

            {canManageShift && (
              <>
                <button
                  type="button"
                  onClick={() => setCashMoveOpen(true)}
                  className="btn btn-secondary btn-sm"
                >
                  <span>💵</span>
                  <span>{langMode === 'en' ? 'Cash' : 'صندوق'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCloseShiftOpen(true)}
                  className="btn btn-danger btn-sm"
                >
                  <span>🔒</span>
                  <span>{langMode === 'en' ? 'Close Z' : 'إغلاق Z'}</span>
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setHeldModalOpen(true)}
              className={`btn btn-sm ${heldOrders.length > 0 ? 'btn-accent' : 'btn-ghost'}`}
              title="الطلبات المعلقة (F8 لتعليق الحالي)"
            >
              <span>⏸️</span>
              <span>معلق ({heldOrders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setPosLocked(true)}
              title="قفل شاشة الكاشير برمز PIN (F10)"
              className="btn btn-ghost btn-icon-sm"
            >
              🔐
            </button>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              title="دليل اختصارات لوحة المفاتيح (?)"
              className="hidden sm:inline-flex btn btn-ghost btn-icon-sm"
            >
              ⌨️
            </button>
          </div>
        </div>
      )}

      {/* Conditional Pending QR Orders Notification Bar (Hidden when 0) */}
      {qrPendingOrders.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-extrabold text-amber-950">
            <span>📱 طلبات منيو الزبون QR الواردة ({qrPendingOrders.length})</span>
            <span className="text-[11px] text-amber-800">اعتمد مباشرة شبكة/نقدي أو حمّل للسلة</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {qrPendingOrders.map((qr) => (
              <div
                key={qr.id}
                className="bg-white rounded-xl px-3 py-2 border border-amber-200 flex items-center gap-1.5 text-xs flex-wrap"
              >
                <span className="font-extrabold text-gray-900 ml-1">
                  🍽️ طاولة {qr.table_number || '1'} ({fmt(qr.total)})
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    loadQrPendingOrder(qr);
                    setPaymentMethod('card');
                    const res = await completeSale({
                      tenant: activeTenant,
                      branch: activeBranch,
                      staff: activeStaff,
                      allowTenantSync: isSuperAdmin || activeStaff.role === 'owner',
                    });
                    if (res.ok && res.order) {
                      setReceiptModalOrder(res.order);
                      showToast(`✅ تم اعتماد طلب QR #${res.order.invoice_number} (شبكة)`, 'forest');
                    } else {
                      showToast(res.error || 'افتح وردية أولاً للاعتماد', 'amber');
                    }
                  }}
                  className="btn btn-primary btn-sm"
                >
                  💳 شبكة
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    loadQrPendingOrder(qr);
                    setPaymentMethod('cash');
                    const res = await completeSale({
                      tenant: activeTenant,
                      branch: activeBranch,
                      staff: activeStaff,
                      allowTenantSync: isSuperAdmin || activeStaff.role === 'owner',
                    });
                    if (res.ok && res.order) {
                      setReceiptModalOrder(res.order);
                      showToast(`✅ تم اعتماد طلب QR #${res.order.invoice_number} (نقدي)`, 'forest');
                    } else {
                      showToast(res.error || 'افتح وردية أولاً للاعتماد', 'amber');
                    }
                  }}
                  className="btn btn-soft btn-sm"
                >
                  💵 نقدي
                </button>
                <button
                  type="button"
                  onClick={() => {
                    loadQrPendingOrder(qr);
                    showToast(`📱 تم تحميل طلب طاولة ${qr.table_number} للسلة`, 'forest');
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  🛒 للسلة
                </button>
                <button
                  type="button"
                  onClick={() => void rejectQrPendingOrder(qr.id)}
                  className="btn btn-danger btn-icon-sm"
                  title="رفض الطلب"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Conditional Waiter Calls Strip (Hidden when 0) */}
      {waiterCalls.length > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-blue-900">
            🔔 نداءات الطاولات المفتوحة ({waiterCalls.length}):
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {waiterCalls.map((wc) => (
              <div
                key={wc.id}
                className="bg-white border border-blue-200 rounded-xl px-2.5 py-1 flex items-center gap-2 text-xs"
              >
                <span className="font-extrabold text-blue-900">
                  🍽️ طاولة {wc.table_number} —{' '}
                  {wc.call_type === 'bill'
                    ? 'طلب الفاتورة'
                    : wc.call_type === 'supplies'
                    ? 'ماء / مناديل'
                    : 'نداء المضيف'}
                </span>
                <button
                  type="button"
                  onClick={() => void resolveWaiterCall(wc.id)}
                  className="btn btn-soft btn-sm !h-7"
                >
                  ✓ تم
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Grid: Products (7 cols) & Checkout Cart (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT/START: Search + Categories + Products Grid */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-3">
          {/* Search & Language Switcher Row */}
          <div className="bg-white rounded-2xl p-3 border border-gray-200 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <span className="absolute inset-y-0 right-3 flex items-center text-gray-400 text-xs pointer-events-none">
                🔍
              </span>
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchInput.trim()) {
                    e.preventDefault();
                    const qClean = searchInput.trim().toLowerCase();
                    const barcodeMatch = products.find(
                      (p) => p.available && p.barcode && p.barcode.toLowerCase() === qClean
                    );
                    const exactOne =
                      barcodeMatch ||
                      (filteredProducts.length === 1 && filteredProducts[0].available
                        ? filteredProducts[0]
                        : null);
                    if (exactOne) {
                      addProductToCart(exactOne);
                      setSearchInput('');
                      setDebouncedQuery('');
                    }
                  }
                }}
                placeholder="ابحث بالاسم أو امسح الباركود (F2)..."
                className="w-full h-9 pr-9 pl-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-forest focus:bg-white"
              />
            </div>

            <button
              type="button"
              onClick={() => setQuickItemOpen(true)}
              className="btn btn-soft btn-sm"
            >
              <span>⚡</span>
              <span>صنف سريع</span>
            </button>

            <div className="segmented-group">
              {(
                [
                  ['ar', 'عربي'],
                  ['en', 'EN'],
                  ['both', 'مزدوج'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => void handleLanguageChange(m)}
                  className={`segmented-item !h-7 !px-2 !text-[11px] ${
                    langMode === m ? 'is-active' : ''
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Categories Filter Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedCatId('ALL')}
              className={`btn btn-sm shrink-0 ${
                selectedCatId === 'ALL' ? 'btn-primary' : 'btn-secondary'
              }`}
            >
              <span>📋</span>
              <span>{langMode === 'en' ? 'All Items' : 'الكل'}</span>
            </button>
            {activeCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCatId(cat.id)}
                className={`btn btn-sm shrink-0 ${
                  selectedCatId === cat.id ? 'btn-primary' : 'btn-secondary'
                }`}
              >
                <span>{cat.emoji || '🍽️'}</span>
                <span>{uiLabel(cat.name_ar, cat.name_en, langMode)}</span>
              </button>
            ))}
          </div>

          {/* High-Performance Matte Products Grid (Zero backdrop-blur or infinite CSS animations) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {filteredProducts.length === 0 ? (
              <div className="col-span-full bg-white rounded-2xl border border-gray-200 p-10 text-center text-xs font-bold text-gray-400">
                لا توجد أصناف مطابقة للبحث
              </div>
            ) : (
              filteredProducts.map((prod) => {
                const recipe = productRecipes.filter((r) => r.product_id === prod.id);
                const portions = calculateMaxProduciblePortions(recipe, rawMaterials);
                const isLowBom = portions !== null && portions <= 5;
                const displayName = uiLabel(prod.name_ar, prod.name_en, langMode);

                return (
                  <div
                    key={prod.id}
                    className={`bg-white rounded-2xl border p-2.5 flex flex-col justify-between gap-2 transition-colors ${
                      !prod.available
                        ? 'border-rose-200 opacity-60 bg-rose-50/30'
                        : 'border-gray-200 hover:border-forest'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!prod.available}
                      onClick={() => addProductToCart(prod)}
                      className="text-right space-y-1.5 flex-1 disabled:cursor-not-allowed"
                    >
                      <div className="h-20 rounded-xl bg-stoneBg flex items-center justify-center overflow-hidden relative">
                        {prod.image_url ? (
                          <img
                            src={prod.image_url}
                            alt={prod.name_ar}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-3xl">{prod.emoji || '🍽️'}</span>
                        )}

                        {!prod.available ? (
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                            نفد
                          </span>
                        ) : isLowBom ? (
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold">
                            متبقي {portions}
                          </span>
                        ) : null}
                      </div>

                      <p className="text-xs font-extrabold text-gray-900 leading-snug line-clamp-2">
                        {displayName}
                      </p>
                    </button>

                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-gray-100">
                      <span className="text-xs font-extrabold text-forest whitespace-nowrap">
                        {fmt(prod.price)}
                      </span>
                      <button
                        type="button"
                        disabled={!prod.available}
                        onClick={() => {
                          setCustModalCartItem(null);
                          setCustModalProduct(prod);
                        }}
                        title="تخصيص الإضافات والملاحظات"
                        className="btn btn-ghost btn-icon-sm"
                      >
                        ⚙️
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT/END: Sticky Checkout Cart Panel */}
        <div className="lg:col-span-5 xl:col-span-4 bg-white rounded-2xl border border-gray-200 p-3.5 space-y-3 lg:sticky lg:top-20">
          {/* Order Type & Table Picker Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
            <div className="segmented-group">
              <button
                type="button"
                onClick={() => setOrderType('dine_in')}
                className={`segmented-item !h-8 !px-2.5 ${
                  orderType === 'dine_in' ? 'is-active' : ''
                }`}
              >
                🍽️ محلي
              </button>
              <button
                type="button"
                onClick={() => setOrderType('takeaway')}
                className={`segmented-item !h-8 !px-2.5 ${
                  orderType === 'takeaway' ? 'is-active' : ''
                }`}
              >
                🛍️ سفري
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {orderType === 'dine_in' && (
                <button
                  type="button"
                  onClick={() => setTablePickerOpen(true)}
                  className="btn btn-soft btn-sm"
                >
                  <span>🪑</span>
                  <span>طاولة {tableNumber || '1'}</span>
                </button>
              )}
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={clearCart}
                  className="btn btn-danger btn-sm"
                  title="تفريغ السلة"
                >
                  🗑️ تفريغ
                </button>
              )}
            </div>
          </div>

          {/* Cart Items List */}
          <div className="space-y-2 max-h-[34vh] overflow-y-auto pr-0.5">
            {cart.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <p className="text-2xl">🛒</p>
                <p className="text-xs font-extrabold text-gray-500">سلة الطلب فارغة</p>
                <p className="text-[11px] text-gray-400">اضغط على أي صنف لإضافته فوراً</p>
              </div>
            ) : (
              cart.map((item) => {
                const lineTotal = roundMoney(item.unit_price * item.qty, dec);
                const prodObj = products.find((p) => p.id === item.product_id);
                return (
                  <div
                    key={item.cart_key}
                    className="bg-stoneBg rounded-xl p-2.5 border border-gray-200 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-gray-900 leading-snug">
                          {item.emoji} {uiLabel(item.name_ar, item.name_en, langMode)}
                        </p>
                        {(item.modifiers?.length > 0 ||
                          item.removals?.length > 0 ||
                          item.item_note) && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {item.modifiers?.map((m) => (
                              <span
                                key={m.id}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold"
                              >
                                +{uiLabel(m.name_ar, m.name_en || smartTranslateFoodPhraseEn(m.name_ar), langMode)}
                              </span>
                            ))}
                            {item.removals?.map((r) => (
                              <span
                                key={r.id}
                                className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold"
                              >
                                🚫 {uiLabel(r.name_ar, r.name_en || smartTranslateFoodPhraseEn(r.name_ar), langMode)}
                              </span>
                            ))}
                            {item.item_note && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                📝 {item.item_note}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {prodObj && (
                          <button
                            type="button"
                            onClick={() => {
                              setCustModalProduct(prodObj);
                              setCustModalCartItem(item);
                            }}
                            title="تخصيص الصنف"
                            className="btn btn-secondary btn-icon-sm"
                          >
                            ⚙️
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeItem(item.cart_key)}
                          className="btn btn-danger btn-icon-sm"
                          title="حذف الصنف"
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateItemQty(item.cart_key, -1)}
                          className="btn btn-secondary btn-icon-sm !w-7 !h-7"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min={1}
                          dir="ltr"
                          value={item.qty}
                          onChange={(e) => setItemExactQty(item.cart_key, Number(e.target.value))}
                          className="w-10 h-7 bg-white border border-gray-200 rounded-lg text-center text-xs font-extrabold"
                        />
                        <button
                          type="button"
                          onClick={() => updateItemQty(item.cart_key, 1)}
                          className="btn btn-secondary btn-icon-sm !w-7 !h-7"
                        >
                          +
                        </button>
                      </div>

                      <span className="text-xs font-extrabold text-forest whitespace-nowrap">
                        {fmt(lineTotal)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Collapsible Extra Options: Customer & Loyalty & Notes + Discounts & Coupons */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setExtraDetailsOpen((v) => !v)}
              className={`btn btn-sm ${extraDetailsOpen ? 'btn-soft' : 'btn-ghost'}`}
            >
              <span>👤</span>
              <span>عميل / ملاحظة</span>
            </button>
            <button
              type="button"
              onClick={() => setDiscountBarOpen((v) => !v)}
              className={`btn btn-sm ${discountBarOpen || appliedCoupon || discountInput > 0 ? 'btn-soft' : 'btn-ghost'}`}
            >
              <span>🎟️</span>
              <span>خصم / كوبون</span>
            </button>
          </div>

          {extraDetailsOpen && (
            <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="اسم العميل (اختياري)"
                  className="h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-bold focus:outline-none focus:border-forest"
                />
                <input
                  type="tel"
                  dir="ltr"
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    setPendingLoyaltyPoints(0);
                  }}
                  placeholder="05xxxxxxxx"
                  className="h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-mono font-bold focus:outline-none focus:border-forest"
                />
              </div>

              {matchedCustomer && (
                <div className="bg-white rounded-xl p-2 border border-emerald-200 flex items-center justify-between gap-2">
                  <div className="text-[11px]">
                    <span className={`px-1.5 py-0.5 rounded font-extrabold ${getCustomerLoyaltyTier(matchedCustomer.loyalty_points).badgeClass}`}>
                      {getCustomerLoyaltyTier(matchedCustomer.loyalty_points).label}
                    </span>
                    <span className="mr-1.5 font-extrabold text-amber-700">
                      🏆 {matchedCustomer.loyalty_points} نقطة
                    </span>
                  </div>
                  {matchedCustomer.loyalty_points >= 10 && hasCouponsFeature && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingLoyaltyPoints(pendingLoyaltyPoints > 0 ? 0 : 10)
                      }
                      className={`btn btn-sm !h-7 ${
                        pendingLoyaltyPoints > 0 ? 'btn-accent' : 'btn-soft'
                      }`}
                    >
                      {pendingLoyaltyPoints > 0 ? '✓ مستبدل (10 ن)' : 'استبدال 10 ن (5)'}
                    </button>
                  )}
                </div>
              )}

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="📝 ملاحظة عامة للمطبخ (اختياري)..."
                className="w-full h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-bold focus:outline-none focus:border-forest"
              />
            </div>
          )}

          {discountBarOpen && (
            <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2.5 text-xs">
              {/* Manual Discount Row (Supervisor PIN guarded if cashier) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-gray-700">🏷️ خصم يدوي:</span>
                  {!canDiscount && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDiscountPinAction(() => () => setDiscountAuthorizedByPin(true))
                      }
                      className="text-[11px] font-extrabold text-amber-700 underline"
                    >
                      🔐 فتح برمز المشرف
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="segmented-group">
                    <button
                      type="button"
                      onClick={() => setDiscountMode('fixed')}
                      className={`segmented-item !h-7 !px-2 ${
                        discountMode === 'fixed' ? 'is-active' : ''
                      }`}
                    >
                      {currencySymbol}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiscountMode('percent')}
                      className={`segmented-item !h-7 !px-2 ${
                        discountMode === 'percent' ? 'is-active' : ''
                      }`}
                    >
                      %
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    dir="ltr"
                    value={discountInput || ''}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value) || 0);
                      if (val > 0 && !canDiscount) {
                        setPendingDiscountPinAction(() => () => {
                          setDiscountAuthorizedByPin(true);
                          setDiscountInput(val);
                        });
                        return;
                      }
                      setDiscountInput(val);
                    }}
                    placeholder="0"
                    className="flex-1 h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-extrabold text-forest"
                  />
                </div>
              </div>

              {/* Coupon Input Row */}
              <div className="space-y-1">
                <span className="font-extrabold text-gray-700 block">🎟️ كود خصم (كوبون):</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    dir="ltr"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="WELCOME10"
                    className="flex-1 h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-mono font-extrabold uppercase"
                  />
                  {appliedCoupon ? (
                    <button
                      type="button"
                      onClick={() => {
                        clearCoupon();
                        setCouponInput('');
                      }}
                      className="btn btn-danger btn-sm"
                    >
                      إلغاء
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleApplyCoupon}
                      className="btn btn-primary btn-sm"
                    >
                      تطبيق
                    </button>
                  )}
                </div>
                {appliedCoupon && (
                  <p className="text-[11px] font-extrabold text-emerald-700">
                    ✓ مفعّل: {appliedCoupon.code} (خصم {fmt(couponDiscount)})
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Payment Method Segmented Selector */}
          <div className="space-y-2">
            <div className="segmented-group w-full grid grid-cols-3">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash', totals.grandTotal)}
                className={`segmented-item ${paymentMethod === 'cash' ? 'is-active' : ''}`}
              >
                💵 نقدي
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('card', totals.grandTotal)}
                className={`segmented-item ${paymentMethod === 'card' ? 'is-active' : ''}`}
              >
                💳 شبكة
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('split', totals.grandTotal)}
                className={`segmented-item ${paymentMethod === 'split' ? 'is-active' : ''}`}
              >
                🔀 مقسّم
              </button>
            </div>

            {paymentMethod === 'cash' && totals.grandTotal > 0 && (
              <div className="bg-stoneBg rounded-xl p-2.5 border border-gray-200 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-600 shrink-0">المستلم نقداً:</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    dir="ltr"
                    value={cashReceived || ''}
                    onChange={(e) => setCashReceived(Math.max(0, Number(e.target.value) || 0))}
                    placeholder={String(totals.grandTotal)}
                    className="w-28 h-8 px-2 bg-white border border-gray-200 rounded-lg font-extrabold text-left text-forest"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    {[50, 100, 500].map((bill) => (
                      <button
                        key={bill}
                        type="button"
                        onClick={() => setCashReceived(bill)}
                        className="px-2 py-0.5 rounded bg-white border border-gray-200 hover:border-forest text-[11px] font-extrabold"
                      >
                        {bill}
                      </button>
                    ))}
                  </div>
                  <span className="font-extrabold text-emerald-700">
                    الباقي: {fmt(cashChange)}
                  </span>
                </div>
              </div>
            )}

            {paymentMethod === 'split' && (
              <div className="bg-stoneBg rounded-xl p-2.5 border border-gray-200 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-[11px] font-bold text-gray-600 block mb-0.5">
                    💵 نقدي
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    dir="ltr"
                    value={cashPaid}
                    onChange={(e) => setSplitCash(Number(e.target.value) || 0, totals.grandTotal, dec)}
                    className="w-full h-8 px-2 bg-white border border-gray-200 rounded-lg font-extrabold text-forest"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-gray-600 block mb-0.5">
                    💳 شبكة
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    dir="ltr"
                    value={cardPaid}
                    onChange={(e) => setSplitCard(Number(e.target.value) || 0, totals.grandTotal, dec)}
                    className="w-full h-8 px-2 bg-white border border-gray-200 rounded-lg font-extrabold text-blue-700"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Totals Box */}
          <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-1 text-xs">
            <div className="flex justify-between text-gray-600">
              <span>المجموع الفرعي:</span>
              <strong className="text-gray-800">{fmt(totals.rawSubtotal)}</strong>
            </div>
            {totals.totalDiscount > 0 && (
              <div className="flex justify-between text-rose-600 font-bold">
                <span>إجمالي الخصم:</span>
                <span>- {fmt(totals.totalDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-gray-600">
              <span>
                {activeTenant.vat_mode === 'none'
                  ? 'الضريبة (معفى 0%):'
                  : activeTenant.vat_mode === 'inclusive'
                  ? `الضريبة المضمّنة (${activeTenant.vat_rate}%):`
                  : `ضريبة القيمة المضافة (${activeTenant.vat_rate}%):`}
              </span>
              <strong>{fmt(totals.vatAmount)}</strong>
            </div>
            <div className="flex justify-between items-center text-base font-extrabold text-forest pt-1.5 border-t border-gray-200">
              <span>الإجمالي المطلوب:</span>
              <span>{fmt(totals.grandTotal)}</span>
            </div>
          </div>

          {/* Final Checkout Button */}
          <button
            type="button"
            disabled={cart.length === 0 || isSubmittingSale || !activeOpenShift}
            onClick={() => void handleCheckout()}
            className="btn btn-primary btn-lg w-full"
          >
            <span>{isSubmittingSale ? '⏳ جاري الحفظ...' : '✅ إتمام البيع وإصدار الفاتورة'}</span>
          </button>
        </div>
      </div>

      {/* POS Modals */}
      <ProductCustomizationModal
        open={Boolean(custModalProduct)}
        onClose={() => {
          setCustModalProduct(null);
          setCustModalCartItem(null);
        }}
        product={custModalProduct}
        existingCartItem={custModalCartItem}
        langMode={langMode}
        currencyCode={activeTenant.currency_code}
        currencySymbol={currencySymbol}
        onConfirmAdd={({ product, modifiers, removals, itemNote }) => {
          addProductToCart(product, modifiers, removals, itemNote);
        }}
        onConfirmEditCartItem={(params) => {
          applyCustomizedItemEdit(params);
        }}
      />

      <TablePickerModal
        open={tablePickerOpen}
        onClose={() => setTablePickerOpen(false)}
        tableCount={activeTenant.table_count}
        selectedTable={tableNumber}
        heldOrders={heldOrders}
        activeKdsTickets={kdsTickets}
        onSelectTable={(t) => {
          setOrderType('dine_in');
          setTableNumber(t);
        }}
        onRecallHeldOrder={async (held) => {
          loadHeldOrder(held);
          await removeHeldOrder(held.id);
          showToast(`▶ تم استرجاع طلب طاولة ${held.table_number}`, 'forest');
        }}
      />

      <QuickItemModal
        open={quickItemOpen}
        onClose={() => setQuickItemOpen(false)}
        currencySymbol={currencySymbol}
        onAddQuickItem={(item) => {
          usePosStore.setState((prev) => ({ cart: [...prev.cart, item] }));
          showToast(`⚡ تمت إضافة ${item.name_ar} للسلة`, 'forest');
        }}
      />

      <QuickAvailabilityModal
        open={quickAvailOpen}
        onClose={() => setQuickAvailOpen(false)}
        products={products}
        currencyCode={activeTenant.currency_code}
        currencySymbol={currencySymbol}
        onToggleAvailability={(id) => void toggleProductAvailability(id)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <HeldOrdersModal
        open={heldModalOpen}
        onClose={() => setHeldModalOpen(false)}
        heldOrders={heldOrders}
        currencyCode={activeTenant.currency_code}
        currencySymbol={currencySymbol}
        onRecall={async (held) => {
          loadHeldOrder(held);
          await removeHeldOrder(held.id);
          showToast('▶ تم استرجاع الطلب المعلق إلى السلة', 'forest');
        }}
        onDelete={(id) => void removeHeldOrder(id)}
      />

      <OpenShiftModal
        open={openShiftOpen}
        onClose={() => setOpenShiftOpen(false)}
        staffName={activeStaff.name}
        currencySymbol={currencySymbol}
        onSubmit={async ({ openingCash, notes: sNotes }) => {
          const res = await openShift({
            tenantId: activeTenant.id,
            branchId: activeBranch.id,
            staffId: activeStaff.id,
            staffName: activeStaff.name,
            openingCash,
            notes: sNotes,
            currencyCode: activeTenant.currency_code,
          });
          if (!res.ok) showToast(res.error || 'تعذر فتح الوردية', 'rose');
          else showToast(`🟢 تم فتح الوردية ${res.shift?.shift_number}`, 'forest');
        }}
      />

      <CashMovementModal
        open={cashMoveOpen}
        onClose={() => setCashMoveOpen(false)}
        currencySymbol={currencySymbol}
        requireSupervisorOnCashOut={activeStaff.role === 'cashier' && !isSuperAdmin}
        onSubmit={async ({ type, amount, reason }) => {
          if (!activeOpenShift) return;
          const res = await addCashMovement({
            shiftId: activeOpenShift.id,
            type,
            amount,
            reason,
            actorName: activeStaff.name,
            currencyCode: activeTenant.currency_code,
          });
          if (!res.ok) showToast(res.error || 'تعذر حفظ الحركة', 'rose');
          else showToast('✅ تم تسجيل حركة الصندوق', 'forest');
        }}
      />

      <CloseShiftModal
        open={closeShiftOpen}
        onClose={() => setCloseShiftOpen(false)}
        shift={activeOpenShift}
        metrics={openMetrics}
        currencyCode={activeTenant.currency_code}
        currencySymbol={currencySymbol}
        onSubmit={async ({ actualCash, notes: cNotes }) => {
          if (!activeOpenShift) return;
          const res = await closeShift({
            shiftId: activeOpenShift.id,
            actualCash,
            notes: cNotes,
            staffId: activeStaff.id,
            staffName: activeStaff.name,
            currencyCode: activeTenant.currency_code,
          });
          if (res.ok) showToast(`🔒 تم إغلاق الوردية ${res.shift?.shift_number}`, 'forest');
          else showToast(res.error || 'تعذر إغلاق الوردية', 'rose');
        }}
      />

      <ReceiptModal
        open={Boolean(receiptModalOrder)}
        onClose={() => setReceiptModalOrder(null)}
        order={receiptModalOrder}
        tenant={activeTenant}
        langMode={langMode}
        onRingPager={async (ord) => {
          await ringPagerForOrder(ord.id);
          showToast(`🔔 تم نداء بيجر #${ord.pager_number || ord.invoice_number}`, 'forest');
        }}
      />

      <SupervisorPinModal
        open={Boolean(pendingDiscountPinAction)}
        title="موافقة المشرف لتطبيق خصم يدوي"
        actionDescription="تطبيق خصم يدوي على الفاتورة الحالية"
        onVerified={async (supName) => {
          const cb = pendingDiscountPinAction;
          setPendingDiscountPinAction(null);
          await recordAuditEvent('pin_override', supName, 'تفويض خصم يدوي في شاشة الكاشير', activeTenant.id);
          cb?.();
        }}
        onCancel={() => setPendingDiscountPinAction(null)}
      />
    </div>
  );
}

export default PosPage;
