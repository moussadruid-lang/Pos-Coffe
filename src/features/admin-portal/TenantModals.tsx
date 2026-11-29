import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import {
  BUSINESS_TYPES,
  ROLE_DEFAULT_PERMISSIONS,
  SAAS_FEATURE_CATALOG,
  SUPPORTED_CURRENCIES,
  ZATCA_GENESIS_PIH,
  type CurrencyCode,
  type FeatureKey,
  type PlanId,
  type SubscriptionStatus,
} from '../../contracts/constants';
import {
  getDefaultMenuDesignConfig,
  getDefaultQRDesign,
  type Branch,
  type Category,
  type Product,
  type StaffMember,
  type Tenant,
} from '../../contracts/types';
import { db, deleteWithOutbox, writeWithOutbox } from '../../db/dexie';
import { generateUuidV4, hashPin } from '../../services/crypto';
import { getActiveTenantLimits, getPlanLabelAr, resolveTenantFeatures } from '../../services/entitlements';
import { getCurrencyInfo } from '../../services/mathEngine';
import { useAuthStore } from '../../stores/authStore';
import { useUiStore } from '../../stores/uiStore';

export function CreateTenantModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);
  const recordAuditEvent = useAuthStore((s) => s.recordAuditEvent);
  const showToast = useUiStore((s) => s.showToast);

  const [emoji, setEmoji] = useState('☕');
  const [nameAr, setNameAr] = useState('');
  const [businessType, setBusinessType] = useState<string>(BUSINESS_TYPES[0]);
  const [vatNumber, setVatNumber] = useState('');
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>('SAR');
  const [applyDefaultVat, setApplyDefaultVat] = useState(true);
  const [slug, setSlug] = useState('');
  const [password, setPassword] = useState('1234');
  const [planId, setPlanId] = useState<PlanId>('pro');
  const [primaryColor, setPrimaryColor] = useState('#1E4D3B');
  const [accentColor, setAccentColor] = useState('#D97706');
  const [seedDemo, setSeedDemo] = useState(true);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = nameAr.trim();
    const cleanSlug = slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    if (!cleanName || !cleanSlug || password.trim().length < 4) {
      showToast('⚠️ أدخل اسم المنشأة ومعرف الدخول (إنجليزي) وكلمة مرور لا تقل عن 4 أحرف.', 'amber');
      return;
    }

    const existing = await db.tenants.where('slug').equals(cleanSlug).first();
    if (existing || cleanSlug === 'admin') {
      showToast('⚠️ اسم المستخدم/المعرف مستخدم بالفعل. اختر معرفاً فريداً.', 'amber');
      return;
    }

    const curr = getCurrencyInfo(currencyCode);
    const nowIso = new Date().toISOString();
    const expDate = new Date(Date.now() + 86400000 * 30).toISOString().split('T')[0];
    const tenantId = generateUuidV4();
    const mainBranchId = generateUuidV4();

    const tenant: Tenant = {
      id: tenantId,
      slug: cleanSlug,
      name_ar: cleanName,
      name_en: cleanName,
      business_type: businessType,
      logo_url: '',
      logo_emoji: emoji.trim() || '🏢',
      primary_color: primaryColor,
      accent_color: accentColor,
      vat_number: vatNumber.trim(),
      cr_number: '',
      address: '',
      phone: '',
      footer_note: 'شكراً لزيارتكم ونتمنى لكم وجبة شهية!',
      currency_code: curr.code,
      currency_symbol: curr.symbol,
      vat_mode: applyDefaultVat && curr.defaultVat > 0 ? 'exclusive' : 'none',
      vat_rate: applyDefaultVat ? curr.defaultVat : 0,
      table_count: 10,
      plan_id: planId,
      subscription_status: 'active',
      expires_at: expDate,
      feature_overrides: null,
      menu_design: getDefaultMenuDesignConfig(primaryColor, accentColor),
      qr_design: getDefaultQRDesign(),
      zatca_config: {
        env: 'sandbox',
        icv: 0,
        last_pih: ZATCA_GENESIS_PIH,
        street: '',
        building: '',
        district: '',
        city: '',
        postal_code: '',
        proxy_url: '',
      },
      active_branch_id: mainBranchId,
      sound_enabled: true,
      pos_lang_mode: 'both',
      kds_lang_mode: 'both',
      menu_lang_mode: 'both',
      created_at: nowIso,
      updated_at: nowIso,
    };

    const branch: Branch = {
      id: mainBranchId,
      tenant_id: tenantId,
      name: 'الفرع الرئيسي',
      address: '',
      phone: '',
      is_main: true,
      active: true,
      created_at: nowIso,
    };

    const [ownerPinHash, cashierPinHash] = await Promise.all([
      hashPin(password.trim(), tenantId),
      hashPin('1111', tenantId),
    ]);

    const staffRows: StaffMember[] = [
      {
        id: generateUuidV4(),
        tenant_id: tenantId,
        branch_id: mainBranchId,
        auth_user_id: null,
        name: 'مدير المنشأة (المالك)',
        username: `owner@${cleanSlug}`,
        role: 'owner',
        pin_hash: ownerPinHash,
        active: true,
        permissions: ROLE_DEFAULT_PERMISSIONS.owner,
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: generateUuidV4(),
        tenant_id: tenantId,
        branch_id: mainBranchId,
        auth_user_id: null,
        name: 'كاشير الفرع',
        username: `cashier@${cleanSlug}`,
        role: 'cashier',
        pin_hash: cashierPinHash,
        active: true,
        permissions: ROLE_DEFAULT_PERMISSIONS.cashier,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ];

    await db.transaction('rw', db.tenants, db.branches, db.staff_members, db.categories, db.products, async () => {
      await db.tenants.put(tenant);
      await db.branches.put(branch);
      await db.staff_members.bulkPut(staffRows);

      if (seedDemo) {
        const cat1Id = generateUuidV4();
        const cat2Id = generateUuidV4();
        const cats: Category[] = [
          { id: cat1Id, tenant_id: tenantId, name_ar: 'الأصناف الرئيسية', name_en: 'Main Items', emoji: '🍽️', sort_order: 1, active: true, updated_at: nowIso },
          { id: cat2Id, tenant_id: tenantId, name_ar: 'مشروبات', name_en: 'Drinks', emoji: '🥤', sort_order: 2, active: true, updated_at: nowIso },
        ];
        const prods: Product[] = [
          {
            id: generateUuidV4(),
            tenant_id: tenantId,
            category_id: cat1Id,
            name_ar: 'صنف تجريبي 1',
            name_en: 'Sample Item 1',
            description: 'وصف الصنف التجريبي',
            barcode: '1001',
            emoji: emoji.trim() || '🍽️',
            image_url: '',
            price: 25,
            cost: 9,
            calories: 420,
            tags: { spicy: false, isNew: true, veg: false },
            allergens: [],
            modifiers: [],
            removals: [],
            available: true,
            updated_at: nowIso,
          },
          {
            id: generateUuidV4(),
            tenant_id: tenantId,
            category_id: cat2Id,
            name_ar: 'مشروب بارد',
            name_en: 'Cold Drink',
            description: 'مشروب منعش',
            barcode: '1002',
            emoji: '🧋',
            image_url: '',
            price: 15,
            cost: 4,
            calories: 150,
            tags: { spicy: false, isNew: false, veg: true },
            allergens: [],
            modifiers: [],
            removals: [],
            available: true,
            updated_at: nowIso,
          },
        ];
        await db.categories.bulkPut(cats);
        await db.products.bulkPut(prods);
      }
    });

    await reloadPlanMatrixAndTenants();
    await recordAuditEvent('tenant_ops', cleanName, `إنشاء منشأة جديدة (${cleanSlug}) على باقة ${getPlanLabelAr(planId)}`, tenantId);
    showToast(`✅ تم إنشاء منشأة "${cleanName}" بنجاح (${cleanSlug} / ${password})`, 'forest');
    setNameAr('');
    setSlug('');
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="🏢 إنشاء منشأة جديدة (SaaS Tenant)" maxWidthClass="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-4 gap-3">
          <div className="col-span-1">
            <label htmlFor="nt-emoji" className="block text-xs font-bold text-gray-700 mb-1">
              أيقونة
            </label>
            <input
              id="nt-emoji"
              type="text"
              maxLength={4}
              value={emoji}
              onChange={(e) => setEmoji(e.target.value)}
              className="w-full h-10 px-2 bg-stoneBg border border-gray-200 rounded-xl text-center text-xl"
            />
          </div>
          <div className="col-span-3">
            <label htmlFor="nt-name" className="block text-xs font-bold text-gray-700 mb-1">
              اسم المنشأة (عربي) *
            </label>
            <input
              id="nt-name"
              type="text"
              required
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              placeholder="مثال: مقهى ومحمصة رشفة"
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-sm font-bold"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="nt-type" className="block text-xs font-bold text-gray-700 mb-1">
              نوع النشاط
            </label>
            <select
              id="nt-type"
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
              className="w-full h-10 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
            >
              {BUSINESS_TYPES.map((bt) => (
                <option key={bt} value={bt}>
                  {bt}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="nt-vat" className="block text-xs font-bold text-gray-700 mb-1">
              الرقم الضريبي (اختياري)
            </label>
            <input
              id="nt-vat"
              type="text"
              maxLength={15}
              dir="ltr"
              value={vatNumber}
              onChange={(e) => setVatNumber(e.target.value)}
              placeholder="310XXXXXXXXXXXX"
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono font-bold"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="nt-curr" className="block text-xs font-bold text-gray-700 mb-1">
              الدولة والعملة *
            </label>
            <select
              id="nt-curr"
              value={currencyCode}
              onChange={(e) => setCurrencyCode(e.target.value as CurrencyCode)}
              className="w-full h-10 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold text-forest"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.countryAr} ({c.symbol})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="nt-plan" className="block text-xs font-bold text-gray-700 mb-1">
              الباقة المبدئية
            </label>
            <select
              id="nt-plan"
              value={planId}
              onChange={(e) => setPlanId(e.target.value as PlanId)}
              className="w-full h-10 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold text-forest"
            >
              {(['free', 'basic', 'pro', 'enterprise'] as PlanId[]).map((pk) => (
                <option key={pk} value={pk}>
                  {getPlanLabelAr(pk)} ({planMatrix[pk].monthly_price})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-2.5">
          <p className="text-[11px] font-extrabold text-forest">🔑 بيانات الدخول والمعرف العام (Slug):</p>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="nt-slug" className="block text-[11px] font-bold text-gray-700 mb-1">
                معرف الدخول / Slug *
              </label>
              <input
                id="nt-slug"
                type="text"
                required
                dir="ltr"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="burgerhouse"
                className="w-full h-9 px-3 bg-white border border-gray-200 rounded-xl text-xs font-mono font-bold"
              />
            </div>
            <div>
              <label htmlFor="nt-pass" className="block text-[11px] font-bold text-gray-700 mb-1">
                كلمة مرور المالك *
              </label>
              <input
                id="nt-pass"
                type="text"
                required
                minLength={4}
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-9 px-3 bg-white border border-gray-200 rounded-xl text-xs font-mono font-bold"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="nt-primary" className="block text-xs font-bold text-gray-700 mb-1">
              اللون الأساسي
            </label>
            <input
              id="nt-primary"
              type="color"
              value={primaryColor}
              onChange={(e) => setPrimaryColor(e.target.value)}
              className="w-full h-10 p-1 bg-stoneBg border border-gray-200 rounded-xl cursor-pointer"
            />
          </div>
          <div>
            <label htmlFor="nt-accent" className="block text-xs font-bold text-gray-700 mb-1">
              اللون الثانوي
            </label>
            <input
              id="nt-accent"
              type="color"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              className="w-full h-10 p-1 bg-stoneBg border border-gray-200 rounded-xl cursor-pointer"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700">
          <input
            type="checkbox"
            checked={applyDefaultVat}
            onChange={(e) => setApplyDefaultVat(e.target.checked)}
            className="w-4 h-4 accent-forest rounded"
          />
          <span>تطبيق نسبة الضريبة القياسية للدولة تلقائياً</span>
        </label>

        <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700">
          <input
            type="checkbox"
            checked={seedDemo}
            onChange={(e) => setSeedDemo(e.target.checked)}
            className="w-4 h-4 accent-forest rounded"
          />
          <span>تعبئة أقسام وأصناف مبدئية جاهزة</span>
        </label>

        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className="btn btn-primary btn-md flex-1">
            إنشاء المنشأة الآن
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function SubscriptionEditorModal({
  tenant,
  onClose,
}: {
  tenant: Tenant | null;
  onClose: () => void;
}) {
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);
  const recordAuditEvent = useAuthStore((s) => s.recordAuditEvent);
  const showToast = useUiStore((s) => s.showToast);

  const [planId, setPlanId] = useState<PlanId>('pro');
  const [price, setPrice] = useState(299);
  const [status, setStatus] = useState<SubscriptionStatus>('active');
  const [expiresAt, setExpiresAt] = useState('');
  const [maxBranches, setMaxBranches] = useState(5);
  const [maxProducts, setMaxProducts] = useState(300);
  const [maxStaff, setMaxStaff] = useState(15);
  const [features, setFeatures] = useState<Record<FeatureKey, boolean>>(planMatrix.pro.features);

  useEffect(() => {
    if (!tenant) return;
    const lim = getActiveTenantLimits(tenant, planMatrix);
    setPlanId(tenant.plan_id);
    setPrice(lim.monthly_price);
    setStatus(tenant.subscription_status);
    setExpiresAt(tenant.expires_at);
    setMaxBranches(lim.max_branches);
    setMaxProducts(lim.max_products);
    setMaxStaff(lim.max_staff);
    setFeatures(resolveTenantFeatures(tenant, planMatrix));
  }, [tenant, planMatrix]);

  if (!tenant) return null;

  const handlePlanChange = (nextPlan: PlanId) => {
    setPlanId(nextPlan);
    const def = planMatrix[nextPlan];
    setPrice(def.monthly_price);
    setMaxBranches(def.max_branches);
    setMaxProducts(def.max_products);
    setMaxStaff(def.max_staff);
    setFeatures({ ...def.features });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const def = planMatrix[planId];
    const hasCustomDiff = SAAS_FEATURE_CATALOG.some((f) => Boolean(features[f.key]) !== Boolean(def.features[f.key]));

    const updated: Tenant = {
      ...tenant,
      plan_id: planId,
      subscription_status: status,
      expires_at: expiresAt,
      monthly_price_override: price !== def.monthly_price ? price : null,
      max_branches_override: maxBranches !== def.max_branches ? maxBranches : null,
      max_products_override: maxProducts !== def.max_products ? maxProducts : null,
      max_staff_override: maxStaff !== def.max_staff ? maxStaff : null,
      feature_overrides: hasCustomDiff ? features : null,
      updated_at: new Date().toISOString(),
    };

    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: tenant.id,
      entityType: 'tenant',
    });
    await reloadPlanMatrixAndTenants();
    await recordAuditEvent(
      'sub_change',
      tenant.name_ar,
      `تحديث الباقة إلى ${getPlanLabelAr(planId)} (${status}) حتى ${expiresAt}`,
      tenant.id
    );
    showToast(`✅ تم تحديث باقة ومميزات "${tenant.name_ar}"`, 'forest');
    onClose();
  };

  const enabledCount = SAAS_FEATURE_CATALOG.filter((f) => features[f.key]).length;

  return (
    <Modal
      open={Boolean(tenant)}
      onClose={onClose}
      title="👑 إدارة اشتراك وصلاحيات مميزات المنشأة"
      subtitle={`${tenant.name_ar} • ${enabledCount} / ${SAAS_FEATURE_CATALOG.length} ميزة`}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="sub-plan-sel" className="block text-xs font-bold text-gray-700 mb-1">
              الباقة *
            </label>
            <select
              id="sub-plan-sel"
              value={planId}
              onChange={(e) => handlePlanChange(e.target.value as PlanId)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold"
            >
              {(['free', 'basic', 'pro', 'enterprise'] as PlanId[]).map((pk) => (
                <option key={pk} value={pk}>
                  {getPlanLabelAr(pk)} ({planMatrix[pk].monthly_price})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sub-price-inp" className="block text-xs font-bold text-gray-700 mb-1">
              قيمة الاشتراك الشهري
            </label>
            <input
              id="sub-price-inp"
              type="number"
              min={0}
              value={price}
              onChange={(e) => setPrice(Math.max(0, Number(e.target.value) || 0))}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold text-forest"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="sub-stat-sel" className="block text-xs font-bold text-gray-700 mb-1">
              حالة الاشتراك *
            </label>
            <select
              id="sub-stat-sel"
              value={status}
              onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold"
            >
              <option value="active">✓ نشط (Active)</option>
              <option value="trial">🧪 فترة تجريبية (Trial)</option>
              <option value="suspended">⛔ موقوف (Suspended)</option>
              <option value="expired">⌛ منتهي (Expired)</option>
            </select>
          </div>
          <div>
            <label htmlFor="sub-exp-inp" className="block text-xs font-bold text-gray-700 mb-1">
              تاريخ الانتهاء *
            </label>
            <input
              id="sub-exp-inp"
              type="date"
              required
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-bold"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 bg-stoneBg rounded-2xl p-3 border border-gray-200">
          <div>
            <label htmlFor="sub-mbr" className="block text-[11px] font-bold text-gray-700 mb-1">
              🏬 أقصى فروع
            </label>
            <input
              id="sub-mbr"
              type="number"
              min={1}
              value={maxBranches}
              onChange={(e) => setMaxBranches(Math.max(1, Number(e.target.value) || 1))}
              className="w-full h-9 px-2 bg-white border border-gray-200 rounded-xl text-xs font-extrabold text-center"
            />
          </div>
          <div>
            <label htmlFor="sub-mpr" className="block text-[11px] font-bold text-gray-700 mb-1">
              🍔 أقصى أصناف
            </label>
            <input
              id="sub-mpr"
              type="number"
              min={5}
              value={maxProducts}
              onChange={(e) => setMaxProducts(Math.max(5, Number(e.target.value) || 15))}
              className="w-full h-9 px-2 bg-white border border-gray-200 rounded-xl text-xs font-extrabold text-center"
            />
          </div>
          <div>
            <label htmlFor="sub-mst" className="block text-[11px] font-bold text-gray-700 mb-1">
              👥 أقصى موظفين
            </label>
            <input
              id="sub-mst"
              type="number"
              min={1}
              value={maxStaff}
              onChange={(e) => setMaxStaff(Math.max(1, Number(e.target.value) || 2))}
              className="w-full h-9 px-2 bg-white border border-gray-200 rounded-xl text-xs font-extrabold text-center"
            />
          </div>
        </div>

        <div className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-gray-900">🧩 المميزات المتاحة:</p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFeatures({ ...planMatrix[planId].features })}
                className="btn btn-secondary btn-sm"
              >
                🔄 افتراضي الباقة
              </button>
              <button
                type="button"
                onClick={() => {
                  const allOn = {} as Record<FeatureKey, boolean>;
                  SAAS_FEATURE_CATALOG.forEach((f) => {
                    allOn[f.key] = true;
                  });
                  setFeatures(allOn);
                }}
                className="btn btn-soft btn-sm"
              >
                الكل
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {SAAS_FEATURE_CATALOG.map((f) => (
              <label
                key={f.key}
                className={`flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-xl border cursor-pointer ${
                  features[f.key] ? 'border-forest/40' : 'border-gray-200'
                }`}
              >
                <span className="font-bold text-gray-800 truncate">
                  {f.icon} {f.name}
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(features[f.key])}
                  onChange={(e) =>
                    setFeatures((prev) => ({ ...prev, [f.key]: e.target.checked }))
                  }
                  className="w-4 h-4 accent-forest rounded shrink-0"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className="btn btn-primary btn-md flex-1">
            ✅ حفظ الاشتراك والمميزات
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BranchesManagerModal({
  tenant,
  onClose,
}: {
  tenant: Tenant | null;
  onClose: () => void;
}) {
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);
  const showToast = useUiStore((s) => s.showToast);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => {
    if (!tenant) return;
    void db.branches.where('tenant_id').equals(tenant.id).toArray().then(setBranches);
  }, [tenant]);

  if (!tenant) return null;
  const lim = getActiveTenantLimits(tenant, planMatrix);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (branches.length >= lim.max_branches) {
      showToast(`⚠️ وصلت المنشأة للحد الأقصى للفروع (${lim.max_branches}).`, 'amber');
      return;
    }
    if (!name.trim()) return;
    const br: Branch = {
      id: generateUuidV4(),
      tenant_id: tenant.id,
      name: name.trim(),
      address: address.trim(),
      phone: phone.trim(),
      is_main: false,
      active: true,
      created_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.branches,
      record: br,
      tenantId: tenant.id,
      entityType: 'branch',
    });
    setBranches((prev) => [...prev, br]);
    setName('');
    setAddress('');
    setPhone('');
    await reloadPlanMatrixAndTenants();
    showToast(`✅ تم إضافة فرع "${br.name}"`, 'forest');
  };

  const handleDelete = async (branchId: string) => {
    if (branches.length <= 1) return;
    await deleteWithOutbox({
      table: db.branches,
      id: branchId,
      tenantId: tenant.id,
      entityType: 'branch',
    });
    setBranches((prev) => prev.filter((b) => b.id !== branchId));
    await reloadPlanMatrixAndTenants();
    showToast('🗑️ تم حذف الفرع', 'amber');
  };

  return (
    <Modal
      open={Boolean(tenant)}
      onClose={onClose}
      title="🏬 إدارة فروع المنشأة"
      subtitle={`${tenant.name_ar} (${branches.length} / ${lim.max_branches} فروع)`}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <form onSubmit={handleAdd} className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 space-y-2.5">
          <p className="text-xs font-extrabold text-gray-800">+ إضافة فرع جديد:</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="اسم الفرع"
              className="h-9 px-3 bg-white border border-gray-200 rounded-xl text-xs font-bold"
            />
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="المدينة / الحي"
              className="h-9 px-3 bg-white border border-gray-200 rounded-xl text-xs"
            />
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="05XXXXXXXX"
              className="h-9 px-3 bg-white border border-gray-200 rounded-xl text-xs font-mono"
            />
          </div>
          <button type="submit" className="btn btn-primary btn-sm w-full">
            إضافة الفرع
          </button>
        </form>

        <div className="space-y-2">
          {branches.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between gap-2 bg-white p-3 rounded-2xl border border-gray-200"
            >
              <div>
                <p className="text-xs font-extrabold text-gray-900">
                  🏬 {b.name}{' '}
                  {b.is_main && (
                    <span className="px-1.5 py-0.5 rounded bg-forest-soft text-forest text-[9px]">رئيسي</span>
                  )}
                </p>
                <p className="text-[11px] text-gray-500">
                  {b.address || '-'} {b.phone ? `• ${b.phone}` : ''}
                </p>
              </div>
              {branches.length > 1 && !b.is_main && (
                <button type="button" onClick={() => void handleDelete(b.id)} className="btn btn-danger btn-sm">
                  حذف
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export function TenantCredentialsModal({
  tenant,
  onClose,
}: {
  tenant: Tenant | null;
  onClose: () => void;
}) {
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);
  const recordAuditEvent = useAuthStore((s) => s.recordAuditEvent);
  const showToast = useUiStore((s) => s.showToast);

  const [slug, setSlug] = useState('');
  const [newOwnerPin, setNewOwnerPin] = useState('');
  const [staffPreview, setStaffPreview] = useState<StaffMember[]>([]);

  useEffect(() => {
    if (!tenant) return;
    setSlug(tenant.slug);
    setNewOwnerPin('');
    void db.staff_members.where('tenant_id').equals(tenant.id).toArray().then(setStaffPreview);
  }, [tenant]);

  if (!tenant) return null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!cleanSlug || cleanSlug === 'admin') {
      showToast('⚠️ أدخل معرف دخول صالح (غير admin).', 'amber');
      return;
    }
    const other = await db.tenants.where('slug').equals(cleanSlug).first();
    if (other && other.id !== tenant.id) {
      showToast('⚠️ هذا المعرف مستخدم لمطعم آخر.', 'amber');
      return;
    }

    const updatedTenant: Tenant = { ...tenant, slug: cleanSlug, updated_at: new Date().toISOString() };
    await writeWithOutbox({
      table: db.tenants,
      record: updatedTenant,
      tenantId: tenant.id,
      entityType: 'tenant',
    });

    if (newOwnerPin.trim().length >= 4) {
      const ownerRow = staffPreview.find((s) => s.role === 'owner');
      if (ownerRow) {
        const pinHash = await hashPin(newOwnerPin.trim(), tenant.id);
        await writeWithOutbox({
          table: db.staff_members,
          record: {
            ...ownerRow,
            pin_hash: pinHash,
            username: `owner@${cleanSlug}`,
            updated_at: new Date().toISOString(),
          },
          tenantId: tenant.id,
          entityType: 'staff_member',
        });
      }
    }

    await reloadPlanMatrixAndTenants();
    await recordAuditEvent('tenant_ops', tenant.name_ar, `تحديث بيانات الدخول (${cleanSlug})`, tenant.id);
    showToast(`✅ تم تحديث بيانات الدخول لـ "${tenant.name_ar}"`, 'forest');
    onClose();
  };

  const buildWelcomeText = () => {
    const appUrl = typeof window !== 'undefined' ? `${window.location.origin}/login` : '';
    return [
      `🌿 أهلاً بكم في نظام نُظم POS SaaS`,
      `المنشأة: ${tenant.name_ar}`,
      `الباقة: ${getPlanLabelAr(tenant.plan_id)} (صالحة حتى ${tenant.expires_at})`,
      ``,
      `🔑 معرف دخول مدير المطعم: ${slug}`,
      newOwnerPin ? `• كلمة المرور الجديدة: ${newOwnerPin}` : '',
      `🔗 رابط الدخول: ${appUrl}`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  return (
    <Modal
      open={Boolean(tenant)}
      onClose={onClose}
      title="🔑 بيانات الدخول والتسليم للمنشأة"
      subtitle={tenant.name_ar}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label htmlFor="tc-slug" className="block text-xs font-bold text-gray-700 mb-1">
            معرف الدخول العام (Slug) *
          </label>
          <input
            id="tc-slug"
            type="text"
            required
            dir="ltr"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono font-bold"
          />
        </div>
        <div>
          <label htmlFor="tc-pass" className="block text-xs font-bold text-gray-700 mb-1">
            تعيين كلمة مرور جديدة للمالك (اختياري)
          </label>
          <input
            id="tc-pass"
            type="text"
            minLength={4}
            dir="ltr"
            value={newOwnerPin}
            onChange={(e) => setNewOwnerPin(e.target.value)}
            placeholder="اتركه فارغاً للإبقاء على الحالية"
            className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono font-bold"
          />
        </div>

        <div className="bg-stoneBg rounded-2xl p-3 border border-gray-200 space-y-1.5">
          <p className="text-[11px] font-extrabold text-gray-800">👥 حسابات موظفي المنشأة:</p>
          {staffPreview.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between text-[11px] bg-white px-2.5 py-1.5 rounded-xl border border-gray-200"
            >
              <span className="font-bold text-gray-800">{s.name}</span>
              <span className="font-mono text-forest font-extrabold" dir="ltr">
                {s.username}
              </span>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(buildWelcomeText()).catch(() => undefined);
              showToast('📋 تم نسخ رسالة تسليم البيانات', 'forest');
            }}
            className="btn btn-soft btn-sm flex-1"
          >
            📋 نسخ رسالة الترحيب
          </button>
          <button
            type="button"
            onClick={() => {
              const phone = tenant.phone.replace(/[^0-9]/g, '');
              const url = phone
                ? `https://wa.me/${phone}?text=${encodeURIComponent(buildWelcomeText())}`
                : `https://wa.me/?text=${encodeURIComponent(buildWelcomeText())}`;
              window.open(url, '_blank', 'noopener');
            }}
            className="btn btn-secondary btn-sm flex-1"
          >
            💬 إرسال واتساب
          </button>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className="btn btn-primary btn-md flex-1">
            💾 حفظ بيانات الدخول
          </button>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-md">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
