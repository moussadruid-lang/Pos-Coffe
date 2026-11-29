import { create } from 'zustand';
import { ZATCA_GENESIS_PIH, type CurrencyCode } from '../contracts/constants';
import type {
  Branch,
  CashMovement,
  CreditNote,
  Feedback,
  HeldOrder,
  KdsStatus,
  KdsTicket,
  Order,
  OrderItem,
  OrderType,
  QrPendingOrder,
  RawMaterial,
  Shift,
  StockMovement,
  Tenant,
  WaiterCall,
} from '../contracts/types';
import { db, deleteWithOutbox, writeWithOutbox } from '../db/dexie';
import { generateUuidV4 } from '../services/crypto';
import { buildSequentialNumber } from '../services/formatters';
import {
  buildCreditNoteItemsFromDraft,
  buildZatcaUbl21Xml,
  computeReturnTotalsForOrder,
  computeSha256Base64,
  computeShiftMetrics,
  getCurrencyInfo,
  getOrderReturnSummary,
  roundMoney,
  type DraftReturnRow,
} from '../services/mathEngine';
import { getSupabaseClient } from '../services/supabaseClient';
import { useCatalogStore } from './catalogStore';
import { useSyncStore } from './syncStore';

interface OpsState {
  loading: boolean;
  loadedKey: string | null;
  shifts: Shift[];
  orders: Order[];
  creditNotes: CreditNote[];
  qrPendingOrders: QrPendingOrder[];
  kdsTickets: KdsTicket[];
  waiterCalls: WaiterCall[];
  heldOrders: HeldOrder[];
  feedbacks: Feedback[];

  loadOps: (tenantId: string, branchId: string | null) => Promise<void>;
  clearOps: () => void;

  openShift: (params: {
    tenantId: string;
    branchId: string;
    staffId: string;
    staffName: string;
    openingCash: number;
    notes: string;
    currencyCode?: CurrencyCode;
  }) => Promise<{ ok: boolean; shift?: Shift; error?: string }>;

  addCashMovement: (params: {
    shiftId: string;
    type: 'in' | 'out';
    amount: number;
    reason: string;
    actorName: string;
    currencyCode?: CurrencyCode;
  }) => Promise<{ ok: boolean; error?: string }>;

  deleteCashMovement: (params: {
    shiftId: string;
    movementId: string;
    currencyCode?: CurrencyCode;
  }) => Promise<void>;

  closeShift: (params: {
    shiftId: string;
    actualCash: number;
    notes: string;
    staffId: string;
    staffName: string;
    currencyCode?: CurrencyCode;
  }) => Promise<{ ok: boolean; shift?: Shift; error?: string }>;

  submitCreditNote: (params: {
    tenant: Tenant;
    branch: Branch | null;
    order: Order;
    draftItems: DraftReturnRow[];
    refundMethod: 'cash' | 'card';
    reason: string;
    restockBom: boolean;
    actorStaffId: string;
    actorName: string;
    allowTenantSync?: boolean;
  }) => Promise<{ ok: boolean; creditNote?: CreditNote; error?: string }>;

  holdOrder: (params: {
    tenantId: string;
    branchId: string;
    orderType: OrderType;
    tableNumber: string;
    customerName: string;
    customerPhone: string;
    notes: string;
    items: OrderItem[];
  }) => Promise<HeldOrder>;

  removeHeldOrder: (heldId: string) => Promise<void>;

  rejectQrPendingOrder: (qrOrderId: string) => Promise<void>;
  markQrPendingOrderAccepted: (qrOrderId: string, pagerNumber: string) => Promise<void>;

  advanceKdsTicketStatus: (kdsId: string, newStatus: KdsStatus) => Promise<KdsTicket | null>;
  ringKdsTicketPager: (kdsId: string) => Promise<KdsTicket | null>;
  ringPagerForOrder: (orderId: string) => Promise<void>;
  resolveWaiterCall: (callId: string) => Promise<void>;
  deleteFeedback: (feedbackId: string, tenantId: string) => Promise<void>;
}

export function selectActiveOpenShift(shifts: Shift[], branchId?: string | null): Shift | null {
  return (
    shifts.find((s) => s.status === 'open' && (!branchId || s.branch_id === branchId)) ?? null
  );
}

