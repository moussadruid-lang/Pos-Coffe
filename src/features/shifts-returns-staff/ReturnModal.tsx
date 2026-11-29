import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import type { CreditNote, Order, Tenant } from '../../contracts/types';
import {
  computeReturnTotalsForOrder,
  formatMoney,
  getCurrencyInfo,
  getOrderItemKey,
  getOrderReturnSummary,
  roundMoney,
  type DraftReturnRow,
} from '../../services/mathEngine';

interface ReturnModalProps {
  open: boolean;
  onClose: () => void;
  order: Order | null;
  creditNotes: CreditNote[];
  tenant: Tenant;
  onSubmit: (params: {
    order: Order;
    draftItems: DraftReturnRow[];
    refundMethod: 'cash' | 'card';
    reason: string;
    restockBom: boolean;
  }) => Promise<void>;
}

const REASONS = [
  'طلب العميل / إلغاء',
  'خطأ في إدخال الطلب',
  'مشكلة في الجودة / التحضير',
  'تعديل فاتورة',
  'أخرى',
];

export function ReturnModal({
  open,
  onClose,
  order,
  creditNotes,
  tenant,
  onSubmit,
}: ReturnModalProps) {
  const [draftItems, setDraftItems] = useState<DraftReturnRow[]>([]);
  const [refundMethod, setRefundMethod] = useState<'cash' | 'card'>('cash');
  const [reason, setReason] = useState(REASONS[0]);
  const [restockBom, setRestockBom] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !order) return;
    const summary = getOrderReturnSummary(order, creditNotes);
    const rows: DraftReturnRow[] = (order.items || []).map((item, idx) => {
      const key = getOrderItemKey(item, idx);
      const alreadyRet = summary.returnedQtyByKey[key] || 0;
      const remainingQty = Math.max(0, (Number(item.qty) || 0) - alreadyRet);
      return {
        item_key: key,
        product_id: item.product_id,
        name_ar: item.name_ar,
        name_en: item.name_en,
        emoji: item.emoji || '🍽️',
        unit_price: Number(item.unit_price) || 0,
        unit_cost: Number(item.unit_cost) || 0,
        max_qty: remainingQty,
        return_qty: 0,
      };
    });
    setDraftItems(rows);
    setRefundMethod(order.payment_method === 'cash' ? 'cash' : 'card');
    setReason(REASONS[0]);
    setRestockBom(false);
  }, [open, order, creditNotes]);

  if (!order) return null;

  const dec = getCurrencyInfo(tenant.currency_code).decimals;
  const fmt = (v: number) => formatMoney(v, tenant.currency_code, tenant.currency_symbol);
  const calc = computeReturnTotalsForOrder(order, draftItems, dec);

  const handleQtyChange = (idx: number, rawVal: number) => {
    setDraftItems((prev) =>
      prev.map((r, i) =>
        i === idx
          ? { ...r, return_qty: Math.max(0, Math.min(r.max_qty, Math.floor(rawVal || 0))) }
          : r
      )
    );
  };

  const handleSelectAll = () => {
    setDraftItems((prev) => prev.map((r) => ({ ...r, return_qty: r.max_qty })));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const totalSelected = draftItems.reduce((s, r) => s + r.return_qty, 0);
    if (totalSelected <= 0) return;

    setSubmitting(true);
    try {
      await onSubmit({
        order,
        draftItems,
        refundMethod,
        reason,
        restockBom,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="↩️ إصدار مرتجع وإشعار دائن ضريبي"
      subtitle={`للفاتورة #${order.invoice_number} • الإجمالي الأصلي: ${fmt(order.total)}`}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-gray-800">حدد الكميات المراد استرجاعها:</span>
            <button
              type="button"
              onClick={handleSelectAll}
              className="text-[11px] font-extrabold text-rose-600 hover:underline"
            >
              تحديد كامل الفاتورة
            </button>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {draftItems.map((row, idx) => (
              <div
                key={row.item_key}
                className="flex items-center justify-between gap-3 bg-stoneBg p-3 rounded-xl border border-gray-200"
              >
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-gray-900 truncate">
                    {row.emoji} {row.name_ar}
                  </p>
                  <p className="text-[11px] text-gray-500">
                    السعر: {fmt(row.unit_price)} • المتاح للمرتجع: <strong>{row.max_qty}</strong>
                  </p>
                </div>
                <input
                  type="number"
                  min={0}
                  max={row.max_qty}
                  step={1}
                  dir="ltr"
                  disabled={row.max_qty <= 0}
                  value={row.return_qty}
                  onChange={(e) => handleQtyChange(idx, Number(e.target.value))}
                  className="w-16 h-9 px-2 bg-white border border-gray-300 rounded-xl text-center text-xs font-extrabold text-rose-700 focus:outline-none focus:border-rose-500"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="ret-refund-method-select" className="block text-xs font-bold text-gray-700 mb-1">
              وسيلة رد المبلغ للعميل *
            </label>
            <select
              id="ret-refund-method-select"
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value as 'cash' | 'card')}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold focus:outline-none focus:border-forest"
            >
              <option value="cash">💵 نقدي من صندوق الكاشير</option>
              <option value="card">💳 عكس عملية شبكة / مدى</option>
            </select>
          </div>
          <div>
            <label htmlFor="ret-reason-select" className="block text-xs font-bold text-gray-700 mb-1">
              سبب المرتجع *
            </label>
            <select
              id="ret-reason-select"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-forest"
            >
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 bg-stoneBg p-2.5 rounded-xl border border-gray-200 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={restockBom}
            onChange={(e) => setRestockBom(e.target.checked)}
            className="w-4 h-4 rounded"
          />
          <span className="font-bold text-gray-700">
            إعادة مكونات الوصفة (BOM) إلى المخزون (فعّلها فقط إذا لم يتم تحضير الطلب)
          </span>
        </label>

        <div className="bg-rose-50 rounded-2xl p-3.5 border border-rose-200 space-y-1 text-xs">
          <div className="flex justify-between text-gray-700">
            <span>صافي الأصناف المرتجعة:</span>
            <strong>{fmt(roundMoney(calc.totalRefund - calc.vatAmount, dec))}</strong>
          </div>
          <div className="flex justify-between text-gray-700">
            <span>الضريبة المستردة (VAT):</span>
            <strong>{fmt(calc.vatAmount)}</strong>
          </div>
          <div className="flex justify-between text-sm font-extrabold text-rose-700 pt-1.5 border-t border-rose-200">
            <span>إجمالي المبلغ المسترد للعميل:</span>
            <strong>{fmt(calc.totalRefund)}</strong>
          </div>
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="submit"
            disabled={submitting || calc.totalRefund <= 0}
            className="btn btn-danger-solid btn-md flex-1"
          >
            اعتماد المرتجع وإصدار إشعار دائن
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md min-w-[90px]">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
