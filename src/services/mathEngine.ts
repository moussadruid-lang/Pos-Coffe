import {
  CURRENCY_MAP,
  ZATCA_GENESIS_PIH,
  type CurrencyCode,
  type CurrencyInfo,
  type VatMode,
} from '../contracts/constants';
import type {
  CreditNote,
  CreditNoteItem,
  Order,
  OrderItem,
  ProductRecipe,
  Purchase,
  RawMaterial,
  Shift,
  ShiftSnapshot,
  Expense,
  Tenant,
  Branch,
} from '../contracts/types';

/**
 * Pure Financial, Tax, BOM, Shift, Accounting, and ZATCA Calculation Engine.
 * Single source of truth imported across POS, KDS, Management, Shifts, and QR Menu.
 */

export function getCurrencyInfo(code?: CurrencyCode | string, symbolFallback?: string): CurrencyInfo {
  if (code && code in CURRENCY_MAP) {
    return CURRENCY_MAP[code as CurrencyCode];
  }
  if (symbolFallback) {
    const sym = String(symbolFallback).trim();
    const match = Object.values(CURRENCY_MAP).find(
      (c) => c.symbol === sym || c.code === sym.toUpperCase()
    );
    if (match) return match;
  }
  return CURRENCY_MAP.SAR;
}

/**
 * Epsilon-safe currency rounding avoiding IEEE-754 floating-point drift (e.g. 0.1 + 0.2).
 */
