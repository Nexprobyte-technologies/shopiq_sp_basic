import { formatINR } from '../shared/catalog.ts';
import type { Product, StoreSettings } from '../types/shopiq.ts';
import {
  buildBarcodeSvgMarkup,
  CODE128_QUIET_ZONE_MODULES,
  escapeXml,
  getCode128PrintMetrics,
  isCode128Valid,
} from './code128.ts';

export const P58D_PRINTER = {
  model: 'P58D',
  type: 'Direct Thermal',
  paperWidthMm: 58,
  printableWidthMm: 48,
  dpi: 203,
  defaultLabelHeightMm: 30,
  defaultGapMm: 2,
  defaultDensity: 8,
  quietZoneModules: CODE128_QUIET_ZONE_MODULES,
  maxModuleDots: 4,
  minModuleDots: 2,
} as const;

export interface LabelPrintConfig {
  mode: 'thermal' | 'a4';
  paperWidthMm: number;
  printableWidthMm: number;
  dpi: number;
  labelHeightMm: number;
  gapMm: number;
  density: number;
  topMarginMm: number;
  bottomMarginMm: number;
}

export function buildDefaultLabelConfig(settings?: Partial<StoreSettings> | null): LabelPrintConfig {
  return {
    mode: 'thermal',
    paperWidthMm: P58D_PRINTER.paperWidthMm,
    printableWidthMm: P58D_PRINTER.printableWidthMm,
    dpi: P58D_PRINTER.dpi,
    labelHeightMm: clampNumber(
      settings?.barcodeLabelHeightMm,
      15,
      100,
      P58D_PRINTER.defaultLabelHeightMm,
    ),
    gapMm: clampNumber(settings?.barcodeLabelGapMm, 0, 10, P58D_PRINTER.defaultGapMm),
    density: clampNumber(settings?.printerDensity, 0, 15, P58D_PRINTER.defaultDensity),
    topMarginMm: 1.5,
    bottomMarginMm: 1.5,
  };
}

export function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export interface LabelBarcodeGeometry {
  valid: boolean;
  moduleDots: number;
  moduleMm: number;
  totalModules: number;
  widthMm: number;
  barHeightDots: number;
  barHeightMm: number;
  fits: boolean;
  svg: string;
}

export function getLabelBarcodeGeometry(
  barcode: string,
  config: LabelPrintConfig,
  barHeightMm: number,
): LabelBarcodeGeometry {
  const value = String(barcode ?? '').trim();
  const metrics = isCode128Valid(value)
    ? getCode128PrintMetrics(
        value,
        config.printableWidthMm,
        config.dpi,
        CODE128_QUIET_ZONE_MODULES,
        P58D_PRINTER.minModuleDots,
      )
    : null;

  if (!metrics) {
    return {
      valid: false,
      moduleDots: 0,
      moduleMm: 0,
      totalModules: 0,
      widthMm: 0,
      barHeightDots: 0,
      barHeightMm,
      fits: false,
      svg: '',
    };
  }

  const moduleDots = Math.min(P58D_PRINTER.maxModuleDots, metrics.moduleDots);
  const moduleMm = (moduleDots * 25.4) / config.dpi;
  const widthMm = Number((moduleDots * metrics.totalModules * 25.4 / config.dpi).toFixed(2));
  const barHeightDots = Math.max(24, Math.round((barHeightMm / 25.4) * config.dpi));
  const svg =
    moduleDots >= P58D_PRINTER.minModuleDots
      ? buildBarcodeSvgMarkup(value, {
          moduleWidth: moduleDots,
          barHeight: barHeightDots,
          quietZone: CODE128_QUIET_ZONE_MODULES,
          showText: false,
          responsive: false,
        })
      : '';

  return {
    valid: svg.length > 0,
    moduleDots,
    moduleMm,
    totalModules: metrics.totalModules,
    widthMm,
    barHeightDots,
    barHeightMm,
    fits: metrics.fits && moduleDots >= P58D_PRINTER.minModuleDots,
    svg,
  };
}

interface LabelLayout {
  nameLineMm: number;
  metaLineMm: number;
  barHeightMm: number;
  codeLineMm: number;
  footerLineMm: number;
  hasMeta: boolean;
}

