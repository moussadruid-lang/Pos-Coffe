import { create } from 'zustand';
import type { VatMode } from '../contracts/constants';
import type {
  Expense,
  Product,
  Purchase,
  PurchaseItem,
  PurchasePayment,
  RawMaterial,
  StockMovement,
  Supplier,
} from '../contracts/types';
import { deleteWithOutbox, db, writeWithOutbox } from '../db/dexie';
import { generateUuidV4 } from '../services/crypto';
import { buildSequentialNumber } from '../services/formatters';
import { calculateTaxBreakdown, roundMoney } from '../services/mathEngine';
import { useCatalogStore } from './catalogStore';
import { useSyncStore } from './syncStore';

interface FinanceState {
  loading: boolean;
  loadedKey: string | null;
  suppliers: Supplier[];
  purchases: Purchase[];
  expenses: Expense[];

  loadFinance: (tenantId: string, branchId: string | null) => Promise<void>;
  clearFinance: () => void;

  saveSupplier: (params: {
    id?: string;
    tenantId: string;
    name: string;
    phone: string;
    vat_number: string;
    notes: string;
  }) => Promise<Supplier>;
  deleteSupplier: (supplierId: string, tenantId: string) => Promise<void>;

  savePurchase: (params: {
    tenantId: string;
    branchId: string;
    purchaseDate: string;
    supplierId: string | null;
    supplierName: string;
    category: string;
    vatMode: VatMode;
    vatRate: number;
    items: PurchaseItem[];
    initialPaidAmount: number;
    paymentMethod: 'cash' | 'transfer' | 'card';
    notes: string;
    actorName: string;
    decimals?: number;
  }) => Promise<Purchase>;

  addPurchasePayment: (params: {
    purchaseId: string;
    amount: number;
    method: 'cash' | 'transfer' | 'card';
    date: string;
    note: string;
    decimals?: number;
  }) => Promise<void>;

  deletePurchase: (purchaseId: string, tenantId: string) => Promise<void>;

  saveExpense: (params: {
    id?: string;
    tenantId: string;
    branchId: string;
    title: string;
    category: string;
    amount: number;
    expense_date: string;
    notes: string;
    decimals?: number;
  }) => Promise<Expense>;

  deleteExpense: (expenseId: string, tenantId: string) => Promise<void>;
}

