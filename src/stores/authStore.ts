import { create } from 'zustand';
import {
  DEFAULT_PLAN_MATRIX,
  type FeatureKey,
  type PlanDefinition,
  type PlanId,
} from '../contracts/constants';
import type { AuditEventType, AuditLog, Branch, StaffMember, Tenant } from '../contracts/types';
import { db, seedInitialDemoDataIfEmpty, writeWithOutbox } from '../db/dexie';
import { generateUuidV4, hashPin, verifyPinHash } from '../services/crypto';
import { getRoleLabelAr, isTenantSuspendedOrExpired } from '../services/entitlements';
import { getSupabaseClient } from '../services/supabaseClient';
import { applyBrandTheme } from '../services/theme';

export interface SuperAdminConfig {
  name: string;
  username: string;
  password_hash: string;
  pin_hash: string;
  support_whatsapp: string;
  show_demo_accounts: boolean;
}

export interface AuthSession {
  type: 'super_admin' | 'tenant_staff';
  username?: string;
  tenant_id: string | null;
  staff_id: string | null;
  branch_id: string | null;
  preview_tenant_id?: string | null;
  logged_in_at: number;
}

const SESSION_KEY = 'nuzum_unified_session_v2';
const REMEMBER_USER_KEY = 'nuzum_remember_user_v1';
const POS_LOCK_PREFIX = 'nuzum_pos_locked_';

function normalizePhoneKey(phone: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('966') && digits.length >= 12) return '0' + digits.slice(3);
  return digits;
}

export interface LoginResult {
  ok: boolean;
  redirect?: 'admin-portal' | 'pos';
  error?: string;
  lockedTenant?: Tenant | null;
  lockoutSeconds?: number;
}

interface AuthState {
  initialized: boolean;
  session: AuthSession | null;
  tenants: Tenant[];
  branches: Branch[];
  staffList: StaffMember[];
  activeTenant: Tenant | null;
  activeBranch: Branch | null;
  activeStaff: StaffMember | null;
  planMatrix: Record<PlanId, PlanDefinition>;
  superAdminConfig: SuperAdminConfig | null;
  isSuperAdmin: boolean;
  posLocked: boolean;
  failedAttempts: number;
  lockoutUntil: number;
  lockedModalFeature: FeatureKey | null;
  quotaLockInfo: { entityLabel: string; current: number; max: number } | null;
  myPlanModalOpen: boolean;

  bootstrap: () => Promise<void>;
  refreshTenantContext: (tenantId: string, preferredStaffId?: string | null) => Promise<void>;
  loginWithCredentials: (rawUsername: string, rawPassword: string, remember?: boolean) => Promise<LoginResult>;
  enterTenantAsSuperAdmin: (tenantId: string) => Promise<void>;
  returnToSuperAdminPortal: () => void;
  switchActiveBranch: (branchId: string) => Promise<void>;
  switchStaffByPin: (pin: string) => Promise<{ ok: boolean; staff?: StaffMember; error?: string }>;
  verifySupervisorPin: (pin: string) => Promise<{ ok: boolean; staff?: StaffMember }>;
  setPosLocked: (locked: boolean) => void;
  logout: () => Promise<void>;
  recordAuditEvent: (eventType: AuditEventType, actorLabel: string, details: string, tenantId?: string | null) => Promise<void>;
  reloadPlanMatrixAndTenants: () => Promise<void>;
  openFeatureLockedModal: (featureKey: FeatureKey) => void;
  openQuotaLockedModal: (entityLabel: string, current: number, max: number) => void;
  closeFeatureLockedModal: () => void;
  setMyPlanModalOpen: (open: boolean) => void;
}

