import { create } from 'zustand';
import { ZATCA_GENESIS_PIH } from '../contracts/constants';
import type {
  Branch,
  Coupon,
  Customer,
  HeldOrder,
  KdsTicket,
  Order,
  OrderItem,
  OrderSource,
  OrderType,
  PaymentMethod,
  Product,
  ProductModifier,
  ProductRemoval,
  QrPendingOrder,
  RawMaterial,
  StaffMember,
  StockMovement,
  Tenant,
} from '../contracts/types';
import { db } from '../db/dexie';
import { generateUuidV4 } from '../services/crypto';
import {
  buildCustomizedOrderItem,
  buildNextPagerNumber,
  buildSequentialNumber,
  normalizePhoneKey,
} from '../services/formatters';
import {
  buildZatcaUbl21Xml,
  computeCashChange,
  computeCouponDiscountAmount,
  computeOrderTotals,
  computeSha256Base64,
  computeSplitPayment,
  getCurrencyInfo,
  roundMoney,
} from '../services/mathEngine';
import { useCatalogStore } from './catalogStore';
import { selectActiveOpenShift, useOpsStore } from './opsStore';
import { useSyncStore } from './syncStore';

interface PosState {
  cart: OrderItem[];
  orderType: OrderType;
  tableNumber: string;
  customerName: string;
  customerPhone: string;
  notes: string;
  paymentMethod: PaymentMethod;
  cashPaid: number;
  cardPaid: number;
  cashReceived: number;
  discountMode: 'fixed' | 'percent';
  discountInput: number;
  appliedCoupon: Coupon | null;
  pendingLoyaltyPoints: number;
  activeQrSourceId: string | null;
  isSubmittingSale: boolean;
  lastReceiptOrder: Order | null;

  addProductToCart: (
    product: Product,
    modifiers?: ProductModifier[],
    removals?: ProductRemoval[],
    itemNote?: string
  ) => void;
  updateItemQty: (cartKey: string, delta: number) => void;
  setItemExactQty: (cartKey: string, exactQty: number) => void;
  removeItem: (cartKey: string) => void;
  applyCustomizedItemEdit: (params: {
    editCartKey: string;
    product: Product;
    modifiers: ProductModifier[];
    removals: ProductRemoval[];
    itemNote: string;
    qtyScope: 'split_one' | 'apply_all';
  }) => void;
  clearCart: () => void;
  loadHeldOrder: (held: HeldOrder) => void;
  loadOrderForReorder: (order: Order) => void;
  loadQrPendingOrder: (qrOrder: QrPendingOrder) => void;
  setOrderType: (type: OrderType) => void;
  setTableNumber: (table: string) => void;
  setCustomerName: (name: string) => void;
  setCustomerPhone: (phone: string) => void;
  setNotes: (notes: string) => void;
  setPaymentMethod: (method: PaymentMethod, grandTotal?: number) => void;
  setSplitCash: (cash: number, grandTotal: number, decimals?: number) => void;
  setSplitCard: (card: number, grandTotal: number, decimals?: number) => void;
  setCashReceived: (amount: number) => void;
  setDiscountMode: (mode: 'fixed' | 'percent') => void;
  setDiscountInput: (value: number) => void;
  applyCoupon: (coupon: Coupon) => void;
  clearCoupon: () => void;
  setPendingLoyaltyPoints: (points: number) => void;
  setLastReceiptOrder: (order: Order | null) => void;

  completeSale: (params: {
    tenant: Tenant;
    branch: Branch;
    staff: StaffMember;
    allowTenantSync?: boolean;
    onTenantZatcaUpdated?: (updatedTenant: Tenant) => void;
  }) => Promise<{ ok: boolean; order?: Order; error?: string }>;
}

