// Universal Code 128 (ISO/IEC 15417) encoder + SVG renderer.
// Works with 1D laser scanners (T-6900) and 2D imagers (T-2600) via USB HID keyboard wedge.

export const CODE128_QUIET_ZONE_MODULES = 10;
export const MAX_BARCODE_LENGTH = 64;

// Standard Code 128 pattern table, element widths alternate bar/space/bar/...
const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_A = 103;
const START_B = 104;
const START_C = 105;
const CODE_B = 100;
const STOP = 106;

export function normalizeBarcodeValue(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/[\s\r\n\t]+/g, '');
}

export function isCode128Valid(value: unknown): boolean {
  const text = normalizeBarcodeValue(value);
  if (!text || text.length > MAX_BARCODE_LENGTH) return false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code > 126) return false;
  }
  return true;
}

/**
 * Encodes a value into a valid Code 128 module bit string.
 * Uses Code C for numeric values (>= 4 digits) for compact, reliable prints
 * and Code B for alphanumeric SKUs. Includes start, checksum and stop codes.
 */
export function encodeCode128(value: string): string | null {
  const text = normalizeBarcodeValue(value);
  if (!text || text.length > MAX_BARCODE_LENGTH) return null;

  const codes: number[] = [];
  const allDigits = /^[0-9]+$/.test(text);

  if (allDigits && text.length >= 4) {
    codes.push(START_C);
    let i = 0;
    while (i + 1 < text.length) {
      codes.push(Number(text.slice(i, i + 2)));
      i += 2;
    }
    if (i < text.length) {
      codes.push(CODE_B);
      codes.push(text.charCodeAt(i) - 32);
    }
  } else {
    codes.push(START_B);
    for (const ch of text) {
      const code = ch.charCodeAt(0) - 32;
      if (code < 0 || code > 95) return null;
      codes.push(code);
    }
  }

  let checksum = codes[0];
  for (let i = 1; i < codes.length; i += 1) {
    checksum += codes[i] * i;
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  let bits = '';
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    if (!pattern) return null;
    for (let i = 0; i < pattern.length; i += 1) {
      bits += (i % 2 === 0 ? '1' : '0').repeat(Number(pattern[i]));
    }
  }
  return bits;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface BarcodePrintMetrics {
  totalModules: number;
  moduleDots: number;
  barcodeWidthMm: number;
  dpi: number;
  fits: boolean;
}

/**
 * Computes a whole-dot module width so the Code 128 symbol (including quiet
 * zones) fits inside the printer's actual printable width without stretching.
 */
export function getCode128PrintMetrics(
  value: string,
  printableWidthMm: number,
  dpi: number,
  quietZone: number = CODE128_QUIET_ZONE_MODULES,
  minModuleDots = 2,
): BarcodePrintMetrics | null {
  const bits = encodeCode128(value);
  if (!bits) return null;
  const totalModules = bits.length + quietZone * 2;
  const availableDots = Math.floor((printableWidthMm / 25.4) * dpi);
  const moduleDots = Math.floor(availableDots / totalModules);
  return {
    totalModules,
    moduleDots,
    barcodeWidthMm: Number(((Math.max(0, moduleDots) * totalModules * 25.4) / dpi).toFixed(2)),
    dpi,
    fits: moduleDots >= minModuleDots,
  };
}

export interface BarcodeSvgOptions {
  moduleWidth?: number;
  barHeight?: number;
  quietZone?: number;
  showText?: boolean;
  textSize?: number;
  responsive?: boolean;
}

/**
 * Builds a standalone, print-quality SVG string.
 * Includes a white background, 10-module quiet zones on both sides and
 * black bars that preserve aspect ratio (never stretched).
 */
export function buildBarcodeSvgMarkup(value: string, options: BarcodeSvgOptions = {}): string {
  const {
    moduleWidth = 2,
    barHeight = 60,
    quietZone = CODE128_QUIET_ZONE_MODULES,
    showText = true,
    textSize = 14,
    responsive = false,
  } = options;

  const bits = encodeCode128(value);
  if (!bits) return '';

  const code = normalizeBarcodeValue(value);
  const totalModules = bits.length + quietZone * 2;
  const width = totalModules * moduleWidth;
  const textArea = showText ? Math.ceil(textSize * 1.6) : 0;
  const height = barHeight + textArea + (showText ? 6 : 0);

  const bars: string[] = [];
  for (let i = 0; i < bits.length; i += 1) {
    if (bits[i] !== '1') continue;
    let j = i;
    while (j < bits.length && bits[j] === '1') j += 1;
    const x = (quietZone + i) * moduleWidth;
    const w = (j - i) * moduleWidth;
    bars.push(`<rect x="${x}" y="0" width="${w}" height="${barHeight}" fill="#000000"/>`);
    i = j - 1;
  }

  const escaped = escapeXml(code);
  const sizeAttrs = responsive
    ? 'width="100%" style="width:100%;height:auto;display:block"'
    : `width="${width}" height="${height}"`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" ${sizeAttrs} ` +
    `preserveAspectRatio="xMidYMid meet" role="img" aria-label="Code 128 barcode ${escaped}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>` +
    `<g shape-rendering="crispEdges">${bars.join('')}</g>` +
    (showText
      ? `<text x="${width / 2}" y="${height - 4}" text-anchor="middle" ` +
        `font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" ` +
        `font-size="${textSize}" fill="#000000">${escaped}</text>`
      : '') +
    `</svg>`
  );
}

export function downloadBarcodeSvg(value: string, fileName: string): void {
  const svg = buildBarcodeSvgMarkup(value, {
    moduleWidth: 2,
    barHeight: 80,
    showText: true,
    textSize: 16,
  });
  if (!svg) return;
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.svg') ? fileName : `${fileName}.svg`;
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadBarcodePng(value: string, fileName: string): void {
  const svg = buildBarcodeSvgMarkup(value, {
    moduleWidth: 2,
    barHeight: 80,
    showText: true,
    textSize: 16,
    responsive: false,
  });
  if (!svg) return;
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  const img = new Image();
  img.onload = () => {
    const scale = 4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width || 600) * scale);
    canvas.height = Math.max(1, Math.round(img.height || 160) * scale);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((pngBlob) => {
        if (!pngBlob) return;
        const pngUrl = URL.createObjectURL(pngBlob);
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
        link.click();
        URL.revokeObjectURL(pngUrl);
      }, 'image/png');
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}