export function roundMoney(val: number | string | null | undefined, decimals = 2): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const safeDecimals = Math.max(0, Math.min(4, Math.floor(decimals)));
  const factor = Math.pow(10, safeDecimals);
  const rounded = Math.round((num + Number.EPSILON) * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

export function formatAmountNumber(
  amount: number | string | null | undefined,
  currencyCode: CurrencyCode | string = 'SAR',
  decimalsOverride?: number
): string {
  const info = getCurrencyInfo(currencyCode);
  const decimals = decimalsOverride ?? info.decimals;
  const rounded = roundMoney(amount, decimals);
  if (decimals === 0) {
    return Math.round(rounded).toLocaleString('en-US');
  }
  return rounded.toFixed(decimals);
}

export function formatMoney(
  amount: number | string | null | undefined,
  currencyCode: CurrencyCode | string = 'SAR',
  symbolOverride?: string,
  decimalsOverride?: number
): string {
  const info = getCurrencyInfo(currencyCode, symbolOverride);
  const symbol = (symbolOverride || info.symbol).trim();
  return `${formatAmountNumber(amount, info.code, decimalsOverride ?? info.decimals)} ${symbol}`;
}

export interface TaxBreakdown {
  baseAmount: number;
  vatAmount: number;
  grandTotal: number;
}

export function calculateTaxBreakdown(
  netSubtotalAfterDiscount: number,
  vatMode: VatMode,
  vatRate: number,
  decimals = 2
): TaxBreakdown {
  const amount = roundMoney(Math.max(0, Number(netSubtotalAfterDiscount) || 0), decimals);
  const rate = Math.max(0, Number(vatRate) || 0);

  if (vatMode === 'none' || rate <= 0) {
    return {
      baseAmount: amount,
      vatAmount: 0,
      grandTotal: amount,
    };
  }

  if (vatMode === 'inclusive') {
    const baseAmount = roundMoney(amount / (1 + rate / 100), decimals);
    const vatAmount = roundMoney(amount - baseAmount, decimals);
    return {
      baseAmount,
      vatAmount,
      grandTotal: amount,
    };
  }

  // exclusive
  const vatAmount = roundMoney(amount * (rate / 100), decimals);
  return {
    baseAmount: amount,
    vatAmount,
    grandTotal: roundMoney(amount + vatAmount, decimals),
  };
}

export interface ComputedOrderTotals {
  rawSubtotal: number;
  manualDiscount: number;
  couponDiscount: number;
  loyaltyDiscount: number;
  totalDiscount: number;
  afterDiscount: number;
  baseAmount: number;
  vatAmount: number;
  grandTotal: number;
  totalCost: number;
  netProfit: number;
}

export function computeEffectiveManualDiscount(
  rawSubtotal: number,
  discountMode: 'fixed' | 'percent',
  discountValue: number,
  decimals = 2
): number {
  const sub = Math.max(0, Number(rawSubtotal) || 0);
  const val = Math.max(0, Number(discountValue) || 0);
  if (discountMode === 'percent') {
    const pct = Math.min(100, val);
    return roundMoney(sub * (pct / 100), decimals);
  }
  return roundMoney(Math.min(sub, val), decimals);
}

export function computeCouponDiscountAmount(
  coupon: { type: 'percent' | 'fixed'; value: number; min_order: number } | null | undefined,
  subtotal: number,
  decimals = 2
): number {
  if (!coupon) return 0;
  const sub = Math.max(0, Number(subtotal) || 0);
  if (sub < (Number(coupon.min_order) || 0)) return 0;
  if (coupon.type === 'percent') {
    return roundMoney(sub * (Math.min(100, Math.max(0, coupon.value)) / 100), decimals);
  }
  return roundMoney(Math.min(sub, Math.max(0, coupon.value)), decimals);
}

export function computeOrderTotals(params: {
  items: Array<{ qty: number; unit_price: number; unit_cost: number }>;
  discountMode?: 'fixed' | 'percent';
  discountValue?: number;
  couponDiscount?: number;
  loyaltyDiscount?: number;
  vatMode: VatMode;
  vatRate: number;
  decimals?: number;
}): ComputedOrderTotals {
  const decimals = params.decimals ?? 2;
  const rawSubtotal = roundMoney(
    params.items.reduce(
      (sum, item) => sum + roundMoney((Number(item.unit_price) || 0) * (Number(item.qty) || 0), decimals),
      0
    ),
    decimals
  );

  const manualDiscount = computeEffectiveManualDiscount(
    rawSubtotal,
    params.discountMode ?? 'fixed',
    params.discountValue ?? 0,
    decimals
  );
  const couponDiscount = roundMoney(Math.max(0, params.couponDiscount ?? 0), decimals);
  const loyaltyDiscount = roundMoney(Math.max(0, params.loyaltyDiscount ?? 0), decimals);

  const totalDiscount = roundMoney(
    Math.min(rawSubtotal, manualDiscount + couponDiscount + loyaltyDiscount),
    decimals
  );
  const afterDiscount = Math.max(0, roundMoney(rawSubtotal - totalDiscount, decimals));
  const tax = calculateTaxBreakdown(afterDiscount, params.vatMode, params.vatRate, decimals);

  const totalCost = roundMoney(
    params.items.reduce(
      (sum, item) => sum + roundMoney((Number(item.unit_cost) || 0) * (Number(item.qty) || 0), decimals),
      0
    ),
    decimals
  );
  const netProfit = roundMoney(tax.baseAmount - totalCost, decimals);

  return {
    rawSubtotal,
    manualDiscount,
    couponDiscount,
    loyaltyDiscount,
    totalDiscount,
    afterDiscount,
    baseAmount: tax.baseAmount,
    vatAmount: tax.vatAmount,
    grandTotal: tax.grandTotal,
    totalCost,
    netProfit,
  };
}

export function computeSplitPayment(
  grandTotal: number,
  editedAmount: number,
  editedSide: 'cash' | 'card',
  decimals = 2
): { cashPaid: number; cardPaid: number } {
  const total = roundMoney(Math.max(0, grandTotal), decimals);
  const clamped = roundMoney(Math.min(total, Math.max(0, Number(editedAmount) || 0)), decimals);
  if (editedSide === 'cash') {
    return { cashPaid: clamped, cardPaid: roundMoney(Math.max(0, total - clamped), decimals) };
  }
  return { cashPaid: roundMoney(Math.max(0, total - clamped), decimals), cardPaid: clamped };
}

export function computeCashChange(grandTotal: number, cashReceived: number, decimals = 2): number {
  const total = roundMoney(Math.max(0, grandTotal), decimals);
  const received = roundMoney(Math.max(0, cashReceived), decimals);
  if (received <= 0 || received <= total) return 0;
  return roundMoney(received - total, decimals);
}

export interface OrderReturnSummary {
  returnedAmount: number;
  returnedQtyByKey: Record<string, number>;
  isFullyReturned: boolean;
}

export function getOrderItemKey(item: Pick<OrderItem, 'cart_key' | 'product_id'>, idx: number): string {
  return item.cart_key || `${item.product_id}_${idx}`;
}

export function getOrderReturnSummary(
  order: Pick<Order, 'id' | 'items'> | undefined,
  creditNotes: CreditNote[],
  decimals = 2
): OrderReturnSummary {
  if (!order) {
    return { returnedAmount: 0, returnedQtyByKey: {}, isFullyReturned: false };
  }
  const matching = creditNotes.filter((r) => r.original_order_id === order.id);
  const returnedQtyByKey: Record<string, number> = {};
  let returnedAmount = 0;

  for (const note of matching) {
    returnedAmount = roundMoney(returnedAmount + (Number(note.total) || 0), decimals);
    for (const item of note.items || []) {
      const key = item.item_key || item.product_id;
      returnedQtyByKey[key] = (returnedQtyByKey[key] || 0) + (Number(item.qty) || 0);
    }
  }

  let totalOrigQty = 0;
  let totalRetQty = 0;
  (order.items || []).forEach((item, idx) => {
    const key = getOrderItemKey(item, idx);
    totalOrigQty += Number(item.qty) || 0;
    totalRetQty += returnedQtyByKey[key] || 0;
  });

  return {
    returnedAmount,
    returnedQtyByKey,
    isFullyReturned: totalOrigQty > 0 && totalRetQty >= totalOrigQty,
  };
}

export interface DraftReturnRow {
  item_key: string;
  product_id: string;
  name_ar: string;
  name_en: string;
  emoji: string;
  unit_price: number;
  unit_cost: number;
  max_qty: number;
  return_qty: number;
}

export function computeReturnTotalsForOrder(
  order: Pick<Order, 'subtotal' | 'discount_amount' | 'vat_amount' | 'total'>,
  draftItems: Array<Pick<DraftReturnRow, 'unit_price' | 'unit_cost' | 'return_qty' | 'max_qty'>>,
  decimals = 2
): {
  returnedSubtotal: number;
  discountShare: number;
  vatAmount: number;
  totalRefund: number;
  totalCost: number;
} {
  const safeQty = (r: Pick<DraftReturnRow, 'return_qty' | 'max_qty'>) =>
    Math.max(0, Math.min(r.max_qty, Math.floor(Number(r.return_qty) || 0)));

  const returnedSubtotal = roundMoney(
    draftItems.reduce((sum, r) => sum + roundMoney(r.unit_price * safeQty(r), decimals), 0),
    decimals
  );

  const origSub = Number(order.subtotal) || 0;
  const origDisc = Number(order.discount_amount) || 0;
  const discountRatio = origSub > 0 ? origDisc / origSub : 0;
  const discountShare = roundMoney(returnedSubtotal * discountRatio, decimals);
  const afterDiscount = Math.max(0, roundMoney(returnedSubtotal - discountShare, decimals));

  const origAfterDisc = Math.max(0, roundMoney(origSub - origDisc, decimals));
  const origVat = Number(order.vat_amount) || 0;
  const origTotal = Number(order.total) || 0;

  let vatAmount = 0;
  let totalRefund = afterDiscount;

  if (origVat > 0 && origAfterDisc > 0) {
    // Detect inclusive vs exclusive from original order totals
    const isInclusive = Math.abs(origTotal - origAfterDisc) < 0.05;
    if (isInclusive) {
      vatAmount = roundMoney(afterDiscount * (origVat / origTotal), decimals);
      totalRefund = afterDiscount;
    } else {
      vatAmount = roundMoney(afterDiscount * (origVat / origAfterDisc), decimals);
      totalRefund = roundMoney(afterDiscount + vatAmount, decimals);
    }
  }

  const totalCost = roundMoney(
    draftItems.reduce((sum, r) => sum + roundMoney(r.unit_cost * safeQty(r), decimals), 0),
    decimals
  );

  return {
    returnedSubtotal,
    discountShare,
    vatAmount,
    totalRefund,
    totalCost,
  };
}

export function buildCreditNoteItemsFromDraft(draftItems: DraftReturnRow[]): CreditNoteItem[] {
  return draftItems
    .filter((r) => Math.floor(Number(r.return_qty) || 0) > 0)
    .map((r) => ({
      item_key: r.item_key,
      product_id: r.product_id,
      name_ar: r.name_ar,
      name_en: r.name_en,
      emoji: r.emoji,
      qty: Math.min(r.max_qty, Math.floor(Number(r.return_qty) || 0)),
      unit_price: r.unit_price,
      unit_cost: r.unit_cost,
    }));
}

export function computeShiftMetrics(
  shift: Shift,
  orders: Order[],
  creditNotes: CreditNote[],
  decimals = 2
): ShiftSnapshot {
  if (shift.status === 'closed' && shift.z_snapshot) {
    return shift.z_snapshot;
  }

  const shiftOrders = orders.filter((o) => o.shift_id === shift.id);
  const shiftReturns = creditNotes.filter((r) => r.shift_id === shift.id);

  let cashSales = 0;
  let cardSales = 0;
  let totalVatCollected = 0;
  let totalDiscounts = 0;
  let totalSalesWithVat = 0;

  for (const o of shiftOrders) {
    const tot = Number(o.total) || 0;
    totalSalesWithVat = roundMoney(totalSalesWithVat + tot, decimals);
    totalVatCollected = roundMoney(totalVatCollected + (Number(o.vat_amount) || 0), decimals);
    totalDiscounts = roundMoney(totalDiscounts + (Number(o.discount_amount) || 0), decimals);
    if (o.payment_method === 'split') {
      cashSales = roundMoney(cashSales + (Number(o.cash_paid) || 0), decimals);
      cardSales = roundMoney(cardSales + (Number(o.card_paid) || 0), decimals);
    } else if (o.payment_method === 'cash') {
      cashSales = roundMoney(cashSales + tot, decimals);
    } else {
      cardSales = roundMoney(cardSales + tot, decimals);
    }
  }

  let cashRefunds = 0;
  let cardRefunds = 0;
  let totalRefundVat = 0;
  for (const r of shiftReturns) {
    const tot = Number(r.total) || 0;
    totalRefundVat = roundMoney(totalRefundVat + (Number(r.vat_amount) || 0), decimals);
    if (r.refund_method === 'cash') cashRefunds = roundMoney(cashRefunds + tot, decimals);
    else cardRefunds = roundMoney(cardRefunds + tot, decimals);
  }

  let totalCashIn = 0;
  let totalCashOut = 0;
  for (const m of shift.cash_movements || []) {
    if (m.type === 'in') totalCashIn = roundMoney(totalCashIn + (Number(m.amount) || 0), decimals);
    else totalCashOut = roundMoney(totalCashOut + (Number(m.amount) || 0), decimals);
  }

  const openingCash = roundMoney(shift.opening_cash, decimals);
  const expectedCash = roundMoney(
    openingCash + cashSales + totalCashIn - cashRefunds - totalCashOut,
    decimals
  );

  return {
    orders_count: shiftOrders.length,
    returns_count: shiftReturns.length,
    opening_cash: openingCash,
    cash_sales: cashSales,
    card_sales: cardSales,
    total_sales_with_vat: totalSalesWithVat,
    net_sales_with_vat: roundMoney(totalSalesWithVat - cashRefunds - cardRefunds, decimals),
    total_vat_collected: roundMoney(totalVatCollected - totalRefundVat, decimals),
    total_discounts: totalDiscounts,
    cash_refunds: cashRefunds,
    card_refunds: cardRefunds,
    total_cash_in: totalCashIn,
    total_cash_out: totalCashOut,
    expected_cash: expectedCash,
  };
}

export interface ManagementKpis {
  netSalesExVat: number;
  grossCollectionsWithVat: number;
  outputVat: number;
  inputVat: number;
  netVatDue: number;
  totalCogs: number;
  grossProductProfit: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  foodCostPct: number;
  expensePct: number;
  totalPiecesSold: number;
  avgTicketWithVat: number;
  totalReturnsWithVat: number;
  periodPurchasesTotal: number;
  periodPurchasesPaid: number;
  periodPurchasesRemaining: number;
  actualPurchaseCashOut: number;
  netOperatingCashflow: number;
}

export function computeManagementKpis(params: {
  orders: Order[];
  creditNotes: CreditNote[];
  expenses: Expense[];
  purchasesInPeriod: Purchase[];
  allPurchasesForCashflow?: Purchase[];
  isDateInPeriod?: (dateStr: string) => boolean;
  decimals?: number;
}): ManagementKpis {
  const decimals = params.decimals ?? 2;

  let netSalesExVat = 0;
  let grossCollectionsWithVat = 0;
  let outputVat = 0;
  let totalCogs = 0;
  let totalPiecesSold = 0;

  for (const ord of params.orders) {
    const ordTotal = Number(ord.total) || 0;
    const ordVat = Number(ord.vat_amount) || 0;
    const ordNet = Math.max(0, roundMoney(ordTotal - ordVat, decimals));
    netSalesExVat = roundMoney(netSalesExVat + ordNet, decimals);
    grossCollectionsWithVat = roundMoney(grossCollectionsWithVat + ordTotal, decimals);
    outputVat = roundMoney(outputVat + ordVat, decimals);
    totalCogs = roundMoney(totalCogs + (Number(ord.total_cost) || 0), decimals);
    for (const item of ord.items || []) {
      totalPiecesSold += Number(item.qty) || 0;
    }
  }

  let totalReturnsWithVat = 0;
  for (const ret of params.creditNotes) {
    const retTotal = Number(ret.total) || 0;
    const retVat = Number(ret.vat_amount) || 0;
    const retNet = Math.max(0, roundMoney(retTotal - retVat, decimals));
    totalReturnsWithVat = roundMoney(totalReturnsWithVat + retTotal, decimals);
    netSalesExVat = roundMoney(netSalesExVat - retNet, decimals);
    grossCollectionsWithVat = roundMoney(grossCollectionsWithVat - retTotal, decimals);
    outputVat = roundMoney(outputVat - retVat, decimals);
    totalCogs = roundMoney(totalCogs - (Number(ret.total_cost) || 0), decimals);
    for (const item of ret.items || []) {
      totalPiecesSold -= Number(item.qty) || 0;
    }
  }

  const totalExpenses = roundMoney(
    params.expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0),
    decimals
  );
  const grossProductProfit = roundMoney(netSalesExVat - totalCogs, decimals);
  const netProfit = roundMoney(grossProductProfit - totalExpenses, decimals);

  const profitMarginPct = netSalesExVat > 0 ? Math.round((netProfit / netSalesExVat) * 100) : 0;
  const foodCostPct = netSalesExVat > 0 ? Math.round((totalCogs / netSalesExVat) * 100) : 0;
  const expensePct = netSalesExVat > 0 ? Math.round((totalExpenses / netSalesExVat) * 100) : 0;
  const avgTicketWithVat =
    params.orders.length > 0 ? roundMoney(grossCollectionsWithVat / params.orders.length, decimals) : 0;

  const periodPurchasesTotal = roundMoney(
    params.purchasesInPeriod.reduce((s, p) => s + (Number(p.total) || 0), 0),
    decimals
  );
  const periodPurchasesPaid = roundMoney(
    params.purchasesInPeriod.reduce((s, p) => s + (Number(p.paid_amount) || 0), 0),
    decimals
  );
  const periodPurchasesRemaining = roundMoney(
    params.purchasesInPeriod.reduce((s, p) => s + (Number(p.remaining_amount) || 0), 0),
    decimals
  );
  const inputVat = roundMoney(
    params.purchasesInPeriod.reduce((s, p) => s + (Number(p.vat_amount) || 0), 0),
    decimals
  );
  const netVatDue = roundMoney(outputVat - inputVat, decimals);

  const cashflowSource = params.allPurchasesForCashflow ?? params.purchasesInPeriod;
  let actualPurchaseCashOut = 0;
  for (const pur of cashflowSource) {
    for (const pay of pur.payments || []) {
      if (!params.isDateInPeriod || params.isDateInPeriod(pay.date)) {
        actualPurchaseCashOut = roundMoney(actualPurchaseCashOut + (Number(pay.amount) || 0), decimals);
      }
    }
  }

  const netOperatingCashflow = roundMoney(
    grossCollectionsWithVat - actualPurchaseCashOut - totalExpenses,
    decimals
  );

  return {
    netSalesExVat,
    grossCollectionsWithVat,
    outputVat,
    inputVat,
    netVatDue,
    totalCogs,
    grossProductProfit,
    totalExpenses,
    netProfit,
    profitMarginPct,
    foodCostPct,
    expensePct,
    totalPiecesSold,
    avgTicketWithVat,
    totalReturnsWithVat,
    periodPurchasesTotal,
    periodPurchasesPaid,
    periodPurchasesRemaining,
    actualPurchaseCashOut,
    netOperatingCashflow,
  };
}

