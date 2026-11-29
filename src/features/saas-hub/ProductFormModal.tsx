import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import { ALLERGEN_LABELS } from '../../contracts/constants';
import type { Product, ProductModifier, ProductRemoval } from '../../contracts/types';
import { smartTranslateFoodPhraseEn } from '../../services/bilingual';
import { generateUuidV4 } from '../../services/crypto';
import { getActiveTenantLimits } from '../../services/entitlements';
import { uploadTenantAssetImage } from '../../services/imageCompressor';
import { calculateRecipeBomCost, formatMoney, roundMoney } from '../../services/mathEngine';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { useUiStore } from '../../stores/uiStore';

interface ProductFormModalProps {
  open: boolean;
  onClose: () => void;
  product: Product | null;
}

export function ProductFormModal({ open, onClose, product }: ProductFormModalProps) {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const openQuotaLockedModal = useAuthStore((s) => s.openQuotaLockedModal);

  const categories = useCatalogStore((s) => s.categories);
  const products = useCatalogStore((s) => s.products);
  const rawMaterials = useCatalogStore((s) => s.rawMaterials);
  const productRecipes = useCatalogStore((s) => s.productRecipes);
  const saveProduct = useCatalogStore((s) => s.saveProduct);
  const showToast = useUiStore((s) => s.showToast);

  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [emoji, setEmoji] = useState('🍔');
  const [barcode, setBarcode] = useState('');
  const [price, setPrice] = useState('25');
  const [cost, setCost] = useState('10');
  const [calories, setCalories] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [available, setAvailable] = useState(true);
  const [tagSpicy, setTagSpicy] = useState(false);
  const [tagNew, setTagNew] = useState(false);
  const [tagVeg, setTagVeg] = useState(false);
  const [allergens, setAllergens] = useState<string[]>([]);
  const [modifiers, setModifiers] = useState<ProductModifier[]>([]);
  const [removals, setRemovals] = useState<ProductRemoval[]>([]);
  const [recipeRows, setRecipeRows] = useState<Array<{ material_id: string; qty_per_unit: number }>>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (product) {
      setNameAr(product.name_ar);
      setNameEn(product.name_en || '');
      setCategoryId(product.category_id);
      setEmoji(product.emoji || '🍔');
      setBarcode(product.barcode || '');
      setPrice(String(product.price));
      setCost(String(product.cost));
      setCalories(product.calories ? String(product.calories) : '');
      setDescription(product.description || '');
      setImageUrl(product.image_url || '');
      setAvailable(Boolean(product.available));
      setTagSpicy(Boolean(product.tags?.spicy));
      setTagNew(Boolean(product.tags?.isNew));
      setTagVeg(Boolean(product.tags?.veg));
      setAllergens(Array.isArray(product.allergens) ? product.allergens : []);
      setModifiers(JSON.parse(JSON.stringify(product.modifiers || [])));
      setRemovals(JSON.parse(JSON.stringify(product.removals || [])));
      setRecipeRows(
        productRecipes
          .filter((r) => r.product_id === product.id)
          .map((r) => ({ material_id: r.material_id, qty_per_unit: r.qty_per_unit }))
      );
    } else {
      setNameAr('');
      setNameEn('');
      setCategoryId(categories[0]?.id || '');
      setEmoji('🍔');
      setBarcode('');
      setPrice('25');
      setCost('10');
      setCalories('');
      setDescription('');
      setImageUrl('');
      setAvailable(true);
      setTagSpicy(false);
      setTagNew(false);
      setTagVeg(false);
      setAllergens([]);
      setModifiers([]);
      setRemovals([]);
      setRecipeRows([]);
    }
  }, [open, product, categories, productRecipes]);

  if (!activeTenant) return null;

  const bomCost = calculateRecipeBomCost(recipeRows, rawMaterials);

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadTenantAssetImage(file, activeTenant.id, 'product');
      setImageUrl(res.url);
      showToast(`🖼️ تم ضغط الصورة (${Math.round(res.byteSize / 1024)} KB WebP)`, 'forest');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'فشل رفع الصورة', 'rose');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!nameAr.trim()) return;

    if (!product) {
      const limits = getActiveTenantLimits(activeTenant, planMatrix);
      if (products.length >= limits.max_products) {
        onClose();
        openQuotaLockedModal('الأصناف', products.length, limits.max_products);
        return;
      }
    }

    setSaving(true);
    try {
      const record: Product = {
        id: product?.id || generateUuidV4(),
        tenant_id: activeTenant.id,
        category_id: categoryId || categories[0]?.id || '',
        name_ar: nameAr.trim(),
        name_en: nameEn.trim() || smartTranslateFoodPhraseEn(nameAr) || nameAr.trim(),
        description: description.trim(),
        barcode: barcode.trim(),
        emoji: emoji.trim() || '🍽️',
        image_url: imageUrl,
        price: roundMoney(Math.max(0, Number(price) || 0), 3),
        cost: roundMoney(Math.max(0, Number(cost) || 0), 3),
        calories: calories ? Math.max(0, Math.floor(Number(calories) || 0)) : null,
        tags: { spicy: tagSpicy, isNew: tagNew, veg: tagVeg },
        allergens,
        modifiers: modifiers.filter((m) => m.name_ar.trim()),
        removals: removals.filter((r) => r.name_ar.trim()),
        available,
        updated_at: new Date().toISOString(),
      };
      await saveProduct({ product: record, recipes: recipeRows });
      showToast(product ? '✅ تم تحديث الصنف والوصفة بنجاح' : '✅ تم إضافة الصنف الجديد', 'forest');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={product ? '✏️ تعديل الصنف والإضافات والوصفة' : '➕ إضافة صنف جديد'}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <div className="grid grid-cols-12 gap-2.5 items-center">
          <div className="col-span-3 sm:col-span-2 flex flex-col items-center gap-1">
            <div className="w-14 h-14 rounded-2xl bg-stoneBg border border-gray-200 flex items-center justify-center text-2xl overflow-hidden">
              {imageUrl ? (
                <img src={imageUrl} alt="preview" className="w-full h-full object-cover" />
              ) : (
                emoji
              )}
            </div>
            <label className="text-[10px] font-extrabold text-forest cursor-pointer underline">
              {uploading ? '...' : 'صورة WebP'}
              <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
            </label>
          </div>

          <div className="col-span-9 sm:col-span-10 grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-gray-700 block mb-1">اسم الصنف (عربي) *</label>
              <input
                type="text"
                required
                value={nameAr}
                onChange={(e) => setNameAr(e.target.value)}
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">الاسم (English)</label>
              <input
                type="text"
                dir="ltr"
                value={nameEn}
                onChange={(e) => setNameEn(e.target.value)}
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-semibold"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="col-span-2 sm:col-span-1">
            <label className="font-bold text-gray-700 block mb-1">القسم *</label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.name_ar}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">السعر *</label>
            <input
              type="number"
              required
              min="0"
              step="0.5"
              dir="ltr"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-extrabold text-forest"
            />
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">التكلفة</label>
            <input
              type="number"
              min="0"
              step="0.1"
              dir="ltr"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-bold text-amber-700"
            />
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">الأيقونة / الباركود</label>
            <div className="flex gap-1">
              <input
                type="text"
                maxLength={4}
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                className="w-11 h-9 px-1 bg-stoneBg border border-gray-200 rounded-xl text-center"
              />
              <input
                type="text"
                dir="ltr"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                placeholder="Barcode"
                className="flex-1 h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-mono"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-12 gap-2">
          <div className="col-span-8">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="وصف شهي مختصر للزبون..."
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            />
          </div>
          <div className="col-span-4">
            <input
              type="number"
              min="0"
              dir="ltr"
              value={calories}
              onChange={(e) => setCalories(e.target.value)}
              placeholder="السعرات (kcal)"
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            />
          </div>
        </div>

        {/* Tags & Allergens */}
        <div className="flex flex-wrap items-center gap-3 bg-stoneBg p-2.5 rounded-xl border border-gray-200">
          <label className="flex items-center gap-1 font-bold cursor-pointer">
            <input type="checkbox" checked={available} onChange={(e) => setAvailable(e.target.checked)} />
            <span>متوفر للبيع</span>
          </label>
          <label className="flex items-center gap-1 font-bold cursor-pointer">
            <input type="checkbox" checked={tagSpicy} onChange={(e) => setTagSpicy(e.target.checked)} />
            <span>🌶️ حار</span>
          </label>
          <label className="flex items-center gap-1 font-bold cursor-pointer">
            <input type="checkbox" checked={tagNew} onChange={(e) => setTagNew(e.target.checked)} />
            <span>✨ جديد</span>
          </label>
          <label className="flex items-center gap-1 font-bold cursor-pointer">
            <input type="checkbox" checked={tagVeg} onChange={(e) => setTagVeg(e.target.checked)} />
            <span>🥗 نباتي</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {Object.entries(ALLERGEN_LABELS).map(([k, info]) => {
            const active = allergens.includes(k);
            return (
              <button
                key={k}
                type="button"
                onClick={() =>
                  setAllergens((prev) => (active ? prev.filter((x) => x !== k) : [...prev, k]))
                }
                className={`btn btn-sm ${active ? 'btn-accent' : 'btn-secondary'}`}
              >
                {info.icon} {info.ar}
              </button>
            );
          })}
        </div>

        {/* Paid Modifiers Builder */}
        <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-forest">➕ الإضافات المدفوعة:</span>
            <button
              type="button"
              onClick={() =>
                setModifiers((prev) => [
                  ...prev,
                  { id: generateUuidV4(), name_ar: '', name_en: '', price: 4, cost: 1 },
                ])
              }
              className="btn btn-soft btn-sm"
            >
              + إضافة
            </button>
          </div>
          {modifiers.map((m, idx) => (
            <div key={m.id} className="grid grid-cols-12 gap-1.5 items-center">
              <input
                type="text"
                value={m.name_ar}
                onChange={(e) =>
                  setModifiers((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, name_ar: e.target.value } : x))
                  )
                }
                placeholder="جبنة إضافية"
                className="col-span-6 h-8 px-2 bg-white border border-gray-200 rounded-lg font-bold"
              />
              <input
                type="number"
                min="0"
                step="0.5"
                dir="ltr"
                value={m.price}
                onChange={(e) =>
                  setModifiers((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, price: Number(e.target.value) || 0 } : x))
                  )
                }
                className="col-span-2 h-8 px-1.5 bg-white border border-gray-200 rounded-lg text-center font-bold"
              />
              <input
                type="number"
                min="0"
                step="0.5"
                dir="ltr"
                value={m.cost}
                onChange={(e) =>
                  setModifiers((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, cost: Number(e.target.value) || 0 } : x))
                  )
                }
                placeholder="تكلفة"
                className="col-span-3 h-8 px-1.5 bg-white border border-gray-200 rounded-lg text-center"
              />
              <button
                type="button"
                onClick={() => setModifiers((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 btn btn-danger btn-icon-sm !w-full !h-8"
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        {/* BOM Recipe Linking */}
        {rawMaterials.length > 0 && (
          <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-gray-800">
                📦 مكونات الوصفة (BOM) — التكلفة المحسوبة:{' '}
                <strong className="text-forest">
                  {formatMoney(bomCost, activeTenant.currency_code, activeTenant.currency_symbol)}
                </strong>
              </span>
              <div className="flex items-center gap-1">
                {recipeRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCost(String(bomCost))}
                    className="btn btn-secondary btn-sm"
                  >
                    اعتماد التكلفة
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setRecipeRows((prev) => [
                      ...prev,
                      { material_id: rawMaterials[0].id, qty_per_unit: 0.1 },
                    ])
                  }
                  className="btn btn-soft btn-sm"
                >
                  + مكون
                </button>
              </div>
            </div>
            {recipeRows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <select
                  value={row.material_id}
                  onChange={(e) =>
                    setRecipeRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, material_id: e.target.value } : r))
                    )
                  }
                  className="col-span-7 h-8 px-2 bg-white border border-gray-200 rounded-lg font-bold"
                >
                  {rawMaterials.map((mat) => (
                    <option key={mat.id} value={mat.id}>
                      {mat.name} ({mat.unit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.001"
                  step="0.001"
                  dir="ltr"
                  value={row.qty_per_unit}
                  onChange={(e) =>
                    setRecipeRows((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, qty_per_unit: Number(e.target.value) || 0 } : r
                      )
                    )
                  }
                  className="col-span-4 h-8 px-2 bg-white border border-gray-200 rounded-lg font-bold text-center"
                />
                <button
                  type="button"
                  onClick={() => setRecipeRows((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 btn btn-danger btn-icon-sm !w-full !h-8"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
          <button type="submit" disabled={saving || uploading} className="btn btn-primary btn-md flex-1">
            {saving ? '⏳ جاري الحفظ...' : '💾 حفظ الصنف والوصفة'}
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md min-w-[88px]">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
