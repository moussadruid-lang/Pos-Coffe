import { Modal } from '../../components/ui';
import type { HeldOrder, KdsTicket } from '../../contracts/types';

interface TablePickerModalProps {
  open: boolean;
  onClose: () => void;
  tableCount: number;
  selectedTable: string;
  heldOrders: HeldOrder[];
  activeKdsTickets: KdsTicket[];
  onSelectTable: (tableNumber: string) => void;
  onRecallHeldOrder: (held: HeldOrder) => void;
}

export function TablePickerModal({
  open,
  onClose,
  tableCount,
  selectedTable,
  heldOrders,
  activeKdsTickets,
  onSelectTable,
  onRecallHeldOrder,
}: TablePickerModalProps) {
  const safeCount = Math.max(1, Math.min(60, Number(tableCount) || 12));
  const tables = Array.from({ length: safeCount }, (_, i) => String(i + 1));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🗺️ اختيار الطاولة السريع"
      subtitle="اضغط على أي طاولة لاختيارها أو استرجاع طلبها المعلّق"
      maxWidthClass="max-w-md"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold justify-center bg-stoneBg py-2 px-3 rounded-xl border border-gray-200">
          <span className="text-emerald-700">🟢 فارغة</span>
          <span>•</span>
          <span className="text-blue-700">🔥 قيد التحضير</span>
          <span>•</span>
          <span className="text-amber-800">⏸️ طلب معلّق</span>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {tables.map((tNum) => {
            const held = heldOrders.find((h) => h.order_type === 'dine_in' && h.table_number === tNum);
            const inPrep = activeKdsTickets.some(
              (k) =>
                k.order_type === 'dine_in' &&
                k.table_number === tNum &&
                k.status !== 'completed'
            );
            const isSelected = selectedTable === tNum;

            const styleClass = held
              ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
              : inPrep
              ? 'bg-blue-50 border-blue-300 text-blue-900 hover:bg-blue-100'
              : 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-100';

            return (
              <button
                key={tNum}
                type="button"
                onClick={() => {
                  if (held) {
                    onRecallHeldOrder(held);
                  } else {
                    onSelectTable(tNum);
                  }
                  onClose();
                }}
                className={`p-3 rounded-2xl border text-center transition-colors ${styleClass} ${
                  isSelected ? 'ring-2 ring-forest' : ''
                }`}
              >
                <p className="text-xs font-extrabold">طاولة {tNum}</p>
                <p className="text-[10px] font-bold mt-0.5">
                  {held ? '⏸️ معلق' : inPrep ? '🔥 تحضير' : '🟢 متاحة'}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
