import { create } from 'zustand';
import type {
  Category,
  Coupon,
  Customer,
  Product,
  ProductRecipe,
  RawMaterial,
  StockMovement,
} from '../contracts/types';
import { deleteWithOutbox, db, writeWithOutbox } from '../db/dexie';
import { smartTranslateFoodPhraseEn } from '../services/bilingual';
import { generateUuidV4 } from '../services/crypto';
import { normalizePhoneKey } from '../services/formatters';
import { roundMoney } from '../services/mathEngine';
import { useSyncStore } from './syncStore';

interface CatalogState {
  loading: boolean;
  loadedTenantId: string | null;
  categories: Category[];
  products: Product[];
  rawMaterials: RawMaterial[];
  productRecipes: ProductRecipe[];
  stockMovements: StockMovement[];
  coupons: Coupon[];
  customers: Customer[];

  loadCatalog: (tenantId: string, branchId?: string | null) => Promise<void>;
  clearCatalog: () => void;

  saveCategory: (params: {
    id?: string;
    tenantId: string;
    name_ar: string;
    name_en: string;
    emoji: string;
    sort_order: number;
    active: boolean;
  }) => Promise<Category>;
  deleteCategory: (categoryId: string, tenantId: string) => Promise<void>;

  saveProduct: (params: {
    product: Product;
    recipes: Array<{ material_id: string; qty_per_unit: number }>;
  }) => Promise<void>;
  deleteProduct: (productId: string, tenantId: string) => Promise<void>;
  toggleProductAvailability: (productId: string) => Promise<Product | null>;

  saveRawMaterial: (params: {
    id?: string;
    tenantId: string;
    branchId: string;
    name: string;
    category: string;
    unit: string;
    current_stock: number;
    min_threshold: number;
    unit_cost: number;
  }) => Promise<RawMaterial>;
  adjustRawMaterialStock: (params: {
    materialId: string;
    newStock: number;
    note: string;
    actorName: string;
  }) => Promise<void>;
  deleteRawMaterial: (materialId: string, tenantId: string) => Promise<void>;

  saveCoupon: (params: {
    tenantId: string;
    code: string;
    type: 'percent' | 'fixed';
    value: number;
    min_order: number;
    expires_at: string;
  }) => Promise<{ ok: boolean; error?: string; coupon?: Coupon }>;
  toggleCouponActive: (couponId: string) => Promise<void>;
  deleteCoupon: (couponId: string, tenantId: string) => Promise<void>;
  validateCouponCode: (
    rawCode: string,
    subtotal: number,
    featureAllowed: boolean
  ) => { ok: true; coupon: Coupon } | { ok: false; error: string };
  findCustomerByPhone: (phone: string) => Customer | undefined;
}