function computeLabelLayout(product: Product, config: LabelPrintConfig): LabelLayout {
  const hasMeta = Boolean((product.size ?? '').trim() || (product.color ?? '').trim());
  const usable = Math.max(
    8,
    config.labelHeightMm - config.topMarginMm - config.bottomMarginMm,
  );
  const nameLineMm = Math.min(6.2, Math.max(3.2, usable * 0.19));
  const metaLineMm = hasMeta ? Math.min(3.2, Math.max(2.1, usable * 0.09)) : 0;
  const footerLineMm = Math.min(3.4, Math.max(2.4, usable * 0.11));
  const codeLineMm = Math.min(3.8, Math.max(2.6, usable * 0.12));
  const barHeightMm = Math.max(
    5,
    usable - nameLineMm - metaLineMm - footerLineMm - codeLineMm - 0.6,
  );
  return { nameLineMm, metaLineMm, barHeightMm, codeLineMm, footerLineMm, hasMeta };
}

function productMetaLine(product: Product): string {
  const parts: string[] = [];
  const size = (product.size ?? '').trim();
  const color = (product.color ?? '').trim();
  if (size) parts.push(`Size ${size}`);
  if (color) parts.push(`Color ${color}`);
  return parts.join(' • ');
}

function mmToPt(mm: number, factor = 2.05): string {
  return `${Math.max(6, mm * factor).toFixed(2)}pt`;
}

/**
 * Builds a standalone, printer-safe label sheet for the P58D.
 * - Page width is 58mm with 48mm printable content (5mm non-printable sides).
 * - Pure black on white, no gradients or decorations.
 * - Whole-dot barcode module width so bars are never stretched or blurred.
 */