export const useFinanceStore = create<FinanceState>((set, get) => ({
  loading: false,
  loadedKey: null,
  suppliers: [],
  purchases: [],
  expenses: [],

  loadFinance: async (tenantId, branchId) => {
    set({ loading: true });
    const [suppliers, purchases, expenses] = await Promise.all([
      db.suppliers.where('tenant_id').equals(tenantId).toArray(),
      db.purchases.where('tenant_id').equals(tenantId).toArray(),
      db.expenses.where('tenant_id').equals(tenantId).toArray(),
    ]);

    suppliers.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const fPurchases = (branchId ? purchases.filter((p) => p.branch_id === branchId) : purchases)
      .sort((a, b) => b.purchase_date.localeCompare(a.purchase_date) || b.created_at.localeCompare(a.created_at));
    const fExpenses = (branchId ? expenses.filter((e) => e.branch_id === branchId) : expenses)
      .sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.created_at.localeCompare(a.created_at));

    set({
      loading: false,
      loadedKey: `${tenantId}:${branchId ?? 'all'}`,
      suppliers,
      purchases: fPurchases,
      expenses: fExpenses,
    });
  },

  clearFinance: () => {
    set({ loading: false, loadedKey: null, suppliers: [], purchases: [], expenses: [] });
  },

  saveSupplier: async ({ id, tenantId, name, phone, vat_number, notes }) => {
    const existing = id ? get().suppliers.find((s) => s.id === id) : undefined;
    const record: Supplier = {
      id: id || generateUuidV4(),
      tenant_id: tenantId,
      name: name.trim(),
      phone: phone.trim(),
      vat_number: vat_number.trim(),
      notes: notes.trim(),
      created_at: existing?.created_at || new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.suppliers,
      record,
      tenantId,
      entityType: 'supplier',
    });

    set((state) => {
      const exists = state.suppliers.some((s) => s.id === record.id);
      const next = exists
        ? state.suppliers.map((s) => (s.id === record.id ? record : s))
        : [...state.suppliers, record];
      next.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      return { suppliers: next };
    });
    void useSyncStore.getState().refreshStats();
    return record;
  },

  deleteSupplier: async (supplierId, tenantId) => {
    await deleteWithOutbox({
      table: db.suppliers,
      id: supplierId,
      tenantId,
      entityType: 'supplier',
    });
    set((state) => ({ suppliers: state.suppliers.filter((s) => s.id !== supplierId) }));
    void useSyncStore.getState().refreshStats();
  },

  savePurchase: async ({
    tenantId,
    branchId,
    purchaseDate,
    supplierId,
    supplierName,
    category,
    vatMode,
    vatRate,
    items,
    initialPaidAmount,
    paymentMethod,
    notes,
    actorName,
    decimals = 2,
  }) => {
    const cleanItems = items.map((it) => ({
      ...it,
      qty: roundMoney(Math.max(0.001, it.qty), 3),
      unit_cost: roundMoney(Math.max(0, it.unit_cost), 3),
      line_total: roundMoney(it.qty * it.unit_cost, decimals),
    }));

    const itemsSum = roundMoney(
      cleanItems.reduce((s, it) => s + it.line_total, 0),
      decimals
    );
    const tax = calculateTaxBreakdown(itemsSum, vatMode, vatRate, decimals);

    const paidAmt = roundMoney(Math.min(tax.grandTotal, Math.max(0, initialPaidAmount)), decimals);
    const remAmt = roundMoney(Math.max(0, tax.grandTotal - paidAmt), decimals);
    const payStatus: Purchase['payment_status'] =
      remAmt <= 0.01 ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid';

    const payments: PurchasePayment[] =
      paidAmt > 0
        ? [
            {
              id: generateUuidV4(),
              date: purchaseDate,
              amount: paidAmt,
              method: paymentMethod,
              note: 'دفعة أولية مع الفاتورة',
            },
          ]
        : [];

    const allPurchases = await db.purchases.where('tenant_id').equals(tenantId).toArray();
    const refNum = buildSequentialNumber(
      'PUR-',
      allPurchases.map((p) => p.reference_number),
      1001
    );
    const nowIso = new Date().toISOString();
    const clientEventId = generateUuidV4();

    const purchase: Purchase = {
      id: generateUuidV4(),
      client_event_id: clientEventId,
      tenant_id: tenantId,
      branch_id: branchId,
      reference_number: refNum,
      purchase_date: purchaseDate,
      supplier_id: supplierId,
      supplier_name: supplierName.trim() || 'مورد نقدي',
      category,
      vat_mode: vatMode,
      vat_rate: vatRate,
      items: cleanItems,
      subtotal: tax.baseAmount,
      vat_amount: tax.vatAmount,
      total: tax.grandTotal,
      paid_amount: paidAmt,
      remaining_amount: remAmt,
      payment_status: payStatus,
      payments,
      notes: notes.trim(),
      created_at: nowIso,
    };

    // Prepare BOM material stock additions + optional product cost updates outside transaction
    const branchMats = await db.raw_materials
      .where('[tenant_id+branch_id]')
      .equals([tenantId, branchId])
      .toArray();
    const matMap = new Map(branchMats.map((m) => [m.id, { ...m }]));
    const touchedMats = new Set<string>();
    const newMovements: StockMovement[] = [];

    const tenantProds = await db.products.where('tenant_id').equals(tenantId).toArray();
    const prodMap = new Map(tenantProds.map((p) => [p.id, { ...p }]));
    const touchedProds = new Set<string>();

    for (const item of cleanItems) {
      if (item.linked_material_id) {
        const mat = matMap.get(item.linked_material_id);
        if (mat) {
          mat.current_stock = roundMoney((Number(mat.current_stock) || 0) + item.qty, 3);
          if (item.unit_cost > 0) mat.unit_cost = item.unit_cost;
          mat.updated_at = nowIso;
          touchedMats.add(mat.id);
          newMovements.push({
            id: generateUuidV4(),
            tenant_id: tenantId,
            branch_id: branchId,
            material_id: mat.id,
            material_name: mat.name,
            unit: mat.unit,
            delta_qty: item.qty,
            balance_after: mat.current_stock,
            reason_type: 'purchase',
            ref_id: refNum,
            actor_name: actorName,
            note: `توريد مشتريات (${purchase.supplier_name})`,
            created_at: nowIso,
          });
        }
      }
      if (item.linked_product_id && item.update_product_cost && item.unit_cost > 0) {
        const prod = prodMap.get(item.linked_product_id);
        if (prod) {
          prod.cost = item.unit_cost;
          prod.updated_at = nowIso;
          touchedProds.add(prod.id);
        }
      }
    }

    const updatedMats: RawMaterial[] = Array.from(touchedMats)
      .map((id) => matMap.get(id))
      .filter((m): m is RawMaterial => Boolean(m));
    const updatedProds: Product[] = Array.from(touchedProds)
      .map((id) => prodMap.get(id))
      .filter((p): p is Product => Boolean(p));

    await db.transaction(
      'rw',
      [db.purchases, db.raw_materials, db.stock_movements, db.products, db.sync_outbox],
      async () => {
        await db.purchases.put(purchase);
        if (updatedMats.length > 0) await db.raw_materials.bulkPut(updatedMats);
        if (newMovements.length > 0) await db.stock_movements.bulkPut(newMovements);
        if (updatedProds.length > 0) await db.products.bulkPut(updatedProds);

        await db.sync_outbox.put({
          client_event_id: clientEventId,
          tenant_id: tenantId,
          entity_type: 'purchase',
          operation: 'upsert',
          payload: purchase as unknown as Record<string, unknown>,
          status: 'pending',
          retry_count: 0,
          last_error: null,
          next_retry_at: Date.now(),
          created_at: nowIso,
        });

        for (const m of updatedMats) {
          await db.sync_outbox.put({
            client_event_id: generateUuidV4(),
            tenant_id: tenantId,
            entity_type: 'raw_material',
            operation: 'upsert',
            payload: m as unknown as Record<string, unknown>,
            status: 'pending',
            retry_count: 0,
            last_error: null,
            next_retry_at: Date.now(),
            created_at: nowIso,
          });
        }

        for (const mv of newMovements) {
          await db.sync_outbox.put({
            client_event_id: generateUuidV4(),
            tenant_id: tenantId,
            entity_type: 'stock_movement',
            operation: 'upsert',
            payload: mv as unknown as Record<string, unknown>,
            status: 'pending',
            retry_count: 0,
            last_error: null,
            next_retry_at: Date.now(),
            created_at: nowIso,
          });
        }

        for (const pr of updatedProds) {
          await db.sync_outbox.put({
            client_event_id: generateUuidV4(),
            tenant_id: tenantId,
            entity_type: 'product',
            operation: 'upsert',
            payload: pr as unknown as Record<string, unknown>,
            status: 'pending',
            retry_count: 0,
            last_error: null,
            next_retry_at: Date.now(),
            created_at: nowIso,
          });
        }
      }
    );

    set((state) => ({ purchases: [purchase, ...state.purchases] }));
    if (updatedMats.length > 0 || updatedProds.length > 0) {
      await useCatalogStore.getState().loadCatalog(tenantId, branchId);
    }
    void useSyncStore.getState().refreshStats();
    return purchase;
  },

  addPurchasePayment: async ({ purchaseId, amount, method, date, note, decimals = 2 }) => {
    const existing = get().purchases.find((p) => p.id === purchaseId);
    if (!existing) return;

    const cleanPay = roundMoney(Math.min(existing.remaining_amount, Math.max(0, amount)), decimals);
    if (cleanPay <= 0) return;

    const payment: PurchasePayment = {
      id: generateUuidV4(),
      date,
      amount: cleanPay,
      method,
      note: note.trim() || 'سداد دفعة للمورد',
    };

    const nextPaid = roundMoney(existing.paid_amount + cleanPay, decimals);
    const nextRem = roundMoney(Math.max(0, existing.total - nextPaid), decimals);
    const nextStatus: Purchase['payment_status'] =
      nextRem <= 0.01 ? 'paid' : 'partial';

    const updated: Purchase = {
      ...existing,
      paid_amount: nextPaid,
      remaining_amount: nextRem,
      payment_status: nextStatus,
      payments: [...existing.payments, payment],
    };

    await writeWithOutbox({
      table: db.purchases,
      record: updated,
      tenantId: updated.tenant_id,
      entityType: 'purchase',
    });

    set((state) => ({
      purchases: state.purchases.map((p) => (p.id === purchaseId ? updated : p)),
    }));
    void useSyncStore.getState().refreshStats();
  },

  deletePurchase: async (purchaseId, tenantId) => {
    await deleteWithOutbox({
      table: db.purchases,
      id: purchaseId,
      tenantId,
      entityType: 'purchase',
    });
    set((state) => ({ purchases: state.purchases.filter((p) => p.id !== purchaseId) }));
    void useSyncStore.getState().refreshStats();
  },

  saveExpense: async ({
    id,
    tenantId,
    branchId,
    title,
    category,
    amount,
    expense_date,
    notes,
    decimals = 2,
  }) => {
    const existing = id ? get().expenses.find((e) => e.id === id) : undefined;
    const record: Expense = {
      id: id || generateUuidV4(),
      client_event_id: existing?.client_event_id || generateUuidV4(),
      tenant_id: tenantId,
      branch_id: branchId,
      title: title.trim(),
      category,
      amount: roundMoney(Math.max(0.01, amount), decimals),
      expense_date,
      notes: notes.trim(),
      created_at: existing?.created_at || new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.expenses,
      record,
      tenantId,
      entityType: 'expense',
      clientEventId: record.client_event_id,
    });

    set((state) => {
      const exists = state.expenses.some((e) => e.id === record.id);
      const next = exists
        ? state.expenses.map((e) => (e.id === record.id ? record : e))
        : [record, ...state.expenses];
      next.sort(
        (a, b) =>
          b.expense_date.localeCompare(a.expense_date) ||
          b.created_at.localeCompare(a.created_at)
      );
      return { expenses: next };
    });
    void useSyncStore.getState().refreshStats();
    return record;
  },

  deleteExpense: async (expenseId, tenantId) => {
    await deleteWithOutbox({
      table: db.expenses,
      id: expenseId,
      tenantId,
      entityType: 'expense',
    });
    set((state) => ({ expenses: state.expenses.filter((e) => e.id !== expenseId) }));
    void useSyncStore.getState().refreshStats();
  },
}));
