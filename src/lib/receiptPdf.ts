import type { InvoiceRecord, ManualBillRecord, StoreSettings } from '../types/shopiq.ts';
import {
  buildInvoiceReceiptDocument,
  buildManualBillReceiptDocument,
  receiptRenderConfigFromSettings,
  renderReceiptCanvas,
  type ReceiptDocument,
} from './receiptEscpos.ts';

const DPI = 203;
const PT_PER_MM = 72 / 25.4;

function pdfNumber(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : '0.000';
}

function jpegBytesFromCanvas(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Could not encode the receipt as a PDF image.');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function buildReceiptPdfBlob(
  canvas: HTMLCanvasElement,
  paperWidthMm = 58,
): Blob {
  const paperWidth = paperWidthMm === 80 ? 80 : 58;
  const jpeg = jpegBytesFromCanvas(canvas);
  const pageWidth = paperWidth * PT_PER_MM;
  const imageWidth = (canvas.width / DPI) * 72;
  const imageHeight = (canvas.height / DPI) * 72;
  const marginTop = 4 * PT_PER_MM;
  const marginBottom = 6 * PT_PER_MM;
  const pageHeight = imageHeight + marginTop + marginBottom;
  const imageX = (pageWidth - imageWidth) / 2;
  const imageY = marginBottom;
  const content = `q\n${pdfNumber(imageWidth)} 0 0 ${pdfNumber(imageHeight)} ${pdfNumber(imageX)} ${pdfNumber(imageY)} cm\n/Im0 Do\nQ\n`;

  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  let byteLength = 0;
  const offsets = new Map<number, number>();
  const addAscii = (text: string) => {
    const bytes = encoder.encode(text);
    parts.push(bytes);
    byteLength += bytes.length;
  };
  const beginObject = (number: number) => {
    offsets.set(number, byteLength);
    addAscii(`${number} 0 obj\n`);
  };

  addAscii('%PDF-1.4\n');

  beginObject(1);
  addAscii('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  beginObject(2);
  addAscii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  beginObject(3);
  addAscii(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNumber(pageWidth)} ${pdfNumber(pageHeight)}] ` +
      '/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj\n',
  );

  const contentLength = encoder.encode(content).length;
  beginObject(4);
  addAscii(`<< /Length ${contentLength} >>\nstream\n${content}endstream\nendobj\n`);

  beginObject(5);
  addAscii(
    `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
  );
  parts.push(jpeg);
  byteLength += jpeg.length;
  addAscii('\nendstream\nendobj\n');

  const xrefOffset = byteLength;
  addAscii('xref\n0 6\n0000000000 65535 f \n');
  for (let objectNo = 1; objectNo <= 5; objectNo += 1) {
    const offset = offsets.get(objectNo) ?? 0;
    addAscii(`${String(offset).padStart(10, '0')} 00000 n \n`);
  }
  addAscii(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Blob(parts as unknown as BlobPart[], { type: 'application/pdf' });
}

function buildReceiptPdfFromDocument(doc: ReceiptDocument, settings: StoreSettings): Blob {
  const config = receiptRenderConfigFromSettings(settings);
  const canvas = renderReceiptCanvas(doc, config);
  if (!canvas) throw new Error('PDF receipt rendering is not available in this browser.');
  return buildReceiptPdfBlob(canvas, config.paperWidthMm);
}

function downloadReceiptPdfBlob(blob: Blob, billNo: string): void {
  const fileName = `${String(billNo || 'receipt').replace(/[^a-zA-Z0-9._-]+/g, '_')}-receipt.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function buildInvoiceReceiptPdfBlob(
  invoice: InvoiceRecord,
  settings: StoreSettings,
  fallbackCashier = '',
): Blob {
  return buildReceiptPdfFromDocument(
    buildInvoiceReceiptDocument(invoice, settings, fallbackCashier),
    settings,
  );
}

export function downloadInvoiceReceiptPdf(
  invoice: InvoiceRecord,
  settings: StoreSettings,
  fallbackCashier = '',
): void {
  downloadReceiptPdfBlob(
    buildInvoiceReceiptPdfBlob(invoice, settings, fallbackCashier),
    invoice.invoiceNo,
  );
}

export function buildManualBillReceiptPdfBlob(
  bill: ManualBillRecord,
  settings: StoreSettings,
  fallbackCashier = '',
): Blob {
  return buildReceiptPdfFromDocument(
    buildManualBillReceiptDocument(bill, settings, fallbackCashier),
    settings,
  );
}

export function downloadManualBillReceiptPdf(
  bill: ManualBillRecord,
  settings: StoreSettings,
  fallbackCashier = '',
): void {
  downloadReceiptPdfBlob(
    buildManualBillReceiptPdfBlob(bill, settings, fallbackCashier),
    bill.billNo,
  );
}
