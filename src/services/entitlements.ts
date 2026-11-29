import {
  DEFAULT_PLAN_MATRIX,
  SAAS_FEATURE_CATALOG,
  type FeatureKey,
  type PlanDefinition,
  type PlanId,
  type StaffPermissions,
  type StaffRole,
  type SubscriptionStatus,
} from '../contracts/constants';
import type { StaffMember, Tenant } from '../contracts/types';

export function getPlanLabelAr(plan: PlanId): string {
  if (plan === 'enterprise') return 'مؤسسات (Enterprise)';
  if (plan === 'pro') return 'احترافي (Pro)';
  if (plan === 'basic') return 'أساسي (Basic)';
  return 'تجريبي (Free)';
}

export function getRoleLabelAr(role: StaffRole): string {
  if (role === 'owner') return 'مالك / مدير عام';
  if (role === 'manager') return 'مشرف فرع';
  return 'كاشير';
}

export function getSubscriptionStatusLabel(status: SubscriptionStatus): {
  label: string;
  badgeClass: string;
} {
  if (status === 'active') {
    return {
      label: '✓ نشط',
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    };
  }
  if (status === 'trial') {
    return {
      label: '🧪 تجريبي',
      badgeClass: 'bg-blue-50 text-blue-700 border border-blue-200',
    };
  }
  if (status === 'suspended') {
    return {
      label: '⛔ موقوف',
      badgeClass: 'bg-rose-100 text-rose-700 border border-rose-200',
    };
  }
  return {
    label: '⌛ منتهي',
    badgeClass: 'bg-amber-100 text-amber-800 border border-amber-200',
  };
}

export function isTenantExpiredByDate(tenant: Pick<Tenant, 'expires_at'> | null | undefined): boolean {
  if (!tenant?.expires_at) return false;
  const ts = new Date(`${tenant.expires_at}T23:59:59`).getTime();
  return !Number.isNaN(ts) && Date.now() > ts;
}

export function getEffectiveSubscriptionStatus(
  tenant: Pick<Tenant, 'subscription_status' | 'expires_at'> | null | undefined
): SubscriptionStatus {
  if (!tenant) return 'expired';
  if (tenant.subscription_status === 'suspended') return 'suspended';
  if (tenant.subscription_status === 'expired' || isTenantExpiredByDate(tenant)) return 'expired';
  return tenant.subscription_status;
}

export function isTenantSuspendedOrExpired(
  tenant: Pick<Tenant, 'subscription_status' | 'expires_at'> | null | undefined
): boolean {
  const eff = getEffectiveSubscriptionStatus(tenant);
  return eff === 'suspended' || eff === 'expired';
}

export function getTenantDaysUntilExpiry(tenant: Pick<Tenant, 'expires_at'> | null | undefined): number {
  if (!tenant?.expires_at) return 999;
  const expTs = new Date(`${tenant.expires_at}T23:59:59`).getTime();
  if (Number.isNaN(expTs)) return 999;
  return Math.ceil((expTs - Date.now()) / 86400000);
}

export function resolveTenantFeatures(
  tenant: Pick<Tenant, 'plan_id' | 'feature_overrides'> | null | undefined,
  planMatrix: Record<PlanId, PlanDefinition> = DEFAULT_PLAN_MATRIX
): Record<FeatureKey, boolean> {
  const planKey: PlanId = tenant?.plan_id || 'pro';
  const def = planMatrix[planKey] || planMatrix.pro || DEFAULT_PLAN_MATRIX.pro;
  if (!tenant?.feature_overrides) {
    return { ...def.features };
  }
  return { ...def.features, ...tenant.feature_overrides };
}

export function hasSubscriptionFeature(
  tenant: Pick<Tenant, 'plan_id' | 'feature_overrides'> | null | undefined,
  planMatrix: Record<PlanId, PlanDefinition>,
  featureKey: FeatureKey
): boolean {
  const map = resolveTenantFeatures(tenant, planMatrix);
  return Boolean(map[featureKey]);
}

export function countEnabledSubscriptionFeatures(
  tenant: Pick<Tenant, 'plan_id' | 'feature_overrides'>,
  planMatrix: Record<PlanId, PlanDefinition>
): number {
  const map = resolveTenantFeatures(tenant, planMatrix);
  return SAAS_FEATURE_CATALOG.filter((f) => Boolean(map[f.key])).length;
}

export function getActiveTenantLimits(
  tenant:
    | Pick<Tenant, 'plan_id' | 'max_branches_override' | 'max_products_override' | 'max_staff_override' | 'monthly_price_override'>
    | null
    | undefined,
  planMatrix: Record<PlanId, PlanDefinition> = DEFAULT_PLAN_MATRIX
): {
  max_branches: number;
  max_products: number;
  max_staff: number;
  monthly_price: number;
} {
  const planKey: PlanId = tenant?.plan_id || 'pro';
  const def = planMatrix[planKey] || planMatrix.pro || DEFAULT_PLAN_MATRIX.pro;
  return {
    max_branches: tenant?.max_branches_override ?? def.max_branches,
    max_products: tenant?.max_products_override ?? def.max_products,
    max_staff: tenant?.max_staff_override ?? def.max_staff,
    monthly_price: tenant?.monthly_price_override ?? def.monthly_price,
  };
}