function saveSessionStorage(session: AuthSession | null) {
  try {
    if (!session) {
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore restricted sessionStorage
  }
}

export function getRememberedUsername(): string {
  try {
    return localStorage.getItem(REMEMBER_USER_KEY) || '';
  } catch {
    return '';
  }
}

export function saveRememberedUsername(username: string, remember: boolean): void {
  try {
    if (remember && username) {
      localStorage.setItem(REMEMBER_USER_KEY, username);
    } else {
      localStorage.removeItem(REMEMBER_USER_KEY);
    }
  } catch {
    // Ignore
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  initialized: false,
  session: null,
  tenants: [],
  branches: [],
  staffList: [],
  activeTenant: null,
  activeBranch: null,
  activeStaff: null,
  planMatrix: DEFAULT_PLAN_MATRIX,
  superAdminConfig: null,
  isSuperAdmin: false,
  posLocked: false,
  failedAttempts: 0,
  lockoutUntil: 0,
  lockedModalFeature: null,
  quotaLockInfo: null,
  myPlanModalOpen: false,

  bootstrap: async () => {
    if (get().initialized) return;
    await db.open();
    await seedInitialDemoDataIfEmpty();

    await get().reloadPlanMatrixAndTenants();

    let saved: AuthSession | null = null;
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) saved = JSON.parse(raw) as AuthSession;
    } catch {
      saved = null;
    }

    if (saved) {
      if (saved.type === 'super_admin') {
        set({ session: saved, isSuperAdmin: true });
        if (saved.preview_tenant_id) {
          await get().refreshTenantContext(saved.preview_tenant_id, saved.staff_id);
        }
      } else if (saved.type === 'tenant_staff' && saved.tenant_id) {
        const exists = get().tenants.some((t) => t.id === saved!.tenant_id);
        if (exists) {
          let isLocked = false;
          try {
            isLocked = sessionStorage.getItem(`${POS_LOCK_PREFIX}${saved.tenant_id}`) === '1';
          } catch {
            isLocked = false;
          }
          set({ session: saved, isSuperAdmin: false, posLocked: isLocked });
          await get().refreshTenantContext(saved.tenant_id, saved.staff_id);
        } else {
          saveSessionStorage(null);
        }
      }
    }

    set({ initialized: true });
  },

  reloadPlanMatrixAndTenants: async () => {
    const [tenants, plansRows, saMeta] = await Promise.all([
      db.tenants.toArray(),
      db.plan_matrix.toArray(),
      db.app_meta.get('super_admin_config'),
    ]);

    const matrix: Record<PlanId, PlanDefinition> = { ...DEFAULT_PLAN_MATRIX };
    for (const p of plansRows) {
      matrix[p.plan_id] = p;
    }

    const activeId = get().activeTenant?.id;
    const updatedActive = activeId ? tenants.find((t) => t.id === activeId) ?? get().activeTenant : get().activeTenant;
    if (updatedActive) {
      applyBrandTheme(updatedActive.primary_color, updatedActive.accent_color);
    }

    set({
      tenants,
      planMatrix: matrix,
      superAdminConfig: (saMeta?.value as SuperAdminConfig) || null,
      activeTenant: updatedActive,
    });
  },

  refreshTenantContext: async (tenantId, preferredStaffId = null) => {
    const tenant = await db.tenants.get(tenantId);
    if (!tenant) return;

    const [branches, staffList] = await Promise.all([
      db.branches.where('tenant_id').equals(tenantId).toArray(),
      db.staff_members.where('tenant_id').equals(tenantId).toArray(),
    ]);

    const activeBranch =
      branches.find((b) => b.id === tenant.active_branch_id && b.active) ||
      branches.find((b) => b.is_main && b.active) ||
      branches[0] ||
      null;

    const activeStaff =
      (preferredStaffId && staffList.find((s) => s.id === preferredStaffId && s.active)) ||
      staffList.find((s) => s.role === 'owner' && s.active) ||
      staffList.find((s) => s.active) ||
      staffList[0] ||
      null;

    applyBrandTheme(tenant.primary_color, tenant.accent_color);

    set({
      activeTenant: tenant,
      branches,
      staffList,
      activeBranch,
      activeStaff,
    });
  },

  loginWithCredentials: async (rawUsername, rawPassword, remember = true) => {
    const now = Date.now();
    const { lockoutUntil, failedAttempts } = get();
    if (lockoutUntil > now) {
      return {
        ok: false,
        lockoutSeconds: Math.ceil((lockoutUntil - now) / 1000),
        error: `🛡️ تم إيقاف المحاولات مؤقتاً لمدة ${Math.ceil((lockoutUntil - now) / 1000)} ثانية بسبب تكرار إدخال بيانات خاطئة.`,
      };
    }

    const user = rawUsername.trim().toLowerCase();
    const pass = rawPassword.trim();
    if (!user || !pass) {
      return { ok: false, error: 'يرجى إدخال اسم المستخدم وكلمة المرور' };
    }

    await get().reloadPlanMatrixAndTenants();

    // 1. Check Supabase Auth if email format and online client configured
    const sbClient = getSupabaseClient();
    if (sbClient && user.includes('@') && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const { data, error } = await sbClient.auth.signInWithPassword({
          email: user,
          password: pass,
        });
        if (!error && data.user) {
          const isSuper = data.user.app_metadata?.role === 'super_admin';
          if (isSuper) {
            const session: AuthSession = {
              type: 'super_admin',
              username: user,
              tenant_id: null,
              staff_id: null,
              branch_id: null,
              preview_tenant_id: null,
              logged_in_at: Date.now(),
            };
            saveSessionStorage(session);
            saveRememberedUsername(user, remember);
            set({ session, isSuperAdmin: true, failedAttempts: 0, lockoutUntil: 0 });
            await get().recordAuditEvent('login_ok', user, 'دخول سحابي إلى لوحة مالك النظام (Supabase Auth)');
            return { ok: true, redirect: 'admin-portal' };
          }

          // Fetch linked staff_members record
          const { data: staffRows } = await sbClient
            .from('staff_members_safe')
            .select('*')
            .eq('auth_user_id', data.user.id)
            .eq('active', true)
            .limit(1);

          if (staffRows && staffRows.length > 0) {
            const row = staffRows[0] as StaffMember;
            const { data: tRow } = await sbClient
              .from('tenants')
              .select('*')
              .eq('id', row.tenant_id)
              .single();
            if (tRow) {
              const tenant = tRow as Tenant;
              if (isTenantSuspendedOrExpired(tenant)) {
                return {
                  ok: false,
                  lockedTenant: tenant,
                  error: `⛔ اشتراك منشأة "${tenant.name_ar}" موقوف أو منتهي الصلاحية.`,
                };
              }
              await db.tenants.put(tenant);
              const session: AuthSession = {
                type: 'tenant_staff',
                tenant_id: tenant.id,
                staff_id: row.id,
                branch_id: row.branch_id,
                logged_in_at: Date.now(),
              };
              saveSessionStorage(session);
              saveRememberedUsername(user, remember);
              set({ session, isSuperAdmin: false, failedAttempts: 0, lockoutUntil: 0 });
              await get().refreshTenantContext(tenant.id, row.id);
              await get().recordAuditEvent('login_ok', `${row.name} (${tenant.name_ar})`, 'دخول سحابي (Supabase Auth)', tenant.id);
              return { ok: true, redirect: 'pos' };
            }
          }
        }
      } catch {
        // Fall through to local offline credential verification
      }
    }

    // 2. Super Admin local verification (hashed password/PIN)
    const saCfg = get().superAdminConfig;
    const saUsername = (saCfg?.username || 'admin').trim().toLowerCase();
    if (user === saUsername && saCfg) {
      const [passMatch, pinMatch] = await Promise.all([
        verifyPinHash(pass, saCfg.password_hash, 'super_admin'),
        verifyPinHash(pass, saCfg.pin_hash, 'super_admin'),
      ]);
      if (passMatch || pinMatch) {
        const session: AuthSession = {
          type: 'super_admin',
          username: saUsername,
          tenant_id: null,
          staff_id: null,
          branch_id: null,
          preview_tenant_id: null,
          logged_in_at: Date.now(),
        };
        saveSessionStorage(session);
        saveRememberedUsername(saUsername, remember);
        set({ session, isSuperAdmin: true, failedAttempts: 0, lockoutUntil: 0, activeTenant: null });
        await get().recordAuditEvent('login_ok', saCfg.name, 'دخول إلى لوحة مالك النظام العليا (Super Admin)');
        return { ok: true, redirect: 'admin-portal' };
      }
    }

    // 3. Restaurant Slug / Phone + Owner PIN or Staff PIN
    const tenants = get().tenants;
    const normPhone = normalizePhoneKey(user);

    for (const t of tenants) {
      const matchesSlugOrPhone =
        t.slug.toLowerCase() === user ||
        (normPhone.length >= 7 && normalizePhoneKey(t.phone) === normPhone);

      if (!matchesSlugOrPhone) continue;

      const staffList = await db.staff_members.where('tenant_id').equals(t.id).toArray();
      const inputHash = await hashPin(pass, t.id);
      const matchedStaff = staffList.find((s) => s.pin_hash === inputHash);

      if (!matchedStaff) {
        const nextFails = failedAttempts + 1;
        await get().recordAuditEvent('login_fail', user, `كلمة مرور خاطئة لمنشأة ${t.name_ar}`, t.id);
        if (nextFails >= 5) {
          const until = Date.now() + 30_000;
          set({ failedAttempts: 0, lockoutUntil: until });
          return {
            ok: false,
            lockoutSeconds: 30,
            error: '🛡️ تم إيقاف المحاولات مؤقتاً لمدة 30 ثانية بسبب تكرار إدخال بيانات خاطئة.',
          };
        }
        set({ failedAttempts: nextFails });
        return { ok: false, error: '❌ كلمة المرور غير صحيحة لهذا المطعم.' };
      }

      if (!matchedStaff.active) {
        return { ok: false, error: '⛔ هذا الحساب الوظيفي موقوف — راجع مدير المطعم.' };
      }

      if (isTenantSuspendedOrExpired(t)) {
        await get().recordAuditEvent('login_fail', `${matchedStaff.name} (${t.name_ar})`, 'دخول مرفوض بسبب انتهاء/تعليق الاشتراك', t.id);
        return {
          ok: false,
          lockedTenant: t,
          error:
            t.subscription_status === 'suspended'
              ? `⛔ حساب "${t.name_ar}" موقوف حالياً من قبل إدارة النظام.`
              : `⌛ انتهت صلاحية اشتراك "${t.name_ar}" بتاريخ (${t.expires_at}). يرجى التجديد للمتابعة.`,
        };
      }

      const session: AuthSession = {
        type: 'tenant_staff',
        tenant_id: t.id,
        staff_id: matchedStaff.id,
        branch_id: matchedStaff.branch_id || t.active_branch_id || null,
        logged_in_at: Date.now(),
      };
      saveSessionStorage(session);
      saveRememberedUsername(t.slug, remember);
      set({ session, isSuperAdmin: false, failedAttempts: 0, lockoutUntil: 0, posLocked: false });
      await get().refreshTenantContext(t.id, matchedStaff.id);
      await get().recordAuditEvent(
        'login_ok',
        `${matchedStaff.name} (${t.name_ar})`,
        `دخول ناجح بصلاحية: ${getRoleLabelAr(matchedStaff.role)}`,
        t.id
      );
      return { ok: true, redirect: 'pos' };
    }

    // 4. Individual Staff Username (e.g., cashier@alasalah, sara@alasalah)
    const allStaff = await db.staff_members.toArray();
    const matchedByUsername = allStaff.find((s) => s.username.toLowerCase() === user);
    if (matchedByUsername) {
      const tenant = tenants.find((t) => t.id === matchedByUsername.tenant_id);
      if (!tenant) {
        return { ok: false, error: '❌ المنشأة المرتبطة بهذا الموظف غير موجودة.' };
      }
      const pinMatches = await verifyPinHash(pass, matchedByUsername.pin_hash, tenant.id);
      if (!pinMatches) {
        const nextFails = failedAttempts + 1;
        await get().recordAuditEvent('login_fail', user, `كلمة مرور خاطئة للموظف ${matchedByUsername.name}`, tenant.id);
        if (nextFails >= 5) {
          const until = Date.now() + 30_000;
          set({ failedAttempts: 0, lockoutUntil: until });
          return {
            ok: false,
            lockoutSeconds: 30,
            error: '🛡️ تم إيقاف المحاولات مؤقتاً لمدة 30 ثانية بسبب تكرار إدخال بيانات خاطئة.',
          };
        }
        set({ failedAttempts: nextFails });
        return { ok: false, error: '❌ كلمة المرور أو رمز PIN غير صحيح لهذا الموظف.' };
      }

      if (!matchedByUsername.active) {
        return { ok: false, error: '⛔ حساب هذا الموظف موقوف حالياً.' };
      }

      if (isTenantSuspendedOrExpired(tenant)) {
        await get().recordAuditEvent('login_fail', `${matchedByUsername.name} (${tenant.name_ar})`, 'دخول مرفوض بسبب انتهاء/إيقاف الاشتراك', tenant.id);
        return {
          ok: false,
          lockedTenant: tenant,
          error: `⛔ اشتراك مطعم "${tenant.name_ar}" موقوف أو منتهي الصلاحية.`,
        };
      }

      const session: AuthSession = {
        type: 'tenant_staff',
        tenant_id: tenant.id,
        staff_id: matchedByUsername.id,
        branch_id: matchedByUsername.branch_id || tenant.active_branch_id || null,
        logged_in_at: Date.now(),
      };
      saveSessionStorage(session);
      saveRememberedUsername(user, remember);
      set({ session, isSuperAdmin: false, failedAttempts: 0, lockoutUntil: 0, posLocked: false });
      await get().refreshTenantContext(tenant.id, matchedByUsername.id);
      await get().recordAuditEvent(
        'login_ok',
        `${matchedByUsername.name} (${tenant.name_ar})`,
        `دخول ناجح بصلاحية: ${getRoleLabelAr(matchedByUsername.role)}`,
        tenant.id
      );
      return { ok: true, redirect: 'pos' };
    }

    // Not found -> increment brute force guard
    const nextFails = failedAttempts + 1;
    await get().recordAuditEvent('login_fail', user, 'اسم مستخدم غير موجود');
    if (nextFails >= 5) {
      const until = Date.now() + 30_000;
      set({ failedAttempts: 0, lockoutUntil: until });
      return {
        ok: false,
        lockoutSeconds: 30,
        error: '🛡️ تم إيقاف المحاولات مؤقتاً لمدة 30 ثانية بسبب تكرار إدخال بيانات خاطئة.',
      };
    }
    set({ failedAttempts: nextFails });
    return { ok: false, error: '❌ بيانات الدخول غير صحيحة. تأكد من اسم المستخدم وكلمة المرور.' };
  },

  enterTenantAsSuperAdmin: async (tenantId) => {
    const prev = get().session;
    const saSession: AuthSession = {
      type: 'super_admin',
      username: prev?.username || 'admin',
      tenant_id: tenantId,
      staff_id: null,
      branch_id: null,
      preview_tenant_id: tenantId,
      logged_in_at: prev?.logged_in_at || Date.now(),
    };
    saveSessionStorage(saSession);
    set({ session: saSession, isSuperAdmin: true, posLocked: false });
    await get().refreshTenantContext(tenantId, null);
    const tenant = get().activeTenant;
    if (tenant) {
      await get().recordAuditEvent('tenant_ops', 'مالك النظام', `فتح ومعاينة مطعم "${tenant.name_ar}"`, tenantId);
    }
  },

  returnToSuperAdminPortal: () => {
    const prev = get().session;
    if (!get().isSuperAdmin) return;
    const saSession: AuthSession = {
      type: 'super_admin',
      username: prev?.username || 'admin',
      tenant_id: null,
      staff_id: null,
      branch_id: null,
      preview_tenant_id: null,
      logged_in_at: prev?.logged_in_at || Date.now(),
    };
    saveSessionStorage(saSession);
    set({ session: saSession, activeTenant: null, activeBranch: null, activeStaff: null, posLocked: false });
  },

  switchActiveBranch: async (branchId) => {
    const tenant = get().activeTenant;
    const branch = get().branches.find((b) => b.id === branchId && b.active);
    if (!tenant || !branch) return;

    const updated: Tenant = {
      ...tenant,
      active_branch_id: branch.id,
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.tenants,
      record: updated,
      tenantId: tenant.id,
      entityType: 'tenant',
    });

    const curSession = get().session;
    if (curSession) {
      const nextSession = { ...curSession, branch_id: branch.id };
      saveSessionStorage(nextSession);
      set({ session: nextSession });
    }
    set({ activeTenant: updated, activeBranch: branch });
    await get().reloadPlanMatrixAndTenants();
  },

  switchStaffByPin: async (rawPin) => {
    const tenant = get().activeTenant;
    if (!tenant) return { ok: false, error: 'لا توجد منشأة نشطة' };
    const pin = rawPin.trim();
    if (!pin) return { ok: false, error: 'أدخل رمز PIN' };

    const pinHash = await hashPin(pin, tenant.id);
    const matched = get().staffList.find((s) => s.active && s.pin_hash === pinHash);
    if (!matched) {
      await get().recordAuditEvent('login_fail', tenant.name_ar, 'محاولة تبديل موظف برمز PIN خاطئ', tenant.id);
      return { ok: false, error: '❌ رمز الدخول (PIN) غير صحيح أو الحساب موقوف.' };
    }

    const cur = get().session;
    if (cur && cur.type === 'tenant_staff') {
      const nextSession = { ...cur, staff_id: matched.id };
      saveSessionStorage(nextSession);
      set({ session: nextSession });
    }
    set({ activeStaff: matched, posLocked: false });
    try {
      sessionStorage.removeItem(`${POS_LOCK_PREFIX}${tenant.id}`);
    } catch {
      // Ignore
    }
    await get().recordAuditEvent(
      'login_ok',
      `${matched.name} (${tenant.name_ar})`,
      `تبديل سريع عبر PIN (${getRoleLabelAr(matched.role)})`,
      tenant.id
    );
    return { ok: true, staff: matched };
  },

  verifySupervisorPin: async (rawPin) => {
    const tenant = get().activeTenant;
    if (!tenant) return { ok: false };
    const pinHash = await hashPin(rawPin.trim(), tenant.id);
    const matched = get().staffList.find(
      (s) => s.active && (s.role === 'owner' || s.role === 'manager') && s.pin_hash === pinHash
    );
    if (!matched) {
      await get().recordAuditEvent('pin_override', tenant.name_ar, 'محاولة تأكيد PIN مشرف فاشلة', tenant.id);
      return { ok: false };
    }
    await get().recordAuditEvent('pin_override', `${matched.name} (${tenant.name_ar})`, 'تأكيد عملية حساسة برمز PIN المشرف', tenant.id);
    return { ok: true, staff: matched };
  },

  setPosLocked: (locked) => {
    const tid = get().activeTenant?.id;
    set({ posLocked: locked });
    if (tid) {
      try {
        if (locked) sessionStorage.setItem(`${POS_LOCK_PREFIX}${tid}`, '1');
        else sessionStorage.removeItem(`${POS_LOCK_PREFIX}${tid}`);
      } catch {
        // Ignore
      }
    }
  },

  logout: async () => {
    const tid = get().activeTenant?.id;
    if (tid) {
      try {
        sessionStorage.removeItem(`${POS_LOCK_PREFIX}${tid}`);
      } catch {
        // Ignore
      }
    }
    saveSessionStorage(null);
    const sb = getSupabaseClient();
    if (sb) {
      try {
        await sb.auth.signOut();
      } catch {
        // Ignore offline signout error
      }
    }
    set({
      session: null,
      isSuperAdmin: false,
      activeTenant: null,
      activeBranch: null,
      activeStaff: null,
      branches: [],
      staffList: [],
      posLocked: false,
    });
  },

  recordAuditEvent: async (eventType, actorLabel, details, tenantId = null) => {
    const entry: AuditLog = {
      id: generateUuidV4(),
      tenant_id: tenantId ?? null,
      event_type: eventType,
      actor_label: actorLabel,
      details,
      created_at: new Date().toISOString(),
    };
    try {
      await db.audit_logs.put(entry);
    } catch {
      // Non-blocking audit logging
    }
  },

  openFeatureLockedModal: (featureKey) => set({ lockedModalFeature: featureKey, quotaLockInfo: null }),
  openQuotaLockedModal: (entityLabel, current, max) =>
    set({ quotaLockInfo: { entityLabel, current, max }, lockedModalFeature: null }),
  closeFeatureLockedModal: () => set({ lockedModalFeature: null, quotaLockInfo: null }),
  setMyPlanModalOpen: (open) => set({ myPlanModalOpen: open }),
}));
