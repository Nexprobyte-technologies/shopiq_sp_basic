import type { InvoiceRecord, ManualBillRecord, StoreSettings } from '../types/shopiq.ts';
import { printHtmlDocument } from './browserPrint.ts';
import {
  connectEscPosPrinter,
  type PrinterConnection,
  type PrinterConnectionType,
} from './escpos.ts';

export const POSIFLOW_58 = {
  name: 'POSIFLOW 58printer',
  paperWidthMm: 58,
  printableWidthMm: 48,
  dpi: 203,
} as const;

const DPI = 203;
const DEFAULT_FOOTER = 'Thank you for shopping!\nVisit Again!';
const FONT_FAMILY = 'Arial, Helvetica, sans-serif';
const CSS_DPI = 96;
const RECEIPT_TEXT_SCALE_DEFAULT = 1;
const RASTER_STRIP_ROWS = 64;
const RECEIPT_FEED_DOTS = 64;

export interface ReceiptRenderConfig {
  paperWidthMm: number;
  textSize: number;
  density: number;
}

export interface ReceiptLineItem {
  sku: string;
  name: string;
  qty: number;
  price: number;
  amount: number;
}

export interface ReceiptDocument {
  header: string;
  businessName: string;
  address: string;
  phone: string;
  gstin: string;
  billNo: string;
  dateTime: string;
  cashier: string;
  customerName: string;
  customerPhone: string;
  showSku: boolean;
  items: ReceiptLineItem[];
  showDiscount: boolean;
  subtotal: number;
  discount: number;
  showTax: boolean;
  tax: number;
  total: number;
  showPayment: boolean;
  paymentMethod: string;
  amountReceived: number;
  balance: number;
  taxNote: string;
  footerLines: string[];
}

export interface ReceiptBitmap {
  widthDots: number;
  heightDots: number;
  bytesPerRow: number;
  data: Uint8Array;
}

type TextOp = {
  kind: 'text';
  text: string;
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
  font: string;
};

type LineOp = {
  kind: 'line';
  y: number;
  dashed: boolean;
  width: number;
};

type DrawOp = TextOp | LineOp;

function money(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe < 0 ? '-' : '';
  return `${sign}₹${Math.abs(safe).toFixed(2)}`;
}

function qtyText(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeFooter(raw: string | undefined): string[] {
  const lines = String(raw ?? DEFAULT_FOOTER)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4);
  return lines.length > 0 ? lines : DEFAULT_FOOTER.split('\n');
}

function formatReceiptDateTime(invoice: InvoiceRecord): string {
  if (invoice.createdAt) {
    const created = new Date(invoice.createdAt);
    if (!Number.isNaN(created.getTime())) {
      return created.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    }
  }
  return invoice.dateLabel || invoice.isoDate || '';
}

export function receiptRenderConfigFromSettings(settings: StoreSettings): ReceiptRenderConfig {
  const paperWidthMm = Number(settings.receiptPaperWidthMm) === 80 ? 80 : 58;
  const textSize = Math.min(
    3,
    Math.max(1, Math.floor(Number(settings.receiptTextSize) || 2)),
  );
  const density = Math.min(
    15,
    Math.max(0, Math.floor(Number(settings.printerDensity ?? 8))),
  );
  return { paperWidthMm, textSize, density };
}

export function buildInvoiceReceiptDocument(
  invoice: InvoiceRecord,
  settings: StoreSettings,
  fallbackCashier = '',
): ReceiptDocument {
  const discount = Math.max(0, Number(invoice.discount) || 0);
  const showDiscountToggle = settings.receiptShowDiscount !== false;
  const subtotal = Number(invoice.subtotal) || 0;
  const tax = Number(invoice.tax) || 0;
  const total = Number(invoice.total) || 0;
  const isCredit = invoice.paymentMethod === 'Credit';
  const amountReceived =
    typeof invoice.amountReceived === 'number' && Number.isFinite(invoice.amountReceived)
      ? invoice.amountReceived
      : isCredit
        ? 0
        : total;
  const balance =
    typeof invoice.balance === 'number' && Number.isFinite(invoice.balance)
      ? invoice.balance
      : amountReceived - total;
  const customerName =
    invoice.customerName && invoice.customerName !== 'Walk-in Customer'
      ? invoice.customerName.trim()
      : '';

  return {
    header: (settings.receiptHeader || 'SHOPIQ').trim().slice(0, 40) || 'SHOPIQ',
    businessName: (settings.shopName || '').trim(),
    address: (settings.shopAddress || '').trim(),
    phone: (settings.shopPhone || '').trim(),
    gstin: (settings.gstNumber || '').trim(),
    billNo: invoice.invoiceNo || '',
    dateTime: formatReceiptDateTime(invoice),
    cashier:
      (invoice.cashierName || '').trim() ||
      fallbackCashier.trim() ||
      (invoice.createdBy || '').trim() ||
      'Cashier',
    customerName,
    customerPhone: customerName ? (invoice.customerPhone || '').trim() : '',
    showSku: settings.receiptShowSku !== false,
    items: (invoice.itemsJson || []).map((item) => {
      const price = Number(item.price) || 0;
      const qty = Number(item.qty) || 0;
      const itemDiscount = Math.min(90, Math.max(0, Number(item.discount) || 0));
      return {
        sku: item.sku || '',
        name: item.name || 'Item',
        qty,
        price,
        amount: price * qty * (1 - itemDiscount / 100),
      };
    }),
    // When discount is hidden, subtotal is shown net of discount so that
    // Subtotal + Tax + Total remains consistent for the reader.
    showDiscount: showDiscountToggle && discount > 0,
    subtotal: showDiscountToggle ? subtotal + discount : subtotal,
    discount,
    showTax:
      settings.receiptShowTax !== false && (Boolean(invoice.isGst) || tax > 0),
    tax,
    total,
    showPayment: settings.receiptShowPayment !== false,
    paymentMethod: invoice.paymentMethod || 'Cash',
    amountReceived,
    balance,
    taxNote: settings.receiptShowTax !== false ? (settings.taxInfo || '').trim() : '',
    footerLines: normalizeFooter(settings.receiptFooter),
  };
}

