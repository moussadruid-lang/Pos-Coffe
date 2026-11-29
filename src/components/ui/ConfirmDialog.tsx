import { useEffect, useId, useRef } from 'react';
import { useUiStore } from '../../stores/uiStore';

export function ConfirmDialog() {
  const confirm = useUiStore((s) => s.confirm);
  const closeConfirm = useUiStore((s) => s.closeConfirm);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (confirm.open && !dialog.open) {
      dialog.showModal();
    } else if (!confirm.open && dialog.open) {
      dialog.returnValue = '';
      dialog.close();
    }
  }, [confirm.open]);

  if (!confirm.open) return null;

  const handleConfirm = async () => {
    const cb = confirm.onConfirm;
    closeConfirm();
    if (cb) await cb();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={closeConfirm}
      className="w-[calc(100vw-1.5rem)] max-w-sm rounded-3xl shadow-xl"
    >
      <div className="bg-white border border-gray-200 rounded-3xl p-5 space-y-4 text-right">
        <div className="space-y-1.5">
          <h1 id={titleId} className="font-extrabold text-base text-gray-900">
            {confirm.title}
          </h1>
          <p className="text-xs text-gray-600 leading-relaxed">{confirm.message}</p>
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            autoFocus
            onClick={closeConfirm}
            className="btn btn-secondary btn-md"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`btn btn-md ${confirm.danger ? 'btn-danger-solid' : 'btn-primary'}`}
          >
            {confirm.confirmLabel || 'تأكيد'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