export function calculateRecipeBomCost(
  recipe: Array<Pick<ProductRecipe, 'material_id' | 'qty_per_unit'>>,
  materials: RawMaterial[],
  decimals = 2
): number {
  const sum = recipe.reduce((acc, ing) => {
    const mat = materials.find((m) => m.id === ing.material_id);
    if (!mat) return acc;
    return acc + (Number(ing.qty_per_unit) || 0) * (Number(mat.unit_cost) || 0);
  }, 0);
  return roundMoney(sum, decimals);
}

export function calculateMaxProduciblePortions(
  recipe: Array<Pick<ProductRecipe, 'material_id' | 'qty_per_unit'>>,
  materials: RawMaterial[]
): number | null {
  if (!Array.isArray(recipe) || recipe.length === 0) return null;
  let minPortions = Infinity;
  for (const ing of recipe) {
    const mat = materials.find((m) => m.id === ing.material_id);
    const need = Number(ing.qty_per_unit) || 0;
    if (!mat || need <= 0) continue;
    const possible = Math.floor((Number(mat.current_stock) || 0) / need);
    if (possible < minPortions) minPortions = possible;
  }
  return minPortions === Infinity ? null : minPortions;
}

/**
 * Real ZATCA Phase 1 TLV (Tag-Length-Value) UTF-8 Base64 Generator.
 * Supports Arabic & multi-byte UTF-8 seller names cleanly.
 */
