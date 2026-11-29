import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import { SupervisorPinModal } from '../auth/SupervisorPinModal';

interface CashMovementModalProps {
  open: boolean;
  onClose: () => void;
  currencySymbol: string;
  requireSupervisorOnCashOut: boolean;
  onSubmit: (params: { type: 'in' | 'out'; amount: number; reason: string }) => Promise<void>;
}

export function CashMovementModal({
  open,
  onClose,
  currencySymbol,
  requireSupervisorOnCashOut,
  onSubmit,
}: CashMovementModalProps) {
  const [type, setType] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [pinOpen, setPinOpen] = useState(false);

  const performSave = async () => {
    const numAmt = Math.max(0, Number(amount) || 0);
    if (numAmt <= 0 || !reason.trim()) return;
    await onSubmit({ type, amount: numAmt, reason: reason.trim() });
    setAmount('');
    setReason('');
    setType('in');
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const numAmt = Math.max(0, Number(amount) || 0);
    if (numAmt <= 0 || !reason.trim()) return;
    if (type === 'out' && requireSupervisorOnCashOut) {
      setPinOpen(true);
      return;
    }
    await performSave();
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="💵 تسجيل حركة صندوق الكاشير (إيداع / سحب)"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label htmlFor="cm-type-select" className="block text-xs font-bold text-gray-700 mb-1">
              نوع الحركة *
            </label>
            <select
              id="cm-type-select"
              value={type}
              onChange={(e) => setType(e.target.value as 'in' | 'out')}
              className="w-full h-10 px-3.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold focus:outline-none focus:border-forest"
            >
              <option value="in">➕ إيداع نقدي داخل الدرج (تغذية فكة / عهدة)</option>
              <option value="out">➖ سحب نقدي من الدرج (توريد للخزنة / نثريات)</option>
            </select>
          </div>

          {type === 'out' && requireSupervisorOnCashOut && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] font-bold text-amber-900">
              🛡️ يتطلب سحب النقد من الدرج موافقة رمز PIN للمشرف أو المالك.
            </div>
          )}

          <div>
            <label htmlFor="cm-amount-input" className="block text-xs font-bold text-gray-700 mb-1">
              المبلغ ({currencySymbol}) *
            </label>
            <input
              id="cm-amount-input"
              type="number"
              required
              min="0.5"
              step="0.5"
              dir="ltr"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full h-10 px-3.5 bg-stoneBg border border-gray-200 rounded-xl text-sm font-extrabold text-forest focus:outline-none focus:border-forest focus:bg-white"
            />
          </div>

          <div>
            <label htmlFor="cm-reason-input" className="block text-xs font-bold text-gray-700 mb-1">
              السبب / البيان *
            </label>
            <input
              id="cm-reason-input"
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: سحب فائض نقدي للخزينة الرئيسية"
              className="w-full h-10 px-3.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-forest focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              حفظ الحركة
            </button>
            <button type="button" onClick={onClose} className="btn btn-ghost btn-md min-w-[90px]">
              إلغاء
            </button>
          </div>
        </form>
      </Modal>

      <SupervisorPinModal
        open={pinOpen}
        title="موافقة سحب نقدي من الدرج"
        actionDescription={`سحب مبلغ ${amount} ${currencySymbol} — ${reason}`}
        onVerified={async () => {
          setPinOpen(false);
          await performSave();
        }}
        onCancel={() => setPinOpen(false)}
      />
    </>
  );
}
