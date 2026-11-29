import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Tenant } from '../../contracts/types';
import { getRememberedUsername, useAuthStore } from '../../stores/authStore';
import { useUiStore } from '../../stores/uiStore';
import { getPlanLabelAr } from '../../services/entitlements';

export function LoginPage() {
  const navigate = useNavigate();
  const initialized = useAuthStore((s) => s.initialized);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const session = useAuthStore((s) => s.session);
  const tenants = useAuthStore((s) => s.tenants);
  const superAdminConfig = useAuthStore((s) => s.superAdminConfig);
  const lockoutUntil = useAuthStore((s) => s.lockoutUntil);
  const loginWithCredentials = useAuthStore((s) => s.loginWithCredentials);
  const showToast = useUiStore((s) => s.showToast);

  const [username, setUsername] = useState(() => getRememberedUsername());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => Boolean(getRememberedUsername()));
  const [errorMsg, setErrorMsg] = useState('');
  const [lockedTenant, setLockedTenant] = useState<Tenant | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoOpen, setDemoOpen] = useState(true);
  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!initialized || !session) return;
    if (session.type === 'super_admin' && !session.preview_tenant_id) {
      navigate('/admin-portal', { replace: true });
    } else {
      navigate('/pos', { replace: true });
    }
  }, [initialized, session, navigate]);

  const remainingLockSec = Math.max(0, Math.ceil((lockoutUntil - nowTick) / 1000));

  useEffect(() => {
    if (lockoutUntil <= Date.now()) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [lockoutUntil]);

  const executeLogin = async (u: string, p: string) => {
    setErrorMsg('');
    setLockedTenant(null);
    setSubmitting(true);
    try {
      const res = await loginWithCredentials(u, p, rememberMe);
      if (!res.ok) {
        setErrorMsg(res.error || 'تعذر تسجيل الدخول');
        setLockedTenant(res.lockedTenant || null);
        setNowTick(Date.now());
        return;
      }
      if (res.redirect === 'admin-portal') {
        showToast('👑 أهلاً بك في لوحة مالك النظام', 'forest');
        navigate('/admin-portal', { replace: true });
      } else {
        showToast('✅ تم تسجيل الدخول بنجاح', 'forest');
        navigate('/pos', { replace: true });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void executeLogin(username, password);
  };

  const showDemoDrawer = !superAdminConfig || superAdminConfig.show_demo_accounts !== false;
  const supportPhone = (superAdminConfig?.support_whatsapp || '966500000000').replace(/[^0-9]/g, '') || '966500000000';

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-md my-auto space-y-4">
        <div className="text-center text-white space-y-2">
          <div className="w-16 h-16 rounded-3xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white mx-auto flex items-center justify-center text-3xl shadow-xl border border-white/20">
            🌿
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">نُظم POS SaaS</h1>
          <p className="text-xs text-slate-300">
            بوابة الدخول الموحدة • مالك النظام • مديرو المطاعم • الكاشير
          </p>
        </div>

        <div className="bg-white rounded-3xl p-6 shadow-2xl border border-slate-200/80 space-y-4">
          <div className="text-center space-y-0.5">
            <h2 className="font-extrabold text-base text-gray-900">تسجيل الدخول إلى حسابك</h2>
            <p className="text-[11px] text-gray-500">
              أدخل بياناتك وسيتم توجيهك تلقائياً إلى لوحة مالك النظام أو مطعمك أو شاشة الكاشير
            </p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold text-center leading-relaxed space-y-2"
            >
              <p>{errorMsg}</p>
              {lockedTenant && (
                <a
                  href={`https://wa.me/${supportPhone}?text=${encodeURIComponent(
                    `مرحباً إدارة نُظم POS، نرجو تجديد/تفعيل اشتراك منشأة "${lockedTenant.name_ar}" (${lockedTenant.slug})`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
                >
                  <span>💬</span>
                  <span>تواصل لتجديد الاشتراك عبر واتساب</span>
                </a>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label htmlFor="ul-username" className="block text-xs font-extrabold text-gray-700 mb-1">
                اسم المستخدم أو رقم الجوال
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 right-3.5 flex items-center text-gray-400 pointer-events-none">
                  👤
                </span>
                <input
                  id="ul-username"
                  name="username"
                  type="text"
                  required
                  autoComplete="username"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  dir="ltr"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin / alasalah / cashier@alasalah"
                  className="w-full pr-10 pl-3.5 py-3 bg-stoneBg border border-gray-200 rounded-2xl text-sm font-mono font-bold text-right text-gray-900 focus:outline-none focus:border-forest focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="ul-password" className="block text-xs font-extrabold text-gray-700 mb-1">
                كلمة المرور أو رمز PIN
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 right-3.5 flex items-center text-gray-400 pointer-events-none">
                  🔑
                </span>
                <input
                  id="ul-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pr-10 pl-10 py-3 bg-stoneBg border border-gray-200 rounded-2xl text-sm font-mono font-bold text-right text-gray-900 focus:outline-none focus:border-forest focus:bg-white"
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 left-2.5 my-auto w-8 h-8 rounded-xl hover:bg-gray-200 text-gray-500 text-sm flex items-center justify-center"
                >
                  {showPassword ? '🙈' : '👁️'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs px-0.5">
              <label className="inline-flex items-center gap-2 cursor-pointer text-gray-600 font-bold">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 accent-forest rounded"
                />
                <span>تذكر اسم المستخدم</span>
              </label>
              {remainingLockSec > 0 && (
                <span className="font-mono font-extrabold text-rose-600">
                  ⏳ انتظر {remainingLockSec}ث
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || remainingLockSec > 0}
              className="btn btn-primary btn-lg w-full shadow-md"
            >
              <span>🔓</span>
              <span>{submitting ? 'جاري التحقق...' : 'تسجيل الدخول'}</span>
            </button>
          </form>

          {showDemoDrawer && (
            <div className="pt-3 border-t border-gray-100 space-y-2">
              <button
                type="button"
                aria-expanded={demoOpen}
                onClick={() => setDemoOpen((o) => !o)}
                className="w-full flex items-center justify-between text-[11px] font-extrabold text-gray-500 hover:text-forest"
              >
                <span>🧪 حسابات التجربة السريعة (اضغط للدخول الفوري)</span>
                <span>{demoOpen ? '▾' : '▸'}</span>
              </button>

              {demoOpen && (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setUsername(superAdminConfig?.username || 'admin');
                      setPassword('admin123');
                      void executeLogin(superAdminConfig?.username || 'admin', 'admin123');
                    }}
                    className="w-full p-2.5 rounded-2xl bg-stoneBg hover:bg-forest-soft/60 border border-gray-200 flex items-center justify-between gap-2 text-right"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-lg shrink-0">👑</span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-extrabold text-gray-900 truncate">
                          {superAdminConfig?.name || 'مالك النظام (Super Admin)'}
                        </p>
                        <p className="text-[10px] font-mono text-gray-500" dir="ltr">
                          {superAdminConfig?.username || 'admin'} / admin123
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-lg text-[9px] font-extrabold shrink-0 bg-slate-900 text-amber-300">
                      مالك النظام
                    </span>
                  </button>

                  {tenants.map((t) => (
                    <div key={t.id} className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setUsername(t.slug);
                          setPassword('1234');
                          void executeLogin(t.slug, '1234');
                        }}
                        className="w-full p-2.5 rounded-2xl bg-stoneBg hover:bg-forest-soft/60 border border-gray-200 flex items-center justify-between gap-2 text-right"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-lg shrink-0">{t.logo_emoji || '🏪'}</span>
                          <div className="min-w-0">
                            <p className="text-[11px] font-extrabold text-gray-900 truncate">{t.name_ar}</p>
                            <p className="text-[10px] font-mono text-gray-500" dir="ltr">
                              {t.slug} / 1234
                            </p>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-lg text-[9px] font-extrabold shrink-0 bg-forest-soft text-forest">
                          مدير مطعم • {getPlanLabelAr(t.plan_id)}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cUser = `cashier@${t.slug}`;
                          setUsername(cUser);
                          setPassword('1111');
                          void executeLogin(cUser, '1111');
                        }}
                        className="w-full p-2.5 rounded-2xl bg-stoneBg hover:bg-forest-soft/60 border border-gray-200 flex items-center justify-between gap-2 text-right"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-lg shrink-0">🖥️</span>
                          <div className="min-w-0">
                            <p className="text-[11px] font-extrabold text-gray-900 truncate">
                              كاشير ({t.name_ar})
                            </p>
                            <p className="text-[10px] font-mono text-gray-500" dir="ltr">
                              cashier@{t.slug} / 1111
                            </p>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-lg text-[9px] font-extrabold shrink-0 bg-amber-50 text-amber-900 border border-amber-200">
                          كاشير المطعم
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <p className="text-center text-[11px] text-slate-400 font-semibold">
          نُظم POS SaaS • عزل كامل للمنشآت وصلاحيات المميزات حسب الاشتراك
        </p>
      </div>
    </main>
  );
}
export default LoginPage;
