import { useUiStore, type ToastTone } from '../../stores/uiStore';

const TONE_STYLES: Record<ToastTone, string> = {
  forest: 'bg-forest text-white border-forest-dark',
  amber: 'bg-amber-600 text-white border-amber-700',
  rose: 'bg-rose-600 text-white border-rose-700',
  blue: 'bg-slate-800 text-white border-slate-900',
};

export function ToastContainer() {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-4 left-4 z-[120] flex flex-col gap-2 max-w-xs sm:max-w-sm pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-2xl px-4 py-2.5 border shadow-lg text-xs font-extrabold flex items-center justify-between gap-2.5 ${TONE_STYLES[t.tone]}`}
        >
          <span className="leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="إغلاق التنبيه"
            className="opacity-80 hover:opacity-100 text-xs shrink-0 px-1"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
