import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import { CASH_DENOMINATIONS_BY_CURRENCY, type CurrencyCode } from '../../contracts/constants';
import type { Shift, ShiftSnapshot } from '../../contracts/types';
import { formatMoney, roundMoney } from '../../services/mathEngine';

interface CloseShiftModalProps {
  open: boolean;
  onClose: () => void;
  shift: Shift | null;
  metrics: ShiftSnapshot | null;
  currencyCode: CurrencyCode;
  currencySymbol: string;
  onSubmit: (params: { actualCash: number; notes: string }) => Promise<void>;
}

export function CloseShiftModal({
  open,
  onClose,
  shift,
  metrics,
  currencyCode,
  currencySymbol,
  onSubmit,
}: CloseShiftModalProps) {
  const [actualCash, setActualCash] = useState('0');
  const [notes, setNotes] = useState('');
  const [showDenoms, setShowDenoms] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, number>>({});
  const [submitting, setSubmitting] = useState(false);

  const denoms = CASH_DENOMINATIONS_BY_CURRENCY[currencyCode] || [5, 10, 50, 100, 500];

  useEffect(() => {
    if (!open || !metrics) return;
    setActualCash(String(metrics.expected_cash));
    setNotes('');
    setShowDenoms(false);
    setDenomCounts({});
  }, [open, metrics]);

  if (!shift || !metrics) return null;

  const fmt = (v: number) => formatMoney(v, currencyCode, currencySymbol);
  const actualNum = roundMoney(Math.max(0, Number(actualCash) || 0));
  const diff = roundMoney(actualNum - metrics.expected_cash);
  const absZero = Math.abs(diff) < 0.01;

  const handleDenomChange = (denom: number, countVal: number) => {
    const next = { ...denomCounts, [denom]: Math.max(0, Math.floor(countVal || 0)) };
    setDenomCounts(next);
    const totalFromDenoms = denoms.reduce((s, d) => s + d * (next[d] || 0), 0);
    setActualCash(String(roundMoney(totalFromDenoms)));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmit({ actualCash: actualNum, notes: notes.trim() });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🔒 إغلاق الوردية وجرد الصندوق (Z-Report)"
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-stoneBg rounded-2xl p-4 border border-gray-200 space-y-2 text-xs">
          <div className="flex justify-between">
            <span className="text-gray-500">رقم الوردية:</span>
            <strong className="font-mono text-forest">{shift.shift_number}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">العهدة الافتتاحية:</span>
            <strong>{fmt(metrics.opening_cash)}</strong>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>+ المبيعات النقدية ({metrics.orders_count} فاتورة بالوردية):</span>
            <strong>{fmt(metrics.cash_sales)}</strong>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>+ إيداعات نقدية إضافية:</span>
            <strong>{fmt(metrics.total_cash_in)}</strong>
          </div>
          <div className="flex justify-between text-rose-600">
            <span>- المرتجعات النقدية:</span>
            <strong>{fmt(metrics.cash_refunds)}</strong>
          </div>
          <div className="flex justify-between text-rose-600">
            <span>- مسحوبات نقدية من الدرج:</span>
            <strong>{fmt(metrics.total_cash_out)}</strong>
          </div>
          <div className="flex justify-between text-sm font-extrabold text-forest pt-2 border-t border-gray-300">
            <span>النقد المتوقع داخل الصندوق:</span>
            <strong>{fmt(metrics.expected_cash)}</strong>
          </div>
          <div className="flex justify-between text-gray-500 pt-1">
            <span>صافي مبيعات الشبكة / مدى:</span>
            <strong>{fmt(roundMoney(metrics.card_sales - metrics.card_refunds))}</strong>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="close-shift-actual-input" className="text-xs font-extrabold text-gray-800">
              المبلغ النقدي المعدود فعلياً في الدرج ({currencySymbol}) *
            </label>
            <button
              type="button"
              onClick={() => setShowDenoms((v) => !v)}
              className="btn btn-soft btn-sm"
            >
              🧮 عدّ الفئات النقدية
            </button>
          </div>
          <input
            id="close-shift-actual-input"
            type="number"
            required
            min="0"
            step="0.01"
            dir="ltr"
            value={actualCash}
            onChange={(e) => setActualCash(e.target.value)}
            className="w-full h-11 px-4 bg-white border-2 border-forest rounded-xl text-lg font-extrabold text-forest focus:outline-none"
          />

          {showDenoms && (
            <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-extrabold text-gray-700">أدخل عدد الأوراق / العملات لكل فئة:</span>
                <button
                  type="button"
                  onClick={() => {
                    setDenomCounts({});
                    setActualCash('0');
                  }}
                  className="text-rose-600 font-bold hover:underline"
                >
                  تصفير
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {denoms.map((d) => (
                  <label key={d} className="bg-white rounded-xl p-2 border border-gray-200 flex items-center justify-between gap-2">
                    <span className="font-extrabold text-gray-700">{d}</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      dir="ltr"
                      value={denomCounts[d] || ''}
                      onChange={(e) => handleDenomChange(d, Number(e.target.value))}
                      placeholder="0"
                      className="w-16 h-8 px-2 bg-stoneBg border border-gray-200 rounded-lg text-center font-bold"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div
          className={`rounded-2xl p-3.5 border text-center space-y-0.5 ${
            absZero
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : diff < 0
              ? 'border-rose-300 bg-rose-50 text-rose-800'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          <p className="text-xs font-extrabold">
            {absZero
              ? '✅ الصندوق مطابق تماماً (بدون عجز أو زيادة)'
              : diff < 0
              ? '⚠️ يوجد عجز نقدي في الصندوق (Shortage)'
              : 'ℹ️ توجد زيادة نقدية في الصندوق (Surplus)'}
          </p>
          <p className="text-lg font-extrabold">
            {absZero ? fmt(0) : diff > 0 ? `+${fmt(diff)}` : fmt(diff)}
          </p>
        </div>

        <div>
          <label htmlFor="close-shift-notes-input" className="block text-xs font-bold text-gray-700 mb-1">
            ملاحظات الإغلاق وتبرير الفروقات (اختياري)
          </label>
          <input
            id="close-shift-notes-input"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="مثال: تم تسليم العهدة للإدارة..."
            className="w-full h-10 px-3.5 bg-stoneBg border border-gray-200 rounded-xl text-xs focus:outline-none focus:border-forest focus:bg-white"
          />
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button type="submit" disabled={submitting} className="btn btn-primary btn-md flex-1">
            🔒 اعتماد الإغلاق وإصدار Z-Report
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md min-w-[90px]">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
