import { Modal } from '../../components/ui';
import type { CreditNote, Tenant } from '../../contracts/types';
import { formatDateTime, triggerElementPrint } from '../../services/formatters';
import { formatMoney, roundMoney } from '../../services/mathEngine';

interface CreditNoteModalProps {
  open: boolean;
  onClose: () => void;
  creditNote: CreditNote | null;
  tenant: Tenant;
}

export function CreditNoteModal({
  open,
  onClose,
  creditNote,
  tenant,
}: CreditNoteModalProps) {
  if (!creditNote) return null;

  const fmt = (v: number) => formatMoney(v, tenant.currency_code, tenant.currency_symbol);

  return (
    <Modal open={open} onClose={onClose} title="↩️ إشعار دائن ضريبي (Credit Note)" maxWidthClass="max-w-sm">
      <div className="space-y-3">
        <div
          id="printable-creditnote-area"
          className="p-4 text-center text-gray-800 space-y-3 bg-white border border-gray-200 rounded-2xl text-xs"
        >
          <div className="border-b border-dashed border-gray-300 pb-3">
            <div className="text-2xl mb-1">{tenant.logo_emoji || '🌿'}</div>
            <h3 className="font-extrabold text-base text-gray-900">{tenant.name_ar}</h3>
            {tenant.vat_number && (
              <p className="text-[10px] text-gray-500">الرقم الضريبي: {tenant.vat_number}</p>
            )}
            <p className="text-[11px] font-extrabold text-rose-700 mt-1">
              إشعار دائن ضريبي (فاتورة مرتجع)
            </p>
            <p className="font-mono font-bold text-rose-700 mt-0.5">{creditNote.credit_note_number}</p>
          </div>

          <div className="text-right space-y-1 border-b border-dashed border-gray-300 pb-2.5 text-[11px]">
            <div className="flex justify-between">
              <span>الفاتورة الأصلية:</span>
              <strong className="font-mono">#{creditNote.original_invoice_number}</strong>
            </div>
            <div className="flex justify-between">
              <span>التاريخ:</span>
              <span>{formatDateTime(creditNote.created_at)}</span>
            </div>
            <div className="flex justify-between">
              <span>بواسطة:</span>
              <strong>{creditNote.actor_name}</strong>
            </div>
            <div className="flex justify-between">
              <span>وسيلة الاسترداد:</span>
              <strong>{creditNote.refund_method === 'cash' ? '💵 نقدي' : '💳 شبكة'}</strong>
            </div>
            <div className="flex justify-between">
              <span>السبب:</span>
              <span>{creditNote.reason}</span>
            </div>
          </div>

          <table className="w-full text-right text-xs border-b border-dashed border-gray-300 pb-2">
            <thead>
              <tr className="text-[11px] text-gray-500 border-b border-gray-200">
                <th className="pb-1">الصنف المرتجع</th>
                <th className="pb-1 text-center">الكمية</th>
                <th className="pb-1 text-left">المبلغ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {creditNote.items.map((i, idx) => (
                <tr key={`${i.item_key}_${idx}`}>
                  <td className="py-1 font-bold">{i.name_ar}</td>
                  <td className="py-1 text-center">{i.qty}</td>
                  <td className="py-1 text-left font-bold">
                    {fmt(roundMoney(i.unit_price * i.qty))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1 text-xs">
            <div className="flex justify-between text-gray-600">
              <span>صافي المرتجع:</span>
              <span>{fmt(roundMoney(creditNote.total - creditNote.vat_amount))}</span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span>الضريبة المستردة (VAT):</span>
              <span>{fmt(creditNote.vat_amount)}</span>
            </div>
            <div className="flex justify-between font-extrabold text-sm text-rose-700 pt-1 border-t border-gray-200">
              <span>إجمالي المبلغ المسترد:</span>
              <span>{fmt(creditNote.total)}</span>
            </div>
          </div>

          <p className="text-[10px] text-gray-400">
            وثيقة إشعار دائن ZATCA Type 381 • نُظم POS SaaS
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => triggerElementPrint('printable-creditnote-area', 'print-thermal-80')}
            className="btn btn-danger-solid btn-md"
          >
            🖨️ طباعة إشعار الدائن
          </button>
          <button type="button" onClick={onClose} className="btn btn-secondary btn-md">
            إغلاق
          </button>
        </div>
      </div>
    </Modal>
  );
}