export function generateZatcaTlvBase64(
  sellerName: string,
  vatNumber: string,
  isoTimestamp: string,
  totalWithVat: number,
  vatAmount: number
): string {
  const encoder = new TextEncoder();
  const fields: Array<[number, string]> = [
    [1, String(sellerName || 'Store')],
    [2, String(vatNumber || '300000000000003')],
    [3, String(isoTimestamp || new Date().toISOString())],
    [4, roundMoney(totalWithVat, 2).toFixed(2)],
    [5, roundMoney(vatAmount, 2).toFixed(2)],
  ];

  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  for (const [tag, val] of fields) {
    const valBytes = encoder.encode(val);
    const len = Math.min(255, valBytes.length);
    const chunk = new Uint8Array(2 + len);
    chunk[0] = tag;
    chunk[1] = len;
    chunk.set(valBytes.subarray(0, len), 2);
    chunks.push(chunk);
    totalLen += chunk.length;
  }

  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.length;
  }

  let binary = '';
  for (let i = 0; i < combined.length; i++) {
    binary += String.fromCharCode(combined[i]);
  }
  return btoa(binary);
}

export function decodeZatcaTlvBase64(base64: string): Record<number, string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const decoder = new TextDecoder();
  const result: Record<number, string> = {};
  let idx = 0;
  while (idx + 2 <= bytes.length) {
    const tag = bytes[idx];
    const len = bytes[idx + 1];
    const end = Math.min(bytes.length, idx + 2 + len);
    result[tag] = decoder.decode(bytes.subarray(idx + 2, end));
    idx = end;
  }
  return result;
}

