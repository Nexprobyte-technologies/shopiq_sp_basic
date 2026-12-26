import { formatINR } from '../shared/catalog.ts';
import type { Product } from '../types/shopiq.ts';
import { encodeCode128, isCode128Valid } from './code128.ts';
import { getLabelBarcodeGeometry, P58D_PRINTER, type LabelPrintConfig } from './labelPrint.ts';

export type PrinterConnectionType = 'usb' | 'serial' | 'bluetooth';
export type EscPosBluetoothProfile = 'label' | 'receipt';

export interface EscPosConnectionOptions {
  baudRate?: number;
  deviceName?: string;
  jobName?: 'label' | 'receipt';
  bluetoothProfile?: EscPosBluetoothProfile;
}

export interface PrinterConnection {
  type: PrinterConnectionType;
  label: string;
  info?: string;
  write: (
    data: Uint8Array,
    onProgress?: (sent: number, total: number) => void,
  ) => Promise<void>;
  close: () => Promise<void>;
  isConnected?: () => boolean;
  onDisconnect?: (handler: () => void) => void;
}

const ESC = 0x1b;
const GS = 0x1d;

function mmToDots(mm: number, dpi: number): number {
  return Math.round((mm / 25.4) * dpi);
}

interface EscPosLabelBitmap {
  widthDots: number;
  heightDots: number;
  data: Uint8Array;
}

function fitLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
  startFontPx: number,
  minFontPx: number,
  fontFamily: string,
): { lines: string[]; fontPx: number } {
  let fontPx = Math.max(minFontPx, Math.round(startFontPx));
  let lines: string[] = [text];
  for (; fontPx >= minFontPx; fontPx -= 1) {
    ctx.font = `700 ${fontPx}px ${fontFamily}`;
    const words = text.split(/\s+/).filter(Boolean);
    const built: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        built.push(current);
        current = word;
      }
    }
    if (current) built.push(current);
    // Hard-break any single word that is still wider than the label.
    const broken: string[] = [];
    for (const line of built) {
      if (ctx.measureText(line).width <= maxWidth) {
        broken.push(line);
        continue;
      }
      let chunk = '';
      for (const ch of line) {
        if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
          broken.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      if (chunk) broken.push(chunk);
    }
    lines = broken;
    if (lines.length <= maxLines) break;
  }
  if (lines.length > maxLines) {
    const trimmed = lines.slice(0, maxLines);
    let last = trimmed[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    trimmed[maxLines - 1] = `${last}…`;
    lines = trimmed;
  }
  return { lines, fontPx };
}

function fitSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startFontPx: number,
  minFontPx: number,
  fontFamily: string,
): { text: string; fontPx: number } {
  let fontPx = Math.max(minFontPx, Math.round(startFontPx));
  let out = text;
  for (; fontPx >= minFontPx; fontPx -= 1) {
    ctx.font = `700 ${fontPx}px ${fontFamily}`;
    if (ctx.measureText(out).width <= maxWidth) break;
  }
  if (ctx.measureText(out).width > maxWidth) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    out = `${out}…`;
  }
  return { text: out, fontPx };
}

interface LabelRenderOverrides {
  title?: string;
  subtitle?: string;
  barcode?: string;
  footerLeft?: string;
  footerRight?: string;
}