export interface ManualBillReceiptInput {
  billNo: string;
  billDate: string;
  billTime: string;
  customerName: string;
  customerPhone: string;
  counterName: string;
  itemsJson: ManualBillRecord['itemsJson'];
  subtotal: number;
  discountAmount: number;
  cgst: number;
  sgst: number;
  total: number;
  amountTendered: number;
  balance: number;
  createdBy?: string;
}

function formatManualBillDateTime(bill: ManualBillReceiptInput): string {
  const date = String(bill.billDate || '').trim();
  const time = String(bill.billTime || '').trim();
  if (!date) return time;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const dateLabel = match ? `${match[3]}/${match[2]}/${match[1]}` : date;
  return time ? `${dateLabel} ${time}` : dateLabel;
}

export function buildManualBillReceiptDocument(
  bill: ManualBillReceiptInput,
  settings: StoreSettings,
  fallbackCashier = '',
): ReceiptDocument {
  const grossSubtotal = Number(bill.subtotal) || 0;
  const discount = Math.max(0, Number(bill.discountAmount) || 0);
  const showDiscountToggle = settings.receiptShowDiscount !== false;
  const showDiscount = showDiscountToggle && discount > 0;
  const tax = (Number(bill.cgst) || 0) + (Number(bill.sgst) || 0);
  const total = Number(bill.total) || 0;
  const rawCustomerName = (bill.customerName || '').trim();
  const customerName =
    rawCustomerName && rawCustomerName !== 'Walk-in Customer' ? rawCustomerName : '';
  const tenderedNumber = Number(bill.amountTendered);
  const amountReceived = Number.isFinite(tenderedNumber) ? tenderedNumber : total;
  const balanceNumber = Number(bill.balance);
  const balance = Number.isFinite(balanceNumber) ? balanceNumber : amountReceived - total;

  return {
    header: (settings.receiptHeader || 'SHOPIQ').trim().slice(0, 40) || 'SHOPIQ',
    businessName: (settings.shopName || '').trim(),
    address: (settings.shopAddress || '').trim(),
    phone: (settings.shopPhone || '').trim(),
    gstin: (settings.gstNumber || '').trim(),
    billNo: bill.billNo || '',
    dateTime: formatManualBillDateTime(bill),
    cashier:
      (bill.createdBy || '').trim() ||
      fallbackCashier.trim() ||
      (bill.counterName || '').trim() ||
      'Cashier',
    customerName,
    customerPhone: customerName ? (bill.customerPhone || '').trim() : '',
    showSku: false,
    items: (bill.itemsJson || []).map((item) => {
      const price = Number(item.rate) || 0;
      const qty = Number(item.qty) || 0;
      const amount = Number(item.amount);
      return {
        sku: '',
        name: item.name || 'Item',
        qty,
        price,
        amount: Number.isFinite(amount) ? amount : price * qty,
      };
    }),
    showDiscount,
    subtotal: showDiscountToggle ? grossSubtotal : grossSubtotal - discount,
    discount,
    showTax: settings.receiptShowTax !== false && tax > 0,
    tax,
    total,
    showPayment: settings.receiptShowPayment !== false,
    paymentMethod: 'Cash',
    amountReceived,
    balance,
    taxNote: settings.receiptShowTax !== false ? (settings.taxInfo || '').trim() : '',
    footerLines: normalizeFooter(settings.receiptFooter),
  };
}

