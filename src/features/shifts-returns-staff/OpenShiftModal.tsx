import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import { formatMoney } from '../../services/mathEngine';

interface OpenShiftModalProps {
  open: boolean;
  onClose: () => void;
  staffName: string;
  currencySymbol: string;
  onSubmit: (params: { openingCash: number; notes: string }) => Promise<void>;
}

export function OpenShiftModal({
  open,
  onClose,
  staffName,
  currencySymbol,
  onSubmit,
}: OpenShiftModalProps) {
  const [openingCash, setOpeningCash] = useState('200');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmit({
        openingCash: Math.max(0, Number(openingCash) || 0),
        notes: notes.trim(),
      });
      setNotes('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="🟢 فتح وردية كاشير جديدة" maxWidthClass="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 text-xs space-y-1">
          <p className="text-gray-500">الموظف المسؤول عن الوردية:</p>
          <strong className="text-sm text-forest">{staffName}</strong>
        </div>

        <div>
          <label htmlFor="open-shift-cash-input" className="block text-xs font-bold text-gray-700 mb-1">
            العهدة النقدية الافتتاحية في الدرج ({currencySymbol}) *
          </label>
          <input
            id="open-shift-cash-input"
            type="number"
            required
            min="0"
            step="0.5"
            dir="ltr"
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
            className="w-full h-11 px-4 bg-stoneBg border border-gray-200 rounded-xl text-base font-extrabold text-forest focus:outline-none focus:border-forest focus:bg-white"
          />
          <p className="text-[11px] text-gray-500 mt-1">
            معاينة العهدة: <strong>{formatMoney(Number(openingCash) || 0, undefined, currencySymbol)}</strong>
          </p>
        </div>

        <div>
          <label htmlFor="open-shift-notes-input" className="block text-xs font-bold text-gray-700 mb-1">
            ملاحظات الفتح (اختياري)
          </label>
          <input
            id="open-shift-notes-input"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="مثال: وردية الصباح - فكة جاهزة"
            className="w-full h-10 px-3.5 bg-stoneBg border border-gray-200 rounded-xl text-xs focus:outline-none focus:border-forest focus:bg-white"
          />
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button type="submit" disabled={submitting} className="btn btn-primary btn-md flex-1">
            فتح الوردية الآن
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md min-w-[90px]">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
