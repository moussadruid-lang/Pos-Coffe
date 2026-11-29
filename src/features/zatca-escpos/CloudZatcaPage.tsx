import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Modal, PaginationBar } from '../../components/ui';
import { TABLE_PAGINATION_SIZE, ZATCA_GENESIS_PIH } from '../../contracts/constants';
import type { CreditNote, Order, SyncOutboxItem, Tenant } from '../../contracts/types';
import { db, writeWithOutbox } from '../../db/dexie';
import { generateUuidV4 } from '../../services/crypto';
import {
  buildEscPosDrawerKickBytes,
  buildEscPosReceiptBytes,
  buildEscPosTestSlipBytes,
  bytesToHexPreview,
  connectEscPosPrinter,
  ESCPOS_NODE_BRIDGE_SCRIPT,
  type EscPosConfig,
  type EscPosDriver,
  getEscPosConfig,
  getEscPosConnectedLabel,
  saveEscPosConfig,
  sendRawEscPosBytes,
} from '../../services/escpos';
import { formatDateTime } from '../../services/formatters';
import {
  buildZatcaUbl21Xml,
  computeSha256Base64,
  formatMoney,
  verifyZatcaHashChain,
} from '../../services/mathEngine';
import {
  getRuntimeSupabaseConfig,
  isSupabaseConfigured,
  saveRuntimeSupabaseConfig,
  testSupabaseHealth,
} from '../../services/supabaseClient';
import { useAuthStore } from '../../stores/authStore';
import { useOpsStore } from '../../stores/opsStore';
import { useSyncStore } from '../../stores/syncStore';
import { useUiStore } from '../../stores/uiStore';

type PageTab = 'sync' | 'zatca' | 'escpos';

interface ZatcaLedgerEntry {
  kind: 'order' | 'credit_note';
  id: string;
  docNumber: string;
  typeCode: '388' | '381';
  typeLabel: string;
  total: number;
  vatAmount: number;
  createdAt: string;
  icv: number | null;
  pih: string | null;
  uuid: string | null;
  hash: string | null;
  xml: string | null;
  status: string;
  orderRef?: Order;
  creditNoteRef?: CreditNote;
}