export function buildTestReceiptDocument(
  settings: StoreSettings,
  fallbackBusinessName = 'ShopIQ Store',
): ReceiptDocument {
  const config = receiptRenderConfigFromSettings(settings);
  const dateTime = new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  return {
    header: (settings.receiptHeader || 'SHOPIQ').trim().slice(0, 40) || 'SHOPIQ',
    businessName: (settings.shopName || '').trim() || fallbackBusinessName,
    address: (settings.shopAddress || '').trim(),
    phone: (settings.shopPhone || '').trim(),
    gstin: (settings.gstNumber || '').trim(),
    billNo: 'TEST PRINT',
    dateTime,
    cashier: 'System Test',
    customerName: '',
    customerPhone: '',
    showSku: settings.receiptShowSku !== false,
    items: [
      {
        sku: 'POSIFLOW-58',
        name: 'Thermal Receipt Test',
        qty: 1,
        price: 100,
        amount: 100,
      },
      {
        sku: 'RUPEE-TEST',
        name: 'Rupee & Alignment Test ₹1,234.50',
        qty: 2,
        price: 50,
        amount: 100,
      },
    ],
    showDiscount: true,
    subtotal: 200,
    discount: 0,
    showTax: true,
    tax: 0,
    total: 200,
    showPayment: true,
    paymentMethod: 'Test',
    amountReceived: 200,
    balance: 0,
    taxNote: `Size ${config.textSize} • Density ${config.density}/15 • ${config.paperWidthMm}mm paper`,
    footerLines: ['Test print successful', 'POSIFLOW 58printer • ESC/POS Raster'],
  };
}