async function syncPublicOrderStatusBestEffort(params: {
  tenantId: string;
  kdsTicketId: string;
  pagerNumber: string;
  status: string;
}) {
  const client = getSupabaseClient();
  if (!client || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  try {
    await client
      .from('public_order_status')
      .update({
        status: params.status,
        pager_number: params.pagerNumber,
        updated_at: new Date().toISOString(),
      })
      .eq('kds_ticket_id', params.kdsTicketId);
  } catch {
    // Non-blocking best-effort tracker sync
  }
}

export const useOpsStore = create<OpsState>((set, get) => ({
  loading: false,
  loadedKey: null,
  shifts: [],
  orders: [],
  creditNotes: [],
  qrPendingOrders: [],
  kdsTickets: [],
  waiterCalls: [],
  heldOrders: [],
  feedbacks: [],

  loadOps: async (tenantId, branchId) => {
    set({ loading: true });
    const [shifts, orders, creditNotes, qrPending, kdsTickets, waiterCalls, heldOrders, feedbacks] =
      await Promise.all([
        db.shifts.where('tenant_id').equals(tenantId).toArray(),
        db.orders.where('tenant_id').equals(tenantId).toArray(),
        db.credit_notes.where('tenant_id').equals(tenantId).toArray(),
        db.qr_pending_orders.where('tenant_id').equals(tenantId).toArray(),
        db.kds_tickets.where('tenant_id').equals(tenantId).toArray(),
        db.waiter_calls.where('tenant_id').equals(tenantId).toArray(),
        db.held_orders.where('tenant_id').equals(tenantId).toArray(),
        db.feedbacks.where('tenant_id').equals(tenantId).toArray(),
      ]);

    const byBranch = <T extends { branch_id: string }>(arr: T[]) =>
      branchId ? arr.filter((r) => r.branch_id === branchId) : arr;

    const fShifts = byBranch(shifts).sort((a, b) => b.opened_at.localeCompare(a.opened_at));
    const fOrders = byBranch(orders).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const fCreditNotes = byBranch(creditNotes).sort((a, b) =>
      b.created_at.localeCompare(a.created_at)
    );
    const fQrPending = byBranch(qrPending)
      .filter((q) => q.status === 'pending')
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const fKds = byBranch(kdsTickets).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const fWaiter = byBranch(waiterCalls)
      .filter((w) => w.status === 'open')
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const fHeld = byBranch(heldOrders).sort((a, b) => b.held_at.localeCompare(a.held_at));
    const fFb = feedbacks.sort((a, b) => b.created_at.localeCompare(a.created_at));

    set({
      loading: false,
      loadedKey: `${tenantId}:${branchId ?? 'all'}`,
      shifts: fShifts,
      orders: fOrders,
      creditNotes: fCreditNotes,
      qrPendingOrders: fQrPending,
      kdsTickets: fKds,
      waiterCalls: fWaiter,
      heldOrders: fHeld,
      feedbacks: fFb,
    });
  },

  clearOps: () => {
    set({
      loading: false,
      loadedKey: null,
      shifts: [],
      orders: [],
      creditNotes: [],
      qrPendingOrders: [],
      kdsTickets: [],
      waiterCalls: [],
      heldOrders: [],
      feedbacks: [],
    });
  },

  openShift: async ({
    tenantId,
    branchId,
    staffId,
    staffName,
    openingCash,
    notes,
    currencyCode = 'SAR',
  }) => {
    const existingOpen = selectActiveOpenShift(get().shifts, branchId);
    if (existingOpen) {
      return { ok: false, error: 'يوجد وردية مفتوحة بالفعل في هذا الفرع' };
    }

    const dec = getCurrencyInfo(currencyCode).decimals;
    const safeOpening = roundMoney(Math.max(0, openingCash), dec);
    const shiftNumber = buildSequentialNumber(
      'SHF-',
      get().shifts.map((s) => s.shift_number),
      1001
    );

    const newShift: Shift = {
      id: generateUuidV4(),
      tenant_id: tenantId,
      branch_id: branchId,
      shift_number: shiftNumber,
      status: 'open',
      opened_by_staff_id: staffId,
      opened_by_name: staffName,
      closed_by_staff_id: null,
      closed_by_name: '',
      opening_cash: safeOpening,
      cash_movements: [],
      expected_cash: safeOpening,
      actual_cash: null,
      variance: null,
      z_snapshot: null,
      notes: notes.trim(),
      opened_at: new Date().toISOString(),
      closed_at: null,
    };

    await writeWithOutbox({
      table: db.shifts,
      record: newShift,
      tenantId,
      entityType: 'shift',
    });

    set((state) => ({ shifts: [newShift, ...state.shifts] }));
    void useSyncStore.getState().refreshStats();
    return { ok: true, shift: newShift };
  },

  addCashMovement: async ({
    shiftId,
    type,
    amount,
    reason,
    actorName,
    currencyCode = 'SAR',
  }) => {
    const shift = get().shifts.find((s) => s.id === shiftId && s.status === 'open');
    if (!shift) return { ok: false, error: 'لا توجد وردية مفتوحة حالياً' };

    const dec = getCurrencyInfo(currencyCode).decimals;
    const cleanAmt = roundMoney(Math.max(0, amount), dec);
    const cleanReason = reason.trim();
    if (cleanAmt <= 0 || !cleanReason) {
      return { ok: false, error: 'أدخل مبلغاً صحيحاً وسبب الحركة' };
    }

    const mv: CashMovement = {
      id: generateUuidV4(),
      type,
      amount: cleanAmt,
      reason: cleanReason,
      actor_name: actorName,
      created_at: new Date().toISOString(),
    };

    const nextMovements = [mv, ...(shift.cash_movements || [])];
    const draftShift: Shift = { ...shift, cash_movements: nextMovements };
    const metrics = computeShiftMetrics(draftShift, get().orders, get().creditNotes, dec);
    const updatedShift: Shift = { ...draftShift, expected_cash: metrics.expected_cash };

    await writeWithOutbox({
      table: db.shifts,
      record: updatedShift,
      tenantId: shift.tenant_id,
      entityType: 'shift',
    });

    set((state) => ({
      shifts: state.shifts.map((s) => (s.id === shiftId ? updatedShift : s)),
    }));
    void useSyncStore.getState().refreshStats();
    return { ok: true };
  },

  deleteCashMovement: async ({ shiftId, movementId, currencyCode = 'SAR' }) => {
    const shift = get().shifts.find((s) => s.id === shiftId && s.status === 'open');
    if (!shift) return;
    const dec = getCurrencyInfo(currencyCode).decimals;
    const nextMovements = (shift.cash_movements || []).filter((m) => m.id !== movementId);
    const draftShift: Shift = { ...shift, cash_movements: nextMovements };
    const metrics = computeShiftMetrics(draftShift, get().orders, get().creditNotes, dec);
    const updatedShift: Shift = { ...draftShift, expected_cash: metrics.expected_cash };

    await writeWithOutbox({
      table: db.shifts,
      record: updatedShift,
      tenantId: shift.tenant_id,
      entityType: 'shift',
    });

    set((state) => ({
      shifts: state.shifts.map((s) => (s.id === shiftId ? updatedShift : s)),
    }));
    void useSyncStore.getState().refreshStats();
  },

  closeShift: async ({ shiftId, actualCash, notes, staffId, staffName, currencyCode = 'SAR' }) => {
    const shift = get().shifts.find((s) => s.id === shiftId && s.status === 'open');
    if (!shift) return { ok: false, error: 'الوردية غير مفتوحة أو غير موجودة' };

    const dec = getCurrencyInfo(currencyCode).decimals;
    const metrics = computeShiftMetrics(shift, get().orders, get().creditNotes, dec);
    const actual = roundMoney(Math.max(0, actualCash), dec);
    let diff = roundMoney(actual - metrics.expected_cash, dec);
    if (Math.abs(diff) < 0.01) diff = 0;

    const closedShift: Shift = {
      ...shift,
      status: 'closed',
      closed_at: new Date().toISOString(),
      closed_by_staff_id: staffId,
      closed_by_name: staffName,
      expected_cash: metrics.expected_cash,
      actual_cash: actual,
      variance: diff,
      notes: notes.trim() || shift.notes,
      z_snapshot: metrics,
    };

    await writeWithOutbox({
      table: db.shifts,
      record: closedShift,
      tenantId: shift.tenant_id,
      entityType: 'shift',
    });

    set((state) => ({
      shifts: state.shifts.map((s) => (s.id === shiftId ? closedShift : s)),
    }));
    void useSyncStore.getState().refreshStats();
    return { ok: true, shift: closedShift };
  },

  submitCreditNote: async ({
    tenant,
    branch,
    order,
    draftItems,
    refundMethod,
    reason,
    restockBom,
    actorStaffId,
    actorName,
    allowTenantSync = false,
  }) => {
    const summary = getOrderReturnSummary(order, get().creditNotes);
    if (summary.isFullyReturned) {
      return { ok: false, error: 'تم استرجاع كامل أصناف هذه الفاتورة مسبقاً.' };
    }

    const sanitizedDraft: DraftReturnRow[] = draftItems.map((row) => {
      const returnedAlready = summary.returnedQtyByKey[row.item_key] || 0;
      const origItem = (order.items || []).find(
        (i, idx) => (i.cart_key || `${i.product_id}_${idx}`) === row.item_key
      );
      const maxAllowed = Math.max(0, (Number(origItem?.qty) || 0) - returnedAlready);
      return {
        ...row,
        max_qty: maxAllowed,
        return_qty: Math.max(0, Math.min(maxAllowed, Math.floor(Number(row.return_qty) || 0))),
      };
    });

    const selectedItems = buildCreditNoteItemsFromDraft(sanitizedDraft);
    if (selectedItems.length === 0) {
      return { ok: false, error: '⚠️ حدد كمية صنف واحد على الأقل للاسترجاع.' };
    }

    const dec = getCurrencyInfo(tenant.currency_code).decimals;
    const calc = computeReturnTotalsForOrder(order, sanitizedDraft, dec);
    const activeShift = selectActiveOpenShift(get().shifts, branch?.id || order.branch_id);
    const allNotes = await db.credit_notes.where('tenant_id').equals(tenant.id).toArray();
    const creditNoteNumber = buildSequentialNumber(
      'CN-',
      allNotes.map((n) => n.credit_note_number),
      1001
    );

    const cnId = generateUuidV4();
    const clientEventId = generateUuidV4();
    const createdAt = new Date().toISOString();
    const branchId = branch?.id || order.branch_id;

    const nextIcv = (tenant.zatca_config?.icv ?? 0) + 1;
    const prevPih = tenant.zatca_config?.last_pih || ZATCA_GENESIS_PIH;
    const zatcaUuid = generateUuidV4();
    const xml = buildZatcaUbl21Xml({
      docNumber: creditNoteNumber,
      originalInvoiceNumber: order.invoice_number,
      createdAt,
      total: calc.totalRefund,
      vatAmount: calc.vatAmount,
      items: selectedItems.map((i) => ({
        name_ar: i.name_ar,
        qty: i.qty,
        unit_price: i.unit_price,
      })),
      typeCode: '381',
      uuid: zatcaUuid,
      icv: nextIcv,
      pih: prevPih,
      tenant,
      branch,
    });
    const hashBase64 = await computeSha256Base64(xml);

    const creditNote: CreditNote = {
      id: cnId,
      client_event_id: clientEventId,
      tenant_id: tenant.id,
      branch_id: branchId,
      shift_id: activeShift ? activeShift.id : null,
      original_order_id: order.id,
      original_invoice_number: order.invoice_number,
      credit_note_number: creditNoteNumber,
      reason: reason.trim() || 'طلب العميل / إلغاء',
      refund_method: refundMethod,
      restock_bom: restockBom,
      items: selectedItems,
      subtotal: calc.returnedSubtotal,
      discount_share: calc.discountShare,
      vat_amount: calc.vatAmount,
      total: calc.totalRefund,
      total_cost: calc.totalCost,
      actor_staff_id: actorStaffId,
      actor_name: actorName,
      zatca_icv: nextIcv,
      zatca_uuid: zatcaUuid,
      zatca_hash: hashBase64,
      zatca_pih: prevPih,
      zatca_status: 'pending_report',
      zatca_xml: xml,
      created_at: createdAt,
    };

    const updatedMaterials: RawMaterial[] = [];
    const newMovements: StockMovement[] = [];
    if (restockBom) {
      const catState = useCatalogStore.getState();
      const recipes =
        catState.loadedTenantId === tenant.id
          ? catState.productRecipes
          : await db.product_recipes.where('tenant_id').equals(tenant.id).toArray();
      const mats = await db.raw_materials
        .where('[tenant_id+branch_id]')
        .equals([tenant.id, branchId])
        .toArray();
      const matMap = new Map(mats.map((m) => [m.id, { ...m }]));

      for (const retItem of selectedItems) {
        const itemRecipes = recipes.filter((r) => r.product_id === retItem.product_id);
        for (const rec of itemRecipes) {
          const mat = matMap.get(rec.material_id);
          if (!mat) continue;
          const addQty = roundMoney(rec.qty_per_unit * retItem.qty, 3);
          if (addQty <= 0) continue;
          mat.current_stock = roundMoney((Number(mat.current_stock) || 0) + addQty, 3);
          mat.updated_at = createdAt;
          newMovements.push({
            id: generateUuidV4(),
            tenant_id: tenant.id,
            branch_id: branchId,
            material_id: mat.id,
            material_name: mat.name,
            unit: mat.unit,
            delta_qty: addQty,
            balance_after: mat.current_stock,
            reason_type: 'return_restock',
            ref_id: creditNoteNumber,
            actor_name: actorName,
            note: `إرجاع مخزون لمرتجع ${retItem.name_ar}`,
            created_at: createdAt,
          });
        }
      }
      for (const m of matMap.values()) {
        if (m.updated_at === createdAt) updatedMaterials.push(m);
      }
    }

    const updatedTenant: Tenant = {
      ...tenant,
      zatca_config: {
        ...tenant.zatca_config,
        icv: nextIcv,
        last_pih: hashBase64,
      },
      updated_at: createdAt,
    };

    const cnOutboxPayload = { ...creditNote } as unknown as Record<string, unknown>;

    await db.transaction(
      'rw',
      [db.credit_notes, db.raw_materials, db.stock_movements, db.tenants, db.sync_outbox],
      async () => {
        await db.credit_notes.put(creditNote);
        if (updatedMaterials.length > 0) {
          await db.raw_materials.bulkPut(updatedMaterials);
        }
        if (newMovements.length > 0) {
          await db.stock_movements.bulkPut(newMovements);
        }
        await db.tenants.put(updatedTenant);
        await db.sync_outbox.put({
          client_event_id: clientEventId,
          tenant_id: tenant.id,
          entity_type: 'credit_note',
          operation: 'rpc',
          rpc_name: 'process_credit_note',
          payload: cnOutboxPayload,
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

    set((state) => ({ creditNotes: [creditNote, ...state.creditNotes] }));
    if (updatedMaterials.length > 0) {
      await useCatalogStore.getState().loadCatalog(tenant.id, branchId);
    }
    void useSyncStore.getState().refreshStats();
    return { ok: true, creditNote };
  },

  holdOrder: async ({
    tenantId,
    branchId,
    orderType,
    tableNumber,
    customerName,
    customerPhone,
    notes,
    items,
  }) => {
    const held: HeldOrder = {
      id: generateUuidV4(),
      tenant_id: tenantId,
      branch_id: branchId,
      order_type: orderType,
      table_number: tableNumber,
      customer_name: customerName,
      customer_phone: customerPhone,
      notes,
      items,
      held_at: new Date().toISOString(),
    };
    await db.held_orders.put(held);
    set((state) => ({ heldOrders: [held, ...state.heldOrders] }));
    return held;
  },

  removeHeldOrder: async (heldId) => {
    await db.held_orders.delete(heldId);
    set((state) => ({ heldOrders: state.heldOrders.filter((h) => h.id !== heldId) }));
  },

  rejectQrPendingOrder: async (qrOrderId) => {
    const existing = await db.qr_pending_orders.get(qrOrderId);
    if (!existing) return;
    const updated: QrPendingOrder = { ...existing, status: 'rejected' };
    await writeWithOutbox({
      table: db.qr_pending_orders,
      record: updated,
      tenantId: existing.tenant_id,
      entityType: 'qr_pending_order',
    });
    set((state) => ({
      qrPendingOrders: state.qrPendingOrders.filter((q) => q.id !== qrOrderId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  markQrPendingOrderAccepted: async (qrOrderId, pagerNumber) => {
    const existing = await db.qr_pending_orders.get(qrOrderId);
    if (!existing) return;
    const updated: QrPendingOrder = {
      ...existing,
      status: 'accepted',
      pager_number: pagerNumber,
    };
    await writeWithOutbox({
      table: db.qr_pending_orders,
      record: updated,
      tenantId: existing.tenant_id,
      entityType: 'qr_pending_order',
    });
    set((state) => ({
      qrPendingOrders: state.qrPendingOrders.filter((q) => q.id !== qrOrderId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  advanceKdsTicketStatus: async (kdsId, newStatus) => {
    const existing = get().kdsTickets.find((k) => k.id === kdsId);
    if (!existing) return null;
    const nowIso = new Date().toISOString();
    const updated: KdsTicket = {
      ...existing,
      status: newStatus,
      ready_at: newStatus === 'ready' ? nowIso : existing.ready_at,
      completed_at: newStatus === 'completed' ? nowIso : newStatus === 'ready' || newStatus === 'preparing' || newStatus === 'pending' ? null : existing.completed_at,
      last_ring_at: newStatus === 'ready' ? nowIso : existing.last_ring_at,
    };

    await writeWithOutbox({
      table: db.kds_tickets,
      record: updated,
      tenantId: updated.tenant_id,
      entityType: 'kds_ticket',
    });

    set((state) => ({
      kdsTickets: state.kdsTickets.map((t) => (t.id === kdsId ? updated : t)),
    }));
    void syncPublicOrderStatusBestEffort({
      tenantId: updated.tenant_id,
      kdsTicketId: updated.id,
      pagerNumber: updated.pager_number,
      status: newStatus,
    });
    void useSyncStore.getState().refreshStats();
    return updated;
  },

  ringKdsTicketPager: async (kdsId) => {
    const existing = get().kdsTickets.find((k) => k.id === kdsId);
    if (!existing) return null;
    const nowIso = new Date().toISOString();
    const updated: KdsTicket = {
      ...existing,
      last_ring_at: nowIso,
    };
    await writeWithOutbox({
      table: db.kds_tickets,
      record: updated,
      tenantId: updated.tenant_id,
      entityType: 'kds_ticket',
    });
    set((state) => ({
      kdsTickets: state.kdsTickets.map((t) => (t.id === kdsId ? updated : t)),
    }));
    void syncPublicOrderStatusBestEffort({
      tenantId: updated.tenant_id,
      kdsTicketId: updated.id,
      pagerNumber: updated.pager_number,
      status: updated.status,
    });
    void useSyncStore.getState().refreshStats();
    return updated;
  },

  ringPagerForOrder: async (orderId) => {
    const ticket = await db.kds_tickets.where('order_id').equals(orderId).first();
    if (!ticket) return;
    const nowIso = new Date().toISOString();
    const updated: KdsTicket = {
      ...ticket,
      status: ticket.status === 'pending' || ticket.status === 'preparing' ? 'ready' : ticket.status,
      ready_at: ticket.ready_at || nowIso,
      last_ring_at: nowIso,
    };
    await writeWithOutbox({
      table: db.kds_tickets,
      record: updated,
      tenantId: updated.tenant_id,
      entityType: 'kds_ticket',
    });
    set((state) => ({
      kdsTickets: state.kdsTickets.map((t) => (t.id === updated.id ? updated : t)),
    }));
    void useSyncStore.getState().refreshStats();
  },

  resolveWaiterCall: async (callId) => {
    const existing = get().waiterCalls.find((w) => w.id === callId);
    if (!existing) return;
    const updated: WaiterCall = { ...existing, status: 'resolved' };
    await writeWithOutbox({
      table: db.waiter_calls,
      record: updated,
      tenantId: existing.tenant_id,
      entityType: 'waiter_call',
    });
    set((state) => ({
      waiterCalls: state.waiterCalls.filter((w) => w.id !== callId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  deleteFeedback: async (feedbackId, tenantId) => {
    await deleteWithOutbox({
      table: db.feedbacks,
      id: feedbackId,
      tenantId,
      entityType: 'feedback',
    });
    set((state) => ({
      feedbacks: state.feedbacks.filter((f) => f.id !== feedbackId),
    }));
    void useSyncStore.getState().refreshStats();
  },
}));