function renderLabelToBitmap(
  product: Product,
  config: LabelPrintConfig,
  overrides: LabelRenderOverrides = {},
): EscPosLabelBitmap | null {
  if (typeof document === 'undefined') return null;

  const dpi = config.dpi || P58D_PRINTER.dpi;
  const widthDots =
    Math.floor(mmToDots(config.printableWidthMm || P58D_PRINTER.printableWidthMm, dpi) / 8) * 8;
  const heightDots = Math.max(40, mmToDots(config.labelHeightMm, dpi));
  if (widthDots < 64 || heightDots < 40) return null;

  const canvas = document.createElement('canvas');
  canvas.width = widthDots;
  canvas.height = heightDots;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthDots, heightDots);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const topDots = mmToDots(config.topMarginMm, dpi);
  const bottomDots = mmToDots(config.bottomMarginMm, dpi);
  const usableDots = Math.max(40, heightDots - topDots - bottomDots);
  const usableMm = (usableDots / dpi) * 25.4;

  const size = (product.size ?? '').trim();
  const color = (product.color ?? '').trim();
  const metaParts: string[] = [];
  if (size) metaParts.push(`Size ${size}`);
  if (color) metaParts.push(`Color ${color}`);
  const metaText = overrides.subtitle !== undefined ? overrides.subtitle : metaParts.join(' • ');
  const titleText = overrides.title ?? product.name;
  const barcodeValue = overrides.barcode ?? String(product.barcode ?? '').trim();

  const nameBlockDots = Math.max(18, mmToDots(Math.min(6.4, Math.max(3.2, usableMm * 0.2)), dpi));
  const metaBlockDots = metaText
    ? Math.max(12, mmToDots(Math.min(3.4, Math.max(2.2, usableMm * 0.1)), dpi))
    : 0;
  const codeBlockDots = Math.max(14, mmToDots(Math.min(3.8, Math.max(2.6, usableMm * 0.13)), dpi));
  const footerBlockDots = Math.max(12, mmToDots(Math.min(3.4, Math.max(2.4, usableMm * 0.12)), dpi));
  const remainingDots = usableDots - nameBlockDots - metaBlockDots - codeBlockDots - footerBlockDots;
  const barHeightDots = Math.max(32, remainingDots - 2);
  const barHeightMm = (barHeightDots / dpi) * 25.4;

  let y = topDots;
  const paddingX = 2;
  const maxTextWidth = widthDots - paddingX * 2;

  // Product name (up to 2 lines, auto-shrunk to fit the name block)
  {
    const startFont = Math.min(34, Math.round(nameBlockDots * 0.62));
    const fitted = fitLines(ctx, titleText, maxTextWidth, 2, startFont, 9, 'Arial, Helvetica, sans-serif');
    ctx.font = `700 ${fitted.fontPx}px Arial, Helvetica, sans-serif`;
    const lineHeight = fitted.fontPx * 1.06;
    const totalHeight = lineHeight * fitted.lines.length;
    let lineY = y + (nameBlockDots - totalHeight) / 2 + lineHeight / 2;
    for (const line of fitted.lines) {
      ctx.fillText(line, widthDots / 2, lineY);
      lineY += lineHeight;
    }
    y += nameBlockDots;
  }

  // Optional size / color line
  if (metaText && metaBlockDots > 0) {
    const fitted = fitSingleLine(
      ctx,
      metaText,
      maxTextWidth,
      Math.min(20, Math.round(metaBlockDots * 0.6)),
      8,
      'Arial, Helvetica, sans-serif',
    );
    ctx.font = `700 ${fitted.fontPx}px Arial, Helvetica, sans-serif`;
    ctx.fillText(fitted.text, widthDots / 2, y + metaBlockDots / 2);
    y += metaBlockDots;
  }

  // Code 128 barcode: whole-dot modules with 10-module quiet zones
  const barcode = barcodeValue;
  const bits = isCode128Valid(barcode) ? encodeCode128(barcode) : null;
  const geometry = getLabelBarcodeGeometry(barcode, config, barHeightMm);

  if (bits && geometry.valid) {
    const totalModules = bits.length + P58D_PRINTER.quietZoneModules * 2;
    const moduleDots = geometry.moduleDots;
    const startX = Math.floor((widthDots - totalModules * moduleDots) / 2) + P58D_PRINTER.quietZoneModules * moduleDots;
    const barHeight = Math.min(barHeightDots, geometry.barHeightDots || barHeightDots);
    let i = 0;
    while (i < bits.length) {
      if (bits[i] !== '1') {
        i += 1;
        continue;
      }
      let j = i;
      while (j < bits.length && bits[j] === '1') j += 1;
      ctx.fillRect(startX + i * moduleDots, y, (j - i) * moduleDots, barHeight);
      i = j;
    }
  } else {
    const fitted = fitSingleLine(ctx, `INVALID CODE 128: ${barcode || 'EMPTY'}`, maxTextWidth, 18, 8, 'monospace');
    ctx.font = `700 ${fitted.fontPx}px monospace`;
    ctx.fillText(fitted.text, widthDots / 2, y + barHeightDots / 2);
  }
  y += barHeightDots;

  // Human-readable barcode value
  {
    const fitted = fitSingleLine(
      ctx,
      barcode,
      maxTextWidth,
      Math.min(26, Math.round(codeBlockDots * 0.68)),
      9,
      '"Courier New", Courier, monospace',
    );
    ctx.font = `700 ${fitted.fontPx}px "Courier New", Courier, monospace`;
    ctx.fillText(fitted.text, widthDots / 2, y + codeBlockDots / 2);
    y += codeBlockDots;
  }

  // Footer: SKU (left) + Price (right)
  {
    const fontPx = Math.min(20, Math.max(8, Math.round(footerBlockDots * 0.62)));
    const family = 'Arial, Helvetica, sans-serif';
    ctx.font = `700 ${fontPx}px ${family}`;
    const priceText = overrides.footerRight ?? formatINR(product.price);
    const priceWidth = ctx.measureText(priceText).width;
    const skuFitted = fitSingleLine(
      ctx,
      overrides.footerLeft ?? `SKU ${product.sku}`,
      Math.max(20, maxTextWidth - priceWidth - 8),
      fontPx,
      8,
      '"Courier New", Courier, monospace',
    );
    ctx.font = `700 ${skuFitted.fontPx}px "Courier New", Courier, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(skuFitted.text, paddingX, y + footerBlockDots / 2);
    ctx.textAlign = 'right';
    ctx.font = `700 ${fontPx}px ${family}`;
    ctx.fillText(priceText, widthDots - paddingX, y + footerBlockDots / 2);
    ctx.textAlign = 'left';
  }

  // Convert to 1-bit raster (MSB first, 1 = black dot)
  const image = ctx.getImageData(0, 0, widthDots, heightDots).data;
  const bytesPerRow = widthDots / 8;
  const data = new Uint8Array(bytesPerRow * heightDots);
  for (let py = 0; py < heightDots; py += 1) {
    for (let px = 0; px < widthDots; px += 1) {
      const idx = (py * widthDots + px) * 4;
      const alpha = image[idx + 3];
      const luminance =
        0.299 * image[idx] + 0.587 * image[idx + 1] + 0.114 * image[idx + 2];
      if (alpha > 128 && luminance < 150) {
        data[py * bytesPerRow + (px >> 3)] |= 0x80 >> (px & 7);
      }
    }
  }

  return { widthDots, heightDots, data };
}

function buildRasterStream(
  bitmaps: EscPosLabelBitmap[],
  /** Extra dots to feed after each label (ESC J n). */
  feedDots = 24,
): Uint8Array {
  const chunks: number[] = [];
  const push = (...bytes: number[]) => chunks.push(...bytes);

  // ESC @ — initialize printer (standard ESC/POS).
  push(ESC, 0x40);

  for (const bitmap of bitmaps) {
    // GS v 0 m xL xH yL yH
    // xL/xH = BYTES per row (width in dots / 8), yL/yH = rows.
    // Sending dots instead of bytes here makes the printer wait for or print
    // garbage, which is the main reason a raster label fails to print.
    const bytesPerRow = bitmap.widthDots / 8;
    const xL = bytesPerRow & 0xff;
    const xH = (bytesPerRow >> 8) & 0xff;
    const yL = bitmap.heightDots & 0xff;
    const yH = (bitmap.heightDots >> 8) & 0xff;
    push(GS, 0x76, 0x30, 0x00, xL, xH, yL, yH);
    for (let i = 0; i < bitmap.data.length; i += 1) chunks.push(bitmap.data[i]);
    // ESC J n — print and feed n dots (standard ESC/POS, advances to next label).
    const feed = Math.min(255, Math.max(0, Math.round(feedDots)));
    push(ESC, 0x4a, feed);
  }

  return new Uint8Array(chunks);
}

function labelFeedDots(config: LabelPrintConfig): number {
  const dpi = config.dpi || P58D_PRINTER.dpi;
  const gapMm = Number.isFinite(config.gapMm) ? config.gapMm : P58D_PRINTER.defaultGapMm;
  return Math.min(255, Math.max(0, mmToDots(gapMm, dpi)));
}

/**
 * Builds a minimal, standards-only ESC/POS raster stream for the P58D:
 * ESC @ → GS v 0 raster bitmap → ESC J feed.
 * No vendor-specific density/alignment commands are sent, because unsupported
 * commands cause some P58D firmware revisions to ignore or corrupt the stream.
 */
export function buildEscPosLabels(
  copies: Product[],
  config: LabelPrintConfig,
): Uint8Array {
  const bitmaps: EscPosLabelBitmap[] = [];
  for (const product of copies) {
    const bitmap = renderLabelToBitmap(product, config);
    if (bitmap) bitmaps.push(bitmap);
  }
  return buildRasterStream(bitmaps, labelFeedDots(config));
}

/**
 * Reliable test label: ShopiQ / TEST PRINT / Code 128 TEST12345 /
 * human-readable TEST12345 / Price ₹100.
 */
export function buildEscPosTestLabel(config: LabelPrintConfig): Uint8Array {
  const testProduct: Product = {
    id: 0,
    sku: 'TEST12345',
    domainKey: 'test',
    name: 'ShopiQ',
    category: 'Test',
    price: 100,
    gst: 0,
    stock: 0,
    barcode: 'TEST12345',
    sold: 0,
  };
  const bitmap = renderLabelToBitmap(testProduct, config, {
    title: 'ShopiQ',
    subtitle: 'TEST PRINT',
    barcode: 'TEST12345',
    footerLeft: 'TEST12345',
    footerRight: 'Price ₹100',
  });
  return buildRasterStream(bitmap ? [bitmap] : [], labelFeedDots(config));
}

export function isPrinterTransportSupported(type: PrinterConnectionType): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as any;
  if (type === 'usb') return Boolean(nav.usb?.requestDevice);
  if (type === 'serial') return Boolean(nav.serial?.requestPort);
  if (type === 'bluetooth') return Boolean(nav.bluetooth?.requestDevice);
  return false;
}

async function connectUsb(deviceName = 'P58D'): Promise<PrinterConnection> {
  const usb = (navigator as any).usb;
  if (!usb?.requestDevice) {
    throw new Error('WebUSB is not supported in this browser. Use Chrome/Edge or browser print fallback.');
  }
  const device = await usb.requestDevice({
    filters: [{ classCode: 7 }, { classCode: 0xff }],
  });
  await device.open();
  if (!device.configuration) await device.selectConfiguration(1);

  let claimedInterface: number | null = null;
  let outEndpoint: number | null = null;
  const configs = device.configurations ?? [];
  outer: for (const cfg of configs) {
    for (const iface of cfg.interfaces ?? []) {
      for (const alt of iface.alternates ?? []) {
        for (const ep of alt.endpoints ?? []) {
          if (ep.direction === 'out' && ep.type === 'bulk') {
            await device.claimInterface(iface.interfaceNumber);
            if (alt.alternateSetting) {
              try {
                await device.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting);
              } catch {
                // Some devices only expose a single alternate setting.
              }
            }
            claimedInterface = iface.interfaceNumber;
            outEndpoint = ep.endpointNumber;
            break outer;
          }
        }
      }
    }
  }

  if (claimedInterface === null || outEndpoint === null) {
    try {
      await device.close();
    } catch {}
    throw new Error(`Selected USB device has no bulk OUT endpoint. Choose the ${deviceName} printer interface.`);
  }

  const name =
    [device.manufacturerName, device.productName].filter(Boolean).join(' ').trim() ||
    `USB Printer (${String(device.vendorId).padStart(4, '0')}:${String(device.productId).padStart(4, '0')})`;

  return {
    type: 'usb',
    label: name,
    info: `USB bulk OUT endpoint 0x${outEndpoint.toString(16)}`,
    write: async (data: Uint8Array, onProgress) => {
      const chunkSize = 4096;
      let sent = 0;
      for (let offset = 0; offset < data.length; offset += chunkSize) {
        const slice = data.slice(offset, offset + chunkSize);
        await device.transferOut(outEndpoint!, slice);
        sent += slice.length;
        onProgress?.(sent, data.length);
      }
    },
    isConnected: () => Boolean(device.opened),
    close: async () => {
      try {
        if (claimedInterface !== null) await device.releaseInterface(claimedInterface);
      } catch {}
      try {
        await device.close();
      } catch {}
    },
  };
}

async function connectSerial(baudRate = 9600): Promise<PrinterConnection> {
  const serial = (navigator as any).serial;
  if (!serial?.requestPort) {
    throw new Error('Web Serial is not supported in this browser. Use Chrome/Edge or browser print fallback.');
  }
  const port = await serial.requestPort();
  await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
  const writer = port.writable?.getWriter();
  if (!writer) {
    try {
      await port.close();
    } catch {}
    throw new Error('Could not open serial writer on the selected port.');
  }
  const info = port.getInfo?.() ?? {};
  return {
    type: 'serial',
    label: `Serial Printer (${baudRate} baud${
      info.usbVendorId ? `, ${String(info.usbVendorId).padStart(4, '0')}:${String(info.usbProductId ?? 0).padStart(4, '0')}` : ''
    })`,
    write: async (data: Uint8Array, onProgress) => {
      await writer.write(data);
      onProgress?.(data.length, data.length);
    },
    close: async () => {
      try {
        writer.releaseLock();
      } catch {}
      try {
        await port.close();
      } catch {}
    },
  };
}

const BLE_SERVICES: Array<number | string> = [
  0x18f0, 0x18f1, 0xff00, 0xffe0, 0xfff0, 0xffe5, 0xfee7,
  0xae30, 0xaf30, 0xfff1, 0xfff2, 0xffe1,
  // Common 128-bit UART/printer GATT services.
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];
const BLE_WRITE_CHARS: Array<number | string> = [
  0x2af1, 0x2af2, 0x2af0, 0xff02, 0xff01, 0xffe1, 0xfff2, 0xfff1, 0xae01, 0xae00,
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
];
// AE30/AF30 and AE00/AE01 are used by Cat/FunPrint-style label protocols.
// Keep them for the existing P58D label path, but deprioritize them for raw
// ESC/POS receipt printers that use a standard printer GATT service.
const BLE_SERVICES_RECEIPT: Array<number | string> = [
  0x18f0, 0x18f1, 0xff00, 0xffe0, 0xfff0, 0xffe5, 0xfee7,
  0xfff1, 0xfff2, 0xffe1,
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];
const BLE_WRITE_CHARS_RECEIPT: Array<number | string> = [
  0x2af1, 0x2af2, 0x2af0, 0xff02, 0xff01, 0xffe1, 0xfff2, 0xfff1,
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
];

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(resolve, ms);
      return;
    }
    setTimeout(resolve, ms);
  });
}

function shortUuid(uuid: unknown): string {
  if (typeof uuid === 'number') {
    return `0x${uuid.toString(16).padStart(4, '0')}`;
  }
  const value = String(uuid ?? '').toLowerCase();
  const match = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(value);
  return match ? `0x${match[1]}` : value;
}

function scoreService(uuid: string, profile: EscPosBluetoothProfile): number {
  const short = shortUuid(uuid);
  if (['0x1800', '0x1801', '0x180a', '0x180f', '0x1812', '0x181c'].includes(short)) return -1000;
  if (profile === 'receipt' && ['0xae30', '0xaf30'].includes(short)) return -300;
  const known = profile === 'receipt' ? BLE_SERVICES_RECEIPT : BLE_SERVICES;
  const idx = known.findIndex((entry) => shortUuid(entry) === short);
  if (idx >= 0) return 200 - idx * 5;
  return short.startsWith('0x') ? -50 : 40;
}

function scoreCharacteristic(
  uuid: string,
  props: any,
  profile: EscPosBluetoothProfile,
): number {
  const short = shortUuid(uuid);
  let score = 0;
  if (profile === 'receipt' && ['0xae01', '0xae00'].includes(short)) score -= 200;
  const known = profile === 'receipt' ? BLE_WRITE_CHARS_RECEIPT : BLE_WRITE_CHARS;
  const idx = known.findIndex((entry) => shortUuid(entry) === short);
  if (idx >= 0) score += 100 - idx * 4;
  if (props.writeWithoutResponse) score += 10;
  if (props.write) score += 5;
  return score;
}

async function connectBluetooth(options: EscPosConnectionOptions): Promise<PrinterConnection> {
  const profile = options.bluetoothProfile ?? 'label';
  const deviceName = options.deviceName || (profile === 'receipt' ? 'receipt printer' : 'P58D');
  const jobName = options.jobName || (profile === 'receipt' ? 'receipt' : 'label');
  const pacing =
    profile === 'receipt'
      ? { chunkSize: 100, withoutResponseDelayMs: 10, withResponseDelayMs: 5 }
      : { chunkSize: 20, withoutResponseDelayMs: 20, withResponseDelayMs: 6 };
  const serviceList = profile === 'receipt' ? BLE_SERVICES_RECEIPT : BLE_SERVICES;

  const bluetooth = (navigator as any).bluetooth;
  if (!bluetooth?.requestDevice) {
    throw new Error('Web Bluetooth is not supported in this browser (requires Chrome/Edge over HTTPS or localhost). Use browser print fallback.');
  }
  const device = await bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: serviceList,
  });
  if (!device.gatt) throw new Error('Selected Bluetooth device does not expose a GATT server.');
  const server = await device.gatt.connect();

  // Inspect every primary service/characteristic instead of assuming the
  // first known service holds the write characteristic.
  const services: any[] = await server.getPrimaryServices();
  interface Candidate {
    service: any;
    characteristic: any;
    score: number;
    serviceUuid: string;
    characteristicUuid: string;
  }
  const candidates: Candidate[] = [];
  for (const service of services) {
    let chars: any[] = [];
    try {
      chars = await service.getCharacteristics();
    } catch {
      continue;
    }
    for (const characteristic of chars) {
      const props = characteristic.properties ?? {};
      if (!props.write && !props.writeWithoutResponse) continue;
      const score =
        scoreService(service.uuid, profile) +
        scoreCharacteristic(characteristic.uuid, props, profile);
      candidates.push({
        service,
        characteristic,
        score,
        serviceUuid: shortUuid(service.uuid),
        characteristicUuid: shortUuid(characteristic.uuid),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  if (candidates.length === 0) {
    try {
      device.gatt.disconnect();
    } catch {}
    const discovered = services
      .map((s) => shortUuid(s.uuid))
      .join(', ');
    throw new Error(
      `No writable GATT characteristic found on this printer (services: ${discovered || 'none'}).`,
    );
  }

  const chosen = candidates[0];
  const characteristic = chosen.characteristic;
  const props = characteristic.properties ?? {};
  let useWithoutResponse = Boolean(
    props.writeWithoutResponse && characteristic.writeValueWithoutResponse,
  );
  const writeMode = useWithoutResponse ? 'writeWithoutResponse (auto-fallback to write)' : 'write';

  let disconnected = false;
  let disconnectHandler: (() => void) | null = null;
  const handleDisconnect = () => {
    disconnected = true;
    try {
      disconnectHandler?.();
    } catch {}
  };
  device.addEventListener?.('gattserverdisconnected', handleDisconnect);

  return {
    type: 'bluetooth',
    label: device.name || 'Bluetooth Thermal Printer',
    info: `GATT ${chosen.serviceUuid} / ${chosen.characteristicUuid} • ${writeMode} • ${pacing.chunkSize}-byte chunks`,
    write: async (data: Uint8Array, onProgress) => {
      const total = data.length;
      const isAlive = () => !disconnected && Boolean(device.gatt?.connected);
      if (!isAlive()) {
        throw new Error(`Bluetooth printer is disconnected. Reconnect ${deviceName} and try again.`);
      }

      // Small paced payloads avoid ATT MTU issues and prevent overflowing the
      // printer's small BLE receive buffer (which silently drops raster data).
      const chunkSize = pacing.chunkSize;
      let sent = 0;
      while (sent < total) {
        if (!isAlive()) {
          throw new Error(
            `Bluetooth printer disconnected after ${sent}/${total} bytes were sent.`,
          );
        }
        const slice = data.slice(sent, Math.min(total, sent + chunkSize));
        let attempt = 0;
        for (;;) {
          try {
            if (useWithoutResponse && characteristic.writeValueWithoutResponse) {
              await characteristic.writeValueWithoutResponse(slice);
            } else {
              await characteristic.writeValue(slice);
            }
            break;
          } catch (err) {
            attempt += 1;
            const message = err instanceof Error ? err.message : String(err);
            // Some firmware rejects writeWithoutResponse; retry with acknowledged writes.
            if (useWithoutResponse && attempt === 1) {
              useWithoutResponse = false;
              continue;
            }
            if (attempt < 3 && /gatt|busy|in progress|not connected/i.test(message)) {
              await sleep(40);
              continue;
            }
            throw new Error(
              `Bluetooth write failed at byte ${sent}/${total}: ${message}`,
            );
          }
        }
        sent += slice.length;
        onProgress?.(sent, total);
        // Pacing: acknowledged writes need less delay, unacknowledged writes need more.
        await sleep(useWithoutResponse ? pacing.withoutResponseDelayMs : pacing.withResponseDelayMs);
      }
      await sleep(80);
      if (!isAlive()) {
        throw new Error(`Bluetooth printer disconnected before the ${jobName} finished sending.`);
      }
    },
    isConnected: () => !disconnected && Boolean(device.gatt?.connected),
    onDisconnect: (handler: () => void) => {
      disconnectHandler = handler;
      if (disconnected) handler();
    },
    close: async () => {
      disconnectHandler = null;
      disconnected = true;
      try {
        if (device.gatt?.connected) device.gatt.disconnect();
      } catch {}
    },
  };
}

export async function connectEscPosPrinter(
  type: PrinterConnectionType,
  options: EscPosConnectionOptions = {},
): Promise<PrinterConnection> {
  if (!isPrinterTransportSupported(type)) {
    if (type === 'usb') throw new Error('WebUSB is not supported in this browser.');
    if (type === 'serial') throw new Error('Web Serial is not supported in this browser.');
    throw new Error('Web Bluetooth is not supported in this browser.');
  }
  if (type === 'usb') return connectUsb(options.deviceName || 'P58D');
  if (type === 'serial') return connectSerial(options.baudRate ?? 9600);
  return connectBluetooth(options);
}

export async function connectP58D(
  type: PrinterConnectionType,
  options: { baudRate?: number } = {},
): Promise<PrinterConnection> {
  return connectEscPosPrinter(type, {
    ...options,
    deviceName: 'P58D',
    jobName: 'label',
    bluetoothProfile: 'label',
  });
}
