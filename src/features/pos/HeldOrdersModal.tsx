import { Modal } from '../../components/ui';
import type { HeldOrder } from '../../contracts/types';
import { formatTimeShort } from '../../services/formatters';
import { formatMoney, roundMoney } from '../../services/mathEngine';

interface HeldOrdersModalProps {
  open: boolean;
  onClose: () => void;
  heldOrders: HeldOrder[];
  currencyCode: string;
  currencySymbol: string;
  onRecall: (held: HeldOrder) => void;
  onDelete: (heldId: string) => void;
}

export function HeldOrdersModal({
  open,
  onClose,
  heldOrders,
  currencyCode,
  currencySymbol,
  onRecall,
  onDelete,
}: HeldOrdersModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`⏸️ الطلبات المعلقة (${heldOrders.length})`}
      subtitle="اضغط استرجاع لإعادة الطلب إلى سلة الكاشير"
      maxWidthClass="max-w-md"
    >
      <div className="space-y-2.5 max-h-[60vh] overflow-y-auto">
        {heldOrders.length === 0 ? (
          <p className="py-8 text-center text-xs font-bold text-gray-400">
            لا توجد طلبات معلّقة حالياً — اضغط F8 لتعليق الطلب الحالي
          </p>
        ) : (
          heldOrders.map((h) => {
            const sub = h.items.reduce((s, i) => s + roundMoney(i.unit_price * i.qty), 0);
            const qtyCount = h.items.reduce((s, i) => s + i.qty, 0);
            return (
              <div
                key={h.id}
                className="bg-stoneBg rounded-2xl p-3 border border-gray-200 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-extrabold text-gray-900">
                      {h.order_type === 'dine_in' ? `🍽️ طاولة ${h.table_number || '1'}` : '🛍️ سفري'}
                    </span>
                    <span className="text-[10px] font-bold text-gray-500">
                      {formatTimeShort(h.held_at)}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-600 truncate">
                    {qtyCount} قطعة • {formatMoney(sub, currencyCode, currencySymbol)}
                    {h.customer_name ? ` • 👤 ${h.customer_name}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onRecall(h);
                      onClose();
                    }}
                    className="btn btn-primary btn-sm"
                  >
                    ▶ استرجاع
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(h.id)}
                    className="btn btn-danger btn-icon-sm"
                    title="حذف الطلب المعلق"
                  >
                    🗑️
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </Modal>
  );
}
