import type { Order, Tenant } from '../contracts/types';
import { formatAmountNumber, generateZatcaTlvBase64 } from './mathEngine';

export type EscPosDriver = 'webusb' | 'webserial' | 'proxy';

export interface EscPosConfig {
  driver: EscPosDriver;
  paperWidth: 80 | 58;
  baudRate: number;
  proxyUrl: string;
  autoCut: boolean;
  drawerKick: boolean;
  autoPrint: boolean;
}

const ESCPOS_STORAGE_KEY = 'nuzum_escpos_config_v1';

const DEFAULT_ESCPOS_CONFIG: EscPosConfig = {
  driver: 'webusb',
  paperWidth: 80,
  baudRate: 9600,
  proxyUrl: 'http://127.0.0.1:9100/print',
  autoCut: true,
  drawerKick: true,
  autoPrint: false,
};

interface UsbDeviceLike {
  opened: boolean;
  productName?: string;
  configuration: {
    interfaces: Array<{
      interfaceNumber: number;
      alternate: {
        endpoints: Array<{ direction: string; endpointNumber: number }>;
      };
    }>;
  } | null;
  open(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<unknown>;
}

interface SerialPortLike {
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
}

interface NavigatorWithPrinterApis {
  usb?: {
    requestDevice(options: { filters: unknown[] }): Promise<UsbDeviceLike>;
  };
  serial?: {
    requestPort(): Promise<SerialPortLike>;
  };
}

const runtimeState: {
  usbDevice: UsbDeviceLike | null;
  usbEndpointOut: number;
  serialPort: SerialPortLike | null;
  connectedLabel: string;
} = {
  usbDevice: null,
  usbEndpointOut: 1,
  serialPort: null,
  connectedLabel: '',
};

export const ESCPOS_NODE_BRIDGE_SCRIPT = `const http = require('http'), net = require('net');
const PRINTER_IP = '192.168.1.100', PRINTER_PORT = 9100;
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.end();
  let body = ''; req.on('data', c => body += c);
  req.on('end', () => {
    const buf = Buffer.from(JSON.parse(body).rawBase64, 'base64');
    const sock = net.connect(PRINTER_PORT, PRINTER_IP, () => { sock.write(buf); sock.end(); });
    sock.on('error', e => { res.statusCode = 500; res.end(e.message); });
    sock.on('close', () => res.end('{"ok":true}'));
  });
}).listen(9100, '127.0.0.1', () => console.log('ESC/POS Bridge ready on :9100'));`;

export function getEscPosConfig(): EscPosConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_ESCPOS_CONFIG };
    const raw = localStorage.getItem(ESCPOS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ESCPOS_CONFIG };
    const parsed = JSON.parse(raw) as Partial<EscPosConfig>;
    return {
      driver:
        parsed.driver === 'webserial' || parsed.driver === 'proxy' ? parsed.driver : 'webusb',
      paperWidth: parsed.paperWidth === 58 ? 58 : 80,
      baudRate: Number(parsed.baudRate) || 9600,
      proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl ? parsed.proxyUrl : DEFAULT_ESCPOS_CONFIG.proxyUrl,
      autoCut: parsed.autoCut ?? true,
      drawerKick: parsed.drawerKick ?? true,
      autoPrint: parsed.autoPrint ?? false,
    };
  } catch {
    return { ...DEFAULT_ESCPOS_CONFIG };
  }
}

