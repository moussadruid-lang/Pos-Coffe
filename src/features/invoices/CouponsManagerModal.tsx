import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import type { Coupon, Tenant } from '../../contracts/types';
import { formatMoney } from '../../services/mathEngine';
import { useCatalogStore } from '../../stores/catalogStore';
import { useUiStore } from '../../stores/uiStore';

interface CouponsManagerModalProps {
  open: boolean;
  onClose: () => void;
  coupons: Coupon[];
  tenant: Tenant;
}

export function CouponsManagerModal({
  open,
  onClose,
  coupons,
  tenant,
}: CouponsManagerModalProps) {
  const saveCoupon = useCatalogStore((s) => s.saveCoupon);
  const toggleCouponActive = useCatalogStore((s) => s.toggleCouponActive);
  const deleteCoupon = useCatalogStore((s) => s.deleteCoupon);
  const showToast = useUiStore((s) => s.showToast);

  const [code, setCode] = useState('');
  const [type, setType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('');
  const [minOrder, setMinOrder] = useState('0');
  const [expiresAt, setExpiresAt] = useState('');
  const [saving, setSaving] = useState(false);

  const fmt = (v: number) => formatMoney(v, tenant.currency_code, tenant.currency_symbol);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await saveCoupon({
        tenantId: tenant.id,
        code,
        type,
        value: Number(value) || 0,
        min_order: Number(minOrder) || 0,
        expires_at: expiresAt,
      });
      if (!res.ok) {
        showToast(res.error || 'تعذر حفظ الكوبون', 'amber');
        return;
      }
      setCode('');
      setValue('');
      setMinOrder('0');
      setExpiresAt('');
      showToast(`🎟️ تم إنشاء وتفعيل كود الخصم ${res.coupon?.code}`, 'forest');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🎟️ إدارة أكواد الخصم والعروض الترويجية"
      subtitle="تعمل تلقائياً في سلة منيو الزبون (QR) وشاشة الكاشير مع متابعة عدد الاستخدامات"
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        <form
          onSubmit={handleSubmit}
          className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 space-y-2.5 text-xs"
        >
          <p className="font-extrabold text-gray-800">+ إنشاء كود خصم جديد:</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <input
              type="text"
              required
              dir="ltr"
              maxLength={20}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="الكود (SAVE15)"
              className="h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-mono font-extrabold uppercase focus:outline-none focus:border-forest"
            />
            <select
              value={type}
              onChange={(e) => setType(e.target.value as 'percent' | 'fixed')}
              className="h-9 px-2 bg-white border border-gray-200 rounded-xl font-bold focus:outline-none focus:border-forest"
            >
              <option value="percent">نسبة مئوية (%)</option>
              <option value="fixed">مبلغ ثابت ({tenant.currency_symbol})</option>
            </select>
            <input
              type="number"
              required
              min="0.5"
              step="0.5"
              dir="ltr"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="القيمة (15)"
              className="h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-extrabold text-forest focus:outline-none focus:border-forest"
            />
            <input
              type="number"
              min="0"
              step="1"
              dir="ltr"
              value={minOrder}
              onChange={(e) => setMinOrder(e.target.value)}
              placeholder="الحد الأدنى"
              className="h-9 px-2.5 bg-white border border-gray-200 rounded-xl font-bold focus:outline-none focus:border-forest"
            />
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              title="تاريخ الانتهاء (اختياري)"
              className="h-9 px-2 bg-white border border-gray-200 rounded-xl font-bold focus:outline-none focus:border-forest"
            />
          </div>
          <button type="submit" disabled={saving} className="btn btn-primary btn-sm w-full">
            + حفظ وتفعيل الكود
          </button>
        </form>

        <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
          {coupons.length === 0 ? (
            <p className="py-8 text-center text-xs text-gray-400 font-bold">
              لا توجد أكواد خصم مسجلة بعد — أنشئ أول كود بالأعلى!
            </p>
          ) : (
            coupons.map((c) => {
              const valText = c.type === 'percent' ? `${c.value}% خصم` : `${fmt(c.value)} خصم`;
              const meta = [
                c.min_order > 0 ? `حد أدنى: ${fmt(c.min_order)}` : 'بدون حد أدنى',
                c.expires_at ? `ينتهي: ${c.expires_at}` : 'مفتوح المدة',
                `استُخدم ${c.uses_count || 0} مرة`,
              ].join(' • ');
              return (
                <div
                  key={c.id}
                  className={`bg-white rounded-2xl p-3.5 border flex flex-wrap items-center justify-between gap-2.5 text-xs ${
                    c.active ? 'border-forest/30' : 'border-gray-200 opacity-75'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-forest-soft text-forest font-mono font-extrabold text-sm">
                        {c.code}
                      </span>
                      <strong className="text-amber-700">{valText}</strong>
                    </div>
                    <p className="text-[11px] text-gray-500 font-semibold">{meta}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void toggleCouponActive(c.id)}
                      className={`btn btn-sm ${c.active ? 'btn-soft' : 'btn-secondary'}`}
                    >
                      {c.active ? '✓ نشط' : 'متوقف'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteCoupon(c.id, tenant.id);
                        showToast('🗑️ تم حذف كود الخصم', 'amber');
                      }}
                      className="btn btn-danger btn-sm"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