export const usePosStore = create<PosState>((set, get) => ({
  cart: [],
  orderType: 'dine_in',
  tableNumber: '1',
  customerName: '',
  customerPhone: '',
  notes: '',
  paymentMethod: 'cash',
  cashPaid: 0,
  cardPaid: 0,
  cashReceived: 0,
  discountMode: 'fixed',
  discountInput: 0,
  appliedCoupon: null,
  pendingLoyaltyPoints: 0,
  activeQrSourceId: null,
  isSubmittingSale: false,
  lastReceiptOrder: null,

  addProductToCart: (product, modifiers = [], removals = [], itemNote = '') => {
    const newEntry = buildCustomizedOrderItem(product, modifiers, removals, itemNote, 1);
    set((state) => {
      const idx = state.cart.findIndex((c) => c.cart_key === newEntry.cart_key);
      if (idx >= 0) {
        const next = [...state.cart];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return { cart: next };
      }
      return { cart: [...state.cart, newEntry] };
    });
  },

  updateItemQty: (cartKey, delta) => {
    set((state) => {
      const idx = state.cart.findIndex((c) => c.cart_key === cartKey);
      if (idx === -1) return state;
      const nextQty = state.cart[idx].qty + delta;
      if (nextQty <= 0) {
        return { cart: state.cart.filter((c) => c.cart_key !== cartKey) };
      }
      const next = [...state.cart];
      next[idx] = { ...next[idx], qty: nextQty };
      return { cart: next };
    });
  },

  setItemExactQty: (cartKey, exactQty) => {
    const cleanQty = Math.floor(Number(exactQty) || 0);
    set((state) => {
      if (cleanQty <= 0) {
        return { cart: state.cart.filter((c) => c.cart_key !== cartKey) };
      }
      return {
        cart: state.cart.map((c) => (c.cart_key === cartKey ? { ...c, qty: cleanQty } : c)),
      };
    });
  },

  removeItem: (cartKey) => {
    set((state) => ({ cart: state.cart.filter((c) => c.cart_key !== cartKey) }));
  },

  applyCustomizedItemEdit: ({
    editCartKey,
    product,
    modifiers,
    removals,
    itemNote,
    qtyScope,
  }) => {
    set((state) => {
      const srcIdx = state.cart.findIndex((i) => i.cart_key === editCartKey);
      if (srcIdx === -1) return state;
      const srcItem = state.cart[srcIdx];
      const nextEntry = buildCustomizedOrderItem(product, modifiers, removals, itemNote, 1);
      if (nextEntry.cart_key === srcItem.cart_key) return state;

      const shouldSplitOne = srcItem.qty > 1 && qtyScope === 'split_one';
      const moveQty = shouldSplitOne ? 1 : srcItem.qty;

      const updatedCart = [...state.cart];
      if (shouldSplitOne) {
        updatedCart[srcIdx] = { ...srcItem, qty: srcItem.qty - 1 };
      } else {
        updatedCart.splice(srcIdx, 1);
      }

      const mergeIdx = updatedCart.findIndex((i) => i.cart_key === nextEntry.cart_key);
      if (mergeIdx >= 0) {
        updatedCart[mergeIdx] = {
          ...updatedCart[mergeIdx],
          qty: updatedCart[mergeIdx].qty + moveQty,
        };
      } else {
        nextEntry.qty = moveQty;
        const insertAt = shouldSplitOne ? srcIdx + 1 : srcIdx;
        updatedCart.splice(insertAt, 0, nextEntry);
      }
      return { cart: updatedCart };
    });
  },

  clearCart: () => {
    set({
      cart: [],
      discountInput: 0,
      discountMode: 'fixed',
      appliedCoupon: null,
      pendingLoyaltyPoints: 0,
      cashPaid: 0,
      cardPaid: 0,
      cashReceived: 0,
      customerName: '',
      customerPhone: '',
      notes: '',
      activeQrSourceId: null,
    });
  },

  loadHeldOrder: (held) => {
    set({
      cart: held.items.map((i) => ({ ...i })),
      orderType: held.order_type,
      tableNumber: held.table_number || '1',
      customerName: held.customer_name || '',
      customerPhone: held.customer_phone || '',
      notes: held.notes || '',
      appliedCoupon: null,
      pendingLoyaltyPoints: 0,
      discountInput: 0,
      activeQrSourceId: null,
    });
  },

  loadOrderForReorder: (order) => {
    set({
      cart: (order.items || []).map((i) => ({ ...i })),
      orderType: order.order_type,
      tableNumber: order.table_number || '1',
      customerName: order.customer_name || '',
      customerPhone: order.customer_phone || '',
      notes: order.notes || '',
      appliedCoupon: null,
      pendingLoyaltyPoints: 0,
      discountInput: 0,
      activeQrSourceId: null,
    });
  },

  loadQrPendingOrder: (qrOrder) => {
    set({
      cart: (qrOrder.items || []).map((i) => ({ ...i })),
      orderType: 'dine_in',
      tableNumber: qrOrder.table_number || '1',
      customerName: qrOrder.customer_name || '',
      customerPhone: qrOrder.customer_phone || '',
      notes: qrOrder.notes || '',
      discountInput: 0,
      appliedCoupon: null,
      pendingLoyaltyPoints: 0,
      activeQrSourceId: qrOrder.id,
    });
  },

  setOrderType: (orderType) => set({ orderType }),
  setTableNumber: (tableNumber) => set({ tableNumber }),
  setCustomerName: (customerName) => set({ customerName }),
  setCustomerPhone: (customerPhone) => set({ customerPhone }),
  setNotes: (notes) => set({ notes }),

  setPaymentMethod: (paymentMethod, grandTotal = 0) => {
    if (paymentMethod === 'split') {
      const halfCash = roundMoney(grandTotal / 2);
      const remCard = roundMoney(Math.max(0, grandTotal - halfCash));
      set({ paymentMethod, cashPaid: halfCash, cardPaid: remCard, cashReceived: 0 });
    } else {
      set({ paymentMethod, cashReceived: 0 });
    }
  },

  setSplitCash: (cash, grandTotal, decimals = 2) => {
    const res = computeSplitPayment(grandTotal, cash, 'cash', decimals);
    set({ cashPaid: res.cashPaid, cardPaid: res.cardPaid });
  },

  setSplitCard: (card, grandTotal, decimals = 2) => {
    const res = computeSplitPayment(grandTotal, card, 'card', decimals);
    set({ cashPaid: res.cashPaid, cardPaid: res.cardPaid });
  },

  setCashReceived: (cashReceived) => set({ cashReceived }),
  setDiscountMode: (discountMode) => set({ discountMode }),
  setDiscountInput: (discountInput) => set({ discountInput: Math.max(0, discountInput) }),
  applyCoupon: (appliedCoupon) =>
    set({ appliedCoupon, pendingLoyaltyPoints: 0, discountInput: 0 }),
  clearCoupon: () => set({ appliedCoupon: null }),
  setPendingLoyaltyPoints: (pendingLoyaltyPoints) =>
    set({ pendingLoyaltyPoints: Math.max(0, Math.floor(pendingLoyaltyPoints)) }),
  setLastReceiptOrder: (lastReceiptOrder) => set({ lastReceiptOrder }),

  completeSale: async ({
    tenant,
    branch,
    staff,
    allowTenantSync = false,
    onTenantZatcaUpdated,
  }) => {
    const state = get();
    if (state.isSubmittingSale) {
      return { ok: false, error: 'جاري معالجة الفاتورة الحالية...' };
    }
    if (state.cart.length === 0) {
      return { ok: false, error: 'السلة فارغة — أضف أصنافاً لإتمام البيع' };
    }

    const opsState = useOpsStore.getState();
    const activeShift = selectActiveOpenShift(opsState.shifts, branch.id);
    if (!activeShift) {
      return { ok: false, error: '🔒 يجب فتح وردية كاشير أولاً قبل إصدار فواتير البيع' };
    }

    set({ isSubmittingSale: true });

    try {
      const dec = getCurrencyInfo(tenant.currency_code).decimals;
      const rawSubtotal = state.cart.reduce(
        (s, i) => s + roundMoney(i.unit_price * i.qty, dec),
        0
      );
      const couponDiscount = computeCouponDiscountAmount(state.appliedCoupon, rawSubtotal, dec);
      const loyaltyDiscount = roundMoney(state.pendingLoyaltyPoints * 0.5, dec);

      const totals = computeOrderTotals({
        items: state.cart,
        discountMode: state.discountMode,
        discountValue: state.discountInput,
        couponDiscount,
        loyaltyDiscount,
        vatMode: tenant.vat_mode,
        vatRate: tenant.vat_rate,
        decimals: dec,
      });

      let cashPaid = 0;
      let cardPaid = 0;
      let cashReceived = 0;
      let cashChange = 0;

      if (state.paymentMethod === 'cash') {
        cashPaid = totals.grandTotal;
        cashReceived = state.cashReceived > 0 ? roundMoney(state.cashReceived, dec) : 0;
        cashChange = computeCashChange(totals.grandTotal, cashReceived, dec);
      } else if (state.paymentMethod === 'card') {
        cardPaid = totals.grandTotal;
      } else {
        const split = computeSplitPayment(totals.grandTotal, state.cashPaid, 'cash', dec);
        cashPaid = split.cashPaid;
        cardPaid = split.cardPaid;
      }

      const tenantOrders = await db.orders.where('tenant_id').equals(tenant.id).toArray();
      const invoiceNumber = buildSequentialNumber(
        'INV-',
        tenantOrders.map((o) => o.invoice_number),
        1001
      );
      const pagerNumber = buildNextPagerNumber(tenantOrders.slice(0, 40).map((o) => o.pager_number));
      const orderId = generateUuidV4();
      const clientEventId = generateUuidV4();
      const createdAt = new Date().toISOString();
      const source: OrderSource = state.activeQrSourceId ? 'QR' : 'POS';

      // Pre-compute ZATCA Phase 2 UBL 2.1 XML & SHA-256 BEFORE opening Dexie transaction
      const nextIcv = (tenant.zatca_config?.icv ?? 0) + 1;
      const prevPih = tenant.zatca_config?.last_pih || ZATCA_GENESIS_PIH;
      const zatcaUuid = generateUuidV4();
      const xml = buildZatcaUbl21Xml({
        docNumber: invoiceNumber,
        createdAt,
        total: totals.grandTotal,
        vatAmount: totals.vatAmount,
        items: state.cart.map((i) => ({
          name_ar: i.name_ar,
          qty: i.qty,
          unit_price: i.unit_price,
        })),
        typeCode: '388',
        uuid: zatcaUuid,
        icv: nextIcv,
        pih: prevPih,
        tenant,
        branch,
      });
      const hashBase64 = await computeSha256Base64(xml);

      const orderRecord: Order = {
        id: orderId,
        client_event_id: clientEventId,
        tenant_id: tenant.id,
        branch_id: branch.id,
        shift_id: activeShift.id,
        invoice_number: invoiceNumber,
        pager_number: pagerNumber,
        source,
        order_type: state.orderType,
        table_number: state.orderType === 'dine_in' ? state.tableNumber || '1' : '',
        customer_name: state.customerName.trim(),
        customer_phone: state.customerPhone.trim(),
        notes: state.notes.trim(),
        items: state.cart.map((i) => ({ ...i })),
        subtotal: totals.rawSubtotal,
        discount_amount: totals.totalDiscount,
        coupon_code: state.appliedCoupon ? state.appliedCoupon.code : null,
        loyalty_points_redeemed: state.pendingLoyaltyPoints,
        vat_amount: totals.vatAmount,
        total: totals.grandTotal,
        total_cost: totals.totalCost,
        payment_method: state.paymentMethod,
        cash_paid: cashPaid,
        card_paid: cardPaid,
        cash_received: cashReceived,
        cash_change: cashChange,
        cashier_staff_id: staff.id,
        cashier_name: staff.name,
        zatca_icv: nextIcv,
        zatca_uuid: zatcaUuid,
        zatca_hash: hashBase64,
        zatca_pih: prevPih,
        zatca_status: 'pending_report',
        zatca_xml: xml,
        created_at: createdAt,
      };

      const kdsTicket: KdsTicket = {
        id: generateUuidV4(),
        tenant_id: tenant.id,
        branch_id: branch.id,
        order_id: orderId,
        invoice_number: invoiceNumber,
        pager_number: pagerNumber,
        order_type: state.orderType,
        table_number: orderRecord.table_number,
        notes: orderRecord.notes,
        items: orderRecord.items,
        status: 'pending',
        last_ring_at: null,
        created_at: createdAt,
        ready_at: null,
        completed_at: null,
      };

      // Pre-compute BOM deductions & customer loyalty record outside transaction
      const catalogState = useCatalogStore.getState();
      const recipes =
        catalogState.loadedTenantId === tenant.id
          ? catalogState.productRecipes
          : await db.product_recipes.where('tenant_id').equals(tenant.id).toArray();
      const branchMats = await db.raw_materials
        .where('[tenant_id+branch_id]')
        .equals([tenant.id, branch.id])
        .toArray();
      const matMap = new Map(branchMats.map((m) => [m.id, { ...m }]));
      const touchedMatIds = new Set<string>();
      const stockMovements: StockMovement[] = [];

      for (const item of orderRecord.items) {
        const itemRecipes = recipes.filter((r) => r.product_id === item.product_id);
        for (const rec of itemRecipes) {
          const mat = matMap.get(rec.material_id);
          if (!mat) continue;
          const deduct = roundMoney(rec.qty_per_unit * item.qty, 3);
          if (deduct <= 0) continue;
          mat.current_stock = Math.max(0, roundMoney((Number(mat.current_stock) || 0) - deduct, 3));
          mat.updated_at = createdAt;
          touchedMatIds.add(mat.id);
          stockMovements.push({
            id: generateUuidV4(),
            tenant_id: tenant.id,
            branch_id: branch.id,
            material_id: mat.id,
            material_name: mat.name,
            unit: mat.unit,
            delta_qty: -deduct,
            balance_after: mat.current_stock,
            reason_type: 'sale',
            ref_id: invoiceNumber,
            actor_name: staff.name,
            note: `خصم تلقائي لبيع ${item.name_ar}`,
            created_at: createdAt,
          });
        }
      }
      const updatedMaterials: RawMaterial[] = Array.from(touchedMatIds)
        .map((id) => matMap.get(id))
        .filter((m): m is RawMaterial => Boolean(m));

      // Customer loyalty update (1 point per 10 currency units spent)
      let updatedCustomer: Customer | null = null;
      const cleanPhone = orderRecord.customer_phone;
      if (cleanPhone) {
        const phoneKey = normalizePhoneKey(cleanPhone);
        const allCustomers = await db.customers.where('tenant_id').equals(tenant.id).toArray();
        const existingCust = allCustomers.find((c) => normalizePhoneKey(c.phone) === phoneKey);
        const earned = Math.max(0, Math.floor(orderRecord.total / 10));
        const redeemed = state.pendingLoyaltyPoints;

        if (existingCust) {
          updatedCustomer = {
            ...existingCust,
            name: orderRecord.customer_name || existingCust.name,
            loyalty_points: Math.max(0, existingCust.loyalty_points + earned - redeemed),
            redeemed_points: existingCust.redeemed_points + redeemed,
            total_spent: roundMoney(existingCust.total_spent + orderRecord.total, dec),
            visits_count: existingCust.visits_count + 1,
            last_order_at: createdAt,
          };
        } else {
          updatedCustomer = {
            id: generateUuidV4(),
            tenant_id: tenant.id,
            name: orderRecord.customer_name || 'عميل مميز',
            phone: cleanPhone,
            loyalty_points: Math.max(0, earned - redeemed),
            redeemed_points: redeemed,
            total_spent: orderRecord.total,
            visits_count: 1,
            last_order_at: createdAt,
            created_at: createdAt,
          };
        }
      }

      const updatedCoupon: Coupon | null = state.appliedCoupon
        ? {
            ...state.appliedCoupon,
            uses_count: (state.appliedCoupon.uses_count || 0) + 1,
          }
        : null;

      const updatedTenant: Tenant = {
        ...tenant,
        zatca_config: {
          ...tenant.zatca_config,
          icv: nextIcv,
          last_pih: hashBase64,
        },
        updated_at: createdAt,
      };

      const qrOrderToUpdate = state.activeQrSourceId
        ? await db.qr_pending_orders.get(state.activeQrSourceId)
        : undefined;

      // Single fast atomic IndexedDB transaction (< 20ms)
      await db.transaction(
        'rw',
        [
          db.orders,
          db.kds_tickets,
          db.raw_materials,
          db.stock_movements,
          db.customers,
          db.coupons,
          db.tenants,
          db.qr_pending_orders,
          db.sync_outbox,
        ],
        async () => {
          await db.orders.put(orderRecord);
          await db.kds_tickets.put(kdsTicket);
          if (updatedMaterials.length > 0) await db.raw_materials.bulkPut(updatedMaterials);
          if (stockMovements.length > 0) await db.stock_movements.bulkPut(stockMovements);
          if (updatedCustomer) await db.customers.put(updatedCustomer);
          if (updatedCoupon) await db.coupons.put(updatedCoupon);
          await db.tenants.put(updatedTenant);

          if (qrOrderToUpdate) {
            const acceptedQr: QrPendingOrder = {
              ...qrOrderToUpdate,
              status: 'accepted',
              pager_number: pagerNumber,
            };
            await db.qr_pending_orders.put(acceptedQr);
            await db.sync_outbox.put({
              client_event_id: generateUuidV4(),
              tenant_id: tenant.id,
              entity_type: 'qr_pending_order',
              operation: 'upsert',
              payload: acceptedQr as unknown as Record<string, unknown>,
              status: 'pending',
              retry_count: 0,
              last_error: null,
              next_retry_at: Date.now(),
              created_at: createdAt,
            });
          }

          await db.sync_outbox.put({
            client_event_id: clientEventId,
            tenant_id: tenant.id,
            entity_type: 'order',
            operation: 'rpc',
            rpc_name: 'process_pos_sale',
            payload: orderRecord as unknown as Record<string, unknown>,
            status: 'pending',
            retry_count: 0,
            last_error: null,
            next_retry_at: Date.now(),
            created_at: createdAt,
          });

          if (allowTenantSync) {
            await db.sync_outbox.put({
              client_event_id: generateUuidV4(),
              tenant_id: tenant.id,
              entity_type: 'tenant',
              operation: 'upsert',
              payload: updatedTenant as unknown as Record<string, unknown>,
              status: 'pending',
              retry_count: 0,
              last_error: null,
              next_retry_at: Date.now(),
              created_at: createdAt,
            });
          }
        }
      );

      // Instant in-memory store updates for immediate UI response
      useOpsStore.setState((prev) => ({
        orders: [orderRecord, ...prev.orders],
        kdsTickets: [kdsTicket, ...prev.kdsTickets],
        qrPendingOrders: qrOrderToUpdate
          ? prev.qrPendingOrders.filter((q) => q.id !== qrOrderToUpdate.id)
          : prev.qrPendingOrders,
      }));

      if (updatedMaterials.length > 0 || updatedCustomer || updatedCoupon) {
        useCatalogStore.setState((prev) => ({
          rawMaterials: updatedMaterials.length
            ? prev.rawMaterials.map((m) => matMap.get(m.id) || m)
            : prev.rawMaterials,
          coupons: updatedCoupon
            ? prev.coupons.map((c) => (c.id === updatedCoupon.id ? updatedCoupon : c))
            : prev.coupons,
          customers: updatedCustomer
            ? [
                updatedCustomer,
                ...prev.customers.filter((c) => c.id !== updatedCustomer!.id),
              ]
            : prev.customers,
        }));
      }

      onTenantZatcaUpdated?.(updatedTenant);
      void useSyncStore.getState().refreshStats();
      // Background non-blocking sync trigger
      void useSyncStore.getState().syncNow(false);

      set({
        cart: [],
        discountInput: 0,
        discountMode: 'fixed',
        appliedCoupon: null,
        pendingLoyaltyPoints: 0,
        cashPaid: 0,
        cardPaid: 0,
        cashReceived: 0,
        customerName: '',
        customerPhone: '',
        notes: '',
        activeQrSourceId: null,
        isSubmittingSale: false,
        lastReceiptOrder: orderRecord,
      });

      return { ok: true, order: orderRecord };
    } catch (err) {
      set({ isSubmittingSale: false });
      const msg = err instanceof Error ? err.message : 'تعذر إتمام عملية البيع';
      return { ok: false, error: msg };
    }
  },
}));
