import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import type { OrderItem } from '../../contracts/types';
import { generateUuidV4 } from '../../services/crypto';
import { roundMoney } from '../../services/mathEngine';

interface QuickItemModalProps {
  open: boolean;
  onClose: () => void;
  currencySymbol: string;
  onAddQuickItem: (item: OrderItem) => void;
}

export function QuickItemModal({
  open,
  onClose,
  currencySymbol,
  onAddQuickItem,
}: QuickItemModalProps) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('1');
  const [cost, setCost] = useState('0');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const numPrice = roundMoney(Math.max(0.01, Number(price) || 0), 3);
    const numQty = Math.max(1, Math.floor(Number(qty) || 1));
    const numCost = roundMoney(Math.max(0, Number(cost) || 0), 3);
    if (!cleanName || numPrice <= 0) return;

    const customId = generateUuidV4();
    onAddQuickItem({
      cart_key: `quick_${customId}`,
      product_id: customId,
      name_ar: cleanName,
      name_en: cleanName,
      emoji: '⚡',
      qty: numQty,
      unit_price: numPrice,
      unit_cost: numCost,
      modifiers: [],
      removals: [],
      item_note: 'صنف سريع',
    });

    setName('');
    setPrice('');
    setQty('1');
    setCost('0');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="⚡ إضافة صنف سريع (سعر مفتوح)"
      maxWidthClass="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label htmlFor="qi-name-input" className="block text-xs font-bold text-gray-700 mb-1">
            اسم الصنف أو الخدمة *
          </label>
          <input
            id="qi-name-input"
            type="text"
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="مثال: توصيل خاص، بوكس مخصص، مياه..."
            className="w-full h-10 px-3.5 bg-stoneBg border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-forest focus:bg-white"
          />
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label htmlFor="qi-price-input" className="block text-xs font-bold text-gray-700 mb-1">
              السعر ({currencySymbol}) *
            </label>
            <input
              id="qi-price-input"
              type="number"
              required
              min="0.01"
              step="0.5"
              dir="ltr"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="0.00"
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-sm font-extrabold text-forest focus:outline-none focus:border-forest focus:bg-white"
            />
          </div>
          <div>
            <label htmlFor="qi-qty-input" className="block text-xs font-bold text-gray-700 mb-1">
              الكمية
            </label>
            <input
              id="qi-qty-input"
              type="number"
              min="1"
              step="1"
              dir="ltr"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-sm font-extrabold text-center focus:outline-none focus:border-forest focus:bg-white"
            />
          </div>
          <div>
            <label htmlFor="qi-cost-input" className="block text-xs font-bold text-gray-700 mb-1">
              التكلفة
            </label>
            <input
              id="qi-cost-input"
              type="number"
              min="0"
              step="0.5"
              dir="ltr"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-sm font-bold text-amber-700 focus:outline-none focus:border-forest focus:bg-white"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className="btn btn-primary btn-md flex-1">
            + إضافة للسلة فوراً
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md min-w-[88px]">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
