import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Modal, PaginationBar } from '../../components/ui';
import {
  BUSINESS_TYPES,
  SUPPORTED_CURRENCIES,
  TABLE_PAGINATION_SIZE,
  type CurrencyCode,
  type VatMode,
} from '../../contracts/constants';
import type { Category, Product } from '../../contracts/types';
import { db, writeWithOutbox } from '../../db/dexie';
import { hasSubscriptionFeature } from '../../services/entitlements';
import { uploadTenantAssetImage } from '../../services/imageCompressor';
import { formatMoney } from '../../services/mathEngine';
import { applyBrandTheme } from '../../services/theme';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { useSyncStore } from '../../stores/syncStore';
import { useUiStore } from '../../stores/uiStore';
import { MenuDesignerModal } from '../menu-studio/MenuDesignerModal';
import { ProductFormModal } from './ProductFormModal';

type HubTab = 'brand' | 'categories' | 'products';

const BRAND_PRESETS = [
  { label: 'الأخضر الملكي', primary: '#1E4D3B', accent: '#D97706' },
  { label: 'الكحلي التنفيذي', primary: '#1E3A5F', accent: '#EA580C' },
  { label: 'القهوة المختصة', primary: '#7C2D12', accent: '#D97706' },
  { label: 'العنابي الفاخر', primary: '#881337', accent: '#E11D48' },
  { label: 'الأسود والذهبي', primary: '#18181B', accent: '#CA8A04' },
];

