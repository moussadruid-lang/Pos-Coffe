import { useEffect, useState, type ChangeEvent } from 'react';
import { Modal } from '../../components/ui';
import { getDefaultMenuDesignConfig, type MenuDesignConfig } from '../../contracts/types';
import { db, writeWithOutbox } from '../../db/dexie';
import { uploadTenantAssetImage } from '../../services/imageCompressor';
import { useAuthStore } from '../../stores/authStore';
import { useCatalogStore } from '../../stores/catalogStore';
import { useSyncStore } from '../../stores/syncStore';
import { useUiStore } from '../../stores/uiStore';

interface MenuDesignerModalProps {
  open: boolean;
  onClose: () => void;
}

type StudioTab = 'appearance' | 'layout' | 'content';

export function MenuDesignerModal({ open, onClose }: MenuDesignerModalProps) {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const products = useCatalogStore((s) => s.products);
  const refreshStats = useSyncStore((s) => s.refreshStats);
  const showToast = useUiStore((s) => s.showToast);

  const [tab, setTab] = useState<StudioTab>('appearance');
  const [draft, setDraft] = useState<MenuDesignConfig>(getDefaultMenuDesignConfig());
  const [uploadingCover, setUploadingCover] = useState(false);

  useEffect(() => {
    if (!open || !activeTenant) return;
    setDraft({
      ...getDefaultMenuDesignConfig(activeTenant.primary_color, activeTenant.accent_color),
      ...(activeTenant.menu_design || {}),
    });
  }, [open, activeTenant]);

  if (!activeTenant) return null;

  const updateField = <K extends keyof MenuDesignConfig>(key: K, val: MenuDesignConfig[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  const applyPresetTemplate = (preset: 'burger' | 'cafe' | 'fine' | 'fast') => {
    const presets: Record<typeof preset, Partial<MenuDesignConfig>> = {
      burger: {
        themePreset: 'luxury-dark',
        layout: 'hero-photo',
        categoryStyle: 'icon-circles',
        showStoriesBar: true,
        headerStyle: draft.coverImage ? 'cover' : 'gradient',
        fontFamily: 'cairo',
        cornerStyle: 'balanced',
        priceStyle: 'pill',
        cardStyle: 'elevated',
        useCustomColors: true,
        customPrimary: '#1E293B',
        customAccent: '#EA580C',
      },
      cafe: {
        themePreset: 'warm-cafe',
        layout: 'cards',
        categoryStyle: 'underline',
        headerStyle: draft.coverImage ? 'cover' : 'gradient',
        fontFamily: 'tajawal',
        cornerStyle: 'rounded',
        priceStyle: 'clean',
        cardStyle: 'bordered',
        useCustomColors: true,
        customPrimary: '#7C2D12',
        customAccent: '#D97706',
      },
      fine: {
        themePreset: 'modern-light',
        layout: 'editorial',
        categoryStyle: 'underline',
        showStoriesBar: false,
        headerStyle: 'clean',
        fontFamily: 'amiri',
        fontScale: 'large',
        cornerStyle: 'sharp',
        priceStyle: 'clean',
        cardStyle: 'flat',
        useCustomColors: true,
        customPrimary: '#1E3A5F',
        customAccent: '#B45309',
      },
      fast: {
        themePreset: 'minimal-editorial',
        layout: 'grid',
        categoryStyle: 'pills',
        headerStyle: 'gradient',
        fontFamily: 'almarai',
        cornerStyle: 'rounded',
        priceStyle: 'pill',
        cardStyle: 'bordered',
        useCustomColors: false,
      },
    };
    setDraft((prev) => ({ ...prev, ...presets[preset] }));
    showToast('✨ تم تطبيق القالب على المعاينة — اضغط حفظ لتثبيته للزبائن', 'forest');
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    try {
      const res = await uploadTenantAssetImage(file, activeTenant.id, 'cover');
      setDraft((prev) => ({ ...prev, coverImage: res.url, headerStyle: 'cover' }));
      showToast(`🖼️ تم ضغط الغلاف (${Math.round(res.byteSize / 1024)} KB WebP)`, 'forest');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'فشل رفع الغلاف', 'rose');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSave = async () => {
    const updated = {
      ...activeTenant,
      menu_design: draft,
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
    useAuthStore.setState({ activeTenant: updated });
    await refreshStats();
    showToast('💾 تم حفظ تصميم المنيو وتفعيله لصفحة الزبون!', 'forest');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🎨 استوديو تصميم منيو الزبون (QR)"
      subtitle="تحكم كامل في المظهر والتخطيط والخطوط والألوان لكل منشأة"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 text-xs">
        <div className="segmented-group w-full grid grid-cols-3">
          <button
            type="button"
            onClick={() => setTab('appearance')}
            className={`segmented-item ${tab === 'appearance' ? 'is-active' : ''}`}
          >
            🎨 المظهر والألوان
          </button>
          <button
            type="button"
            onClick={() => setTab('layout')}
            className={`segmented-item ${tab === 'layout' ? 'is-active' : ''}`}
          >
            📐 التخطيط والخط
          </button>
          <button
            type="button"
            onClick={() => setTab('content')}
            className={`segmented-item ${tab === 'content' ? 'is-active' : ''}`}
          >
            ℹ️ المحتوى والروابط
          </button>
        </div>

        {tab === 'appearance' && (
          <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
            <div className="bg-forest-soft/60 rounded-2xl p-3 border border-forest/20 space-y-2">
              <p className="font-extrabold text-forest">⚡ قوالب مطاعم جاهزة بضغطة واحدة:</p>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" onClick={() => applyPresetTemplate('burger')} className="btn btn-secondary btn-sm">
                  🍔 مطعم برجر عصري
                </button>
                <button type="button" onClick={() => applyPresetTemplate('cafe')} className="btn btn-secondary btn-sm">
                  ☕ مقهى مختص دافئ
                </button>
                <button type="button" onClick={() => applyPresetTemplate('fine')} className="btn btn-secondary btn-sm">
                  🍽️ كلاسيكي فاخر
                </button>
                <button type="button" onClick={() => applyPresetTemplate('fast')} className="btn btn-secondary btn-sm">
                  ⚡ وجبات سريعة بسيط
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-extrabold text-gray-800 block">طابع الألوان العام:</label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['modern-light', '🌿 عصري فاتح'],
                    ['warm-cafe', '☕ كافيه دافئ'],
                    ['luxury-dark', '🌙 فاخر داكن'],
                    ['minimal-editorial', '⚡ أبيض بسيط'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => updateField('themePreset', val)}
                    className={`btn btn-sm ${draft.themePreset === val ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-extrabold text-gray-800">🖌️ تفعيل ألوان مخصصة للمنيو</span>
                <input
                  type="checkbox"
                  checked={draft.useCustomColors}
                  onChange={(e) => updateField('useCustomColors', e.target.checked)}
                />
              </label>
              {draft.useCustomColors && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="bg-white rounded-xl p-2 border border-gray-200 flex items-center justify-between">
                    <span>الرئيسي</span>
                    <input
                      type="color"
                      value={draft.customPrimary}
                      onChange={(e) => updateField('customPrimary', e.target.value)}
                    />
                  </label>
                  <label className="bg-white rounded-xl p-2 border border-gray-200 flex items-center justify-between">
                    <span>التمييز</span>
                    <input
                      type="color"
                      value={draft.customAccent}
                      onChange={(e) => updateField('customAccent', e.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="font-extrabold text-gray-800 block">صورة غلاف الهيدر (WebP {'< 60KB'}):</label>
              <div className="flex items-center gap-2">
                <label className="btn btn-secondary btn-sm cursor-pointer">
                  <span>{uploadingCover ? '⏳ جاري الضغط...' : '🖼️ رفع غلاف'}</span>
                  <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
                </label>
                {draft.coverImage && (
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, coverImage: '', headerStyle: 'gradient' }))}
                    className="btn btn-danger btn-sm"
                  >
                    إزالة الغلاف
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'layout' && (
          <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
            <div>
              <label className="font-extrabold text-gray-800 block mb-1.5">تخطيط البطاقات:</label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['cards', '🃏 بطاقات متوازنة'],
                    ['hero-photo', '📸 صور واسعة 16:9'],
                    ['grid', '🔲 شبكة مدمجة'],
                    ['editorial', '📜 قائمة مطعم أنيقة'],
                    ['compact', '📋 قائمة سريعة'],
                  ] as const
                ).map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateField('layout', v)}
                    className={`btn btn-sm ${draft.layout === v ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold text-gray-700 block mb-1">وضع المنيو:</label>
                <select
                  value={draft.menuMode}
                  onChange={(e) => updateField('menuMode', e.target.value as 'ordering' | 'view-only')}
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                >
                  <option value="ordering">🛒 استلام طلبات الزبائن</option>
                  <option value="view-only">📖 تصفح فقط (بدون سلة)</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">خط المنيو:</label>
                <select
                  value={draft.fontFamily}
                  onChange={(e) => updateField('fontFamily', e.target.value as MenuDesignConfig['fontFamily'])}
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                >
                  <option value="cairo">Cairo (عصري)</option>
                  <option value="tajawal">Tajawal (ناعم)</option>
                  <option value="almarai">Almarai (واضح)</option>
                  <option value="amiri">Amiri (كلاسيكي)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5 bg-stoneBg rounded-2xl p-3 border border-gray-200">
              <p className="font-extrabold text-gray-800 mb-1">عناصر الواجهة المعروضة للزبون:</p>
              {(
                [
                  ['showSearchBar', 'شريط البحث السريع'],
                  ['showImages', 'إظهار صور وأيقونات الأصناف'],
                  ['showDescriptions', 'إظهار وصف الأصناف'],
                  ['showCaloriesAndTags', 'السعرات الحرارية والحساسية'],
                  ['showStoriesBar', 'شريط القصص الدائري (Stories)'],
                  ['showPopularSection', 'قسم اختيارات الشيف'],
                  ['showWaiterButton', 'زر نداء المضيف'],
                  ['showActiveCouponsInMenu', 'شريط الكوبونات النشطة'],
                  ['showSoldOutItems', 'إظهار الأصناف غير المتوفرة كـ «نفد»'],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="flex items-center justify-between py-1 cursor-pointer">
                  <span className="font-bold text-gray-700">{lbl}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(draft[k])}
                    onChange={(e) => updateField(k, e.target.checked)}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {tab === 'content' && (
          <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
            <div>
              <label className="font-bold text-gray-700 block mb-1">العبارة التعريفية (Tagline):</label>
              <input
                type="text"
                value={draft.tagline}
                onChange={(e) => updateField('tagline', e.target.value)}
                placeholder="مثال: قهوة مختصة محمصة يومياً"
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">شريط الإعلان الترويجي:</label>
              <input
                type="text"
                value={draft.promoText}
                onChange={(e) => updateField('promoText', e.target.value)}
                placeholder="مثال: خصم 15% على طلبات الغداء حتى الساعة 4"
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold text-gray-700 block mb-1">شبكة Wi-Fi للزبائن:</label>
                <input
                  type="text"
                  value={draft.wifiInfo}
                  onChange={(e) => updateField('wifiInfo', e.target.value)}
                  placeholder="AlAsalah_Guest / 123456"
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">ساعات العمل:</label>
                <input
                  type="text"
                  value={draft.workingHours}
                  onChange={(e) => updateField('workingHours', e.target.value)}
                  placeholder="9 صباحاً — 1 منتصف الليل"
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                />
              </div>
            </div>
            <div>
              <label className="font-bold text-gray-700 block mb-1">رابط خرائط جوجل (Google Maps):</label>
              <input
                type="url"
                dir="ltr"
                value={draft.mapsUrl}
                onChange={(e) => updateField('mapsUrl', e.target.value)}
                placeholder="https://maps.google.com/..."
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-mono"
              />
            </div>

            {products.length > 0 && (
              <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-1.5">
                <p className="font-extrabold text-gray-800">🌟 اختيارات الشيف (Featured Items):</p>
                <div className="flex flex-wrap gap-1.5">
                  {products.slice(0, 12).map((p) => {
                    const active = draft.featuredProductIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({
                            ...prev,
                            featuredProductIds: active
                              ? prev.featuredProductIds.filter((x) => x !== p.id)
                              : [...prev.featuredProductIds, p.id],
                          }));
                        }}
                        className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                      >
                        {p.emoji} {p.name_ar}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 pt-2 border-t border-gray-200">
          <button type="button" onClick={() => void handleSave()} className="btn btn-primary btn-md flex-1">
            💾 حفظ تصميم المنيو وتفعيله
          </button>
          <button
            type="button"
            onClick={() => setDraft(getDefaultMenuDesignConfig(activeTenant.primary_color, activeTenant.accent_color))}
            className="btn btn-ghost btn-md"
          >
            🔄 افتراضي
          </button>
        </div>
      </div>
    </Modal>
  );
}