export function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function computeSha256Base64(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(String(text || ''));
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const arr = new Uint8Array(digest);
    let bin = '';
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }
  // Non-WebCrypto deterministic fallback for restricted test/runtime contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return btoa(
    ('00000000' + (h1 >>> 0).toString(16)).slice(-8) +
      ('00000000' + (h2 >>> 0).toString(16)).slice(-8) +
      '_' +
      bytes.length
  );
}

export function buildZatcaUbl21Xml(params: {
  docNumber: string;
  originalInvoiceNumber?: string;
  createdAt: string;
  total: number;
  vatAmount: number;
  items: Array<{ name_ar: string; qty: number; unit_price: number }>;
  typeCode: '388' | '381';
  uuid: string;
  icv: number;
  pih: string;
  tenant: Pick<Tenant, 'name_ar' | 'vat_number' | 'cr_number' | 'address' | 'currency_code' | 'zatca_config'>;
  branch?: Pick<Branch, 'name' | 'address'> | null;
}): string {
  const { tenant, branch, typeCode, uuid, icv, pih } = params;
  const curr = getCurrencyInfo(tenant.currency_code);
  const currencyCode = curr.code;
  const countryCode = curr.countryCode;
  const decimals = curr.decimals;
  const ts = new Date(params.createdAt || Date.now());
  const issueDate = ts.toISOString().split('T')[0];
  const issueTime = ts.toISOString().split('T')[1].slice(0, 8) + 'Z';

  const totalWithVat = roundMoney(params.total, decimals);
  const vatAmount = roundMoney(params.vatAmount, decimals);
  const taxExclusive = roundMoney(Math.max(0, totalWithVat - vatAmount), decimals);
  const vatPct = vatAmount > 0 && taxExclusive > 0 ? roundMoney((vatAmount / taxExclusive) * 100, 2) : 0;

  const tlvQr = generateZatcaTlvBase64(
    tenant.name_ar,
    tenant.vat_number || '300000000000003',
    ts.toISOString(),
    totalWithVat,
    vatAmount
  );

  const z2 = tenant.zatca_config;
  const billingRefXml =
    typeCode === '381'
      ? `  <cac:BillingReference>
    <cac:InvoiceDocumentReference>
      <cbc:ID>${escapeXml(params.originalInvoiceNumber || '')}</cbc:ID>
    </cac:InvoiceDocumentReference>
  </cac:BillingReference>
`
      : '';

  const linesXml = (params.items || [])
    .map((item, idx) => {
      const lineExt = roundMoney((Number(item.unit_price) || 0) * (Number(item.qty) || 0), 2);
      const lineTax = roundMoney(lineExt * (vatPct / 100), 2);
      const lineRounding = roundMoney(lineExt + lineTax, 2);
      return `  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">${Number(item.qty) || 0}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${currencyCode}">${lineExt.toFixed(2)}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${currencyCode}">${lineTax.toFixed(2)}</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="${currencyCode}">${lineRounding.toFixed(2)}</cbc:RoundingAmount>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${escapeXml(item.name_ar)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${vatPct > 0 ? 'S' : 'Z'}</cbc:ID>
        <cbc:Percent>${vatPct.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${currencyCode}">${(Number(item.unit_price) || 0).toFixed(2)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${escapeXml(params.docNumber)}</cbc:ID>
  <cbc:UUID>${escapeXml(uuid)}</cbc:UUID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cbc:IssueTime>${issueTime}</cbc:IssueTime>
  <cbc:InvoiceTypeCode name="0200000">${typeCode}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${currencyCode}</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>${currencyCode}</cbc:TaxCurrencyCode>
${billingRefXml}  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>${icv}</cbc:UUID>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>PIH</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(pih)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>QR</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(tlvQr)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID schemeID="CRN">${escapeXml(tenant.cr_number || '1010000000')}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PostalAddress>
        <cbc:StreetName>${escapeXml(z2?.street || tenant.address || 'Main St')}</cbc:StreetName>
        <cbc:BuildingNumber>${escapeXml(z2?.building || '1234')}</cbc:BuildingNumber>
        <cbc:CitySubdivisionName>${escapeXml(z2?.district || branch?.name || 'Central')}</cbc:CitySubdivisionName>
        <cbc:CityName>${escapeXml(z2?.city || 'Riyadh')}</cbc:CityName>
        <cbc:PostalZone>${escapeXml(z2?.postal_code || '12345')}</cbc:PostalZone>
        <cac:Country><cbc:IdentificationCode>${escapeXml(countryCode)}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(tenant.vat_number || '300000000000003')}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${escapeXml(tenant.name_ar)}</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${currencyCode}">${vatAmount.toFixed(2)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${currencyCode}">${taxExclusive.toFixed(2)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${currencyCode}">${vatAmount.toFixed(2)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>${vatPct > 0 ? 'S' : 'Z'}</cbc:ID>
        <cbc:Percent>${vatPct.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${currencyCode}">${taxExclusive.toFixed(2)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${currencyCode}">${taxExclusive.toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${currencyCode}">${totalWithVat.toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${currencyCode}">${totalWithVat.toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${linesXml}
</Invoice>`;
}

export function verifyZatcaHashChain(
  docs: Array<{ number: string; zatca_icv: number | null; zatca_pih: string | null; zatca_hash: string | null }>,
  genesisPih = ZATCA_GENESIS_PIH
): { valid: boolean; count: number; brokenAtIcv?: number; brokenDocNumber?: string } {
  const stamped = docs
    .filter((d) => d.zatca_icv !== null && d.zatca_pih && d.zatca_hash)
    .sort((a, b) => (a.zatca_icv ?? 0) - (b.zatca_icv ?? 0));

  if (stamped.length === 0) {
    return { valid: true, count: 0 };
  }

  let expectedPih = genesisPih;
  for (const entry of stamped) {
    if (entry.zatca_pih !== expectedPih) {
      return {
        valid: false,
        count: stamped.length,
        brokenAtIcv: entry.zatca_icv ?? undefined,
        brokenDocNumber: entry.number,
      };
    }
    expectedPih = entry.zatca_hash!;
  }
  return { valid: true, count: stamped.length };
}