export function buildLabelSheetHtml(
  copies: Product[],
  config: LabelPrintConfig,
  options: { toolbar?: boolean } = {},
): string {
  const safeConfig: LabelPrintConfig = {
    ...config,
    paperWidthMm: P58D_PRINTER.paperWidthMm,
    printableWidthMm: Math.min(P58D_PRINTER.printableWidthMm, config.printableWidthMm || P58D_PRINTER.printableWidthMm),
    dpi: P58D_PRINTER.dpi,
    labelHeightMm: clampNumber(config.labelHeightMm, 15, 100, P58D_PRINTER.defaultLabelHeightMm),
    gapMm: clampNumber(config.gapMm, 0, 10, P58D_PRINTER.defaultGapMm),
    density: clampNumber(config.density, 0, 15, P58D_PRINTER.defaultDensity),
    topMarginMm: clampNumber(config.topMarginMm, 0, 10, 1.5),
    bottomMarginMm: clampNumber(config.bottomMarginMm, 0, 10, 1.5),
  };

  const sideMarginMm = Math.max(0, (safeConfig.paperWidthMm - safeConfig.printableWidthMm) / 2);
  const pageHeightMm = safeConfig.labelHeightMm + (safeConfig.mode === 'thermal' ? safeConfig.gapMm : 0);
  const isThermal = safeConfig.mode === 'thermal';

  const labelHtml = copies
    .map((product) => {
      const layout = computeLabelLayout(product, safeConfig);
      const barcode = String(product.barcode ?? '').trim();
      const geometry = getLabelBarcodeGeometry(barcode, safeConfig, layout.barHeightMm);
      const meta = productMetaLine(product);

      const barcodeHtml = geometry.svg
        ? `<div class="bars" style="height:${geometry.barHeightMm.toFixed(2)}mm">${geometry.svg.replace(
            '<svg ',
            `<svg style="width:${geometry.widthMm}mm;height:${geometry.barHeightMm.toFixed(2)}mm" `,
          )}</div>`
        : `<div class="invalid">INVALID CODE 128: ${escapeXml(barcode || 'EMPTY')}</div>`;

      return (
        `<div class="label">` +
        `<div class="name" style="height:${layout.nameLineMm.toFixed(2)}mm;font-size:${mmToPt(layout.nameLineMm * 0.72)}">${escapeXml(product.name)}</div>` +
        (meta
          ? `<div class="meta" style="height:${layout.metaLineMm.toFixed(2)}mm;font-size:${mmToPt(layout.metaLineMm * 0.72)}">${escapeXml(meta)}</div>`
          : '') +
        barcodeHtml +
        `<div class="code" style="height:${layout.codeLineMm.toFixed(2)}mm;font-size:${mmToPt(layout.codeLineMm * 0.74)}">${escapeXml(barcode)}</div>` +
        `<div class="footer" style="height:${layout.footerLineMm.toFixed(2)}mm;font-size:${mmToPt(layout.footerLineMm * 0.7)}">` +
        `<span class="sku">SKU ${escapeXml(product.sku)}</span>` +
        `<span class="price">${escapeXml(formatINR(product.price))}</span>` +
        `</div>` +
        `</div>`
      );
    })
    .join('');

  const pageRule = isThermal
    ? `@page { size: ${safeConfig.paperWidthMm}mm ${pageHeightMm}mm; margin: 0; }`
    : `@page { size: A4; margin: 8mm; }`;

  const sheetRule = isThermal
    ? `.sheet { display: block; }`
    : `.sheet { display: grid; grid-template-columns: repeat(auto-fill, ${safeConfig.paperWidthMm}mm); column-gap: ${safeConfig.gapMm}mm; row-gap: ${safeConfig.gapMm}mm; justify-content: start; align-content: start; }`;

  const breakRule = isThermal
    ? `.label { page-break-after: always; break-after: page; }
       .label:last-child { page-break-after: auto; break-after: auto; }`
    : `.label { break-inside: avoid; page-break-inside: avoid; }`;

  const toolbarHtml = options.toolbar
    ? `<div class="toolbar no-print">` +
      `<button type="button" onclick="window.print()">Print Label Sheet (${copies.length})</button>` +
      `<button type="button" onclick="window.close()">Close</button>` +
      `<span>P58D • 58mm paper • ${safeConfig.printableWidthMm}mm printable • ${safeConfig.dpi} DPI • density ${safeConfig.density}</span>` +
      `</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>P58D Barcode Labels (${copies.length})</title>
<style>
  ${pageRule}
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #ffffff; color: #000000; font-family: Arial, Helvetica, sans-serif; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${sheetRule}
  .label {
    width: ${safeConfig.paperWidthMm}mm;
    height: ${safeConfig.labelHeightMm}mm;
    padding: ${safeConfig.topMarginMm}mm ${sideMarginMm}mm ${safeConfig.bottomMarginMm}mm ${sideMarginMm}mm;
    background: #ffffff;
    color: #000000;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    overflow: hidden;
    ${breakRule}
  }
  .name {
    width: 100%;
    flex: 0 0 auto;
    font-weight: 700;
    line-height: 1.05;
    text-align: center;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    word-break: break-word;
  }
  .meta {
    width: 100%;
    flex: 0 0 auto;
    font-weight: 600;
    line-height: 1.05;
    text-align: center;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
  }
  .bars {
    width: 100%;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .bars svg { display: block; max-width: 100%; max-height: 100%; }
  .code {
    width: 100%;
    flex: 0 0 auto;
    text-align: center;
    font-family: "Courier New", Courier, monospace;
    font-weight: 700;
    letter-spacing: 0.4pt;
    line-height: 1.05;
    overflow: hidden;
    white-space: nowrap;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .footer {
    width: 100%;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1mm;
    font-weight: 700;
    line-height: 1.05;
    overflow: hidden;
    white-space: nowrap;
  }
  .footer .sku { font-family: "Courier New", Courier, monospace; overflow: hidden; text-overflow: ellipsis; }
  .footer .price { flex: 0 0 auto; }
  .invalid { width: 100%; flex: 1 1 auto; display: flex; align-items: center; justify-content: center; font-family: monospace; font-size: 7pt; text-align: center; }
  .toolbar { position: sticky; top: 0; z-index: 10; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; background: #0f172a; color: #fff; font: 600 12px/1.2 Arial, sans-serif; }
  .toolbar button { padding: 8px 14px; border: 0; border-radius: 8px; background: #4f46e5; color: #fff; font: 700 12px Arial, sans-serif; cursor: pointer; }
  .toolbar button + button { background: #334155; }
  .toolbar span { opacity: 0.8; }
  @media print {
    html, body { margin: 0; padding: 0; background: #ffffff; }
    .no-print, .toolbar { display: none !important; }
  }
</style>
</head>
<body>
${toolbarHtml}
<div class="sheet">${labelHtml}</div>
</body>
</html>`;
}

/**
 * Prints HTML through a hidden iframe, avoiding popup blockers while keeping
 * the main website navigation/buttons out of the printed output.
 */
export function printHtmlDocument(html: string): void {
  const existing = document.getElementById('shopiq-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'shopiq-print-frame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 60000);
    }
  }, 150);
}

export function openLabelPrintPage(html: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) {
    URL.revokeObjectURL(url);
    printHtmlDocument(html);
    return;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
