import { useState, type FormEvent } from 'react';
import { useAuthStore } from '../../stores/authStore';
import { useUiStore } from '../../stores/uiStore';

export function PosLockOverlay() {
  const posLocked = useAuthStore((s) => s.posLocked);
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeStaff = useAuthStore((s) => s.activeStaff);
  const switchStaffByPin = useAuthStore((s) => s.switchStaffByPin);
  const showToast = useUiStore((s) => s.showToast);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  if (!posLocked) return null;

  const appendDigit = (d: string) => {
    setError('');
    setPin((prev) => (prev.length < 8 ? prev + d : prev));
  };

  const backspace = () => {
    setError('');
    setPin((prev) => prev.slice(0, -1));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await switchStaffByPin(pin);
    if (!res.ok) {
      setError('❌ رمز PIN غير صحيح');
      setPin('');
      return;
    }
    setPin('');
    setError('');
    showToast(`🔓 تم فتح شاشة الكاشير — ${res.staff?.name}`, 'forest');
  };

  return (
    <div className="fixed inset-0 z-[95] bg-slate-950/95 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-xs w-full p-6 text-center space-y-4 shadow-2xl border border-gray-200">
        <div className="space-y-1">
          <div className="w-14 h-14 rounded-2xl bg-forest-soft text-forest mx-auto flex items-center justify-center text-3xl">
            🔐
          </div>
          <h2 className="font-extrabold text-base text-gray-900">شاشة الكاشير مقفلة</h2>
          <p className="text-xs text-gray-500">
            {activeTenant?.name_ar} • {activeStaff?.name}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            type="password"
            readOnly
            dir="ltr"
            value={pin}
            placeholder="••••"
            aria-label="رمز PIN لفتح الشاشة"
            className="w-full h-12 bg-stoneBg border border-gray-200 rounded-2xl text-center text-xl font-mono font-extrabold tracking-[0.4em]"
          />
          {error && <p className="text-xs font-extrabold text-rose-600">{error}</p>}

          <div className="grid grid-cols-3 gap-2" dir="ltr">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => appendDigit(d)}
                className="btn btn-secondary h-11 text-base font-mono font-extrabold"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={backspace}
              className="btn btn-ghost h-11 text-sm font-extrabold"
            >
              ⌫
            </button>
            <button
              type="button"
              onClick={() => appendDigit('0')}
              className="btn btn-secondary h-11 text-base font-mono font-extrabold"
            >
              0
            </button>
            <button type="submit" className="btn btn-primary h-11 text-sm font-extrabold">
              فتح 🔓
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
