import { useEffect, useId, useRef, type ReactNode } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  lightDismiss?: boolean;
  children: ReactNode;
}

/**
 * Accessible native <dialog> wrapper following Modern Web Guidance:
 * - Uses native showModal() for top-layer rendering, inert background & Esc handling.
 * - Avoids redundant role="dialog" / aria-modal.
 * - Includes progressive pointerdown+pointerup light-dismiss fallback when `closedBy` is unsupported.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  lightDismiss = true,
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.returnValue = '';
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    const isOutsideDialog = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!lightDismiss) return;
      pressedOutsideRef.current = isOutsideDialog(e);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!lightDismiss) return;
      if (pressedOutsideRef.current && isOutsideDialog(e)) {
        dialog.close();
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener('close', handleClose);
    if (lightDismiss && !('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [lightDismiss, onClose]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: lightDismiss ? 'any' : 'closerequest' } as Record<string, string>)}
      className={`w-[calc(100vw-1.5rem)] ${maxWidthClass} rounded-3xl overflow-hidden shadow-xl`}
    >
      <div className="bg-white border border-gray-200 rounded-3xl flex flex-col max-h-[calc(100dvh-2.5rem)] overflow-hidden text-right">
        <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-3 bg-stoneBg/70 shrink-0">
          <div className="min-w-0">
            <h1 id={titleId} className="font-extrabold text-sm sm:text-base text-gray-900 truncate">
              {title}
            </h1>
            {subtitle && <p className="text-[11px] text-gray-500 truncate mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="btn btn-ghost btn-icon-sm"
          >
            ✕
          </button>
        </div>
        <div className="p-4 sm:p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </dialog>
  );
}