export function CloudZatcaPage() {
  const activeTenant = useAuthStore((s) => s.activeTenant);
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const reloadPlanMatrixAndTenants = useAuthStore((s) => s.reloadPlanMatrixAndTenants);

  const orders = useOpsStore((s) => s.orders);
  const creditNotes = useOpsStore((s) => s.creditNotes);
  const loadOps = useOpsStore((s) => s.loadOps);

  const online = useSyncStore((s) => s.online);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const failedCount = useSyncStore((s) => s.failedCount);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const lastError = useSyncStore((s) => s.lastError);
  const refreshStats = useSyncStore((s) => s.refreshStats);
  const syncNow = useSyncStore((s) => s.syncNow);

  const showToast = useUiStore((s) => s.showToast);
  const openConfirm = useUiStore((s) => s.openConfirm);

  const [tab, setTab] = useState<PageTab>('sync');

  // ==================== TAB 1: SUPABASE SYNC ====================
  const initialSb = useMemo(() => getRuntimeSupabaseConfig(), []);
  const [sbUrl, setSbUrl] = useState(initialSb.url);
  const [sbAnonKey, setSbAnonKey] = useState(initialSb.anonKey);
  const [sbAutoSync, setSbAutoSync] = useState(initialSb.autoSync);
  const [sbTesting, setSbTesting] = useState(false);
  const [sbHealthMsg, setSbHealthMsg] = useState<string | null>(null);

  const [outboxRows, setOutboxRows] = useState<SyncOutboxItem[]>([]);
  const [outboxSearchInput, setOutboxSearchInput] = useState('');
  const [outboxQuery, setOutboxQuery] = useState('');
  const [outboxPage, setOutboxPage] = useState(1);

  // ==================== TAB 2: ZATCA PHASE 2 ====================
  const [zEnv, setZEnv] = useState<'sandbox' | 'simulation' | 'production'>('sandbox');
  const [zStreet, setZStreet] = useState('');
  const [zBuilding, setZBuilding] = useState('');
  const [zDistrict, setZDistrict] = useState('');
  const [zCity, setZCity] = useState('');
  const [zPostalCode, setZPostalCode] = useState('');
  const [zProxyUrl, setZProxyUrl] = useState('');
  const [zBusy, setZBusy] = useState(false);
  const [zatcaSearchInput, setZatcaSearchInput] = useState('');
  const [zatcaQuery, setZatcaQuery] = useState('');
  const [zatcaPage, setZatcaPage] = useState(1);
  const [previewXmlDoc, setPreviewXmlDoc] = useState<ZatcaLedgerEntry | null>(null);

  // ==================== TAB 3: ESC/POS ====================
  const [escCfg, setEscCfg] = useState<EscPosConfig>(() => getEscPosConfig());
  const [printerLabel, setPrinterLabel] = useState<string>(() => getEscPosConnectedLabel());
  const [hexPreview, setHexPreview] = useState<string>(
    'اضغط "تحديث المعاينة" لعرض أوامر ESC/POS الثنائية الفعلية لآخر فاتورة...'
  );

  const loadOutboxRows = async (tenantId: string) => {
    const rows = await db.sync_outbox.where('tenant_id').equals(tenantId).toArray();
    rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    setOutboxRows(rows);
  };

  useEffect(() => {
    if (!activeTenant) return;
    void loadOps(activeTenant.id, activeBranch?.id ?? null);
    void loadOutboxRows(activeTenant.id);
    void refreshStats();

    const zc = activeTenant.zatca_config;
    setZEnv(zc?.env || 'sandbox');
    setZStreet(zc?.street || '');
    setZBuilding(zc?.building || '');
    setZDistrict(zc?.district || '');
    setZCity(zc?.city || '');
    setZPostalCode(zc?.postal_code || '');
    setZProxyUrl(zc?.proxy_url || '');
  }, [activeTenant?.id, activeBranch?.id, loadOps, refreshStats, activeTenant]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setOutboxQuery(outboxSearchInput.trim().toLowerCase());
      setOutboxPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [outboxSearchInput]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setZatcaQuery(zatcaSearchInput.trim().toLowerCase());
      setZatcaPage(1);
    }, 150);
    return () => window.clearTimeout(t);
  }, [zatcaSearchInput]);

  const filteredOutbox = useMemo(() => {
    if (!outboxQuery) return outboxRows;
    return outboxRows.filter((r) =>
      `${r.entity_type} ${r.operation} ${r.status} ${r.last_error || ''} ${r.client_event_id}`
        .toLowerCase()
        .includes(outboxQuery)
    );
  }, [outboxRows, outboxQuery]);

  const combinedZatcaDocs = useMemo<ZatcaLedgerEntry[]>(() => {
    const list: ZatcaLedgerEntry[] = [
      ...orders.map((o) => ({
        kind: 'order' as const,
        id: o.id,
        docNumber: o.invoice_number,
        typeCode: '388' as const,
        typeLabel: 'فاتورة مبسطة (388)',
        total: o.total,
        vatAmount: o.vat_amount,
        createdAt: o.created_at,
        icv: o.zatca_icv,
        pih: o.zatca_pih,
        uuid: o.zatca_uuid,
        hash: o.zatca_hash,
        xml: o.zatca_xml ?? null,
        status: o.zatca_status || 'pending_report',
        orderRef: o,
      })),
      ...creditNotes.map((c) => ({
        kind: 'credit_note' as const,
        id: c.id,
        docNumber: c.credit_note_number,
        typeCode: '381' as const,
        typeLabel: 'إشعار دائن (381)',
        total: c.total,
        vatAmount: c.vat_amount,
        createdAt: c.created_at,
        icv: c.zatca_icv,
        pih: c.zatca_pih,
        uuid: c.zatca_uuid,
        hash: c.zatca_hash,
        xml: c.zatca_xml ?? null,
        status: c.zatca_status || 'pending_report',
        creditNoteRef: c,
      })),
    ];

    list.sort(
      (a, b) =>
        (b.icv ?? 0) - (a.icv ?? 0) || b.createdAt.localeCompare(a.createdAt)
    );
    return list;
  }, [orders, creditNotes]);

  const filteredZatcaDocs = useMemo(() => {
    if (!zatcaQuery) return combinedZatcaDocs;
    return combinedZatcaDocs.filter((d) =>
      `${d.docNumber} ${d.uuid || ''} ${d.hash || ''} ${d.status} ${d.icv ?? ''}`
        .toLowerCase()
        .includes(zatcaQuery)
    );
  }, [combinedZatcaDocs, zatcaQuery]);

  if (!activeTenant) return null;

  const fmt = (v: number) =>
    formatMoney(v, activeTenant.currency_code, activeTenant.currency_symbol);

  const pagedOutbox = filteredOutbox.slice(
    (outboxPage - 1) * TABLE_PAGINATION_SIZE,
    outboxPage * TABLE_PAGINATION_SIZE
  );
  const pagedZatcaDocs = filteredZatcaDocs.slice(
    (zatcaPage - 1) * TABLE_PAGINATION_SIZE,
    zatcaPage * TABLE_PAGINATION_SIZE
  );

  // ==================== SYNC HANDLERS ====================
  const handleSaveSupabaseConfig = async (e: FormEvent) => {
    e.preventDefault();
    saveRuntimeSupabaseConfig({
      url: sbUrl.trim(),
      anonKey: sbAnonKey.trim(),
      autoSync: sbAutoSync,
    });
    setSbTesting(true);
    const res = await testSupabaseHealth();
    setSbTesting(false);
    setSbHealthMsg(
      res.ok ? '✅ تم الاتصال بنجاح بـ Supabase REST API' : `⚠️ ${res.error || 'تعذر الاتصال'}`
    );
    showToast(res.ok ? '✅ تم حفظ واختبار اتصال Supabase' : '⚠️ تم حفظ الإعدادات لكن الاختبار تعذر', res.ok ? 'forest' : 'amber');
  };

  const handleTestHealth = async () => {
    setSbTesting(true);
    const res = await testSupabaseHealth();
    setSbTesting(false);
    setSbHealthMsg(
      res.ok ? '✅ الخادم متصل ويستجيب بشكل سليم' : `⚠️ ${res.error || 'تعذر الاتصال'}`
    );
    showToast(res.ok ? '✅ Supabase متصل' : `⚠️ ${res.error || 'تعذر الاتصال'}`, res.ok ? 'forest' : 'rose');
  };

  const handleFlushSyncNow = async () => {
    await syncNow(true);
    await loadOutboxRows(activeTenant.id);
    showToast('✅ تمت مزامنة الطابور المحلي', 'forest');
  };

  const handleRetryFailedOutbox = async () => {
    const failed = await db.sync_outbox
      .where('tenant_id')
      .equals(activeTenant.id)
      .filter((r) => r.status === 'failed')
      .toArray();

    if (failed.length === 0) {
      showToast('✓ لا توجد عناصر متعثرة لإعادة محاولتها', 'forest');
      return;
    }

    const now = Date.now();
    await db.sync_outbox.bulkPut(
      failed.map((f) => ({
        ...f,
        status: 'pending' as const,
        retry_count: 0,
        last_error: null,
        next_retry_at: now,
      }))
    );
    await refreshStats();
    await syncNow(true);
    await loadOutboxRows(activeTenant.id);
    showToast(`♻️ تمت إعادة جدولة ${failed.length} عملية للمزامنة`, 'forest');
  };

  const handleClearOutbox = () => {
    openConfirm({
      title: 'تنظيف طابور المزامنة',
      message: 'هل تريد حذف جميع العمليات المعلّقة والمتعثرة من الطابور المحلي لهذا النشاط؟ (تبقى البيانات المحلية محفوظة في IndexedDB)',
      confirmLabel: 'نعم، تنظيف الطابور',
      danger: true,
      onConfirm: async () => {
        await db.sync_outbox.where('tenant_id').equals(activeTenant.id).delete();
        await refreshStats();
        await loadOutboxRows(activeTenant.id);
        showToast('🧹 تم تنظيف طابور المزامنة', 'amber');
      },
    });
  };

  // ==================== ZATCA PHASE 2 HANDLERS ====================
  const handleSaveZatcaConfig = async (e: FormEvent) => {
    e.preventDefault();
    const updatedTenant: Tenant = {
      ...activeTenant,
      zatca_config: {
        ...activeTenant.zatca_config,
        env: zEnv,
        street: zStreet.trim(),
        building: zBuilding.trim(),
        district: zDistrict.trim(),
        city: zCity.trim(),
        postal_code: zPostalCode.trim(),
        proxy_url: zProxyUrl.trim(),
      },
      updated_at: new Date().toISOString(),
    };
    await writeWithOutbox({
      table: db.tenants,
      record: updatedTenant,
      tenantId: activeTenant.id,
      entityType: 'tenant',
    });
    await reloadPlanMatrixAndTenants();
    await refreshStats();
    showToast('🏛️ تم حفظ إعدادات ZATCA Phase 2 بنجاح', 'forest');
  };

  const handleBackfillMissingZatca = async () => {
    if (zBusy) return;
    setZBusy(true);
    try {
      const sortedOldest = [...combinedZatcaDocs].sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt)
      );
      let curIcv = activeTenant.zatca_config?.icv ?? 0;
      let curPih = activeTenant.zatca_config?.last_pih || ZATCA_GENESIS_PIH;

      // Align curIcv/curPih with highest stamped doc if any exists
      const stampedDocs = sortedOldest.filter((d) => (d.icv ?? 0) > 0 && d.hash);
      if (stampedDocs.length > 0) {
        const lastStamped = stampedDocs.reduce((max, d) =>
          (d.icv ?? 0) > (max.icv ?? 0) ? d : max
        );
        curIcv = Math.max(curIcv, lastStamped.icv ?? 0);
        if (lastStamped.hash) curPih = lastStamped.hash;
      }

      const ordersToUpdate: Order[] = [];
      const notesToUpdate: CreditNote[] = [];

      for (const entry of sortedOldest) {
        if (entry.xml && entry.hash && entry.icv) continue;

        curIcv += 1;
        const nextUuid = entry.uuid || generateUuidV4();
        const items =
          entry.kind === 'order'
            ? (entry.orderRef?.items || []).map((i) => ({
                name_ar: i.name_ar,
                qty: i.qty,
                unit_price: i.unit_price,
              }))
            : (entry.creditNoteRef?.items || []).map((i) => ({
                name_ar: i.name_ar,
                qty: i.qty,
                unit_price: i.unit_price,
              }));

        const xml = buildZatcaUbl21Xml({
          docNumber: entry.docNumber,
          originalInvoiceNumber: entry.creditNoteRef?.original_invoice_number,
          createdAt: entry.createdAt,
          total: entry.total,
          vatAmount: entry.vatAmount,
          items,
          typeCode: entry.typeCode,
          uuid: nextUuid,
          icv: curIcv,
          pih: curPih,
          tenant: activeTenant,
          branch: activeBranch || undefined,
        });
        const hash = await computeSha256Base64(xml);

        if (entry.kind === 'order' && entry.orderRef) {
          ordersToUpdate.push({
            ...entry.orderRef,
            zatca_icv: curIcv,
            zatca_uuid: nextUuid,
            zatca_pih: curPih,
            zatca_hash: hash,
            zatca_xml: xml,
            zatca_status: entry.orderRef.zatca_status || 'pending_report',
          });
        } else if (entry.kind === 'credit_note' && entry.creditNoteRef) {
          notesToUpdate.push({
            ...entry.creditNoteRef,
            zatca_icv: curIcv,
            zatca_uuid: nextUuid,
            zatca_pih: curPih,
            zatca_hash: hash,
            zatca_xml: xml,
            zatca_status: entry.creditNoteRef.zatca_status || 'pending_report',
          });
        }

        curPih = hash;
      }

      const stampedCount = ordersToUpdate.length + notesToUpdate.length;
      if (stampedCount === 0) {
        showToast('✓ جميع الفواتير والإشعارات مجهزة بالفعل بسلسلة ZATCA XML', 'forest');
        return;
      }

      const nextTenant: Tenant = {
        ...activeTenant,
        zatca_config: {
          ...activeTenant.zatca_config,
          icv: curIcv,
          last_pih: curPih,
        },
        updated_at: new Date().toISOString(),
      };

      await db.transaction('rw', [db.orders, db.credit_notes, db.tenants], async () => {
        if (ordersToUpdate.length > 0) await db.orders.bulkPut(ordersToUpdate);
        if (notesToUpdate.length > 0) await db.credit_notes.bulkPut(notesToUpdate);
        await db.tenants.put(nextTenant);
      });

      await reloadPlanMatrixAndTenants();
      await loadOps(activeTenant.id, activeBranch?.id ?? null);
      showToast(`⚡ تم توليد UBL 2.1 XML وهاش PIH لـ ${stampedCount} مستند بنجاح`, 'forest');
    } finally {
      setZBusy(false);
    }
  };

  const handleVerifyChain = () => {
    const res = verifyZatcaHashChain(
      combinedZatcaDocs.map((d) => ({
        number: d.docNumber,
        zatca_icv: d.icv,
        zatca_pih: d.pih,
        zatca_hash: d.hash,
      })),
      ZATCA_GENESIS_PIH
    );
    if (res.count === 0) {
      showToast('ℹ️ لا توجد فواتير مجهزة بـ Phase 2 XML بعد.', 'amber');
      return;
    }
    if (!res.valid) {
      showToast(
        `⚠️ انقطاع في سلسلة PIH عند ICV #${res.brokenAtIcv} (${res.brokenDocNumber})!`,
        'rose'
      );
      return;
    }
    showToast(`🛡️ السلسلة الضريبية سليمة 100%! تم فحص ${res.count} مستند مترابط.`, 'forest');
  };

  const reportSingleDocument = async (entry: ZatcaLedgerEntry, silent = false): Promise<boolean> => {
    if (!entry.xml || !entry.hash || !entry.uuid) {
      if (!silent) showToast('⚠️ يرجى توليد XML أولاً لهذه الوثيقة.', 'amber');
      return false;
    }

    const proxy = zProxyUrl.trim();

    if (proxy && online) {
      try {
        const res = await fetch(proxy, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            env: zEnv,
            uuid: entry.uuid,
            invoiceHash: entry.hash,
            invoiceXmlBase64: btoa(unescape(encodeURIComponent(entry.xml))),
          }),
        });
        if (!res.ok) {
          if (!silent) showToast(`⚠️ رفضت بوابة ZATCA الإرسال (${res.status})`, 'rose');
          return false;
        }
      } catch {
        if (!silent) showToast('⚠️ تعذر الوصول لرابط بوابة ZATCA Proxy.', 'rose');
        return false;
      }
    }

    if (entry.kind === 'order' && entry.orderRef) {
      await db.orders.put({ ...entry.orderRef, zatca_status: 'reported' });
    } else if (entry.kind === 'credit_note' && entry.creditNoteRef) {
      await db.credit_notes.put({ ...entry.creditNoteRef, zatca_status: 'reported' });
    }
    return true;
  };

  const handleReportOne = async (entry: ZatcaLedgerEntry) => {
    setZBusy(true);
    try {
      const ok = await reportSingleDocument(entry, false);
      if (ok) {
        await loadOps(activeTenant.id, activeBranch?.id ?? null);
        showToast(`✅ تم إبلاغ ${entry.docNumber} بنجاح`, 'forest');
      }
    } finally {
      setZBusy(false);
    }
  };

  const handleReportAllPending = async () => {
    setZBusy(true);
    try {
      let reported = 0;
      for (const entry of combinedZatcaDocs) {
        if (entry.status === 'pending_report' && entry.xml) {
          const ok = await reportSingleDocument(entry, true);
          if (ok) reported += 1;
        }
      }
      await loadOps(activeTenant.id, activeBranch?.id ?? null);
      showToast(
        reported > 0
          ? `🚀 تم إبلاغ ${reported} مستند معلق بنجاح`
          : '✓ لا توجد مستندات XML معلقة للإبلاغ',
        'forest'
      );
    } finally {
      setZBusy(false);
    }
  };

  const downloadXmlFile = (docNumber: string, xml: string) => {
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ZATCA-${docNumber}.xml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // ==================== ESC/POS HANDLERS ====================
  const updateEscCfg = (patch: Partial<EscPosConfig>) => {
    const next = { ...escCfg, ...patch };
    setEscCfg(next);
    saveEscPosConfig(next);
  };

  const getLatestOrTestEscBytes = (): Uint8Array => {
    const latestOrder = orders[0];
    if (latestOrder) {
      return buildEscPosReceiptBytes(latestOrder, activeTenant, escCfg);
    }
    return buildEscPosTestSlipBytes(activeTenant, escCfg);
  };

  const handleConnectPrinter = async () => {
    const res = await connectEscPosPrinter(escCfg);
    if (!res.ok) {
      showToast(`⚠️ ${res.error}`, 'amber');
      return;
    }
    setPrinterLabel(res.label || 'متصل');
    showToast(`✅ تم ربط الطابعة: ${res.label}`, 'forest');
  };

  const handlePrintTestSlip = async () => {
    const bytes = buildEscPosTestSlipBytes(activeTenant, escCfg);
    setHexPreview(bytesToHexPreview(bytes));
    const res = await sendRawEscPosBytes(bytes, escCfg);
    if (!res.ok) {
      showToast(`⚠️ ${res.error}`, 'amber');
      return;
    }
    showToast('🧾 تم إرسال صفحة الاختبار الحرارية بنجاح!', 'forest');
  };

  const handleKickDrawer = async () => {
    const bytes = buildEscPosDrawerKickBytes();
    const res = await sendRawEscPosBytes(bytes, escCfg);
    if (!res.ok) {
      showToast(`⚠️ ${res.error}`, 'amber');
      return;
    }
    showToast('💵 تم إرسال نبضة فتح درج الكاشير (ESC p)', 'forest');
  };

  const handleRefreshHexPreview = () => {
    const bytes = getLatestOrTestEscBytes();
    setHexPreview(bytesToHexPreview(bytes));
  };

  const handleDownloadBin = () => {
    const bytes = getLatestOrTestEscBytes();
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `escpos-${orders[0]?.invoice_number || 'test'}.bin`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-gray-900">
            ☁️ السحابة والمزامنة • الفوترة الضريبية ZATCA • طباعة ESC/POS
          </h1>
          <p className="text-xs text-gray-500">
            إدارة طابور العمل بدون إنترنت (Outbox)، تدقيق سلسلة هاش ZATCA Phase 2، وربط الطابعات الحرارية
          </p>
        </div>

        <div className="segmented-group overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`segmented-item ${tab === 'sync' ? 'is-active' : ''}`}
          >
            ☁️ المزامنة والطابور ({pendingCount + failedCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('zatca')}
            className={`segmented-item ${tab === 'zatca' ? 'is-active' : ''}`}
          >
            🏛️ ZATCA Phase 2 ({combinedZatcaDocs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('escpos')}
            className={`segmented-item ${tab === 'escpos' ? 'is-active' : ''}`}
          >
            🖨️ طباعة ESC/POS
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: SUPABASE SYNC ==================== */}
      {tab === 'sync' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Connection Config */}
          <form
            onSubmit={handleSaveSupabaseConfig}
            className="lg:col-span-5 bg-white rounded-2xl p-5 border border-gray-200 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="font-extrabold text-base text-gray-900">🔌 إعدادات اتصال Supabase</h2>
                <p className="text-xs text-gray-500">
                  الحالة:{' '}
                  <strong className={isSupabaseConfigured() ? 'text-forest' : 'text-amber-700'}>
                    {isSupabaseConfigured() ? 'مُهيأ' : 'وضع محلي Offline-Only'}
                  </strong>
                  {' • '}
                  <span className={online ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                    {online ? 'شبكة متصلة' : 'بدون إنترنت'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestHealth}
                disabled={sbTesting}
                className="btn btn-secondary btn-sm"
              >
                {sbTesting ? 'جاري الفحص...' : '🩺 فحص الاتصال'}
              </button>
            </div>

            {sbHealthMsg && (
              <div className="rounded-xl bg-stoneBg border border-gray-200 px-3 py-2 text-xs font-bold text-gray-800">
                {sbHealthMsg}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Project URL (VITE_SUPABASE_URL)
              </label>
              <input
                type="url"
                dir="ltr"
                value={sbUrl}
                onChange={(e) => setSbUrl(e.target.value)}
                placeholder="https://xyzcompany.supabase.co"
                className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Publishable / Anon Key (VITE_SUPABASE_PUBLISHABLE_KEY)
              </label>
              <textarea
                dir="ltr"
                rows={3}
                value={sbAnonKey}
                onChange={(e) => setSbAnonKey(e.target.value)}
                placeholder="sb_publishable_... أو eyJhbGciOiJIUzI1NiIs..."
                className="w-full p-2.5 bg-stoneBg border border-gray-200 rounded-xl text-[11px] font-mono"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={sbAutoSync}
                onChange={(e) => setSbAutoSync(e.target.checked)}
                className="w-4 h-4 accent-forest rounded"
              />
              <span>مزامنة تلقائية بالخلفية عند توفر الإنترنت</span>
            </label>

            <button type="submit" disabled={sbTesting} className="btn btn-primary btn-md w-full">
              💾 حفظ واختبار إعدادات Supabase
            </button>

            <div className="bg-stoneBg rounded-xl p-3 border border-gray-200 text-[11px] text-gray-600 space-y-1">
              <p>
                <strong>آخر مزامنة ناجحة:</strong>{' '}
                {lastSyncedAt ? formatDateTime(lastSyncedAt) : 'لم تتم بعد'}
              </p>
              {lastError && (
                <p className="text-rose-700 font-bold">آخر ملاحظة/خطأ: {lastError}</p>
              )}
              <p className="text-gray-500">
                ملف قاعدة البيانات المرجعي: <code dir="ltr">supabase/migrations/001_schema_rls_rpc.sql</code>
              </p>
            </div>
          </form>

          {/* Right: Sync Outbox Queue */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-extrabold text-base text-gray-900">
                  📦 طابور المزامنة المحلي (Sync Outbox)
                </h2>
                <p className="text-xs text-gray-500">
                  قيد الانتظار: <strong>{pendingCount}</strong> • متعثر: <strong className="text-rose-700">{failedCount}</strong>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleFlushSyncNow}
                  disabled={isSyncing}
                  className="btn btn-primary btn-sm"
                >
                  {isSyncing ? '⏳ جاري...' : '🔄 مزامنة الآن'}
                </button>
                <button
                  type="button"
                  onClick={handleRetryFailedOutbox}
                  className="btn btn-accent btn-sm"
                >
                  ♻️ إعادة المتعثر
                </button>
                <button type="button" onClick={handleClearOutbox} className="btn btn-danger btn-sm">
                  🧹 تفريغ
                </button>
              </div>
            </div>

            <div className="p-3 border-b border-gray-100">
              <input
                type="search"
                value={outboxSearchInput}
                onChange={(e) => setOutboxSearchInput(e.target.value)}
                placeholder="🔍 بحث في الطابور حسب الكيان أو المعرف أو الخطأ..."
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="bg-stoneBg text-gray-600 font-extrabold border-b border-gray-200">
                    <th className="py-2.5 px-3">الكيان / العملية</th>
                    <th className="py-2.5 px-3">المعرف (UUID)</th>
                    <th className="py-2.5 px-3">الحالة</th>
                    <th className="py-2.5 px-3">المحاولات / التوقيت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {pagedOutbox.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-gray-400 font-bold">
                        ✓ الطابور فارغ — جميع البيانات المحلية متطابقة.
                      </td>
                    </tr>
                  ) : (
                    pagedOutbox.map((row) => (
                      <tr key={row.client_event_id} className="hover:bg-stoneBg/60">
                        <td className="py-2.5 px-3">
                          <span className="font-extrabold text-gray-900">{row.entity_type}</span>
                          <span className="block text-[10px] text-gray-500">
                            {row.operation}
                            {row.rpc_name ? ` (${row.rpc_name})` : ''}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[10px] text-gray-500" dir="ltr">
                          {row.client_event_id.slice(0, 12)}...
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              row.status === 'failed'
                                ? 'bg-rose-100 text-rose-700'
                                : row.status === 'syncing'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            {row.status}
                          </span>
                          {row.last_error && (
                            <p className="text-[10px] text-rose-700 mt-0.5 max-w-[200px] truncate">
                              {row.last_error}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-gray-500">
                          <div>محاولة: {row.retry_count}</div>
                          <div>{formatDateTime(row.created_at)}</div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <PaginationBar
              page={outboxPage}
              totalItems={filteredOutbox.length}
              pageSize={TABLE_PAGINATION_SIZE}
              onPageChange={setOutboxPage}
            />
          </div>
        </div>
      )}

      {/* ==================== TAB 2: ZATCA PHASE 2 ==================== */}
      {tab === 'zatca' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Settings & Chain Tools */}
          <form
            onSubmit={handleSaveZatcaConfig}
            className="lg:col-span-5 bg-white rounded-2xl p-5 border border-gray-200 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="font-extrabold text-base text-gray-900">
                  🏛️ إعدادات الفوترة الإلكترونية ZATCA Phase 2
                </h2>
                <p className="text-xs text-gray-500">
                  توليد UBL 2.1 XML + عداد ICV + سلسلة هاش PIH SHA-256
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase">
                {zEnv}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">بيئة الربط</label>
                <select
                  value={zEnv}
                  onChange={(e) =>
                    setZEnv(e.target.value as 'sandbox' | 'simulation' | 'production')
                  }
                  className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold"
                >
                  <option value="sandbox">بيئة تجريبية (Sandbox)</option>
                  <option value="simulation">بيئة المحاكاة (Simulation)</option>
                  <option value="production">الإنتاج الفعلي (Production)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  الرقم التسلسلي الحالي (ICV)
                </label>
                <input
                  type="number"
                  readOnly
                  value={activeTenant.zatca_config?.icv ?? 0}
                  className="w-full h-10 px-3 bg-gray-100 border border-gray-200 rounded-xl text-xs font-mono font-extrabold text-forest"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  الشارع (StreetName)
                </label>
                <input
                  type="text"
                  value={zStreet}
                  onChange={(e) => setZStreet(e.target.value)}
                  placeholder="طريق الملك عبدالعزيز"
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  رقم المبنى (4 أرقام)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  maxLength={4}
                  value={zBuilding}
                  onChange={(e) => setZBuilding(e.target.value)}
                  placeholder="1234"
                  className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">الحي</label>
                <input
                  type="text"
                  value={zDistrict}
                  onChange={(e) => setZDistrict(e.target.value)}
                  placeholder="الريان"
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">المدينة</label>
                <input
                  type="text"
                  value={zCity}
                  onChange={(e) => setZCity(e.target.value)}
                  placeholder="الرياض"
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">الرمز البريدي</label>
                <input
                  type="text"
                  dir="ltr"
                  maxLength={5}
                  value={zPostalCode}
                  onChange={(e) => setZPostalCode(e.target.value)}
                  placeholder="12345"
                  className="w-full h-9 px-2.5 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                رابط بوابة الإرسال (ZATCA Backend Proxy - اختياري للإنتاج)
              </label>
              <input
                type="url"
                dir="ltr"
                value={zProxyUrl}
                onChange={(e) => setZProxyUrl(e.target.value)}
                placeholder="https://your-worker.workers.dev/zatca/report"
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                آخر هاش في السلسلة (Current PIH - SHA256 Base64)
              </label>
              <input
                type="text"
                readOnly
                dir="ltr"
                value={activeTenant.zatca_config?.last_pih || ZATCA_GENESIS_PIH}
                className="w-full h-9 px-3 bg-gray-100 border border-gray-200 rounded-xl text-[10px] font-mono text-gray-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="submit" className="btn btn-primary btn-md">
                💾 حفظ إعدادات ZATCA
              </button>
              <button
                type="button"
                disabled={zBusy}
                onClick={handleBackfillMissingZatca}
                className="btn btn-accent btn-md"
              >
                ⚡ توليد XML للفواتير الحالية
              </button>
              <button type="button" onClick={handleVerifyChain} className="btn btn-secondary btn-md">
                🛡️ فحص سلامة السلسلة
              </button>
            </div>
          </form>

          {/* Right: Paginated XML Ledger */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-extrabold text-base text-gray-900">
                  📄 سجل الفواتير الضريبية UBL 2.1 XML
                </h2>
                <p className="text-xs text-gray-500">
                  كل فاتورة (388) وإشعار دائن (381) يحمل UUID فريد وICV متسلسل وهاش SHA-256
                </p>
              </div>
              <button
                type="button"
                disabled={zBusy}
                onClick={handleReportAllPending}
                className="btn btn-primary btn-sm"
              >
                🚀 إبلاغ جميع الفواتير المعلقة
              </button>
            </div>

            <div className="p-3 border-b border-gray-100">
              <input
                type="search"
                value={zatcaSearchInput}
                onChange={(e) => setZatcaSearchInput(e.target.value)}
                placeholder="🔍 بحث برقم الفاتورة، UUID، ICV أو الهاش..."
                className="w-full h-9 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="bg-stoneBg text-gray-600 font-extrabold border-b border-gray-200">
                    <th className="py-2.5 px-3 text-center">ICV</th>
                    <th className="py-2.5 px-3">الفاتورة / النوع</th>
                    <th className="py-2.5 px-3">UUID / Hash</th>
                    <th className="py-2.5 px-3">الإجمالي</th>
                    <th className="py-2.5 px-3 text-center">حالة الإبلاغ</th>
                    <th className="py-2.5 px-3 text-center">إجراءات XML</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {pagedZatcaDocs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-gray-400 font-bold">
                        لا توجد مستندات مطابقة.
                      </td>
                    </tr>
                  ) : (
                    pagedZatcaDocs.map((entry) => (
                      <tr key={`${entry.kind}_${entry.id}`} className="hover:bg-stoneBg/60">
                        <td className="py-2.5 px-3 text-center font-mono font-extrabold text-forest">
                          {entry.icv ?? '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-extrabold text-gray-900">#{entry.docNumber}</div>
                          <div className="text-[10px] text-gray-500">{entry.typeLabel}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[10px] text-gray-500" dir="ltr">
                          <div>{entry.uuid ? `${entry.uuid.slice(0, 10)}...` : '—'}</div>
                          <div className="text-gray-400">
                            {entry.hash ? `${entry.hash.slice(0, 12)}...` : 'بدون XML'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-gray-900">
                          {fmt(entry.total)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              entry.status === 'reported'
                                ? 'bg-emerald-100 text-emerald-700'
                                : entry.status === 'failed'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {entry.status === 'reported'
                              ? 'مُبلّغ (ZATCA)'
                              : entry.status === 'failed'
                                ? 'تعذر الإبلاغ'
                                : 'بانتظار الإبلاغ'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="tbl-actions">
                            <button
                              type="button"
                              disabled={!entry.xml}
                              onClick={() => setPreviewXmlDoc(entry)}
                              className="btn btn-secondary btn-sm"
                              title="معاينة UBL 2.1 XML"
                            >
                              👁️
                            </button>
                            <button
                              type="button"
                              disabled={!entry.xml}
                              onClick={() => entry.xml && downloadXmlFile(entry.docNumber, entry.xml)}
                              className="btn btn-secondary btn-sm"
                              title="تحميل ملف XML"
                            >
                              ⬇️
                            </button>
                            <button
                              type="button"
                              disabled={zBusy || !entry.xml}
                              onClick={() => handleReportOne(entry)}
                              className="btn btn-primary btn-sm"
                              title="إبلاغ إلى ZATCA / Sandbox"
                            >
                              🚀
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <PaginationBar
              page={zatcaPage}
              totalItems={filteredZatcaDocs.length}
              pageSize={TABLE_PAGINATION_SIZE}
              onPageChange={setZatcaPage}
            />
          </div>
        </div>
      )}

      {/* ==================== TAB 3: DIRECT ESC/POS PRINTING ==================== */}
      {tab === 'escpos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-6 bg-white rounded-2xl p-5 border border-gray-200 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 className="font-extrabold text-base text-gray-900">
                  🖨️ إعدادات الطباعة الحرارية المباشرة (ESC/POS)
                </h2>
                <p className="text-xs text-gray-500">
                  طباعة فورية بدون نافذة المتصفح عبر WebUSB أو WebSerial أو وكيل TCP 9100
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold ${
                  printerLabel ? 'bg-emerald-100 text-emerald-700' : 'bg-stoneBg text-gray-600'
                }`}
              >
                {printerLabel || 'غير متصل'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">قناة الطباعة المباشرة</label>
                <select
                  value={escCfg.driver}
                  onChange={(e) => updateEscCfg({ driver: e.target.value as EscPosDriver })}
                  className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold"
                >
                  <option value="webusb">🔌 WebUSB مباشر (طابعات USB)</option>
                  <option value="webserial">📡 WebSerial مباشر (COM / بلوتوث)</option>
                  <option value="proxy">🌐 وكيل شبكة محلي (TCP Port 9100)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">عرض ورق الطابعة</label>
                <select
                  value={String(escCfg.paperWidth)}
                  onChange={(e) =>
                    updateEscCfg({ paperWidth: Number(e.target.value) === 58 ? 58 : 80 })
                  }
                  className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-extrabold"
                >
                  <option value="80">80 ملم (48 حرفاً - قياسي)</option>
                  <option value="58">58 ملم (32 حرفاً - مدمج)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  سرعة المنفذ (WebSerial BaudRate)
                </label>
                <select
                  value={String(escCfg.baudRate)}
                  onChange={(e) => updateEscCfg({ baudRate: Number(e.target.value) || 9600 })}
                  className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono font-bold"
                >
                  <option value="9600">9600</option>
                  <option value="19200">19200</option>
                  <option value="38400">38400</option>
                  <option value="115200">115200</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  رابط وكيل الشبكة المحلي (Proxy URL)
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={escCfg.proxyUrl}
                  onChange={(e) => updateEscCfg({ proxyUrl: e.target.value })}
                  placeholder="http://127.0.0.1:9100/print"
                  className="w-full h-10 px-3 bg-stoneBg border border-gray-200 rounded-xl text-xs font-mono"
                />
              </div>
            </div>

            <div className="bg-stoneBg rounded-2xl p-3.5 border border-gray-200 space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={escCfg.autoCut}
                  onChange={(e) => updateEscCfg({ autoCut: e.target.checked })}
                  className="w-4 h-4 accent-forest rounded"
                />
                <span className="font-bold text-gray-700">قص الورق تلقائياً بعد كل فاتورة (GS V 66 0)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={escCfg.drawerKick}
                  onChange={(e) => updateEscCfg({ drawerKick: e.target.checked })}
                  className="w-4 h-4 accent-forest rounded"
                />
                <span className="font-bold text-gray-700">فتح درج الكاشير تلقائياً عند الدفع النقدي (ESC p)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={escCfg.autoPrint}
                  onChange={(e) => updateEscCfg({ autoPrint: e.target.checked })}
                  className="w-4 h-4 accent-forest rounded"
                />
                <span className="font-bold text-gray-700">إرسال أمر الطباعة ESC/POS تلقائياً عند الطلب من الإيصال</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button type="button" onClick={handleConnectPrinter} className="btn btn-primary btn-md">
                🔌 ربط الطابعة
              </button>
              <button type="button" onClick={handlePrintTestSlip} className="btn btn-accent btn-md">
                🧾 صفحة اختبار
              </button>
              <button type="button" onClick={handleKickDrawer} className="btn btn-secondary btn-md">
                💵 فتح الدرج
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white rounded-2xl p-5 border border-gray-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-extrabold text-sm text-gray-900">
                  🔬 معاينة بايتات أوامر ESC/POS الخام (Hex Inspector)
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRefreshHexPreview}
                    className="btn btn-secondary btn-sm"
                  >
                    تحديث المعاينة
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadBin}
                    className="btn btn-primary btn-sm"
                  >
                    ⬇️ تحميل .BIN
                  </button>
                </div>
              </div>
              <pre
                dir="ltr"
                className="bg-gray-900 text-amber-300 p-3 rounded-xl text-[10px] font-mono max-h-40 overflow-auto leading-relaxed"
              >
                {hexPreview}
              </pre>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-gray-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-sm text-gray-900">
                  💻 سكربت جسر الطباعة المحلي TCP 9100 (Node.js)
                </h3>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(ESCPOS_NODE_BRIDGE_SCRIPT);
                      showToast('✅ تم نسخ سكربت TCP 9100 إلى الحافظة', 'forest');
                    } catch {
                      showToast('⚠️ تعذر النسخ التلقائي؛ حدد الكود وانسخه يدوياً.', 'amber');
                    }
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  📋 نسخ السكربت
                </button>
              </div>
              <p className="text-[11px] text-gray-500">
                للطابعات الشبكية (LAN/Wi-Fi)، شغّل هذا السكربت الخفيف على جهاز الكاشير للطباعة المباشرة على المنفذ 9100:
              </p>
              <pre
                dir="ltr"
                className="bg-gray-900 text-sky-300 p-3 rounded-xl text-[10px] font-mono overflow-x-auto leading-relaxed select-all"
              >
                {ESCPOS_NODE_BRIDGE_SCRIPT}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* XML Preview Modal */}
      <Modal
        open={Boolean(previewXmlDoc)}
        onClose={() => setPreviewXmlDoc(null)}
        title={`📄 UBL 2.1 XML — ${previewXmlDoc?.docNumber || ''}`}
        maxWidthClass="max-w-3xl"
      >
        {previewXmlDoc && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-stoneBg p-3 rounded-xl border border-gray-200">
              <span>
                <strong>ICV:</strong> {previewXmlDoc.icv ?? '—'}
              </span>
              <span className="font-mono text-[10px]" dir="ltr">
                <strong>Hash:</strong> {previewXmlDoc.hash || '—'}
              </span>
            </div>
            <pre
              dir="ltr"
              className="bg-gray-900 text-emerald-300 p-3 rounded-xl text-[10px] font-mono max-h-[55vh] overflow-auto leading-relaxed"
            >
              {previewXmlDoc.xml}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  if (!previewXmlDoc.xml) return;
                  await navigator.clipboard.writeText(previewXmlDoc.xml);
                  showToast('✅ تم نسخ كود XML', 'forest');
                }}
                className="btn btn-secondary btn-md"
              >
                📋 نسخ XML
              </button>
              <button
                type="button"
                onClick={() =>
                  previewXmlDoc.xml && downloadXmlFile(previewXmlDoc.docNumber, previewXmlDoc.xml)
                }
                className="btn btn-primary btn-md"
              >
                ⬇️ تحميل ملف .XML
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default CloudZatcaPage;
