import { ZATCA_GENESIS_PIH, type CurrencyCode } from '../contracts/constants';
import type {
  Order,
  OrderItem,
  Product,
  ProductModifier,
  ProductRemoval,
  Shift,
  ShiftSnapshot,
  Tenant,
} from '../contracts/types';
import { smartTranslateFoodPhraseEn } from './bilingual';
import { formatAmountNumber, formatMoney, getCurrencyInfo, roundMoney } from './mathEngine';

export function formatDateTime(isoOrMs: string | number | null | undefined): string {
  if (!isoOrMs) return '--';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleString('ar-SA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeShort(isoOrMs: string | number | null | undefined): string {
  if (!isoOrMs) return '--';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleTimeString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function normalizePhoneKey(phone: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('966') && digits.length >= 12) {
    return '0' + digits.slice(3);
  }
  return digits;
}

export function normalizePhoneForWhatsApp(rawPhone: string, currencyCode: CurrencyCode = 'SAR'): string {
  let digits = String(rawPhone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 11) {
    const ccMap: Record<string, string> = {
      SA: '966',
      AE: '971',
      KW: '965',
      QA: '974',
      BH: '973',
      OM: '968',
      EG: '20',
      JO: '962',
      SY: '963',
      IQ: '964',
    };
    const info = getCurrencyInfo(currencyCode);
    const cc = ccMap[info.countryCode] || '966';
    return cc + digits.slice(1);
  }
  return digits;
}

export function buildCustomizedOrderItem(
  product: Pick<Product, 'id' | 'name_ar' | 'name_en' | 'emoji' | 'price' | 'cost'>,
  selectedModifiers: ProductModifier[] = [],
  selectedRemovals: ProductRemoval[] = [],
  itemNote = '',
  qty = 1
): OrderItem {
  const cleanNote = String(itemNote || '').trim();
  const modIds = selectedModifiers.map((m) => m.id).sort().join(',');
  const remIds = selectedRemovals.map((r) => r.id).sort().join(',');
  const cart_key =
    modIds || remIds || cleanNote
      ? `${product.id}__m:${modIds}__r:${remIds}__n:${encodeURIComponent(cleanNote)}`
      : product.id;

  const modPrice = selectedModifiers.reduce((s, m) => s + (Number(m.price) || 0), 0);
  const modCost = selectedModifiers.reduce((s, m) => s + (Number(m.cost) || 0), 0);

  return {
    cart_key,
    product_id: product.id,
    name_ar: product.name_ar,
    name_en: product.name_en || smartTranslateFoodPhraseEn(product.name_ar) || product.name_ar,
    emoji: product.emoji || '🍽️',
    qty: Math.max(1, Math.floor(Number(qty) || 1)),
    unit_price: roundMoney((Number(product.price) || 0) + modPrice, 3),
    unit_cost: roundMoney((Number(product.cost) || 0) + modCost, 3),
    modifiers: selectedModifiers,
    removals: selectedRemovals,
    item_note: cleanNote,
  };
}

export function exportCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const csvCell = (val: string | number | null | undefined) =>
    `"${String(val ?? '').replace(/"/g, '""')}"`;
  const csvContent =
    '\uFEFF' + [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function triggerElementPrint(
  elementId: string,
  widthClass: 'print-thermal-80' | 'print-thermal-58' | 'print-a4' = 'print-thermal-80'
): void {
  const target = document.getElementById(elementId);
  if (!target) {
    window.print();
    return;
  }

  // Create detached print container at document.body level so <dialog> top-layer never clips print output
  const clone = target.cloneNode(true) as HTMLElement;
  const wrapper = document.createElement('div');
  wrapper.className = `print-area-active ${widthClass}`;
  wrapper.style.position = 'fixed';
  wrapper.style.inset = '0';
  wrapper.style.zIndex = '99999';
  wrapper.style.background = '#FFFFFF';
  wrapper.style.overflow = 'visible';
  wrapper.appendChild(clone);
  document.body.appendChild(wrapper);

  window.print();

  window.setTimeout(() => {
    wrapper.remove();
  }, 400);
}

export function shareOrderWhatsApp(
  order: Order,
  tenant: Pick<Tenant, 'name_ar' | 'currency_code' | 'currency_symbol' | 'footer_note'>
): void {
  const fmt = (v: number) => formatMoney(v, tenant.currency_code, tenant.currency_symbol);
  const lines = [
    `🧾 *فاتورة ${tenant.name_ar}*`,
    `رقم الفاتورة: #${order.invoice_number}` + (order.pager_number ? ` • بيجر: ${order.pager_number}` : ''),
    order.customer_name ? `العميل: ${order.customer_name}` : '',
    '----------------',
    ...(order.items || []).map((i) => `• ${i.name_ar} ×${i.qty} = ${fmt(roundMoney(i.unit_price * i.qty))}`),
    '----------------',
    order.discount_amount > 0 ? `الخصم: -${fmt(order.discount_amount)}` : '',
    `الضريبة: ${fmt(order.vat_amount)}`,
    `*الإجمالي النهائي: ${fmt(order.total)}*`,
    '',
    tenant.footer_note || 'شكراً لزيارتكم!',
  ].filter(Boolean);

  const waPhone = normalizePhoneForWhatsApp(order.customer_phone, tenant.currency_code);
  const url = waPhone
    ? `https://wa.me/${waPhone}?text=${encodeURIComponent(lines.join('\n'))}`
    : `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function shareZReportWhatsApp(
  shift: Shift,
  metrics: ShiftSnapshot,
  tenant: Pick<Tenant, 'name_ar' | 'currency_code' | 'currency_symbol'>
): void {
  const fmt = (v: number) => formatMoney(v, tenant.currency_code, tenant.currency_symbol);
  const diff = shift.variance ?? 0;
  const diffText =
    shift.status !== 'closed'
      ? 'الوردية ما زالت مفتوحة'
      : Math.abs(diff) < 0.01
      ? 'مطابق تماماً (0.00) ✅'
      : diff < 0
      ? `عجز نقدي: ${fmt(diff)} ⚠️`
      : `زيادة نقدية: +${fmt(diff)} ℹ️`;

  const lines = [
    `📊 *تقرير إغلاق الوردية (Z-Report)*`,
    `المنشأة: ${tenant.name_ar}`,
    `رقم الوردية: ${shift.shift_number}`,
    `الكاشير: ${shift.opened_by_name}` + (shift.closed_by_name ? ` • الإغلاق: ${shift.closed_by_name}` : ''),
    '----------------',
    `🧾 عدد الفواتير: ${metrics.orders_count}`,
    `💵 مبيعات نقدية: ${fmt(metrics.cash_sales)}`,
    `💳 مبيعات شبكة/مدى: ${fmt(metrics.card_sales)}`,
    metrics.total_discounts > 0 ? `🏷️ الخصومات: ${fmt(metrics.total_discounts)}` : '',
    metrics.cash_refunds + metrics.card_refunds > 0
      ? `↩️ المرتجعات (${metrics.returns_count}): -${fmt(metrics.cash_refunds + metrics.card_refunds)}`
      : '',
    `🏛️ صافي الضريبة: ${fmt(metrics.total_vat_collected)}`,
    `*💰 صافي مبيعات الوردية: ${fmt(metrics.net_sales_with_vat)}*`,
    '----------------',
    `العهدة الافتتاحية: ${fmt(metrics.opening_cash)}`,
    metrics.total_cash_in > 0 ? `+ إيداعات: ${fmt(metrics.total_cash_in)}` : '',
    metrics.total_cash_out > 0 ? `- مسحوبات: ${fmt(metrics.total_cash_out)}` : '',
    `النقد المتوقع بالدرج: ${fmt(metrics.expected_cash)}`,
    shift.status === 'closed' && shift.actual_cash !== null
      ? `الجرد الفعلي: ${fmt(shift.actual_cash)}`
      : '',
    `المطابقة: ${diffText}`,
    shift.notes ? `ملاحظة: ${shift.notes}` : '',
  ].filter(Boolean);

  const url = `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function getCustomerLoyaltyTier(points: number): {
  label: string;
  badgeClass: string;
} {
  if (points >= 200) {
    return {
      label: '🥇 VIP ذهبي',
      badgeClass: 'bg-amber-100 text-amber-800 border border-amber-300',
    };
  }
  if (points >= 50) {
    return {
      label: '🥈 عميل مميز',
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    };
  }
  return {
    label: '🏅 عضو',
    badgeClass: 'bg-stoneBg text-gray-600 border border-gray-200',
  };
}

export function buildSequentialNumber(prefix: string, existingNumbers: string[], base = 1001): string {
  let maxNum = base - 1;
  for (const numStr of existingNumbers) {
    const match = String(numStr || '').match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${maxNum + 1}`;
}

export function buildNextPagerNumber(existingPagers: string[]): string {
  let maxPager = 100;
  for (const p of existingPagers) {
    const n = Number(String(p || '').replace(/[^0-9]/g, ''));
    if (Number.isFinite(n) && n >= 100 && n < 999 && n > maxPager) {
      maxPager = n;
    }
  }
  const next = maxPager >= 999 ? 101 : maxPager + 1;
  return String(next);
}

export function buildShiftZatcaGenesis(pih?: string | null): string {
  return pih && pih.trim() ? pih : ZATCA_GENESIS_PIH;
}

export { formatAmountNumber };
