import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '../../components/ui';
import { getDefaultQRDesign, type QRDesignConfig } from '../../contracts/types';
import { db, writeWithOutbox } from '../../db/dexie';
import { formatDateTime, triggerElementPrint } from '../../services/formatters';
import { useAuthStore } from '../../stores/authStore';
import { useOpsStore } from '../../stores/opsStore';
import { useSyncStore } from '../../stores/syncStore';
import { useUiStore } from '../../stores/uiStore';
import { MenuDesignerModal } from '../menu-studio/MenuDesignerModal';

function hexLuminance(hex: string): number {
  const clean = String(hex || '#000000').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function getQrContrast(hexA: string, hexB: string): number {
  const l1 = hexLuminance(hexA);
  const l2 = hexLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function QrStudioPage() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const feedbacks = useOpsStore((s) => s.feedbacks);
  const loadOps = useOpsStore((s) => s.loadOps);
  const deleteFeedback = useOpsStore((s) => s.deleteFeedback);
  const refreshStats = useSyncStore((s) => s.refreshStats);
  const showToast = useUiStore((s) => s.showToast);

  const [selectedTable, setSelectedTable] = useState('1');
  const [qrTab, setQrTab] = useState<'card' | 'pattern' | 'text'>('card');
  const [qrConfig, setQrConfig] = useState<QRDesignConfig>(getDefaultQRDesign());
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [menuDesignerOpen, setMenuDesignerOpen] = useState(false);
  const [feedbacksOpen, setFeedbacksOpen] = useState(false);

  useEffect(() => {
    if (!activeTenant) return;
    setQrConfig({ ...getDefaultQRDesign(), ...(activeTenant.qr_design || {}) });
    void loadOps(activeTenant.id, null);
  }, [activeTenant?.id, loadOps]);

  const menuUrl = activeTenant
    ? `${window.location.origin}/m/${encodeURIComponent(activeTenant.slug)}?table=${encodeURIComponent(selectedTable)}`
    : '';

  const darkHex = qrConfig.qrDarkColor || activeTenant?.primary_color || '#1E4D3B';
  const bgHex = qrConfig.qrBgColor || '#FFFFFF';
  const lowContrast = getQrContrast(darkHex, bgHex) < 3.2;

  useEffect(() => {
    if (!menuUrl) return;
    let cancelled = false;
    import('qrcode')
      .then((QR) =>
        QR.toDataURL(menuUrl, {
          width: 320,
          margin: 2,
          errorCorrectionLevel: qrConfig.centerLogo === 'none' ? 'M' : 'H',
          color: { dark: darkHex, light: bgHex },
        })
      )
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [menuUrl, darkHex, bgHex, qrConfig.centerLogo]);

  if (!activeTenant) return null;

  const updateDesign = <K extends keyof QRDesignConfig>(key: K, val: QRDesignConfig[K]) => {
    setQrConfig((prev) => ({ ...prev, [key]: val }));
  };

  const handleSaveQrDesign = async () => {
    const updated = {
      ...activeTenant,
      qr_design: qrConfig,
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
    showToast('💾 تم حفظ تصميم باركود QR بنجاح', 'forest');
  };

  const handleDownloadQrPng = async () => {
    try {
      const QR = await import('qrcode');
      const hiResUrl = await QR.toDataURL(menuUrl, {
        width: 800,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: darkHex, light: bgHex },
      });
      const a = document.createElement('a');
      a.href = hiResUrl;
      a.download = `qr-${activeTenant.slug}-table-${selectedTable}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast('⬇️ تم تحميل صورة الباركود بدقة 800×800', 'forest');
    } catch {
      showToast('تعذر تحميل صورة QR', 'rose');
    }
  };

  const paletteStyle = (() => {
    switch (qrConfig.cardTheme) {
      case 'minimal_white':
        return { bg: '#FFFFFF', text: '#111827', border: activeTenant.primary_color };
      case 'luxury_dark':
        return { bg: '#0F172A', text: '#F8FAFC', border: '#D97706' };
      case 'warm_cafe':
        return { bg: '#FAF4EC', text: '#451A03', border: '#92400E' };
      case 'modern_accent':
        return { bg: '#FFFFFF', text: '#111827', border: activeTenant.accent_color };
      default:
        return { bg: activeTenant.primary_color, text: '#FFFFFF', border: activeTenant.accent_color };
    }
  })();

  const tableOptions = [
    ...Array.from({ length: Math.max(1, activeTenant.table_count) }, (_, i) => String(i + 1)),
    'سفري',
  ];

  const avgRating =
    feedbacks.length > 0
      ? (feedbacks.reduce((s, f) => s + f.rating, 0) / feedbacks.length).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-gray-900">
            🔳 استوديو باركود المنيو والإعدادات (QR Studio)
          </h1>
          <p className="text-xs text-gray-500">
            خصّص بطاقة الطاولة ورمز QR واطبع بطاقات الطاولات A4 أو خصّص منيو الزبون
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMenuDesignerOpen(true)}
            className="btn btn-soft btn-md"
          >
            🎨 استوديو المنيو
          </button>
          <button
            type="button"
            onClick={() => setFeedbacksOpen(true)}
            className="btn btn-secondary btn-md"
          >
            ⭐ تقييمات الزبائن ({feedbacks.length})
          </button>
          <button
            type="button"
            onClick={() => void handleSaveQrDesign()}
            className="btn btn-primary btn-md"
          >
            💾 حفظ التصميم
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Card Live Preview + Export Actions (7 cols) */}
        <div className="lg:col-span-7 bg-white rounded-2xl p-5 border border-gray-200 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
            <h2 className="font-extrabold text-base text-gray-900">معاينة بطاقة الطاولة الحية</h2>
            <div className="flex items-center gap-2">
              <label htmlFor="qr-table-select" className="text-xs font-bold text-gray-700">
                الطاولة:
              </label>
              <select
                id="qr-table-select"
                value={selectedTable}
                onChange={(e) => setSelectedTable(e.target.value)}
                className="h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold text-forest"
              >
                {tableOptions.map((t) => (
                  <option key={t} value={t}>
                    {t === 'سفري' ? 'طلبات خارجية / سفري' : `طاولة رقم ${t}`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
            {/* Printable Card */}
            <div className="space-y-2">
              <div
                id="printable-qr-card"
                className={`p-6 text-center border-4 mx-auto w-full max-w-xs relative overflow-hidden ${
                  qrConfig.cardCorners === 'sharp'
                    ? 'rounded-xl'
                    : qrConfig.cardCorners === 'pill'
                    ? 'rounded-[32px]'
                    : 'rounded-3xl'
                }`}
                style={{
                  backgroundColor: paletteStyle.bg,
                  color: paletteStyle.text,
                  borderColor: paletteStyle.border,
                }}
              >
                {qrConfig.showHeaderLogo && (
                  <div className="w-12 h-12 rounded-2xl bg-white/20 mx-auto flex items-center justify-center text-2xl mb-2 overflow-hidden">
                    {activeTenant.logo_url ? (
                      <img
                        src={activeTenant.logo_url}
                        alt={activeTenant.name_ar}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      activeTenant.logo_emoji || '🌿'
                    )}
                  </div>
                )}
                <h3 className="font-extrabold text-lg">{activeTenant.name_ar}</h3>

                {qrConfig.showTableBadge && (
                  <span
                    className="inline-block text-white text-xs font-extrabold px-3.5 py-1 rounded-full my-2"
                    style={{ backgroundColor: activeTenant.accent_color }}
                  >
                    {selectedTable === 'سفري' ? 'طلبات سفري' : `طاولة رقم ${selectedTable}`}
                  </span>
                )}

                <div
                  className="p-3 rounded-2xl my-3 inline-block relative border border-black/10"
                  style={{ backgroundColor: bgHex }}
                >
                  {qrDataUrl ? (
                    <img src={qrDataUrl} alt="Menu QR" className="w-40 h-40 block" />
                  ) : (
                    <div className="w-40 h-40 flex items-center justify-center text-xs text-gray-400">
                      QR
                    </div>
                  )}
                  {qrConfig.centerLogo !== 'none' && (
                    <span className="absolute inset-0 m-auto w-9 h-9 rounded-xl bg-white border border-gray-200 flex items-center justify-center text-lg shadow-sm">
                      {qrConfig.centerLogo === 'brand'
                        ? activeTenant.logo_emoji || '🌿'
                        : qrConfig.centerIcon || '🍽️'}
                    </span>
                  )}
                </div>

                <p className="font-extrabold text-sm">{qrConfig.headlineText}</p>
                {qrConfig.sublineText && <p className="text-[11px] opacity-80 mt-0.5">{qrConfig.sublineText}</p>}
              </div>

              {lowContrast && (
                <div className="rounded-xl px-3 py-2 bg-amber-50 border border-amber-300 text-amber-950 text-[11px] font-extrabold text-center">
                  ⚠️ التباين بين لون الباركود والخلفية منخفض — اختر لوناً أغمق لمسح أسرع
                </div>
              )}
            </div>

            {/* Export Actions & Live Links */}
            <div className="space-y-3 text-xs">
              <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-1.5">
                <p className="text-[11px] font-extrabold text-gray-600">رابط المنيو المباشر لهذه الطاولة:</p>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    dir="ltr"
                    value={menuUrl}
                    className="w-full h-9 px-2.5 bg-white border border-gray-200 rounded-xl text-[11px] font-mono text-gray-600"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(menuUrl);
                      showToast('📋 تم نسخ رابط الطاولة', 'forest');
                    }}
                    className="btn btn-secondary btn-sm shrink-0"
                  >
                    📋 نسخ
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => triggerElementPrint('printable-qr-card', 'print-a4')}
                  className="btn btn-primary btn-md"
                >
                  🖨️ طباعة البطاقة
                </button>
                <button type="button" onClick={() => void handleDownloadQrPng()} className="btn btn-soft btn-md">
                  🔳 تحميل QR PNG
                </button>
              </div>

              <div className="pt-2 border-t border-gray-100 grid grid-cols-2 gap-2">
                <Link
                  to={`/m/${encodeURIComponent(activeTenant.slug)}?table=${encodeURIComponent(selectedTable)}`}
                  className="btn btn-accent btn-sm"
                >
                  📱 فتح المنيو الحي
                </Link>
                <Link
                  to={`/tv-menu/${encodeURIComponent(activeTenant.slug)}`}
                  className="btn btn-secondary btn-sm"
                >
                  📺 لوحة TV Menu
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Customizer Controls Panel (5 cols) */}
        <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-gray-200 space-y-4 text-xs">
          <div className="segmented-group w-full grid grid-cols-3">
            <button
              type="button"
              onClick={() => setQrTab('card')}
              className={`segmented-item ${qrTab === 'card' ? 'is-active' : ''}`}
            >
              🎨 القالب
            </button>
            <button
              type="button"
              onClick={() => setQrTab('pattern')}
              className={`segmented-item ${qrTab === 'pattern' ? 'is-active' : ''}`}
            >
              🔳 الألوان والشعار
            </button>
            <button
              type="button"
              onClick={() => setQrTab('text')}
              className={`segmented-item ${qrTab === 'text' ? 'is-active' : ''}`}
            >
              ✏️ النصوص
            </button>
          </div>

          {qrTab === 'card' && (
            <div className="space-y-3">
              <p className="font-extrabold text-gray-800">قالب بطاقة الطاولة:</p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['royal_brand', 'هوية المنشأة'],
                    ['minimal_white', 'أبيض موفر حبر'],
                    ['luxury_dark', 'فخامة داكنة'],
                    ['warm_cafe', 'مقهى دافئ'],
                    ['modern_accent', 'إطار مميز'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => updateDesign('cardTheme', val)}
                    className={`btn btn-sm ${qrConfig.cardTheme === val ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <p className="font-extrabold text-gray-800 pt-1">استدارة البطاقة:</p>
              <div className="segmented-group w-full grid grid-cols-3">
                {(
                  [
                    ['rounded', 'ناعم'],
                    ['pill', 'بيضاوي'],
                    ['sharp', 'حادة'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => updateDesign('cardCorners', val)}
                    className={`segmented-item ${qrConfig.cardCorners === val ? 'is-active' : ''}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}

          {qrTab === 'pattern' && (
            <div className="space-y-3">
              <p className="font-extrabold text-gray-800">الشعار داخل الباركود:</p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['none', 'بدون'],
                    ['brand', 'شعار المتجر'],
                    ['emoji', 'أيقونة 🍽️'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => updateDesign('centerLogo', val)}
                    className={`btn btn-sm ${qrConfig.centerLogo === val ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <label className="bg-stoneBg rounded-xl p-2.5 border border-gray-200 flex items-center justify-between">
                  <span className="font-bold">لون الباركود</span>
                  <input
                    type="color"
                    value={darkHex}
                    onChange={(e) => updateDesign('qrDarkColor', e.target.value)}
                  />
                </label>
                <label className="bg-stoneBg rounded-xl p-2.5 border border-gray-200 flex items-center justify-between">
                  <span className="font-bold">خلفية الباركود</span>
                  <input
                    type="color"
                    value={bgHex}
                    onChange={(e) => updateDesign('qrBgColor', e.target.value)}
                  />
                </label>
              </div>
            </div>
          )}

          {qrTab === 'text' && (
            <div className="space-y-3">
              <div>
                <label className="font-bold text-gray-700 block mb-1">العنوان الرئيسي:</label>
                <input
                  type="text"
                  value={qrConfig.headlineText}
                  onChange={(e) => updateDesign('headlineText', e.target.value)}
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-gray-700 block mb-1">النص الفرعي:</label>
                <input
                  type="text"
                  value={qrConfig.sublineText}
                  onChange={(e) => updateDesign('sublineText', e.target.value)}
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl font-bold"
                />
              </div>
              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="font-bold">إظهار شعار المتجر أعلى البطاقة</span>
                <input
                  type="checkbox"
                  checked={qrConfig.showHeaderLogo}
                  onChange={(e) => updateDesign('showHeaderLogo', e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="font-bold">إظهار شارة رقم الطاولة</span>
                <input
                  type="checkbox"
                  checked={qrConfig.showTableBadge}
                  onChange={(e) => updateDesign('showTableBadge', e.target.checked)}
                />
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Menu Designer Modal */}
      <MenuDesignerModal open={menuDesignerOpen} onClose={() => setMenuDesignerOpen(false)} />

      {/* Customer CSAT Feedbacks Modal */}
      <Modal
        open={feedbacksOpen}
        onClose={() => setFeedbacksOpen(false)}
        title="⭐ تقييمات وملاحظات الزبائن (CSAT)"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200">
              <span className="text-gray-500 font-bold">متوسط التقييم</span>
              <p className="text-xl font-extrabold text-amber-600 mt-0.5">⭐ {avgRating} / 5</p>
            </div>
            <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200">
              <span className="text-gray-500 font-bold">إجمالي التقييمات</span>
              <p className="text-xl font-extrabold text-gray-900 mt-0.5">{feedbacks.length}</p>
            </div>
          </div>

          <div className="space-y-2 max-h-[50vh] overflow-y-auto">
            {feedbacks.length === 0 ? (
              <p className="py-8 text-center text-gray-400 font-bold">
                لا توجد تقييمات بعد — تظهر تلقائياً بعد تقييم الزبائن من منيو QR
              </p>
            ) : (
              feedbacks.map((f) => (
                <div
                  key={f.id}
                  className="bg-stoneBg rounded-2xl p-3 border border-gray-200 flex items-start justify-between gap-2"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span>{'⭐'.repeat(f.rating)}</span>
                      <span className="font-mono font-bold text-forest">{f.pager_number || 'QR'}</span>
                      <span className="text-[10px] text-gray-400">{formatDateTime(f.created_at)}</span>
                    </div>
                    <p className="font-bold text-gray-800">{f.comment || 'تقييم سريع'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteFeedback(f.id, activeTenant.id)}
                    className="btn btn-danger btn-icon-sm"
                  >
                    ✕
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default QrStudioPage;