export function saveEscPosConfig(cfg: EscPosConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ESCPOS_STORAGE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function getEscPosConnectedLabel(): string {
  return runtimeState.connectedLabel;
}

const utf8Encoder = new TextEncoder();

function encodeLine(text: string): number[] {
  return Array.from(utf8Encoder.encode(`${text}\n`));
}

function padPair(left: string, right: string, width: number): string {
  const gap = Math.max(1, width - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}`;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function bytesToHexPreview(bytes: Uint8Array, maxBytes = 768): string {
  const slice = bytes.subarray(0, maxBytes);
  const parts: string[] = [];
  for (let i = 0; i < slice.length; i++) {
    parts.push(slice[i].toString(16).padStart(2, '0').toUpperCase());
  }
  const truncated = bytes.length > maxBytes ? `\n... (+${bytes.length - maxBytes} bytes)` : '';
  return `${parts.join(' ')}${truncated}`;
}

/**
 * Standard Epson GS ( k QR Code command builder (Model 2, ECC M).
 */
export function buildEscPosQrCommand(dataStr: string): Uint8Array {
  const dataBytes = Array.from(utf8Encoder.encode(dataStr));
  const storeLen = dataBytes.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;

  return new Uint8Array([
    0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00, // Select Model 2
    0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06, // Module size 6
    0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31, // Error correction M (49)
    0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, // Store QR data
    ...dataBytes,
    0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30, // Print QR
  ]);
}

export function buildEscPosDrawerKickBytes(): Uint8Array {
  // ESC p 0 25 250
  return new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
}

export function buildEscPosReceiptBytes(
  order: Order,
  tenant: Tenant,
  cfg: EscPosConfig = getEscPosConfig()
): Uint8Array {
  const width = cfg.paperWidth === 58 ? 32 : 48;
  const divider = '-'.repeat(width);
  const bytes: number[] = [];

  // Initialize printer (ESC @) + Center align (ESC a 1)
  bytes.push(0x1b, 0x40, 0x1b, 0x61, 0x01);
  // Bold on + Double size
  bytes.push(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x11);
  bytes.push(...encodeLine(tenant.name_en || tenant.name_ar));
  // Reset size + Bold off
  bytes.push(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  if (tenant.name_en && tenant.name_ar && tenant.name_ar !== tenant.name_en) {
    bytes.push(...encodeLine(tenant.name_ar));
  }
  if (tenant.vat_number) {
    bytes.push(...encodeLine(`VAT: ${tenant.vat_number}`));
  }
  if (tenant.phone) {
    bytes.push(...encodeLine(`Tel: ${tenant.phone}`));
  }
  bytes.push(...encodeLine(divider));

  // Left align (ESC a 0) for details
  bytes.push(0x1b, 0x61, 0x00);
  bytes.push(...encodeLine(padPair('Invoice:', order.invoice_number, width)));
  if (order.pager_number) {
    bytes.push(...encodeLine(padPair('Pager:', order.pager_number, width)));
  }
  bytes.push(
    ...encodeLine(
      padPair(
        'Type:',
        order.order_type === 'dine_in' ? `Table ${order.table_number || '1'}` : 'Takeaway',
        width
      )
    )
  );
  bytes.push(...encodeLine(padPair('Date:', order.created_at.slice(0, 19).replace('T', ' '), width)));
  bytes.push(...encodeLine(divider));

  for (const item of order.items || []) {
    const label = `${item.qty}x ${item.name_en || item.name_ar}`;
    const lineAmt = formatAmountNumber(item.unit_price * item.qty, tenant.currency_code);
    bytes.push(...encodeLine(padPair(label.slice(0, Math.max(12, width - 10)), lineAmt, width)));
    for (const mod of item.modifiers || []) {
      bytes.push(...encodeLine(`  + ${mod.name_en || mod.name_ar}`));
    }
    for (const rem of item.removals || []) {
      bytes.push(...encodeLine(`  - No ${rem.name_en || rem.name_ar}`));
    }
    if (item.item_note) {
      bytes.push(...encodeLine(`  * ${item.item_note}`));
    }
  }

  bytes.push(...encodeLine(divider));
  bytes.push(
    ...encodeLine(
      padPair('Subtotal:', formatAmountNumber(order.subtotal, tenant.currency_code), width)
    )
  );
  if (order.discount_amount > 0) {
    bytes.push(
      ...encodeLine(
        padPair('Discount:', `-${formatAmountNumber(order.discount_amount, tenant.currency_code)}`, width)
      )
    );
  }
  bytes.push(
    ...encodeLine(
      padPair(
        `VAT (${tenant.vat_rate}%):`,
        formatAmountNumber(order.vat_amount, tenant.currency_code),
        width
      )
    )
  );
  bytes.push(0x1b, 0x45, 0x01); // Bold total
  bytes.push(
    ...encodeLine(
      padPair(
        `TOTAL (${tenant.currency_code}):`,
        formatAmountNumber(order.total, tenant.currency_code),
        width
      )
    )
  );
  bytes.push(0x1b, 0x45, 0x00);

  if (order.payment_method === 'cash' && order.cash_received > 0) {
    bytes.push(
      ...encodeLine(
        padPair('Cash Paid:', formatAmountNumber(order.cash_received, tenant.currency_code), width)
      )
    );
    bytes.push(
      ...encodeLine(
        padPair('Change:', formatAmountNumber(order.cash_change, tenant.currency_code), width)
      )
    );
  }

  bytes.push(...encodeLine(divider));

  // Center align + ZATCA TLV QR
  bytes.push(0x1b, 0x61, 0x01);
  const tlvBase64 = generateZatcaTlvBase64(
    tenant.name_ar || tenant.name_en || 'Nuzum POS',
    tenant.vat_number || '300000000000003',
    order.created_at,
    order.total,
    order.vat_amount
  );
  bytes.push(...Array.from(buildEscPosQrCommand(tlvBase64)));
  bytes.push(...encodeLine('ZATCA Simplified Tax Invoice'));
  if (tenant.footer_note) {
    bytes.push(...encodeLine(tenant.footer_note));
  }
  bytes.push(...encodeLine('\n\n'));

  if (cfg.autoCut) {
    // GS V 66 0 (partial cut)
    bytes.push(0x1d, 0x56, 0x42, 0x00);
  }
  if (cfg.drawerKick && order.payment_method === 'cash') {
    bytes.push(...Array.from(buildEscPosDrawerKickBytes()));
  }

  return new Uint8Array(bytes);
}

export function buildEscPosTestSlipBytes(
  tenant: Tenant,
  cfg: EscPosConfig = getEscPosConfig()
): Uint8Array {
  const nowIso = new Date().toISOString();
  const sampleOrder: Order = {
    id: 'test-slip',
    client_event_id: 'test-slip',
    tenant_id: tenant.id,
    branch_id: 'main',
    shift_id: 'test-shift',
    invoice_number: 'TEST-1001',
    pager_number: '#01',
    source: 'POS',
    order_type: 'takeaway',
    table_number: '',
    customer_name: 'اختبار الطابعة',
    customer_phone: '',
    notes: 'ESC/POS Hardware Check',
    items: [
      {
        cart_key: 'test',
        product_id: 'test',
        name_ar: 'لاتيه اختبار',
        name_en: 'Test Espresso Latte',
        emoji: '☕',
        unit_price: 15,
        unit_cost: 5,
        qty: 1,
        modifiers: [],
        removals: [],
        item_note: '',
      },
    ],
    subtotal: 13.04,
    discount_amount: 0,
    coupon_code: null,
    loyalty_points_redeemed: 0,
    vat_amount: 1.96,
    total: 15,
    total_cost: 5,
    payment_method: 'card',
    cash_paid: 0,
    card_paid: 15,
    cash_received: 0,
    cash_change: 0,
    cashier_staff_id: 'system',
    cashier_name: 'System',
    zatca_icv: 1,
    zatca_uuid: '00000000-0000-4000-8000-000000000001',
    zatca_hash: null,
    zatca_pih: null,
    zatca_status: 'reported',
    zatca_xml: null,
    created_at: nowIso,
  };
  return buildEscPosReceiptBytes(sampleOrder, tenant, cfg);
}

export async function connectEscPosPrinter(
  cfg: EscPosConfig = getEscPosConfig()
): Promise<{ ok: boolean; label?: string; error?: string }> {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as NavigatorWithPrinterApis;

  if (cfg.driver === 'proxy') {
    const label = `TCP Proxy ${cfg.proxyUrl}`;
    runtimeState.connectedLabel = label;
    return { ok: true, label };
  }

  if (cfg.driver === 'webusb') {
    if (!nav.usb) {
      return {
        ok: false,
        error: 'المتصفح لا يدعم WebUSB (استخدم Chrome أو Edge عبر HTTPS/localhost).',
      };
    }
    try {
      const device = await nav.usb.requestDevice({ filters: [] });
      await device.open();
      if (device.configuration === null) {
        await device.selectConfiguration(1);
      }
      const iface = device.configuration?.interfaces[0];
      if (iface) {
        await device.claimInterface(iface.interfaceNumber);
        const epOut = iface.alternate.endpoints.find((ep) => ep.direction === 'out');
        runtimeState.usbEndpointOut = epOut ? epOut.endpointNumber : 1;
      }
      runtimeState.usbDevice = device;
      const label = device.productName || 'USB Thermal Printer';
      runtimeState.connectedLabel = label;
      return { ok: true, label };
    } catch {
      return { ok: false, error: 'تم إلغاء ربط WebUSB أو تعذر الوصول للطابعة.' };
    }
  }

  if (!nav.serial) {
    return {
      ok: false,
      error: 'المتصفح لا يدعم WebSerial (استخدم Chrome أو Edge عبر HTTPS/localhost).',
    };
  }
  try {
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: cfg.baudRate || 9600 });
    runtimeState.serialPort = port;
    const label = `Serial (${cfg.baudRate || 9600})`;
    runtimeState.connectedLabel = label;
    return { ok: true, label };
  } catch {
    return { ok: false, error: 'تم إلغاء اختيار المنفذ أو المنفذ مستخدم من تطبيق آخر.' };
  }
}

export async function sendRawEscPosBytes(
  bytes: Uint8Array,
  cfg: EscPosConfig = getEscPosConfig()
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (cfg.driver === 'webusb') {
      if (!runtimeState.usbDevice || !runtimeState.usbDevice.opened) {
        return { ok: false, error: 'اربط طابعة WebUSB أولاً من صفحة السحابة و ESC/POS.' };
      }
      const copy = new Uint8Array(bytes);
      await runtimeState.usbDevice.transferOut(runtimeState.usbEndpointOut || 1, copy.buffer);
      return { ok: true };
    }

    if (cfg.driver === 'webserial') {
      if (!runtimeState.serialPort || !runtimeState.serialPort.writable) {
        return { ok: false, error: 'اربط المنفذ التسلسلي أولاً من إعدادات ESC/POS.' };
      }
      const writer = runtimeState.serialPort.writable.getWriter();
      try {
        await writer.write(bytes);
      } finally {
        writer.releaseLock();
      }
      return { ok: true };
    }

    const res = await fetch(cfg.proxyUrl || 'http://127.0.0.1:9100/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawBase64: uint8ToBase64(bytes) }),
    });
    if (!res.ok) {
      return { ok: false, error: `رفض وكيل الشبكة TCP 9100 الطلب (${res.status})` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر الإرسال للطابعة الحرارية',
    };
  }
}