export function SaasHubPage() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const isSuperAdmin = useAuthStore((s) => s.isSuperAdmin);
  const openFeatureLockedModal = useAuthStore((s) => s.openFeatureLockedModal);
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);

  const categories = useCatalogStore((s) => s.categories);
  const products = useCatalogStore((s) => s.products);
  const loadCatalog = useCatalogStore((s) => s.loadCatalog);
  const saveCategory = useCatalogStore((s) => s.saveCategory);
  const deleteCategory = useCatalogStore((s) => s.deleteCategory);
  const deleteProduct = useCatalogStore((s) => s.deleteProduct);

  const refreshStats = useSyncStore((s) => s.refreshStats);
  const showToast = useUiStore((s) => s.showToast);
  const openConfirm = useUiStore((s) => s.openConfirm);

  const [tab, setTab] = useState<HubTab>('brand');
  const [menuDesignerOpen, setMenuDesignerOpen] = useState(false);

  // Brand form state
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [primaryCol, setPrimaryCol] = useState('#1E4D3B');
  const [accentCol, setAccentCol] = useState('#D97706');
  const [logoEmoji, setLogoEmoji] = useState('🌿');
  const [logoUrl, setLogoUrl] = useState('');
  const [businessType, setBusinessType] = useState('مطعم وكافيه');
  const [vatNumber, setVatNumber] = useState('');
  const [crNumber, setCrNumber] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>('SAR');
  const [vatMode, setVatMode] = useState<VatMode>('exclusive');
  const [vatRate, setVatRate] = useState('15');
  const [tableCount, setTableCount] = useState('12');
  const [footerNote, setFooterNote] = useState('');
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Category Modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catNameAr, setCatNameAr] = useState('');
  const [catNameEn, setCatNameEn] = useState('');
  const [catEmoji, setCatEmoji] = useState('🍔');
  const [catSort, setCatSort] = useState('1');
  const [catActive, setCatActive] = useState(true);

  // Product Modal & Pagination
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [prodPage, setProdPage] = useState(1);

  useEffect(() => {
    if (!activeTenant) return;
    setNameAr(activeTenant.name_ar);
    setNameEn(activeTenant.name_en || '');
    setPrimaryCol(activeTenant.primary_color || '#1E4D3B');
    setAccentCol(activeTenant.accent_color || '#D97706');
    setLogoEmoji(activeTenant.logo_emoji || '🌿');
    setLogoUrl(activeTenant.logo_url || '');
    setBusinessType(activeTenant.business_type || 'مطعم وكافيه');
    setVatNumber(activeTenant.vat_number || '');
    setCrNumber(activeTenant.cr_number || '');
    setAddress(activeTenant.address || '');
    setPhone(activeTenant.phone || '');
    setCurrencyCode(activeTenant.currency_code || 'SAR');
    setVatMode(activeTenant.vat_mode || 'exclusive');
    setVatRate(String(activeTenant.vat_rate ?? 15));
    setTableCount(String(activeTenant.table_count ?? 12));
    setFooterNote(activeTenant.footer_note || '');
    void loadCatalog(activeTenant.id, activeBranch?.id ?? null);
  }, [activeTenant?.id, activeBranch?.id, loadCatalog]);

  if (!activeTenant) return null;

  const hasDesignerFeature =
    isSuperAdmin || hasSubscriptionFeature(activeTenant, planMatrix, 'menuDesigner');
  const fmt = (v: number) =>
    formatMoney(v, activeTenant.currency_code, activeTenant.currency_symbol);

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const res = await uploadTenantAssetImage(file, activeTenant.id, 'logo');
      setLogoUrl(res.url);
      showToast(`🖼️ تم ضغط الشعار (${Math.round(res.byteSize / 1024)} KB WebP)`, 'forest');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر ضغط الشعار', 'rose');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveBrand = async (e: FormEvent) => {
    e.preventDefault();
    const currObj =
      SUPPORTED_CURRENCIES.find((c) => c.code === currencyCode) || SUPPORTED_CURRENCIES[0];

    const updated = {
      ...activeTenant,
      name_ar: nameAr.trim() || activeTenant.name_ar,
      name_en: nameEn.trim() || activeTenant.name_en,
      primary_color: primaryCol,
      accent_color: accentCol,
      logo_emoji: logoEmoji.trim() || '🌿',
      logo_url: logoUrl,
      business_type: businessType,
      vat_number: vatNumber.trim(),
      cr_number: crNumber.trim(),
      address: address.trim(),
      phone: phone.trim(),
      currency_code: currObj.code,
      currency_symbol: currObj.symbol,
      vat_mode: vatMode,
      vat_rate: Math.max(0, Math.min(30, Number(vatRate) || 0)),
      table_count: Math.max(1, Math.min(100, Math.floor(Number(tableCount) || 12))),
      footer_note: footerNote.trim(),
      updated_at: new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
    applyBrandTheme(updated.primary_color, updated.accent_color);
    await reloadPlanMatrixAndTenants();
    await refreshStats();
    showToast('💾 تم حفظ بيانات المنشأة والهوية والضريبة بنجاح', 'forest');
  };

  const openCatModal = (cat: Category | null = null) => {
    setEditingCat(cat);
    if (cat) {
      setCatNameAr(cat.name_ar);
      setCatNameEn(cat.name_en);
      setCatEmoji(cat.emoji);
      setCatSort(String(cat.sort_order));
      setCatActive(cat.active);
    } else {
      setCatNameAr('');
      setCatNameEn('');
      setCatEmoji('🍔');
      setCatSort(String(categories.length + 1));
      setCatActive(true);
    }
    setCatModalOpen(true);
  };

  const handleSaveCat = async (e: FormEvent) => {
    e.preventDefault();
    if (!catNameAr.trim()) return;
    await saveCategory({
      id: editingCat?.id,
      tenantId: activeTenant.id,
      name_ar: catNameAr,
      name_en: catNameEn,
      emoji: catEmoji,
      sort_order: Number(catSort) || 1,
      active: catActive,
    });
    setCatModalOpen(false);
    showToast('✅ تم حفظ القسم بنجاح', 'forest');
  };

  const pagedProducts = products.slice(
    (prodPage - 1) * TABLE_PAGINATION_SIZE,
    prodPage * TABLE_PAGINATION_SIZE
  );

  return (
    <div className="space-y-5">
      {/* Banner */}
      <div
        className="text-white rounded-3xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4"
        style={{ background: `linear-gradient(135deg, ${primaryCol}, ${accentCol})` }}
      >
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 bg-white/15 px-3 py-1 rounded-full text-[11px] font-extrabold">
            <span>🏢</span>
            <span>مركز المنشأة والهوية والمنيو الذكي</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold">{nameAr || activeTenant.name_ar}</h1>
          <p className="text-xs sm:text-sm text-white/90">
            تخصيص الهوية البصرية لحظياً، الضريبة، الطاولات، الأقسام، والأصناف والوصفات BOM
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!hasDesignerFeature) {
                openFeatureLockedModal('menuDesigner');
                return;
              }
              setMenuDesignerOpen(true);
            }}
            className="btn btn-secondary btn-md"
          >
            🎨 تصميم منيو QR
          </button>
          <Link to={`/m/${encodeURIComponent(activeTenant.slug)}`} className="btn btn-secondary btn-md">
            📱 معاينة المنيو
          </Link>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="segmented-group overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={() => setTab('brand')}
          className={`segmented-item ${tab === 'brand' ? 'is-active' : ''}`}
        >
          🎨 الهوية والضريبة + معاينة ZATCA
        </button>
        <button
          type="button"
          onClick={() => setTab('categories')}
          className={`segmented-item ${tab === 'categories' ? 'is-active' : ''}`}
        >
          📂 إدارة الأقسام ({categories.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('products')}
          className={`segmented-item ${tab === 'products' ? 'is-active' : ''}`}
        >
          🍔 الأصناف والأسعار ({products.length})
        </button>
      </div>

      {/* TAB 1: Brand, Tax & Live Receipt Preview */}
      {tab === 'brand' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={handleSaveBrand}
            className="lg:col-span-7 bg-white rounded-2xl p-5 border border-gray-200 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="font-extrabold text-base text-gray-900">بيانات المنشأة والهوية والضريبة</h2>
                <p className="text-gray-500">تحديث لحظي لشعار الفاتورة وإعدادات الضريبة</p>
              </div>
              <button type="submit" className="btn btn-primary btn-md">
                💾 حفظ التغييرات
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {BRAND_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setPrimaryCol(p.primary);
                    setAccentCol(p.accent);
                    applyBrandTheme(p.primary, p.accent);
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: p.primary }} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-stoneBg p-3 rounded-2xl border border-gray-200">
              <label className="bg-white rounded-xl p-2 border border-gray-200 flex items-center justify-between">
                <span>الرئيسي</span>
                <input
                  type="color"
                  value={primaryCol}
                  onChange={(e) => {
                    setPrimaryCol(e.target.value);
                    applyBrandTheme(e.target.value, accentCol);
                  }}
                />
              </label>
              <label className="bg-white rounded-xl p-2 border border-gray-200 flex items-center justify-between">
                <span>الثانوي</span>
                <input
                  type="color"
                  value={accentCol}
                  onChange={(e) => {
                    setAccentCol(e.target.value);
                    applyBrandTheme(primaryCol, e.target.value);
                  }}
                />
              </label>
              <input
                type="text"
                maxLength={4}
                value={logoEmoji}
                onChange={(e) => setLogoEmoji(e.target.value)}
                className="h-10 px-2 bg-white border border-gray-200 rounded-xl text-center text-lg"
                title="إيموجي الشعار"
              />
              <div className="flex items-center gap-1">
                <label className="btn btn-secondary btn-sm flex-1 cursor-pointer">
                  {uploadingLogo ? '...' : '🖼️ الشعار'}
                  <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                </label>
                {logoUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoUrl('')}
                    className="btn btn-danger btn-icon-sm"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-gray-700 block mb-1">اسم المنشأة (عربي) *</label>
                <input
                  type="text"
                  required
                  value={nameAr}
                  onChange={(e) => setNameAr(e.target.value)}
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">اسم المنشأة (English)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={nameEn}
                  onChange={(e) => setNameEn(e.target.value)}
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-semibold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-bold text-gray-700 block mb-1">نوع النشاط</label>
                <select
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                >
                  {BUSINESS_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">الرقم الضريبي ZATCA</label>
                <input
                  type="text"
                  maxLength={15}
                  dir="ltr"
                  value={vatNumber}
                  onChange={(e) => setVatNumber(e.target.value)}
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-mono font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">السجل التجاري CR</label>
                <input
                  type="text"
                  maxLength={15}
                  dir="ltr"
                  value={crNumber}
                  onChange={(e) => setCrNumber(e.target.value)}
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-mono font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="font-bold text-gray-700 block mb-1">العملة</label>
                <select
                  value={currencyCode}
                  onChange={(e) => {
                    const next = e.target.value as CurrencyCode;
                    setCurrencyCode(next);
                    const defVat = SUPPORTED_CURRENCIES.find((c) => c.code === next)?.defaultVat ?? 0;
                    setVatRate(String(defVat));
                  }}
                  className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.nameAr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">نظام الضريبة</label>
                <select
                  value={vatMode}
                  onChange={(e) => setVatMode(e.target.value as VatMode)}
                  className="w-full h-9 px-2 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                >
                  <option value="exclusive">تُضاف فوق السعر</option>
                  <option value="inclusive">مشمولة في السعر</option>
                  <option value="none">بدون ضريبة (0%)</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">نسبة الضريبة %</label>
                <input
                  type="number"
                  min="0"
                  max="30"
                  step="0.5"
                  dir="ltr"
                  value={vatRate}
                  onChange={(e) => setVatRate(e.target.value)}
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-extrabold"
                />
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">عدد الطاولات</label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  dir="ltr"
                  value={tableCount}
                  onChange={(e) => setTableCount(e.target.value)}
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-extrabold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="العنوان / الفرع"
                className="h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-semibold"
              />
              <input
                type="text"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="رقم التواصل 05..."
                className="h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-mono font-semibold"
              />
            </div>

            <input
              type="text"
              value={footerNote}
              onChange={(e) => setFooterNote(e.target.value)}
              placeholder="رسالة تذييل الفاتورة الحرارية..."
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-semibold"
            />
          </form>

          {/* Live Thermal ZATCA Preview (5 cols) */}
          <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-gray-200 space-y-3 text-center text-xs">
            <p className="font-extrabold text-gray-700">معاينة ترويسة الفاتورة الضريبية الحية</p>
            <div className="max-w-xs mx-auto bg-white border border-dashed border-gray-300 rounded-2xl p-4 space-y-2">
              <div
                className="w-12 h-12 rounded-xl text-white mx-auto flex items-center justify-center text-2xl overflow-hidden"
                style={{ backgroundColor: primaryCol }}
              >
                {logoUrl ? <img src={logoUrl} alt="logo" className="w-full h-full object-cover" /> : logoEmoji}
              </div>
              <h3 className="font-extrabold text-base text-gray-900">{nameAr || 'اسم المنشأة'}</h3>
              <p className="text-[11px] text-gray-500">
                {[address, vatNumber ? `الضريبي: ${vatNumber}` : ''].filter(Boolean).join(' • ')}
              </p>
              <div className="border-y border-dashed border-gray-300 py-2 text-[11px] space-y-1">
                <div className="flex justify-between">
                  <span>برجر الأصالة × 1</span>
                  <strong>{fmt(32)}</strong>
                </div>
                <div className="flex justify-between text-gray-500">
                  <span>الضريبة ({vatMode === 'none' ? '0%' : `${vatRate}%`})</span>
                  <span>
                    {fmt(
                      vatMode === 'exclusive'
                        ? roundMoney3(32 * ((Number(vatRate) || 0) / 100))
                        : 0
                    )}
                  </span>
                </div>
              </div>
              <p className="text-[11px] font-bold text-gray-700">{footerNote || 'شكراً لزيارتكم!'}</p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Categories Manager */}
      {tab === 'categories' && (
        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-base text-gray-900">أقسام المنيو ({categories.length})</h2>
            <button type="button" onClick={() => openCatModal(null)} className="btn btn-primary btn-sm">
              + إضافة قسم
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-2xl">{cat.emoji}</span>
                  <div>
                    <p className="font-extrabold text-gray-900">{cat.name_ar}</p>
                    <p className="text-[11px] text-gray-500">
                      {cat.name_en} • ترتيب: {cat.sort_order}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => openCatModal(cat)} className="btn btn-secondary btn-sm">
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openConfirm({
                        title: 'حذف قسم',
                        message: `هل تريد حذف قسم «${cat.name_ar}»؟`,
                        danger: true,
                        onConfirm: async () => {
                          await deleteCategory(cat.id, activeTenant.id);
                          showToast('🗑️ تم حذف القسم', 'amber');
                        },
                      })
                    }
                    className="btn btn-danger btn-icon-sm"
                  >
                    🗑️
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: Products Catalog */}
      {tab === 'products' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <div className="p-4 border-b border-gray-100 flex items-center justify-between">
            <h2 className="font-extrabold text-base text-gray-900">
              قائمة الأصناف والأسعار ({products.length})
            </h2>
            <button
              type="button"
              onClick={() => {
                setEditingProduct(null);
                setProdModalOpen(true);
              }}
              className="btn btn-primary btn-sm"
            >
              + إضافة صنف جديد
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
                  <th className="py-3 px-4">الصنف</th>
                  <th className="py-3 px-3">القسم</th>
                  <th className="py-3 px-3">السعر</th>
                  <th className="py-3 px-3">التكلفة</th>
                  <th className="py-3 px-3 text-center">الحالة</th>
                  <th className="py-3 px-4 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                {pagedProducts.map((p) => {
                  const cat = categories.find((c) => c.id === p.category_id);
                  return (
                    <tr key={p.id} className="hover:bg-stoneBg/60">
                      <td className="py-3 px-4 font-extrabold text-gray-900 whitespace-nowrap">
                        {p.emoji} {p.name_ar}
                      </td>
                      <td className="py-3 px-3 text-xs text-gray-500 whitespace-nowrap">
                        {cat?.name_ar || '-'}
                      </td>
                      <td className="py-3 px-3 font-extrabold text-forest whitespace-nowrap">
                        {fmt(p.price)}
                      </td>
                      <td className="py-3 px-3 font-bold text-amber-700 whitespace-nowrap">
                        {fmt(p.cost)}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                            p.available ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {p.available ? '✓ متوفر' : '🚫 متوقف'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="tbl-actions">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(p);
                              setProdModalOpen(true);
                            }}
                            className="btn btn-secondary btn-sm"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openConfirm({
                                title: 'حذف الصنف',
                                message: `هل تريد حذف «${p.name_ar}»؟`,
                                danger: true,
                                onConfirm: async () => {
                                  await deleteProduct(p.id, activeTenant.id);
                                  showToast('🗑️ تم حذف الصنف', 'amber');
                                },
                              })
                            }
                            className="btn btn-danger btn-sm"
                          >
                            حذف
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar page={prodPage} totalItems={products.length} onPageChange={setProdPage} />
        </div>
      )}

      {/* Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={editingCat ? 'تعديل القسم' : 'إضافة قسم جديد'}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={handleSaveCat} className="space-y-3 text-xs">
          <div>
            <label className="font-bold text-gray-700 block mb-1">اسم القسم (عربي) *</label>
            <input
              type="text"
              required
              value={catNameAr}
              onChange={(e) => setCatNameAr(e.target.value)}
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
            />
          </div>
          <div>
            <label className="font-bold text-gray-700 block mb-1">الاسم (English)</label>
            <input
              type="text"
              dir="ltr"
              value={catNameEn}
              onChange={(e) => setCatNameEn(e.target.value)}
              className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-gray-700 block mb-1">الإيموجي</label>
              <input
                type="text"
                maxLength={4}
                value={catEmoji}
                onChange={(e) => setCatEmoji(e.target.value)}
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-center"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">الترتيب</label>
              <input
                type="number"
                min="1"
                dir="ltr"
                value={catSort}
                onChange={(e) => setCatSort(e.target.value)}
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={catActive} onChange={(e) => setCatActive(e.target.checked)} />
            <span className="font-bold">قسم نشط ويظهر للزبائن</span>
          </label>
          <div className="flex items-center gap-2 pt-2">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              💾 حفظ
            </button>
            <button type="button" onClick={() => setCatModalOpen(false)} className="btn btn-ghost btn-md">
              إلغاء
            </button>
          </div>
        </form>
      </Modal>

      <ProductFormModal
        open={prodModalOpen}
        onClose={() => {
          setProdModalOpen(false);
          setEditingProduct(null);
        }}
        product={editingProduct}
      />

      <MenuDesignerModal open={menuDesignerOpen} onClose={() => setMenuDesignerOpen(false)} />
    </div>
  );
}

function roundMoney3(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export default SaasHubPage;
