import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import { useAuthStore } from '../../stores/authStore';

interface SupervisorPinModalProps {
  open: boolean;
  title: string;
  actionDescription: string;
  onVerified: (supervisorName: string) => void;
  onCancel: () => void;
}

/**
 * Security gate for sensitive POS operations (refunds, unauthorized discount override, cash drawer withdrawal).
 */
export function SupervisorPinModal({
  open,
  title,
  actionDescription,
  onVerified,
  onCancel,
}: SupervisorPinModalProps) {
  const verifySupervisorPin = useAuthStore((s) => s.verifySupervisorPin);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await verifySupervisorPin(pin);
    if (!res.ok || !res.staff) {
      setError('❌ رمز PIN غير صحيح أو لا يملك صلاحية مشرف/مالك');
      return;
    }
    const name = res.staff.name;
    setPin('');
    onVerified(name);
  };

  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidthClass="max-w-sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs text-amber-950 font-bold leading-relaxed">
          🛡️ تتطلب هذه العملية الحساسة موافقة مشرف الفرع أو المالك:
          <p className="mt-1 text-gray-700 font-semibold">{actionDescription}</p>
        </div>

        {error && (
          <p role="alert" className="text-xs font-extrabold text-rose-600 text-center">
            {error}
          </p>
        )}

        <div>
          <label htmlFor="sup-pin-input" className="block text-xs font-bold text-gray-700 mb-1">
            رمز PIN للمشرف أو المالك:
          </label>
          <input
            id="sup-pin-input"
            type="password"
            required
            autoFocus
            inputMode="numeric"
            dir="ltr"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="••••"
            className="w-full h-11 px-3 bg-stoneBg border border-gray-200 rounded-xl text-center text-lg font-mono font-extrabold tracking-widest focus:outline-none focus:border-forest focus:bg-white"
          />
        </div>

        <div className="flex items-center gap-2">
          <button type="submit" className="btn btn-primary btn-md flex-1">
            ✅ تأكيد الصلاحية
          </button>
          <button type="button" onClick={onCancel} className="btn btn-ghost btn-md">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
