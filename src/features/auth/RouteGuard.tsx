import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  canStaffAccessSection,
  checkSectionSubscriptionAccess,
  type AppSectionKey,
} from '../../services/entitlements';
import { useAuthStore } from '../../stores/authStore';

interface RouteGuardProps {
  section: AppSectionKey;
  children: ReactNode;
}

export function RouteGuard({ section, children }: RouteGuardProps) {
  const initialized = useAuthStore((s) => s.initialized);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const session = useAuthStore((s) => s.session);
  const isSuperAdmin = useAuthStore((s) => s.isSuperAdmin);
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeStaff = useAuthStore((s) => s.activeStaff);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const location = useLocation();

  useEffect(() => {
    if (!initialized) {
      void bootstrap();
    }
  }, [initialized, bootstrap]);

  if (!initialized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-stoneBg p-6">
        <div className="bg-white rounded-2xl border border-gray-200 px-6 py-4 text-xs font-extrabold text-forest">
          ⏳ جاري تهيئة الجلسة والبيانات المحلية...
        </div>
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (section === 'admin-portal') {
    if (!isSuperAdmin) {
      return <Navigate to="/pos" replace />;
    }
    return <>{children}</>;
  }

  if (isSuperAdmin && !activeTenant) {
    return <Navigate to="/admin-portal" replace />;
  }

  // Enforce RBAC role permission
  if (!canStaffAccessSection(section, isSuperAdmin, activeStaff)) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-3xl border border-rose-200 p-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 mx-auto flex items-center justify-center text-2xl">
          🔒
        </div>
        <h2 className="font-extrabold text-base text-gray-900">
          ليس لديك صلاحية للوصول إلى هذا القسم
        </h2>
        <p className="text-xs text-gray-500">
          حسابك الحالي محصور بصلاحيات الكاشير / الدور الوظيفي المعتمد من مدير المنشأة.
        </p>
        <Navigate to="/pos" replace />
      </div>
    );
  }

  // Enforce Subscription Plan feature gate
  const subCheck = checkSectionSubscriptionAccess(section, isSuperAdmin, activeTenant, planMatrix);
  if (!subCheck.allowed) {
    return (
      <div className="max-w-lg mx-auto my-10 bg-white rounded-3xl border border-amber-200 p-6 text-center space-y-3 shadow-2xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 mx-auto flex items-center justify-center text-2xl">
          📦
        </div>
        <h2 className="font-extrabold text-base text-gray-900">هذه الميزة غير مفعّلة في باقتك الحالية</h2>
        <p className="text-xs text-gray-600 leading-relaxed">
          يرجى ترقية اشتراك المنشأة أو التواصل مع مالك النظام لتفعيل هذه الوحدة.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
