import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from '../ui';
import { CURRENCY_MAP, SUPPORTED_CURRENCIES, type CurrencyCode } from '../../contracts/constants';
import { db, writeWithOutbox } from '../../db/dexie';
import { PlanAndFeatureModals } from '../../features/auth/PlanModals';
import { PosLockOverlay } from '../../features/auth/PosLockOverlay';
import { StaffPinModal } from '../../features/auth/StaffPinModal';
import {
  canManageStaffAccounts,
  canStaffAccessSection,
  checkSectionSubscriptionAccess,
  getRoleLabelAr,
  type AppSectionKey,
} from '../../services/entitlements';
import { useAuthStore } from '../../stores/authStore';
import { useSyncStore } from '../../stores/syncStore';
import { useUiStore } from '../../stores/uiStore';

interface NavDef {
  to: string;
  section: AppSectionKey;
  icon: string;
  label: string;
}

const PRIMARY_TABS: NavDef[] = [
  { to: '/pos', section: 'pos', icon: '🖥️', label: 'الكاشير' },
  { to: '/invoices', section: 'invoices', icon: '🧾', label: 'الفواتير' },
  { to: '/kds', section: 'kds', icon: '👨‍🍳', label: 'المطبخ والمخزون' },
  { to: '/management', section: 'management', icon: '📊', label: 'الإدارة والأرباح' },
  { to: '/shifts', section: 'shifts', icon: '🔐', label: 'الورديات' },
];