export const useCatalogStore = create<CatalogState>((set, get) => ({
  loading: false,
  loadedTenantId: null,
  categories: [],
  products: [],
  rawMaterials: [],
  productRecipes: [],
  stockMovements: [],
  coupons: [],
  customers: [],

  loadCatalog: async (tenantId, branchId = null) => {
    set({ loading: true });
    const [cats, prods, mats, recipes, movements, coupons, customers] = await Promise.all([
      db.categories.where('tenant_id').equals(tenantId).toArray(),
      db.products.where('tenant_id').equals(tenantId).toArray(),
      db.raw_materials.where('tenant_id').equals(tenantId).toArray(),
      db.product_recipes.where('tenant_id').equals(tenantId).toArray(),
      db.stock_movements.where('tenant_id').equals(tenantId).toArray(),
      db.coupons.where('tenant_id').equals(tenantId).toArray(),
      db.customers.where('tenant_id').equals(tenantId).toArray(),
    ]);

    cats.sort((a, b) => a.sort_order - b.sort_order);
    prods.sort((a, b) => a.name_ar.localeCompare(b.name_ar, 'ar'));
    const filteredMats = branchId ? mats.filter((m) => m.branch_id === branchId) : mats;
    filteredMats.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const filteredMovs = (branchId ? movements.filter((m) => m.branch_id === branchId) : movements)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 120);
    coupons.sort((a, b) => b.created_at.localeCompare(a.created_at));
    customers.sort((a, b) => b.total_spent - a.total_spent);

    set({
      loading: false,
      loadedTenantId: tenantId,
      categories: cats,
      products: prods,
      rawMaterials: filteredMats,
      productRecipes: recipes,
      stockMovements: filteredMovs,
      coupons,
      customers,
    });
  },

  clearCatalog: () => {
    set({
      loading: false,
      loadedTenantId: null,
      categories: [],
      products: [],
      rawMaterials: [],
      productRecipes: [],
      stockMovements: [],
      coupons: [],
      customers: [],
    });
  },

  saveCategory: async ({ id, tenantId, name_ar, name_en, emoji, sort_order, active }) => {
    const cleanAr = name_ar.trim();
    const record: Category = {
      id: id || generateUuidV4(),
      tenant_id: tenantId,
      name_ar: cleanAr,
      name_en: name_en.trim() || smartTranslateFoodPhraseEn(cleanAr) || cleanAr,
      emoji: emoji.trim() || '🍽️',
      sort_order,
      active,
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.categories,
      record,
      tenantId,
      entityType: 'category',
    });
    set((state) => {
      const exists = state.categories.some((c) => c.id === record.id);
      const next = exists
        ? state.categories.map((c) => (c.id === record.id ? record : c))
        : [...state.categories, record];
      next.sort((a, b) => a.sort_order - b.sort_order);
      return { categories: next };
    });
    void useSyncStore.getState().refreshStats();
    return record;
  },

  deleteCategory: async (categoryId, tenantId) => {
    await deleteWithOutbox({
      table: db.categories,
      id: categoryId,
      tenantId,
      entityType: 'category',
    });
    set((state) => ({
      categories: state.categories.filter((c) => c.id !== categoryId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  saveProduct: async ({ product, recipes }) => {
    const existingRecipes = await db.product_recipes.where('product_id').equals(product.id).toArray();
    const newRecipes: ProductRecipe[] = recipes
      .filter((r) => r.material_id && r.qty_per_unit > 0)
      .map((r) => ({
        id: generateUuidV4(),
        tenant_id: product.tenant_id,
        product_id: product.id,
        material_id: r.material_id,
        qty_per_unit: roundMoney(r.qty_per_unit, 3),
      }));

    await db.transaction('rw', [db.products, db.product_recipes, db.sync_outbox], async () => {
      await db.products.put(product);
      for (const oldR of existingRecipes) {
        await db.product_recipes.delete(oldR.id);
        await db.sync_outbox.put({
          client_event_id: generateUuidV4(),
          tenant_id: product.tenant_id,
          entity_type: 'product_recipe',
          operation: 'delete',
          payload: { id: oldR.id, tenant_id: product.tenant_id },
          status: 'pending',
          retry_count: 0,
          last_error: null,
          next_retry_at: Date.now(),
          created_at: new Date().toISOString(),
        });
      }
      if (newRecipes.length > 0) {
        await db.product_recipes.bulkPut(newRecipes);
        for (const nr of newRecipes) {
          await db.sync_outbox.put({
            client_event_id: generateUuidV4(),
            tenant_id: product.tenant_id,
            entity_type: 'product_recipe',
            operation: 'upsert',
            payload: nr as unknown as Record<string, unknown>,
            status: 'pending',
            retry_count: 0,
            last_error: null,
            next_retry_at: Date.now(),
            created_at: new Date().toISOString(),
          });
        }
      }
      await db.sync_outbox.put({
        client_event_id: generateUuidV4(),
        tenant_id: product.tenant_id,
        entity_type: 'product',
        operation: 'upsert',
        payload: product as unknown as Record<string, unknown>,
        status: 'pending',
        retry_count: 0,
        last_error: null,
        next_retry_at: Date.now(),
        created_at: new Date().toISOString(),
      });
    });

    set((state) => {
      const exists = state.products.some((p) => p.id === product.id);
      const nextProds = exists
        ? state.products.map((p) => (p.id === product.id ? product : p))
        : [...state.products, product];
      nextProds.sort((a, b) => a.name_ar.localeCompare(b.name_ar, 'ar'));
      const nextRecipes = [
        ...state.productRecipes.filter((r) => r.product_id !== product.id),
        ...newRecipes,
      ];
      return { products: nextProds, productRecipes: nextRecipes };
    });
    void useSyncStore.getState().refreshStats();
  },

  deleteProduct: async (productId, tenantId) => {
    const existingRecipes = await db.product_recipes.where('product_id').equals(productId).toArray();
    for (const r of existingRecipes) {
      await deleteWithOutbox({
        table: db.product_recipes,
        id: r.id,
        tenantId,
        entityType: 'product_recipe',
      });
    }
    await deleteWithOutbox({
      table: db.products,
      id: productId,
      tenantId,
      entityType: 'product',
    });
    set((state) => ({
      products: state.products.filter((p) => p.id !== productId),
      productRecipes: state.productRecipes.filter((r) => r.product_id !== productId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  toggleProductAvailability: async (productId) => {
    const existing = get().products.find((p) => p.id === productId);
    if (!existing) return null;

    const updated: Product = {
      ...existing,
      available: !existing.available,
      updated_at: new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.products,
      record: updated,
      tenantId: existing.tenant_id,
      entityType: 'product',
    });

    set((state) => ({
      products: state.products.map((p) => (p.id === productId ? updated : p)),
    }));
    void useSyncStore.getState().refreshStats();
    return updated;
  },

  saveRawMaterial: async ({
    id,
    tenantId,
    branchId,
    name,
    category,
    unit,
    current_stock,
    min_threshold,
    unit_cost,
  }) => {
    const record: RawMaterial = {
      id: id || generateUuidV4(),
      tenant_id: tenantId,
      branch_id: branchId,
      name: name.trim(),
      category: category.trim() || 'مواد خام',
      unit: unit.trim() || 'كجم',
      current_stock: roundMoney(Math.max(0, current_stock), 3),
      min_threshold: roundMoney(Math.max(0, min_threshold), 3),
      unit_cost: roundMoney(Math.max(0, unit_cost), 3),
      updated_at: new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.raw_materials,
      record,
      tenantId,
      entityType: 'raw_material',
    });

    set((state) => {
      const exists = state.rawMaterials.some((m) => m.id === record.id);
      const next = exists
        ? state.rawMaterials.map((m) => (m.id === record.id ? record : m))
        : [...state.rawMaterials, record];
      next.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      return { rawMaterials: next };
    });
    void useSyncStore.getState().refreshStats();
    return record;
  },

  adjustRawMaterialStock: async ({ materialId, newStock, note, actorName }) => {
    const mat = get().rawMaterials.find((m) => m.id === materialId);
    if (!mat) return;
    const cleanNew = roundMoney(Math.max(0, newStock), 3);
    const delta = roundMoney(cleanNew - (Number(mat.current_stock) || 0), 3);
    const nowIso = new Date().toISOString();

    const updatedMat: RawMaterial = {
      ...mat,
      current_stock: cleanNew,
      updated_at: nowIso,
    };

    const movement: StockMovement = {
      id: generateUuidV4(),
      tenant_id: mat.tenant_id,
      branch_id: mat.branch_id,
      material_id: mat.id,
      material_name: mat.name,
      unit: mat.unit,
      delta_qty: delta,
      balance_after: cleanNew,
      reason_type: 'manual_adjust',
      ref_id: 'ADJ',
      actor_name: actorName,
      note: note.trim() || 'جرد وتعديل مخزون يدوي',
      created_at: nowIso,
    };

    await db.transaction('rw', [db.raw_materials, db.stock_movements, db.sync_outbox], async () => {
      await db.raw_materials.put(updatedMat);
      await db.stock_movements.put(movement);
      await db.sync_outbox.put({
        client_event_id: generateUuidV4(),
        tenant_id: mat.tenant_id,
        entity_type: 'raw_material',
        operation: 'upsert',
        payload: updatedMat as unknown as Record<string, unknown>,
        status: 'pending',
        retry_count: 0,
        last_error: null,
        next_retry_at: Date.now(),
        created_at: nowIso,
      });
      await db.sync_outbox.put({
        client_event_id: generateUuidV4(),
        tenant_id: mat.tenant_id,
        entity_type: 'stock_movement',
        operation: 'upsert',
        payload: movement as unknown as Record<string, unknown>,
        status: 'pending',
        retry_count: 0,
        last_error: null,
        next_retry_at: Date.now(),
        created_at: nowIso,
      });
    });

    set((state) => ({
      rawMaterials: state.rawMaterials.map((m) => (m.id === materialId ? updatedMat : m)),
      stockMovements: [movement, ...state.stockMovements].slice(0, 120),
    }));
    void useSyncStore.getState().refreshStats();
  },

  deleteRawMaterial: async (materialId, tenantId) => {
    await deleteWithOutbox({
      table: db.raw_materials,
      id: materialId,
      tenantId,
      entityType: 'raw_material',
    });
    set((state) => ({
      rawMaterials: state.rawMaterials.filter((m) => m.id !== materialId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  saveCoupon: async ({ tenantId, code, type, value, min_order, expires_at }) => {
    const cleanCode = code.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanCode) return { ok: false, error: 'أدخل كود الخصم' };

    const duplicate = get().coupons.some((c) => c.code.toUpperCase() === cleanCode);
    if (duplicate) return { ok: false, error: '⚠️ هذا الكود مسجّل مسبقاً' };

    const numericVal =
      type === 'percent' ? Math.min(100, Math.max(0.5, value)) : roundMoney(Math.max(0.5, value));
    const coupon: Coupon = {
      id: generateUuidV4(),
      tenant_id: tenantId,
      code: cleanCode,
      type,
      value: numericVal,
      min_order: roundMoney(Math.max(0, min_order)),
      expires_at: expires_at.trim(),
      active: true,
      uses_count: 0,
      created_at: new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.coupons,
      record: coupon,
      tenantId,
      entityType: 'coupon',
    });

    set((state) => ({ coupons: [coupon, ...state.coupons] }));
    void useSyncStore.getState().refreshStats();
    return { ok: true, coupon };
  },

  toggleCouponActive: async (couponId) => {
    const existing = get().coupons.find((c) => c.id === couponId);
    if (!existing) return;
    const updated: Coupon = { ...existing, active: !existing.active };
    await writeWithOutbox({
      table: db.coupons,
      record: updated,
      tenantId: existing.tenant_id,
      entityType: 'coupon',
    });
    set((state) => ({
      coupons: state.coupons.map((c) => (c.id === couponId ? updated : c)),
    }));
    void useSyncStore.getState().refreshStats();
  },

  deleteCoupon: async (couponId, tenantId) => {
    await deleteWithOutbox({
      table: db.coupons,
      id: couponId,
      tenantId,
      entityType: 'coupon',
    });
    set((state) => ({
      coupons: state.coupons.filter((c) => c.id !== couponId),
    }));
    void useSyncStore.getState().refreshStats();
  },

  validateCouponCode: (rawCode, subtotal, featureAllowed) => {
    if (!featureAllowed) {
      return { ok: false, error: 'أكواد الخصم غير مفعلة في الباقة الحالية' };
    }
    const clean = String(rawCode || '').trim().toUpperCase();
    if (!clean) return { ok: false, error: 'أدخل كود الخصم أولاً' };

    const cpn = get().coupons.find((c) => c.code.toUpperCase() === clean);
    if (!cpn) return { ok: false, error: 'كود الخصم غير صحيح أو غير موجود' };
    if (!cpn.active) return { ok: false, error: 'هذا الكود متوقف حالياً' };

    if (cpn.expires_at) {
      const expTs = new Date(`${cpn.expires_at}T23:59:59`).getTime();
      if (!Number.isNaN(expTs) && Date.now() > expTs) {
        return { ok: false, error: 'انتهت صلاحية كود الخصم' };
      }
    }

    if (subtotal < (Number(cpn.min_order) || 0)) {
      return { ok: false, error: `الحد الأدنى للطلب لهذا الكود هو ${cpn.min_order}` };
    }

    return { ok: true, coupon: cpn };
  },

  findCustomerByPhone: (phone) => {
    const key = normalizePhoneKey(phone);
    if (!key) return undefined;
    return get().customers.find((c) => normalizePhoneKey(c.phone) === key);
  },
}));