export function hasStaffPermission(
  staff: Pick<StaffMember, 'role' | 'permissions'> | null | undefined,
  permKey: keyof StaffPermissions
): boolean {
  if (!staff) return false;
  if (staff.role === 'owner') return true;
  return Boolean(staff.permissions?.[permKey]);
}

export function isOwnerOrSuperAdmin(
  isSuperAdmin: boolean,
  staff: Pick<StaffMember, 'role'> | null | undefined
): boolean {
  return Boolean(isSuperAdmin || staff?.role === 'owner');
}

export function canManageStaffAccounts(
  isSuperAdmin: boolean,
  staff: Pick<StaffMember, 'role' | 'permissions'> | null | undefined
): boolean {
  if (isSuperAdmin) return true;
  if (!staff) return false;
  if (staff.role === 'owner' || staff.role === 'manager') return true;
  return Boolean(staff.permissions?.canManageStaff);
}

/**
 * Anti-Privilege Escalation:
 * Branch managers (and delegated cashiers) can manage 'cashier' accounts ONLY.
 */
export function canManageSpecificStaff(
  isSuperAdmin: boolean,
  actorStaff: Pick<StaffMember, 'role' | 'permissions'> | null | undefined,
  targetStaff: Pick<StaffMember, 'role'> | null | undefined
): boolean {
  if (!canManageStaffAccounts(isSuperAdmin, actorStaff) || !targetStaff) return false;
  if (isOwnerOrSuperAdmin(isSuperAdmin, actorStaff)) return true;
  return targetStaff.role === 'cashier';
}

export type AppSectionKey =
  | 'pos'
  | 'invoices'
  | 'kds'
  | 'management'
  | 'shifts'
  | 'purchases'
  | 'expenses'
  | 'saas-hub'
  | 'cloud-zatca'
  | 'qr-studio'
  | 'admin-portal';

export function canStaffAccessSection(
  section: AppSectionKey,
  isSuperAdmin: boolean,
  staff: Pick<StaffMember, 'role' | 'permissions'> | null | undefined
): boolean {
  if (section === 'admin-portal') return isSuperAdmin;
  if (isSuperAdmin) return true;
  if (!staff) return false;

  switch (section) {
    case 'pos':
    case 'invoices':
      return (
        hasStaffPermission(staff, 'canSell') ||
        hasStaffPermission(staff, 'canManageShift') ||
        hasStaffPermission(staff, 'canViewReports') ||
        hasStaffPermission(staff, 'canRefund')
      );
    case 'management':
      return hasStaffPermission(staff, 'canViewReports');
    case 'expenses':
      return hasStaffPermission(staff, 'canManageExpenses');
    case 'purchases':
      return hasStaffPermission(staff, 'canManagePurchases');
    case 'saas-hub':
    case 'qr-studio':
      return hasStaffPermission(staff, 'canManageCatalog');
    case 'shifts':
      return (
        hasStaffPermission(staff, 'canManageShift') ||
        hasStaffPermission(staff, 'canRefund') ||
        canManageStaffAccounts(false, staff)
      );
    case 'kds':
      return (
        hasStaffPermission(staff, 'canSell') ||
        hasStaffPermission(staff, 'canManageCatalog') ||
        hasStaffPermission(staff, 'canManagePurchases')
      );
    case 'cloud-zatca':
      return hasStaffPermission(staff, 'canManageCatalog') || hasStaffPermission(staff, 'canViewReports');
    default:
      return false;
  }
}

export function checkSectionSubscriptionAccess(
  section: AppSectionKey,
  isSuperAdmin: boolean,
  tenant: Pick<Tenant, 'plan_id' | 'feature_overrides'> | null | undefined,
  planMatrix: Record<PlanId, PlanDefinition>
): { allowed: boolean; lockedFeature?: FeatureKey } {
  if (section === 'admin-portal' || section === 'pos' || section === 'invoices' || section === 'management' || section === 'saas-hub' || section === 'qr-studio') {
    return { allowed: true };
  }
  if (section === 'purchases') {
    return hasSubscriptionFeature(tenant, planMatrix, 'purchases')
      ? { allowed: true }
      : { allowed: false, lockedFeature: 'purchases' };
  }
  if (section === 'expenses') {
    return hasSubscriptionFeature(tenant, planMatrix, 'expenses')
      ? { allowed: true }
      : { allowed: false, lockedFeature: 'expenses' };
  }
  if (section === 'shifts') {
    return hasSubscriptionFeature(tenant, planMatrix, 'shiftsReturns')
      ? { allowed: true }
      : { allowed: false, lockedFeature: 'shiftsReturns' };
  }
  if (section === 'kds') {
    if (
      hasSubscriptionFeature(tenant, planMatrix, 'kdsPager') ||
      hasSubscriptionFeature(tenant, planMatrix, 'inventoryBom')
    ) {
      return { allowed: true };
    }
    return { allowed: false, lockedFeature: 'kdsPager' };
  }
  if (section === 'cloud-zatca') {
    if (
      isSuperAdmin ||
      hasSubscriptionFeature(tenant, planMatrix, 'cloudZatca') ||
      hasSubscriptionFeature(tenant, planMatrix, 'escPos')
    ) {
      return { allowed: true };
    }
    return { allowed: false, lockedFeature: 'cloudZatca' };
  }
  return { allowed: true };
}
