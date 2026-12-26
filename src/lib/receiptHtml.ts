import type { ReceiptDocument, ReceiptRenderConfig } from './receiptEscpos.ts';

const FONT_FAMILY = 'Arial, Helvetica, sans-serif';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe < 0 ? '-' : '';
  return `${sign}₹${Math.abs(safe).toFixed(2)}`;
}

function qtyText(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

function textScaleFor(config: ReceiptRenderConfig): number {
  if (config.textSize <= 1) return 0.9;
  if (config.textSize >= 3) return 1.12;
  return 1;
}

export const POSIFLOW_RECEIPT_BASE_CSS = `
.posiflow-receipt,
.posiflow-receipt * {
  box-sizing: border-box;
  color: #000000;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.posiflow-receipt {
  --pr-scale: 1;
  width: var(--pr-paper-width, 58mm);
  max-width: 100%;
  margin: 0 auto;
  padding: 2mm var(--pr-side-padding, 5.5mm) 3mm;
  background: #ffffff;
  color: #000000;
  font-family: ${FONT_FAMILY};
  font-size: calc(12.5px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: 0;
  text-align: left;
  overflow-wrap: anywhere;
  border: 0;
  box-shadow: none;
  opacity: 1;
  text-rendering: geometricPrecision;
}
.posiflow-receipt .pr-center { text-align: center; }
.posiflow-receipt .pr-shop-name {
  font-size: calc(20px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-branch-name {
  font-size: calc(14px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-meta {
  font-size: calc(11px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-rule {
  height: 0;
  margin: 2mm 0;
  border: 0;
  border-top: 1px dashed #000000;
}
.posiflow-receipt .pr-rule-solid { border-top-style: solid; }
.posiflow-receipt .pr-details,
.posiflow-receipt .pr-summary,
.posiflow-receipt .pr-payment {
  display: block;
}
.posiflow-receipt .pr-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.3mm 1.5mm;
  width: 100%;
  font-size: calc(12.5px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
}
.posiflow-receipt .pr-summary .pr-row,
.posiflow-receipt .pr-payment .pr-row {
  font-size: calc(13px * var(--pr-scale));
  font-weight: 700;
}
.posiflow-receipt .pr-row-label {
  flex: 0 0 auto;
  font-weight: 700;
  white-space: nowrap;
}
.posiflow-receipt .pr-row-value {
  flex: 0 0 auto;
  min-width: 0;
  max-width: 100%;
  margin-left: auto;
  text-align: right;
  font-weight: 700;
  white-space: normal;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-items {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  border-spacing: 0;
  margin: 0;
  font-family: ${FONT_FAMILY};
}
.posiflow-receipt .pr-items col.pr-col-item { width: 26%; }
.posiflow-receipt .pr-items col.pr-col-qty { width: 16%; }
.posiflow-receipt .pr-items col.pr-col-price { width: 29%; }
.posiflow-receipt .pr-items col.pr-col-total { width: 29%; }
.posiflow-receipt .pr-items th {
  padding: 0 0 1mm 0;
  border-bottom: 1px dashed #000000;
  font-size: calc(12px * var(--pr-scale));
  font-weight: 800;
  line-height: 1.3;
  text-transform: uppercase;
  vertical-align: bottom;
  white-space: nowrap;
}
.posiflow-receipt .pr-items th.pr-num {
  padding-left: 0.8mm;
  text-align: right;
}
.posiflow-receipt .pr-items th.pr-left { padding-left: 0; padding-right: 0.8mm; text-align: left; }
.posiflow-receipt .pr-items td {
  padding: 1.2mm 0;
  border: 0;
  border-bottom: 1px dotted #000000;
  font-size: calc(12px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  vertical-align: top;
}
.posiflow-receipt .pr-items tr:last-child td { border-bottom: 0; }
.posiflow-receipt .pr-item-cell {
  padding-left: 0 !important;
  padding-right: 0.8mm !important;
  text-align: left;
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-item-name {
  display: block;
  font-size: calc(13px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-item-sku {
  display: block;
  margin-top: 1px;
  font-size: calc(11px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-items td.pr-num {
  padding-left: 0.8mm;
  text-align: right;
  font-size: calc(12px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-grand {
  font-size: calc(17px * var(--pr-scale));
  font-weight: 800;
  line-height: 1.3;
  margin: 1mm 0;
}
.posiflow-receipt .pr-grand .pr-row-label,
.posiflow-receipt .pr-grand .pr-row-value { font-weight: 800; }
.posiflow-receipt .pr-grand .pr-row-label { flex: 0 0 auto; }
.posiflow-receipt .pr-grand .pr-row-value {
  flex: 0 0 auto;
  margin-left: auto;
  white-space: nowrap;
  overflow-wrap: normal;
  word-break: keep-all;
}
.posiflow-receipt .pr-tax-note {
  margin-top: 1px;
  font-size: calc(11px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}
.posiflow-receipt .pr-footer {
  margin-top: 1px;
  font-size: calc(13px * var(--pr-scale));
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}
`;

export function buildPosiflowReceiptMarkup(
  doc: ReceiptDocument,
  config: ReceiptRenderConfig,
): string {
  const paperWidthMm = config.paperWidthMm === 80 ? 80 : 58;
  const sidePaddingMm = paperWidthMm === 80 ? 4.5 : 5.5;
  const scale = textScaleFor(config);
  const shopName = doc.businessName || doc.header || 'ShopIQ';
  const branchName =
    doc.businessName && doc.header && doc.header !== doc.businessName ? doc.header : '';

  const metaLines = [doc.address, doc.phone ? `Phone: ${doc.phone}` : '', doc.gstin ? `GSTIN: ${doc.gstin}` : '']
    .filter(Boolean)
    .map((line) => `<div class="pr-meta">${escapeHtml(line)}</div>`)
    .join('');

  const detailRow = (label: string, value: string) =>
    `<div class="pr-row"><span class="pr-row-label">${escapeHtml(label)}</span><span class="pr-row-value">${escapeHtml(value)}</span></div>`;

  const details = [
    detailRow('Bill No:', doc.billNo),
    detailRow('Date:', doc.dateTime),
    detailRow('Cashier:', doc.cashier),
    doc.customerName ? detailRow('Customer:', doc.customerName) : '',
    doc.customerPhone ? detailRow('Phone:', doc.customerPhone) : '',
  ].join('');

  const itemsHtml =
    doc.items.length > 0
      ? doc.items
          .map(
            (item) => `<tr>
              <td class="pr-item-cell">
                <span class="pr-item-name">${escapeHtml(item.name)}</span>
                ${doc.showSku ? `<span class="pr-item-sku">SKU: ${escapeHtml(item.sku || '-')}</span>` : ''}
              </td>
              <td class="pr-num">${escapeHtml(qtyText(item.qty))}</td>
              <td class="pr-num">${escapeHtml(money(item.price))}</td>
              <td class="pr-num">${escapeHtml(money(item.amount))}</td>
            </tr>`,
          )
          .join('')
      : `<tr><td class="pr-item-cell" colspan="4">No items</td></tr>`;

  const summaryRows = [
    detailRow('Subtotal:', money(doc.subtotal)),
    doc.showDiscount && doc.discount > 0
      ? detailRow('Discount:', `-${money(doc.discount)}`)
      : '',
    doc.showTax ? detailRow('Tax:', money(doc.tax)) : '',
  ].join('');

  const paymentRows = doc.showPayment
    ? [
        detailRow('Payment Method:', doc.paymentMethod),
        detailRow('Amount Received:', money(doc.amountReceived)),
        detailRow(doc.balance < -0.004 ? 'Balance Due:' : 'Balance:', money(Math.abs(doc.balance))),
      ].join('')
    : '';

  const taxNote = doc.taxNote && doc.showTax ? `<div class="pr-tax-note">${escapeHtml(doc.taxNote)}</div>` : '';
  const footer = doc.footerLines
    .map((line) => `<div class="pr-footer">${escapeHtml(line)}</div>`)
    .join('');

  return `<div class="posiflow-receipt" data-receipt="posiflow" style="--pr-paper-width:${paperWidthMm}mm;--pr-side-padding:${sidePaddingMm}mm;--pr-scale:${scale};">
  <div class="pr-shop-name">${escapeHtml(shopName)}</div>
  ${branchName ? `<div class="pr-branch-name">${escapeHtml(branchName)}</div>` : ''}
  ${metaLines}
  <div class="pr-rule"></div>
  <div class="pr-details">${details}</div>
  <div class="pr-rule"></div>
  <table class="pr-items">
    <colgroup>
      <col class="pr-col-item" />
      <col class="pr-col-qty" />
      <col class="pr-col-price" />
      <col class="pr-col-total" />
    </colgroup>
    <thead>
      <tr>
        <th class="pr-left" scope="col">ITEM</th>
        <th class="pr-num" scope="col">QTY</th>
        <th class="pr-num" scope="col">PRICE</th>
        <th class="pr-num" scope="col">TOTAL</th>
      </tr>
    </thead>
    <tbody>${itemsHtml}</tbody>
  </table>
  <div class="pr-rule"></div>
  <div class="pr-summary">${summaryRows}</div>
  <div class="pr-rule pr-rule-solid"></div>
  <div class="pr-row pr-grand"><span class="pr-row-label">Grand Total:</span><span class="pr-row-value">${escapeHtml(money(doc.total))}</span></div>
  <div class="pr-rule"></div>
  ${paymentRows ? `<div class="pr-payment">${paymentRows}</div><div class="pr-rule"></div>` : ''}
  ${taxNote}
  ${footer}
</div>`;
}

export function buildPosiflowReceiptHtml(
  doc: ReceiptDocument,
  config: ReceiptRenderConfig,
  title = 'POSIFLOW Receipt',
): string {
  const paperWidthMm = config.paperWidthMm === 80 ? 80 : 58;
  const printCss = `
@page { size: ${paperWidthMm}mm auto; margin: 0; }
html, body { margin: 0; padding: 0; background: #ffffff; color: #000000; }
body { width: ${paperWidthMm}mm; }
@media print {
  html, body {
    width: ${paperWidthMm}mm !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body { display: block !important; }
  .posiflow-receipt {
    width: ${paperWidthMm}mm !important;
    max-width: none !important;
    margin: 0 !important;
    border: 0 !important;
    box-shadow: none !important;
    opacity: 1 !important;
    filter: none !important;
  }
}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${POSIFLOW_RECEIPT_BASE_CSS}${printCss}</style>
</head>
<body>${buildPosiflowReceiptMarkup(doc, config)}</body>
</html>`;
}

export function printReceiptHtmlWithSystemDialog(html: string, title: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      reject(new Error('System printing is only available in a browser.'));
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.title = title;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText =
      'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const targetDoc = iframe.contentDocument;
    if (!win || !targetDoc) {
      iframe.remove();
      reject(new Error('Could not open the system print view.'));
      return;
    }

    let settled = false;
    const removeLater = () => {
      window.setTimeout(() => iframe.remove(), 1200);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      iframe.remove();
      reject(new Error(message));
    };
    const triggerPrint = () => {
      if (settled) return;
      try {
        win.focus();
        win.print();
        settled = true;
        removeLater();
        resolve();
      } catch {
        fail('Could not open the system print dialog. Allow printing for this site and try again.');
      }
    };

    try {
      targetDoc.open();
      targetDoc.write(html);
      targetDoc.close();
      if (targetDoc.fonts?.ready) {
        void targetDoc.fonts.ready.then(
          () => window.setTimeout(triggerPrint, 60),
          () => window.setTimeout(triggerPrint, 60),
        );
      } else {
        window.setTimeout(triggerPrint, 80);
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not prepare the receipt for printing.');
    }
  });
}
