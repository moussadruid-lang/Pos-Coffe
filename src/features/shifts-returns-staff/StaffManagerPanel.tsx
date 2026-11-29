import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/ui';
import {
  PERMISSION_LABELS_AR,
  ROLE_DEFAULT_PERMISSIONS,
  type StaffPermissions,
  type StaffRole,
} from '../../contracts/constants';
import type { StaffMember } from '../../contracts/types';
import { db, deleteWithOutbox, writeWithOutbox } from '../../db/dexie';
import { generateUuidV4, hashPin } from '../../services/crypto';
import {
  canManageSpecificStaff,
  canManageStaffAccounts,
  getActiveTenantLimits,
  getRoleLabelAr,
  isOwnerOrSuperAdmin,
} from '../../services/entitlements';
import { useAuthStore } from '../../stores/authStore';
import { useUiStore } from '../../stores/uiStore';

const PERMISSION_KEYS = Object.keys(PERMISSION_LABELS_AR) as Array<keyof StaffPermissions>;

export function StaffManagerPanel() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const activeStaff = useAuthStore((s) => s.activeStaff);
  const staffList = useAuthStore((s) => s.staffList);
  const planMatrix = useAuthStore((s) => s.planMatrix);
  const isSuperAdmin = useAuthStore((s) => s.isSuperAdmin);
  const refreshTenantContext = useAuthStore((s) => s.refreshTenantContext);
  const openQuotaLockedModal = useAuthStore((s) => s.openQuotaLockedModal);
  const recordAuditEvent = useAuthStore((s) => s.recordAuditEvent);

  const showToast = useUiStore((s) => s.showToast);
  const openConfirm = useUiStore((s) => s.openConfirm);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<StaffRole>('cashier');
  const [active, setActive] = useState(true);
  const [permissions, setPermissions] = useState<StaffPermissions>(ROLE_DEFAULT_PERMISSIONS.cashier);

  if (!activeTenant) return null;

  const canManageAny = canManageStaffAccounts(isSuperAdmin, activeStaff);
  const isOwner = isOwnerOrSuperAdmin(isSuperAdmin, activeStaff);
  const limits = getActiveTenantLimits(activeTenant, planMatrix);

  const generateUniquePin = () => {
    const candidate = String(Math.floor(1000 + Math.random() * 9000));
    setPin(candidate);
    showToast(`🎲 تم توليد رمز PIN جديد: ${candidate} (انسخه قبل الحفظ)`, 'forest');
  };

  const suggestUsername = (targetRole: StaffRole) => {
    const slug = activeTenant.slug.toLowerCase();
    const prefix = targetRole === 'cashier' ? 'cashier' : targetRole === 'manager' ? 'manager' : 'owner';
    const used = new Set(staffList.map((s) => s.username.toLowerCase()));
    if (!used.has(`${prefix}@${slug}`)) return `${prefix}@${slug}`;
    for (let n = 2; n < 200; n++) {
      const cand = `${prefix}${n}@${slug}`;
      if (!used.has(cand)) return cand;
    }
    return `${prefix}${Date.now().toString().slice(-3)}@${slug}`;
  };

  const openCreateModal = (defaultRole: StaffRole = 'cashier') => {
    if (!canManageAny) {
      showToast('🔒 إضافة حسابات الكاشيرين والموظفين مخصصة للمشرف أو المالك.', 'amber');
      return;
    }
    if (staffList.length >= limits.max_staff) {
      openQuotaLockedModal('الموظفين والكاشيرين', staffList.length, limits.max_staff);
      return;
    }
    const targetRole: StaffRole = isOwner ? defaultRole : 'cashier';
    setEditingStaff(null);
    setName('');
    setRole(targetRole);
    setUsername(suggestUsername(targetRole));
    setPin(String(Math.floor(1000 + Math.random() * 9000)));
    setActive(true);
    setPermissions({ ...ROLE_DEFAULT_PERMISSIONS[targetRole] });
    setModalOpen(true);
  };

  const openEditModal = (target: StaffMember) => {
    if (!canManageSpecificStaff(isSuperAdmin, activeStaff, target)) {
      showToast('🔒 صلاحيتك تتيح تعديل حسابات الكاشيرين فقط.', 'amber');
      return;
    }
    setEditingStaff(target);
    setName(target.name);
    setUsername(target.username);
    setPin(''); // Hash is never reversed; leave blank to keep current PIN or enter new one
    setRole(target.role);
    setActive(target.active);
    setPermissions({ ...target.permissions });
    setModalOpen(true);
  };

  const handleRoleChange = (nextRole: StaffRole) => {
    const safeRole: StaffRole = isOwner ? nextRole : 'cashier';
    setRole(safeRole);
    setPermissions({ ...ROLE_DEFAULT_PERMISSIONS[safeRole] });
    if (!editingStaff && /^(cashier|manager|owner)\d*@/i.test(username)) {
      setUsername(suggestUsername(safeRole));
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManageAny) return;

    const cleanName = name.trim();
    const cleanUser = (username.trim().toLowerCase().replace(/\s+/g, '') || suggestUsername(role));
    const cleanPin = pin.trim();
    const safeRole: StaffRole = isOwner ? role : 'cashier';

    if (!cleanName) {
      showToast('⚠️ أدخل اسم الموظف.', 'amber');
      return;
    }
    if (!editingStaff && cleanPin.length < 4) {
      showToast('⚠️ أدخل رمز PIN لا يقل عن 4 أرقام.', 'amber');
      return;
    }
    if (editingStaff && cleanPin.length > 0 && cleanPin.length < 4) {
      showToast('⚠️ رمز PIN الجديد يجب أن يكون 4 أرقام على الأقل.', 'amber');
      return;
    }

    const dupUser = staffList.find(
      (s) => s.id !== editingStaff?.id && s.username.toLowerCase() === cleanUser
    );
    if (dupUser) {
      showToast(`⚠️ اسم المستخدم (${cleanUser}) مستخدم بالفعل للموظف "${dupUser.name}".`, 'amber');
      return;
    }
    if (cleanUser === 'admin' || cleanUser === activeTenant.slug.toLowerCase()) {
      showToast(`⚠️ استخدم صيغة مثل cashier2@${activeTenant.slug} لتجنب تعارض اسم الدخول.`, 'amber');
      return;
    }

    const finalPermissions: StaffPermissions =
      safeRole === 'owner'
        ? { ...ROLE_DEFAULT_PERMISSIONS.owner }
        : {
            ...permissions,
            canManageStaff: isOwner ? permissions.canManageStaff : false,
          };

    const nowIso = new Date().toISOString();

    if (editingStaff) {
      const activeOwners = staffList.filter((s) => s.role === 'owner' && s.active).length;
      if (
        editingStaff.role === 'owner' &&
        editingStaff.active &&
        activeOwners <= 1 &&
        (safeRole !== 'owner' || !active)
      ) {
        showToast('⚠️ لا يمكن إيقاف أو تغيير دور آخر مالك نشط في المنشأة.', 'rose');
        return;
      }

      const nextHash = cleanPin
        ? await hashPin(cleanPin, activeTenant.id)
        : editingStaff.pin_hash;

      const updated: StaffMember = {
        ...editingStaff,
        name: cleanName,
        username: cleanUser,
        role: safeRole,
        pin_hash: nextHash,
        active,
        permissions: finalPermissions,
        updated_at: nowIso,
      };
      await writeWithOutbox({
        table: db.staff_members,
        record: updated,
        tenantId: activeTenant.id,
        entityType: 'staff_member',
      });
      await recordAuditEvent(
        'tenant_ops',
        `${activeStaff?.name || 'مدير'} (${activeTenant.name_ar})`,
        `تعديل حساب ${getRoleLabelAr(safeRole)}: ${cleanName} (${cleanUser})`,
        activeTenant.id
      );
      showToast(`✅ تم تحديث حساب "${cleanName}" بنجاح`, 'forest');
    } else {
      const pinHash = await hashPin(cleanPin, activeTenant.id);
      const created: StaffMember = {
        id: generateUuidV4(),
        tenant_id: activeTenant.id,
        branch_id: activeBranch?.id || activeTenant.active_branch_id || '',
        auth_user_id: null,
        name: cleanName,
        username: cleanUser,
        role: safeRole,
        pin_hash: pinHash,
        active,
        permissions: finalPermissions,
        created_at: nowIso,
        updated_at: nowIso,
      };
      await writeWithOutbox({
        table: db.staff_members,
        record: created,
        tenantId: activeTenant.id,
        entityType: 'staff_member',
      });
      await recordAuditEvent(
        'tenant_ops',
        `${activeStaff?.name || 'مدير'} (${activeTenant.name_ar})`,
        `إنشاء حساب ${getRoleLabelAr(safeRole)} جديد: ${cleanName} (${cleanUser})`,
        activeTenant.id
      );
      showToast(`✅ تم إنشاء حساب "${cleanName}" (${cleanUser} / PIN: ${cleanPin})`, 'forest');
    }

    await refreshTenantContext(activeTenant.id, activeStaff?.id);
    setModalOpen(false);
  };

  const handleToggleActive = async (target: StaffMember) => {
    if (!canManageSpecificStaff(isSuperAdmin, activeStaff, target)) {
      showToast('🔒 صلاحيتك تتيح إدارة حسابات الكاشيرين فقط.', 'amber');
      return;
    }
    if (target.id === activeStaff?.id) {
      showToast('⚠️ لا يمكنك إيقاف حسابك الحالي أثناء تسجيل الدخول به.', 'amber');
      return;
    }
    const activeOwners = staffList.filter((s) => s.role === 'owner' && s.active).length;
    if (target.role === 'owner' && target.active && activeOwners <= 1) {
      showToast('⚠️ لا يمكن إيقاف آخر مالك نشط في المنشأة.', 'rose');
      return;
    }

    const updated: StaffMember = {
      ...target,
      active: !target.active,
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.staff_members,
      record: updated,
      tenantId: activeTenant.id,
      entityType: 'staff_member',
    });
    await refreshTenantContext(activeTenant.id, activeStaff?.id);
    showToast(updated.active ? `✅ تم تفعيل "${target.name}"` : `⛔ تم إيقاف "${target.name}"`, 'forest');
  };

  const handleDelete = (target: StaffMember) => {
    if (!canManageSpecificStaff(isSuperAdmin, activeStaff, target)) {
      showToast('🔒 صلاحيتك تتيح حذف حسابات الكاشيرين فقط.', 'amber');
      return;
    }
    if (target.id === activeStaff?.id) {
      showToast('⚠️ لا يمكنك حذف حسابك النشط حالياً.', 'rose');
      return;
    }
    const activeOwners = staffList.filter((s) => s.role === 'owner' && s.active).length;
    if (target.role === 'owner' && target.active && activeOwners <= 1) {
      showToast('⚠️ لا يمكن حذف آخر مالك نشط في المنشأة.', 'rose');
      return;
    }

    openConfirm({
      title: 'حذف حساب موظف',
      message: `هل أنت متأكد من حذف حساب "${target.name}" (${target.username}) نهائياً؟ ستبقى الفواتير السابقة مسجلة باسمه.`,
      confirmLabel: 'حذف الحساب',
      danger: true,
      onConfirm: async () => {
        await deleteWithOutbox({
          table: db.staff_members,
          id: target.id,
          tenantId: activeTenant.id,
          entityType: 'staff_member',
        });
        await recordAuditEvent(
          'tenant_ops',
          `${activeStaff?.name || 'مدير'} (${activeTenant.name_ar})`,
          `حذف حساب ${getRoleLabelAr(target.role)}: ${target.name}`,
          activeTenant.id
        );
        await refreshTenantContext(activeTenant.id, activeStaff?.id);
        showToast(`🗑️ تم حذف حساب "${target.name}"`, 'amber');
      },
    });
  };

  const handleCopyUsername = (target: StaffMember) => {
    const txt = `بيانات الدخول إلى ${activeTenant.name_ar} (نُظم POS):\n• الموظف: ${target.name} (${getRoleLabelAr(target.role)})\n• اسم المستخدم: ${target.username}\n• ملاحظة: رمز PIN محفوظ بتشفير آمن`;
    navigator.clipboard?.writeText(txt).catch(() => undefined);
    showToast(`📋 تم نسخ بيانات "${target.name}" (${target.username})`, 'forest');
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-extrabold text-base text-gray-900">👥 حسابات الكاشيرين والموظفين وصلاحياتهم</h2>
          <p className="text-xs text-gray-500">
            الرموز السرية (PIN) مشفرة بتجزئة SHA-256 ولا تُحفظ نصاً صريحاً • الحد المسموح بالباقة: {staffList.length} / {limits.max_staff}
          </p>
        </div>
        {canManageAny && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => openCreateModal('cashier')} className="btn btn-primary btn-md">
              ➕ إضافة كاشير
            </button>
            {isOwner && (
              <button type="button" onClick={() => openCreateModal('manager')} className="btn btn-soft btn-md">
                ⭐ إضافة مشرف فرع
              </button>
            )}
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
        <table className="w-full text-right border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="bg-stoneBg text-gray-600 text-xs font-extrabold border-b border-gray-200">
              <th scope="col" className="py-3 px-4">الموظف</th>
              <th scope="col" className="py-3 px-3">اسم المستخدم</th>
              <th scope="col" className="py-3 px-3">الدور</th>
              <th scope="col" className="py-3 px-3 text-center">الحالة</th>
              <th scope="col" className="py-3 px-4 text-center">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {staffList.map((s) => {
              const manageable = canManageSpecificStaff(isSuperAdmin, activeStaff, s);
              const isMe = s.id === activeStaff?.id;
              return (
                <tr key={s.id} className="hover:bg-stoneBg/50">
                  <td className="py-3 px-4 font-extrabold text-gray-900">
                    {s.role === 'owner' ? '👑' : s.role === 'manager' ? '⭐' : '🖥️'} {s.name}{' '}
                    {isMe && (
                      <span className="px-1.5 py-0.5 rounded bg-forest text-white text-[10px]">أنت</span>
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-gray-600" dir="ltr">
                    {s.username}
                  </td>
                  <td className="py-3 px-3 font-bold text-gray-700">{getRoleLabelAr(s.role)}</td>
                  <td className="py-3 px-3 text-center">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                        s.active
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {s.active ? '✓ نشط' : '⛔ موقوف'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-center">
                    {manageable ? (
                      <div className="tbl-actions">
                        <button
                          type="button"
                          onClick={() => handleCopyUsername(s)}
                          className="btn btn-secondary btn-sm"
                          title="نسخ بيانات الدخول"
                        >
                          📋 نسخ
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(s)}
                          className="btn btn-soft btn-sm"
                        >
                          ✏️ تعديل
                        </button>
                        {!isMe && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(s)}
                              className="btn btn-secondary btn-sm"
                            >
                              {s.active ? 'إيقاف' : 'تفعيل'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(s)}
                              aria-label={`حذف ${s.name}`}
                              className="btn btn-danger btn-icon-sm"
                            >
                              🗑️
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-gray-400 font-bold">🔒 محمي</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Staff Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingStaff ? '✏️ تعديل حساب الموظف وصلاحياته' : '➕ إضافة حساب موظف / كاشير'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          {!isOwner && (
            <div className="rounded-xl px-3 py-2 bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-bold">
              ℹ️ بصفتك مشرف فرع، يمكنك إدارة حسابات <strong>الكاشيرين</strong> فقط.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="stf-name-inp" className="block text-xs font-bold text-gray-700 mb-1">
                اسم الموظف / الكاشير *
              </label>
              <input
                id="stf-name-inp"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: خالد - كاشير المساء"
                className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-sm font-bold focus:outline-none focus:border-forest focus:bg-white"
              />
            </div>
            <div>
              <label htmlFor="stf-pin-inp" className="block text-xs font-bold text-gray-700 mb-1">
                {editingStaff ? 'رمز PIN جديد (اتركه فارغاً للإبقاء)' : 'رمز PIN (4-6 أرقام) *'}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="stf-pin-inp"
                  type="text"
                  required={!editingStaff}
                  minLength={editingStaff ? undefined : 4}
                  maxLength={6}
                  inputMode="numeric"
                  dir="ltr"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder={editingStaff ? '••••' : '1111'}
                  className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-sm font-mono font-extrabold focus:outline-none focus:border-forest focus:bg-white"
                />
                <button
                  type="button"
                  onClick={generateUniquePin}
                  className="btn btn-soft h-10 px-2.5 rounded-xl text-xs shrink-0"
                >
                  🎲 توليد
                </button>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="stf-user-inp" className="block text-xs font-bold text-gray-700 mb-1">
              اسم المستخدم للدخول العام *
            </label>
            <input
              id="stf-user-inp"
              type="text"
              required
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={`cashier@${activeTenant.slug}`}
              className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-forest focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div>
              <label htmlFor="stf-role-sel" className="block text-xs font-bold text-gray-700 mb-1">
                الدور الوظيفي
              </label>
              <select
                id="stf-role-sel"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as StaffRole)}
                className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold focus:outline-none focus:border-forest"
              >
                <option value="cashier">كاشير (Cashier)</option>
                {isOwner && <option value="manager">مشرف فرع (Manager)</option>}
                {isOwner && <option value="owner">مالك / مدير عام (Owner)</option>}
              </select>
            </div>
            <label className="flex items-center gap-2 cursor-pointer pt-4">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 accent-forest rounded"
              />
              <span className="text-xs font-bold text-gray-700">حساب نشط ومسموح له بالدخول</span>
            </label>
          </div>

          <div className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 space-y-2">
            <p className="text-xs font-extrabold text-gray-800">مصفوفة الصلاحيات التفصيلية:</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {PERMISSION_KEYS.map((key) => {
                const disabled = role === 'owner' || (!isOwner && key === 'canManageStaff');
                return (
                  <label key={key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={role === 'owner' ? true : Boolean(permissions[key])}
                      onChange={(e) =>
                        setPermissions((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="w-4 h-4 accent-forest"
                    />
                    <span className={disabled ? 'opacity-60' : ''}>{PERMISSION_LABELS_AR[key]}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button type="submit" className="btn btn-primary btn-md flex-1">
              حفظ الموظف والصلاحيات
            </button>
            <button type="button" onClick={() => setModalOpen(false)} className="btn btn-ghost btn-md">
              إلغاء
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