export function AppLayout() {
  const navigate = useNavigate();
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const tenants = useAuthStore((s) => s.tenants);
  const branches = useAuthStore((s) => s.branches);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const activeStaff = useAuthStore((s) => s.activeStaff);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const isSuperAdmin = useAuthStore((s) => s.isSuperAdmin);
  const enterTenantAsSuperAdmin = useAuthStore((s) => s.enterTenantAsSuperAdmin);
  const returnToSuperAdminPortal = useAuthStore((s) => s.returnToSuperAdminPortal);
  const switchActiveBranch = useAuthStore((s) => s.switchActiveBranch);
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);
  const setMyPlanModalOpen = useAuthStore((s) => s.setMyPlanModalOpen);
  const setPosLocked = useAuthStore((s) => s.setPosLocked);
  const logout = useAuthStore((s) => s.logout);

  const darkSlate = useUiStore((s) => s.darkSlate);
  const toggleDarkSlate = useUiStore((s) => s.toggleDarkSlate);
  const showToast = useUiStore((s) => s.showToast);

  const online = useSyncStore((s) => s.online);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const setOnline = useSyncStore((s) => s.setOnline);
  const refreshStats = useSyncStore((s) => s.refreshStats);
  const syncNow = useSyncStore((s) => s.syncNow);

  const [moreOpen, setMoreOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [staffModalOpen, setStaffModalOpen] = useState(false);

  const moreRef = useRef<HTMLDivElement>(null);
  const prefsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void refreshStats();
    const onOnline = () => {
      setOnline(true);
      showToast('🟢 عاد الاتصال بالإنترنت — جاري مزامنة العمليات المعلقة...', 'forest');
      void syncNow(true);
    };
    const onOffline = () => {
      setOnline(false);
      showToast('🟠 انقطع الاتصال — يعمل النظام محلياً بأمان (Offline-First)', 'amber');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshStats, setOnline, showToast, syncNow]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreRef.current && !moreRef.current.contains(target)) setMoreOpen(false);
      if (prefsRef.current && !prefsRef.current.contains(target)) setPrefsOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreOpen(false);
        setPrefsOpen(false);
      }
      if (e.key === 'F10' && activeTenant) {
        e.preventDefault();
        setPosLocked(true);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [activeTenant, setPosLocked]);

  const handleCurrencyChange = async (code: CurrencyCode) => {
    if (!activeTenant) return;
    const info = CURRENCY_MAP[code];
    if (!info) return;
    const updated = {
      ...activeTenant,
      currency_code: info.code,
      currency_symbol: info.symbol,
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
    await reloadPlanMatrixAndTenants();
    await refreshStats();
    showToast(`${info.flag} تم تغيير العملة إلى ${info.nameAr} (${info.symbol})`, 'forest');
  };

  const handleToggleSound = async () => {
    if (!activeTenant) return;
    const nextSound = !(activeTenant.sound_enabled ?? true);
    const updated = {
      ...activeTenant,
      sound_enabled: nextSound,
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
    await reloadPlanMatrixAndTenants();
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
    showToast('🚪 تم تسجيل الخروج بنجاح', 'amber');
  };

  const activeBranches = branches.filter((b) => b.active);
  const planBadgeMap = { free: 'FREE', basic: 'BASIC', pro: 'PRO', enterprise: 'ENT' };
  const moreDefs: NavDef[] = [
    { to: '/saas-hub', section: 'saas-hub', icon: '🏢', label: 'المنشأة والمنيو' },
    { to: '/purchases', section: 'purchases', icon: '🛒', label: 'المشتريات والموردون' },
    { to: '/expenses', section: 'expenses', icon: '💸', label: 'المصروفات التشغيلية' },
    { to: '/cloud-zatca', section: 'cloud-zatca', icon: '☁️', label: 'السحابة و ZATCA' },
    { to: '/qr-studio', section: 'qr-studio', icon: '🔳', label: 'باركود المنيو والإعدادات' },
  ];
  const moreItems = moreDefs.filter((item) =>
    canStaffAccessSection(item.section, isSuperAdmin, activeStaff)
  );

  const canManageStaff = canManageStaffAccounts(isSuperAdmin, activeStaff);

  return (
    <div className="min-h-screen flex flex-col bg-stoneBg">
      {/* Super Admin Preview Banner */}
      {isSuperAdmin && activeTenant && (
        <div className="bg-slate-900 text-amber-200 border-b border-amber-500/40 px-4 py-2 text-xs">
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-extrabold">
              <span>👑</span>
              <span>
                وضع معاينة مالك النظام • تتصفح الآن:{' '}
                <strong className="text-white">{activeTenant.name_ar}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  returnToSuperAdminPortal();
                  navigate('/admin-portal');
                }}
                className="btn btn-secondary btn-sm"
              >
                ← العودة للوحة مالك النظام
              </button>
              <button type="button" onClick={() => void handleLogout()} className="btn btn-danger-solid btn-sm">
                🚪 خروج
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Matte Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white border-b border-gray-200">
        <div className="max-w-[1440px] mx-auto px-2.5 sm:px-4">
          <div className="flex items-center justify-between h-16 gap-2">
            {/* Brand & Tenant/Branch Selector */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-forest text-white flex items-center justify-center text-lg font-extrabold overflow-hidden shrink-0">
                {activeTenant?.logo_url ? (
                  <img
                    src={activeTenant.logo_url}
                    alt={activeTenant.name_ar}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  activeTenant?.logo_emoji || '🌿'
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-extrabold text-xs sm:text-sm text-forest leading-tight truncate max-w-[115px] xl:max-w-[175px]">
                    {activeTenant?.name_ar || 'نُظم POS'}
                  </span>
                  {activeTenant && (
                    <button
                      type="button"
                      onClick={() => setMyPlanModalOpen(true)}
                      title="عرض باقة الاشتراك والمميزات"
                      className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-forest-soft text-forest text-[10px] font-extrabold shrink-0"
                    >
                      {planBadgeMap[activeTenant.plan_id]}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                  {isSuperAdmin && tenants.length > 0 && (
                    <select
                      aria-label="التبديل بين المنشآت"
                      value={activeTenant?.id || ''}
                      onChange={(e) => void enterTenantAsSuperAdmin(e.target.value)}
                      className="text-[10px] font-bold text-gray-600 bg-stoneBg border border-gray-200 rounded-lg px-1.5 py-0.5 max-w-[115px] focus:outline-none"
                    >
                      {tenants.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.logo_emoji} {t.name_ar}
                        </option>
                      ))}
                    </select>
                  )}
                  {activeBranches.length > 1 && (
                    <select
                      aria-label="التبديل بين فروع المنشأة"
                      value={activeBranch?.id || ''}
                      onChange={(e) => void switchActiveBranch(e.target.value)}
                      className="text-[10px] font-extrabold text-forest bg-forest-soft border border-forest/20 rounded-lg px-1.5 py-0.5 max-w-[100px] focus:outline-none"
                    >
                      {activeBranches.map((b) => (
                        <option key={b.id} value={b.id}>
                          🏬 {b.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            </div>

            {/* Primary Navigation Tabs */}
            <div className="flex items-center gap-1 min-w-0">
              <nav aria-label="التنقل الرئيسي" className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
                {PRIMARY_TABS.filter((tab) => canStaffAccessSection(tab.section, isSuperAdmin, activeStaff)).map(
                  (tab) => {
                    const subOk = checkSectionSubscriptionAccess(
                      tab.section,
                      isSuperAdmin,
                      activeTenant,
                      planMatrix
                    ).allowed;
                    return (
                      <NavLink
                        key={tab.to}
                        to={tab.to}
                        className={({ isActive }) =>
                          `inline-flex items-center gap-1.5 h-9 px-2.5 xl:px-3 rounded-xl text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors ${
                            isActive
                              ? 'bg-forest text-white'
                              : 'text-gray-600 hover:bg-gray-100'
                          } ${!subOk ? 'opacity-60' : ''}`
                        }
                      >
                        <span>{tab.icon}</span>
                        <span>{tab.label}</span>
                      </NavLink>
                    );
                  }
                )}
              </nav>

              {(moreItems.length > 0 || canManageStaff || activeTenant) && (
                <div ref={moreRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-expanded={moreOpen}
                    onClick={() => {
                      setPrefsOpen(false);
                      setMoreOpen((v) => !v);
                    }}
                    className="btn btn-secondary h-9 px-2.5 rounded-xl text-xs shrink-0"
                  >
                    <span>⚙️</span>
                    <span className="hidden sm:inline">المزيد</span>
                    <span className="text-[10px] opacity-75">▾</span>
                  </button>

                  {moreOpen && (
                    <div className="absolute left-0 mt-2 w-60 bg-white rounded-2xl shadow-xl border border-gray-200 p-2 z-50 space-y-1">
                      {canManageStaff && (
                        <Link
                          to="/shifts?tab=staff"
                          onClick={() => setMoreOpen(false)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold text-gray-700 hover:bg-forest-soft hover:text-forest"
                        >
                          <span className="flex items-center gap-2">
                            <span>👥</span>
                            <span>الكاشيرون والموظفون</span>
                          </span>
                        </Link>
                      )}
                      {activeTenant && (
                        <Link
                          to={`/m/${activeTenant.slug}`}
                          target="_blank"
                          onClick={() => setMoreOpen(false)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-100"
                        >
                          <span className="flex items-center gap-2">
                            <span>📱</span>
                            <span>منيو الزبون العام (QR)</span>
                          </span>
                          <span className="text-[10px] text-gray-400">↗</span>
                        </Link>
                      )}
                      {moreItems.map((item) => (
                        <Link
                          key={item.to}
                          to={item.to}
                          onClick={() => setMoreOpen(false)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-100"
                        >
                          <span className="flex items-center gap-2">
                            <span>{item.icon}</span>
                            <span>{item.label}</span>
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Utility Cluster */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Quiet Offline-First Sync Status Pill */}
              <button
                type="button"
                onClick={() => void syncNow(true)}
                title={
                  online
                    ? pendingCount > 0
                      ? `${pendingCount} عمليات بانتظار المزامنة — اضغط للمزامنة الآن`
                      : 'متصل ومتزامن'
                    : 'يعمل بدون إنترنت — البيانات محفوظة في IndexedDB'
                }
                className={`btn btn-sm h-9 px-2.5 rounded-xl text-[11px] ${
                  !online
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : pendingCount > 0
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    !online ? 'bg-amber-500' : pendingCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                <span className="hidden lg:inline">
                  {isSyncing ? 'مزامنة...' : !online ? 'أوفلاين' : pendingCount > 0 ? `معلق (${pendingCount})` : 'متصل'}
                </span>
              </button>

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    returnToSuperAdminPortal();
                    navigate('/admin-portal');
                  }}
                  className="btn h-9 px-2.5 rounded-xl bg-slate-900 text-amber-300 border-amber-400/50 text-xs shrink-0"
                >
                  <span>👑</span>
                  <span className="hidden xl:inline text-[11px]">مالك النظام</span>
                </button>
              )}

              {/* Display / Currency / Dark Mode Popover */}
              <div ref={prefsRef} className="relative shrink-0">
                <button
                  type="button"
                  aria-expanded={prefsOpen}
                  onClick={() => {
                    setMoreOpen(false);
                    setPrefsOpen((v) => !v);
                  }}
                  className="btn btn-secondary h-9 px-2.5 rounded-xl text-xs shrink-0"
                >
                  <span>🎛️</span>
                  <span className="hidden xl:inline text-[11px]">العرض</span>
                </button>

                {prefsOpen && (
                  <div className="absolute left-0 mt-2 w-64 bg-white rounded-2xl shadow-xl border border-gray-200 p-3 z-50 space-y-2.5">
                    {activeTenant && (
                      <div className="space-y-1">
                        <label htmlFor="nav-curr-select" className="block text-[10px] font-extrabold text-gray-500">
                          💱 عملة النظام النشطة
                        </label>
                        <select
                          id="nav-curr-select"
                          value={activeTenant.currency_code}
                          onChange={(e) => void handleCurrencyChange(e.target.value as CurrencyCode)}
                          className="w-full h-9 text-xs font-extrabold text-forest bg-forest-soft border border-forest/25 rounded-xl px-2.5 focus:outline-none"
                        >
                          {SUPPORTED_CURRENCIES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.flag} {c.countryAr} ({c.symbol})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="border-t border-gray-100 pt-2 space-y-1.5">
                      <button
                        type="button"
                        onClick={toggleDarkSlate}
                        className="btn btn-ghost btn-sm w-full justify-between px-3"
                      >
                        <span className="flex items-center gap-2">
                          <span>{darkSlate ? '☀️' : '🌙'}</span>
                          <span>الوضع الليلي الهادئ</span>
                        </span>
                        <span className="text-[10px] opacity-70">{darkSlate ? 'ليلي' : 'نهاري'}</span>
                      </button>
                      {activeTenant && (
                        <button
                          type="button"
                          onClick={() => void handleToggleSound()}
                          className="btn btn-ghost btn-sm w-full justify-between px-3"
                        >
                          <span className="flex items-center gap-2">
                            <span>{activeTenant.sound_enabled !== false ? '🔊' : '🔇'}</span>
                            <span>أصوات التنبيه</span>
                          </span>
                          <span className="text-[10px] text-emerald-700">
                            {activeTenant.sound_enabled !== false ? 'مفعّل' : 'مكتوم'}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleToggleFullscreen}
                        className="btn btn-ghost btn-sm w-full justify-between px-3"
                      >
                        <span className="flex items-center gap-2">
                          <span>⛶</span>
                          <span>ملء الشاشة</span>
                        </span>
                        <span className="text-[10px] opacity-70">F11</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Active Staff Switcher */}
              <button
                type="button"
                onClick={() => setStaffModalOpen(true)}
                title="تبديل الموظف / قفل الشاشة / PIN"
                className="btn btn-secondary h-9 px-2.5 rounded-xl gap-2 shrink-0"
              >
                <span className="w-6 h-6 rounded-lg bg-forest text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                  {activeStaff?.role === 'owner' ? '👑' : activeStaff?.role === 'manager' ? '⭐' : '👤'}
                </span>
                <div className="text-right hidden sm:block leading-tight">
                  <p className="text-[11px] font-extrabold text-gray-800 max-w-[85px] truncate">
                    {activeStaff?.name || 'الموظف'}
                  </p>
                  <p className="text-[9px] font-bold text-forest">
                    {activeStaff ? getRoleLabelAr(activeStaff.role) : ''}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="تسجيل الخروج"
                title="تسجيل الخروج"
                className="btn btn-danger btn-icon"
              >
                🚪
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6">
        <ErrorBoundary scopeName="main-route">
          <Outlet />
        </ErrorBoundary>
      </main>

      <StaffPinModal open={staffModalOpen} onClose={() => setStaffModalOpen(false)} />
      <PosLockOverlay />
      <PlanAndFeatureModals />
    </div>
  );
}