export function renderReceiptCanvas(
  doc: ReceiptDocument,
  config: ReceiptRenderConfig,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const paperWidthMm = config.paperWidthMm === 80 ? 80 : 58;
  const printableWidthMm = paperWidthMm === 80 ? 72 : 48;
  const widthDots =
    Math.floor(Math.round((printableWidthMm / 25.4) * DPI) / 8) * 8;
  if (widthDots < 64) return null;

  const textScale =
    config.textSize <= 1 ? 0.9 : config.textSize >= 3 ? 1.12 : RECEIPT_TEXT_SCALE_DEFAULT;
  const sideMarginMm = 0.5;
  const marginX = Math.max(1, Math.round((sideMarginMm / 25.4) * DPI));
  const contentWidthDots = widthDots - marginX * 2;
  const contentWidthMm = printableWidthMm - sideMarginMm * 2;
  const cssToDots = contentWidthDots / ((contentWidthMm / 25.4) * CSS_DPI);
  const fontPx = (cssPx: number) => Math.max(8, cssPx * textScale * cssToDots);
  const font = (weight: number, cssPx: number) =>
    `${weight} ${fontPx(cssPx).toFixed(2)}px ${FONT_FAMILY}`;
  const lineHeight = (cssPx: number) => Math.max(1, Math.round(fontPx(cssPx) * 1.3));
  const mm = (valueMm: number) => Math.round((valueMm / 25.4) * DPI);

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) return null;

  const leftX = marginX;
  const rightX = widthDots - marginX;
  const centerX = widthDots / 2;
  const itemColWidth = contentWidthDots * 0.26;
  const qtyColWidth = contentWidthDots * 0.16;
  const priceColWidth = contentWidthDots * 0.29;
  const totalColWidth = contentWidthDots * 0.29;
  const qtyRight = leftX + itemColWidth + qtyColWidth;
  const priceRight = qtyRight + priceColWidth;
  const totalRight = rightX;
  const cellPad = Math.max(1, Math.round((0.8 / 25.4) * DPI));

  const ops: DrawOp[] = [];
  let y = mm(2);

  const wrapText = (text: string, fontSpec: string, maxWidth: number): string[] => {
    measureCtx.font = fontSpec;
    const safe = String(text ?? '').replace(/\r/g, '');
    if (!safe) return [];

    const wrapLongToken = (token: string): string[] => {
      const pieces: string[] = [];
      let chunk = '';
      for (const ch of Array.from(token)) {
        const candidate = chunk + ch;
        if (chunk && measureCtx.measureText(candidate).width > maxWidth) {
          pieces.push(chunk);
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk) pieces.push(chunk);
      return pieces;
    };

    const result: string[] = [];
    for (const paragraph of safe.split('\n')) {
      const trimmed = paragraph.trim();
      if (!trimmed) {
        result.push('');
        continue;
      }
      const words = trimmed
        .split(/\s+/)
        .flatMap((word) =>
          measureCtx.measureText(word).width > maxWidth ? wrapLongToken(word) : [word],
        );
      let current = '';
      for (const word of words) {
        if (!current) {
          current = word;
          continue;
        }
        const candidate = `${current} ${word}`;
        if (measureCtx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          result.push(current);
          current = word;
        }
      }
      if (current) result.push(current);
    }
    return result.length > 0 ? result : [''];
  };

  const addWrapped = (
    text: string,
    weight: number,
    cssPx: number,
    x: number,
    align: TextOp['align'],
    maxWidth: number,
    gapAfterDots = 0,
  ) => {
    const fontSpec = font(weight, cssPx);
    const lines = wrapText(text, fontSpec, maxWidth);
    for (const line of lines) {
      if (!line) {
        y += Math.round(lineHeight(cssPx) * 0.5);
        continue;
      }
      ops.push({ kind: 'text', text: line, x, y, align, font: fontSpec });
      y += lineHeight(cssPx);
    }
    y += gapAfterDots;
  };

  const addCentered = (
    text: string,
    weight: number,
    cssPx: number,
    gapAfterDots = 0,
    maxWidth = contentWidthDots,
  ) => addWrapped(text, weight, cssPx, centerX, 'center', maxWidth, gapAfterDots);

  const addSeparator = (
    dashed: boolean,
    beforeMm = 2,
    afterMm = 2,
    thickness = Math.max(1, Math.round(cssToDots)),
  ) => {
    y += mm(beforeMm);
    ops.push({
      kind: 'line',
      y: Math.round(y),
      dashed,
      width: thickness,
    });
    y += thickness + mm(afterMm);
  };

  const addKeyValue = (
    label: string,
    value: string,
    cssPx: number,
    labelWeight = 700,
    valueWeight = 700,
    gapAfterDots = mm(0.3),
  ) => {
    const labelFont = font(labelWeight, cssPx);
    const valueFont = font(valueWeight, cssPx);
    measureCtx.font = labelFont;
    const labelWidth = measureCtx.measureText(label).width;
    measureCtx.font = valueFont;
    const valueWidth = measureCtx.measureText(value).width;
    const gap = mm(1.5);
    const rowHeight = lineHeight(cssPx);
    const maxSameRow = Math.max(0, contentWidthDots - labelWidth - gap);

    ops.push({ kind: 'text', text: label, x: leftX, y, align: 'left', font: labelFont });

    if (valueWidth <= maxSameRow) {
      ops.push({ kind: 'text', text: value, x: rightX, y, align: 'right', font: valueFont });
      y += rowHeight + gapAfterDots;
      return;
    }

    y += rowHeight;
    const lines = wrapText(value, valueFont, contentWidthDots);
    let wroteLine = false;
    for (const line of lines) {
      if (!line) continue;
      wroteLine = true;
      ops.push({ kind: 'text', text: line, x: rightX, y, align: 'right', font: valueFont });
      y += rowHeight;
    }
    if (!wroteLine) y += rowHeight;
    y += gapAfterDots;
  };

  const shopName = doc.businessName || doc.header || 'ShopIQ';
  const branchName =
    doc.businessName && doc.header && doc.header !== doc.businessName ? doc.header : '';

  addCentered(shopName, 700, 20);
  if (branchName) addCentered(branchName, 700, 14);
  if (doc.address) addCentered(doc.address, 700, 11);
  if (doc.phone) addCentered(`Phone: ${doc.phone}`, 700, 11);
  if (doc.gstin) addCentered(`GSTIN: ${doc.gstin}`, 700, 11);
  addSeparator(true, 2, 2);

  addKeyValue('Bill No:', doc.billNo, 12.5);
  addKeyValue('Date:', doc.dateTime, 12.5);
  addKeyValue('Cashier:', doc.cashier, 12.5);
  if (doc.customerName) addKeyValue('Customer:', doc.customerName, 12.5);
  if (doc.customerPhone) addKeyValue('Phone:', doc.customerPhone, 12.5);
  addSeparator(true, 2, 2);

  const headerFont = font(800, 12);
  ops.push({ kind: 'text', text: 'ITEM', x: leftX, y, align: 'left', font: headerFont });
  ops.push({ kind: 'text', text: 'QTY', x: qtyRight, y, align: 'right', font: headerFont });
  ops.push({ kind: 'text', text: 'PRICE', x: priceRight, y, align: 'right', font: headerFont });
  ops.push({ kind: 'text', text: 'TOTAL', x: totalRight, y, align: 'right', font: headerFont });
  y += lineHeight(12) + mm(1);
  addSeparator(true, 0, 1.2);

  const valueFont = font(700, 12);
  const valueRowHeight = lineHeight(12);

  if (doc.items.length === 0) {
    addCentered('No items', 700, 13);
    addSeparator(true, 2, 2);
  } else {
    doc.items.forEach((item, index) => {
      const rowY = y;
      let itemY = rowY;

      const nameLines = wrapText(
        item.name,
        font(700, 13),
        Math.max(12, itemColWidth - cellPad),
      );
      for (const line of nameLines) {
        ops.push({
          kind: 'text',
          text: line,
          x: leftX,
          y: itemY,
          align: 'left',
          font: font(700, 13),
        });
        itemY += lineHeight(13);
      }

      if (doc.showSku) {
        const skuLines = wrapText(
          `SKU: ${item.sku || '-'}`,
          font(700, 11),
          Math.max(12, itemColWidth - cellPad),
        );
        for (const line of skuLines) {
          ops.push({
            kind: 'text',
            text: line,
            x: leftX,
            y: itemY,
            align: 'left',
            font: font(700, 11),
          });
          itemY += lineHeight(11);
        }
      }

      let valueBottom = rowY;
      const numericCells = [
        {
          text: qtyText(item.qty),
          rightX: qtyRight,
          maxWidth: Math.max(10, qtyColWidth - cellPad),
        },
        {
          text: money(item.price),
          rightX: priceRight,
          maxWidth: Math.max(10, priceColWidth - cellPad),
        },
        {
          text: money(item.amount),
          rightX: totalRight,
          maxWidth: Math.max(10, totalColWidth - cellPad),
        },
      ];
      for (const cell of numericCells) {
        const lines = wrapText(cell.text, valueFont, cell.maxWidth);
        let valueY = rowY;
        for (const line of lines) {
          if (!line) continue;
          ops.push({
            kind: 'text',
            text: line,
            x: cell.rightX,
            y: valueY,
            align: 'right',
            font: valueFont,
          });
          valueY += valueRowHeight;
        }
        valueBottom = Math.max(valueBottom, valueY || rowY + valueRowHeight);
      }

      y = Math.max(itemY, valueBottom) + mm(1.2);
      if (index < doc.items.length - 1) {
        ops.push({ kind: 'line', y: Math.round(y), dashed: true, width: 1 });
        y += 1 + mm(1.2);
      }
    });
    addSeparator(true, 2, 2);
  }

  addKeyValue('Subtotal:', money(doc.subtotal), 13);
  if (doc.showDiscount && doc.discount > 0) {
    addKeyValue('Discount:', `-${money(doc.discount)}`, 13);
  }
  if (doc.showTax) {
    addKeyValue('Tax:', money(doc.tax), 13);
  }
  addSeparator(false, 2, 2, 2);

  addKeyValue('Grand Total:', money(doc.total), 17, 800, 800);
  addSeparator(true, 2, 2);

  if (doc.showPayment) {
    addKeyValue('Payment Method:', doc.paymentMethod, 13);
    addKeyValue('Amount Received:', money(doc.amountReceived), 13);
    addKeyValue(
      doc.balance < -0.004 ? 'Balance Due:' : 'Balance:',
      money(Math.abs(doc.balance)),
      13,
    );
    addSeparator(true, 2, 2);
  }

  if (doc.taxNote && doc.showTax) {
    addCentered(doc.taxNote, 700, 11);
  }
  for (const line of doc.footerLines) {
    addCentered(line, 700, 13);
  }

  y += mm(3);
  const heightDots = Math.max(1, Math.ceil(y));
  if (heightDots > 30000) {
    throw new Error(
      'This receipt is too long to print in one job. Split the bill into smaller bills.',
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = widthDots;
  canvas.height = heightDots;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthDots, heightDots);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  for (const op of ops) {
    if (op.kind === 'text') {
      ctx.font = op.font;
      ctx.textAlign = op.align;
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#000000';
      ctx.fillText(op.text, op.x, op.y);
    } else {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = op.width;
      ctx.setLineDash(
        op.dashed
          ? [Math.max(2, Math.round(4 * cssToDots)), Math.max(2, Math.round(3 * cssToDots))]
          : [],
      );
      ctx.beginPath();
      ctx.moveTo(leftX, op.y);
      ctx.lineTo(rightX, op.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  return canvas;
}

function renderLegacyReceiptCanvas(
  doc: ReceiptDocument,
  config: ReceiptRenderConfig,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const paperWidthMm = config.paperWidthMm === 80 ? 80 : 58;
  const printableWidthMm = paperWidthMm === 80 ? 72 : 48;
  const widthDots =
    Math.floor(Math.round((printableWidthMm / 25.4) * DPI) / 8) * 8;
  if (widthDots < 64) return null;

  const scale = widthDots / 384;
  const textScale =
    config.textSize <= 1 ? 0.9 : config.textSize >= 3 ? 1.12 : 1;
  const px = (base: number) => Math.max(9, Math.round(base * textScale * scale));
  const font = (weight: number, sizePx: number) => `${weight} ${sizePx}px ${FONT_FAMILY}`;

  const titlePx = px(29);
  const shopPx = px(21);
  const bodyPx = px(18);
  const smallPx = px(14);
  const valuePx = px(15);
  const grandPx = px(24);
  const footerPx = px(16);
  const colHeaderPx = px(13);

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) return null;

  const marginX = Math.max(4, Math.round(6 * scale));
  const contentWidth = widthDots - marginX * 2;
  const centerX = widthDots / 2;
  const qtyRight = Math.round(marginX + contentWidth * 0.56);
  const priceRight = Math.round(marginX + contentWidth * 0.78);
  const totalRight = widthDots - marginX;

  const ops: DrawOp[] = [];
  let y = Math.round(8 * scale);

  const lineHeight = (sizePx: number) => Math.round(sizePx * 1.24);

  const wrapText = (text: string, fontSpec: string, maxWidth: number): string[] => {
    measureCtx.font = fontSpec;
    const safe = String(text ?? '').replace(/\r/g, '');
    if (!safe) return [];

    const wrapLongToken = (token: string): string[] => {
      const pieces: string[] = [];
      let chunk = '';
      for (const ch of Array.from(token)) {
        const candidate = chunk + ch;
        if (chunk && measureCtx.measureText(candidate).width > maxWidth) {
          pieces.push(chunk);
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk) pieces.push(chunk);
      return pieces;
    };

    const result: string[] = [];
    for (const paragraph of safe.split('\n')) {
      const trimmed = paragraph.trim();
      if (!trimmed) {
        result.push('');
        continue;
      }
      const words = trimmed
        .split(/\s+/)
        .flatMap((word) =>
          measureCtx.measureText(word).width > maxWidth ? wrapLongToken(word) : [word],
        );
      let current = '';
      for (const word of words) {
        if (!current) {
          current = word;
          continue;
        }
        const candidate = `${current} ${word}`;
        if (measureCtx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          result.push(current);
          current = word;
        }
      }
      if (current) result.push(current);
    }
    return result.length > 0 ? result : [''];
  };

  const addWrapped = (
    text: string,
    fontSpec: string,
    sizePx: number,
    x: number,
    align: TextOp['align'],
    maxWidth: number,
    gapAfterPx = 0,
  ) => {
    const lines = wrapText(text, fontSpec, maxWidth);
    for (const line of lines) {
      if (!line) {
        y += Math.round(lineHeight(sizePx) * 0.5);
        continue;
      }
      ops.push({ kind: 'text', text: line, x, y, align, font: fontSpec });
      y += lineHeight(sizePx);
    }
    y += gapAfterPx;
  };

  const addCentered = (
    text: string,
    fontSpec: string,
    sizePx: number,
    gapAfterPx = 0,
  ) => addWrapped(text, fontSpec, sizePx, centerX, 'center', contentWidth, gapAfterPx);

  const addKeyValue = (
    label: string,
    value: string,
    options: {
      labelPx?: number;
      valuePx?: number;
      labelWeight?: number;
      valueWeight?: number;
      gapAfterPx?: number;
    } = {},
  ) => {
    const labelPx = options.labelPx ?? bodyPx;
    const valPx = options.valuePx ?? bodyPx;
    const labelFont = font(options.labelWeight ?? 600, labelPx);
    const valueFont = font(options.valueWeight ?? 700, valPx);
    measureCtx.font = labelFont;
    const labelWidth = measureCtx.measureText(label).width;
    const maxValueWidth = Math.max(
      36 * scale,
      contentWidth - labelWidth - Math.round(8 * scale),
    );
    const lines = wrapText(value, valueFont, maxValueWidth);
    const rowHeight = lineHeight(Math.max(labelPx, valPx));

    ops.push({ kind: 'text', text: label, x: marginX, y, align: 'left', font: labelFont });
    let valueY = y;
    for (const line of lines) {
      if (line) {
        ops.push({
          kind: 'text',
          text: line,
          x: widthDots - marginX,
          y: valueY,
          align: 'right',
          font: valueFont,
        });
      }
      valueY += lineHeight(valPx);
    }
    y = Math.max(y + rowHeight, valueY) + (options.gapAfterPx ?? Math.round(1 * scale));
  };

  const addSeparator = (
    dashed: boolean,
    gapBeforePx = 4,
    gapAfterPx = 4,
    thickness = 1,
  ) => {
    y += Math.round(gapBeforePx * scale);
    ops.push({
      kind: 'line',
      y: Math.round(y) + 0.5,
      dashed,
      width: Math.max(1, Math.round(thickness * scale)),
    });
    y += Math.round(gapAfterPx * scale) + 1;
  };

  // Header: SHOPIQ brand, business identity, and GST details.
  addWrapped(
    doc.header,
    font(800, titlePx),
    titlePx,
    centerX,
    'center',
    contentWidth,
    Math.round(1 * scale),
  );
  if (doc.businessName) {
    addCentered(
      doc.businessName,
      font(800, shopPx),
      shopPx,
      Math.round(1 * scale),
    );
  }
  if (doc.address) {
    addCentered(doc.address, font(600, smallPx), smallPx, Math.round(1 * scale));
  }
  if (doc.phone) {
    addCentered(`Phone: ${doc.phone}`, font(600, smallPx), smallPx, Math.round(1 * scale));
  }
  if (doc.gstin) {
    addCentered(`GSTIN: ${doc.gstin}`, font(600, smallPx), smallPx, Math.round(1 * scale));
  }
  addSeparator(true, 4, 4);

  // Bill metadata: bill number, date/time, cashier, optional customer.
  addKeyValue('Bill No:', doc.billNo);
  addKeyValue('Date:', doc.dateTime);
  addKeyValue('Cashier:', doc.cashier);
  if (doc.customerName) addKeyValue('Customer:', doc.customerName);
  if (doc.customerPhone) addKeyValue('Phone:', doc.customerPhone);
  addSeparator(true, 4, 4);

  // Column header.
  const colFont = font(700, colHeaderPx);
  ops.push({ kind: 'text', text: 'ITEM', x: marginX, y, align: 'left', font: colFont });
  ops.push({ kind: 'text', text: 'QTY', x: qtyRight, y, align: 'right', font: colFont });
  ops.push({ kind: 'text', text: 'PRICE', x: priceRight, y, align: 'right', font: colFont });
  ops.push({ kind: 'text', text: 'TOTAL', x: totalRight, y, align: 'right', font: colFont });
  y += lineHeight(colHeaderPx) + Math.round(2 * scale);
  addSeparator(true, 0, 4);

  // Items: name, optional SKU, then aligned QTY / PRICE / TOTAL.
  const itemNameFont = font(700, bodyPx);
  const itemSkuFont = font(500, smallPx);
  const itemValueFont = font(700, valuePx);
  for (const item of doc.items) {
    addWrapped(item.name, itemNameFont, bodyPx, marginX, 'left', contentWidth, 0);
    if (doc.showSku) {
      addWrapped(
        `SKU: ${item.sku || '-'}`,
        itemSkuFont,
        smallPx,
        marginX,
        'left',
        contentWidth,
        0,
      );
    }
    const valueY = y;
    ops.push({
      kind: 'text',
      text: qtyText(item.qty),
      x: qtyRight,
      y: valueY,
      align: 'right',
      font: itemValueFont,
    });
    ops.push({
      kind: 'text',
      text: money(item.price),
      x: priceRight,
      y: valueY,
      align: 'right',
      font: itemValueFont,
    });
    ops.push({
      kind: 'text',
      text: money(item.amount),
      x: totalRight,
      y: valueY,
      align: 'right',
      font: itemValueFont,
    });
    y = valueY + lineHeight(valuePx) + Math.round(4 * scale);
  }
  if (doc.items.length === 0) {
    addCentered('No items', font(600, bodyPx), bodyPx, Math.round(2 * scale));
  }
  addSeparator(true, 0, 4);

  // Totals.
  addKeyValue('Subtotal:', money(doc.subtotal), {
    valueWeight: 600,
    gapAfterPx: Math.round(1 * scale),
  });
  if (doc.showDiscount && doc.discount > 0) {
    addKeyValue('Discount:', `-${money(doc.discount)}`, {
      valueWeight: 600,
      gapAfterPx: Math.round(1 * scale),
    });
  }
  if (doc.showTax) {
    addKeyValue('Tax:', money(doc.tax), {
      valueWeight: 600,
      gapAfterPx: Math.round(1 * scale),
    });
  }
  addSeparator(false, 3, 3, 2);
  addKeyValue('Grand Total:', money(doc.total), {
    labelPx: grandPx,
    valuePx: grandPx,
    labelWeight: 800,
    valueWeight: 800,
    gapAfterPx: Math.round(2 * scale),
  });
  addSeparator(true, 2, 4);

  // Payment details.
  if (doc.showPayment) {
    addKeyValue('Payment Method:', doc.paymentMethod, {
      labelWeight: 600,
      valueWeight: 700,
      gapAfterPx: Math.round(1 * scale),
    });
    addKeyValue('Amount Received:', money(doc.amountReceived), {
      labelWeight: 600,
      valueWeight: 700,
      gapAfterPx: Math.round(1 * scale),
    });
    const balanceLabel = doc.balance < -0.004 ? 'Balance Due:' : 'Balance:';
    addKeyValue(balanceLabel, money(Math.abs(doc.balance)), {
      labelWeight: 600,
      valueWeight: 800,
      gapAfterPx: Math.round(1 * scale),
    });
    addSeparator(true, 2, 4);
  }

  if (doc.taxNote && doc.showTax) {
    addCentered(
      doc.taxNote,
      font(500, smallPx),
      smallPx,
      Math.round(1 * scale),
    );
  }
  for (const line of doc.footerLines) {
    addCentered(
      line,
      font(800, footerPx),
      footerPx,
      Math.round(1 * scale),
    );
  }

  // Small bottom padding; ESC J feed supplies the tear-off space.
  y += Math.round(10 * scale);
  const heightDots = Math.max(1, Math.ceil(y));
  if (heightDots > 30000) {
    throw new Error('This receipt is too long to print in one job. Split the bill into smaller bills.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = widthDots;
  canvas.height = heightDots;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthDots, heightDots);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  for (const op of ops) {
    if (op.kind === 'text') {
      ctx.font = op.font;
      ctx.textAlign = op.align;
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#000000';
      ctx.fillText(op.text, op.x, op.y);
    } else {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = op.width;
      ctx.setLineDash(
        op.dashed
          ? [Math.max(2, Math.round(4 * scale)), Math.max(2, Math.round(3 * scale))]
          : [],
      );
      ctx.beginPath();
      ctx.moveTo(marginX, op.y);
      ctx.lineTo(widthDots - marginX, op.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  return canvas;
}

export function rasterizeReceiptCanvas(
  canvas: HTMLCanvasElement,
  density: number,
): ReceiptBitmap {
  const widthDots = canvas.width;
  const heightDots = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Receipt canvas is not available.');
  const image = ctx.getImageData(0, 0, widthDots, heightDots).data;
  const bytesPerRow = Math.floor(widthDots / 8);
  const data = new Uint8Array(bytesPerRow * heightDots);
  const safeDensity = Math.min(15, Math.max(0, Math.round(density)));
  // Higher configured density includes more anti-aliased edge pixels (bolder);
  // lower density keeps only dark cores (lighter).
  const threshold = 110 + safeDensity * 6;

  for (let py = 0; py < heightDots; py += 1) {
    const rowBase = py * bytesPerRow;
    for (let px = 0; px < widthDots; px += 1) {
      const idx = (py * widthDots + px) * 4;
      const alpha = image[idx + 3];
      const luminance =
        0.299 * image[idx] + 0.587 * image[idx + 1] + 0.114 * image[idx + 2];
      if (alpha > 128 && luminance < threshold) {
        data[rowBase + (px >> 3)] |= 0x80 >> (px & 7);
      }
    }
  }

  return { widthDots, heightDots, bytesPerRow, data };
}

/**
 * Standards-only ESC/POS raster receipt stream:
 * ESC @ initialize → GS v 0 raster strips → ESC J feed.
 * No cutter command is sent because the POSIFLOW 58printer has no auto cutter.
 * Long receipts are split into small raster strips so low-memory printer
 * firmware does not stall on one very large GS v 0 command.
 */
export function buildReceiptRasterStream(
  bitmap: ReceiptBitmap,
  feedDots = RECEIPT_FEED_DOTS,
): Uint8Array {
  const chunks: number[] = [];
  const push = (...values: number[]) => {
    for (const value of values) chunks.push(value & 0xff);
  };

  if (bitmap.widthDots <= 0 || bitmap.heightDots <= 0 || bitmap.bytesPerRow <= 0) {
    throw new Error('No receipt bitmap data was generated.');
  }

  // ESC @ — initialize printer.
  push(0x1b, 0x40);

  for (let y0 = 0; y0 < bitmap.heightDots; y0 += RASTER_STRIP_ROWS) {
    const rows = Math.min(RASTER_STRIP_ROWS, bitmap.heightDots - y0);
    // GS v 0 m xL xH yL yH — x is BYTES per row, y is dot rows.
    push(
      0x1d,
      0x76,
      0x30,
      0x00,
      bitmap.bytesPerRow & 0xff,
      (bitmap.bytesPerRow >> 8) & 0xff,
      rows & 0xff,
      (rows >> 8) & 0xff,
    );
    const start = y0 * bitmap.bytesPerRow;
    const end = start + rows * bitmap.bytesPerRow;
    for (let i = start; i < end; i += 1) chunks.push(bitmap.data[i]);
  }

  // ESC J n — print and feed n dots for tear-off. No cut command.
  const feed = Math.min(255, Math.max(0, Math.round(feedDots)));
  push(0x1b, 0x4a, feed);

  return new Uint8Array(chunks);
}

export function buildReceiptEscPos(
  doc: ReceiptDocument,
  settings: StoreSettings,
): Uint8Array {
  const config = receiptRenderConfigFromSettings(settings);
  const canvas = renderReceiptCanvas(doc, config);
  if (!canvas) throw new Error('Receipt rendering is not available in this browser.');
  const bitmap = rasterizeReceiptCanvas(canvas, config.density);
  return buildReceiptRasterStream(bitmap, RECEIPT_FEED_DOTS);
}

export function buildInvoiceReceiptEscPos(
  invoice: InvoiceRecord,
  settings: StoreSettings,
  fallbackCashier = '',
): Uint8Array {
  return buildReceiptEscPos(
    buildInvoiceReceiptDocument(invoice, settings, fallbackCashier),
    settings,
  );
}

export function buildManualBillReceiptEscPos(
  bill: ManualBillReceiptInput,
  settings: StoreSettings,
  fallbackCashier = '',
): Uint8Array {
  return buildReceiptEscPos(
    buildManualBillReceiptDocument(bill, settings, fallbackCashier),
    settings,
  );
}

export function buildTestReceiptEscPos(
  settings: StoreSettings,
  fallbackBusinessName = 'ShopIQ Store',
): Uint8Array {
  return buildReceiptEscPos(
    buildTestReceiptDocument(settings, fallbackBusinessName),
    settings,
  );
}

export function connectReceiptPrinter(
  type: PrinterConnectionType,
  deviceName = POSIFLOW_58.name,
): Promise<PrinterConnection> {
  if (type === 'serial') {
    throw new Error('Serial direct printing is not used for POSIFLOW receipt printing.');
  }
  return connectEscPosPrinter(type, {
    bluetoothProfile: 'receipt',
    deviceName,
    jobName: 'receipt',
  });
}

export function isReceiptDirectTransportSupported(type: 'usb' | 'bluetooth'): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as any;
  if (type === 'usb') return Boolean(nav.usb?.requestDevice);
  if (type === 'bluetooth') return Boolean(nav.bluetooth?.requestDevice);
  return false;
}

/**
 * Browser/System Print Driver path. Works with the Windows driver for
 * POSIFLOW 58printer and auto-print must never be popup-blocked, so the
 * receipt is sent to a hidden print iframe instead of window.open().
 */
export async function printCanvasWithSystemDialog(
  canvas: HTMLCanvasElement,
  paperWidthMm: number,
  title: string,
): Promise<void> {
  if (typeof document === 'undefined') {
    throw new Error('System printing is only available in a browser.');
  }
  const paperWidth = paperWidthMm === 80 ? 80 : 58;
  const imageWidth = paperWidth === 80 ? 72 : 48;
  const imageDataUrl = canvas.toDataURL('image/png');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: ${paperWidth}mm auto; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #ffffff; }
  body { width: ${paperWidth}mm; }
  img { display: block; width: ${imageWidth}mm; height: auto; margin: 0 auto; }
</style>
</head>
<body>
  <img id="receipt-image" src="${imageDataUrl}" alt="${escapeHtml(title)}" />
</body>
</html>`;

  await printHtmlDocument(html, title);
}
