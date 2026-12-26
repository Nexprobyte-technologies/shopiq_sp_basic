import { isCode128Valid, normalizeBarcodeValue } from './code128.ts';

// Universal product barcode used for both T-2600 (2D + 1D) and T-6900 (1D laser).
// Numeric payload is encoded as Code 128 (Code C pairs) for compact, reliable prints.
export const PRODUCT_BARCODE_PREFIX = '26';
export const PRODUCT_BARCODE_ID_LENGTH = 8;

export function buildProductBarcode(productId: number): string {
  const id = Math.max(0, Math.floor(Number(productId) || 0));
  const idText = String(id);
  const padded =
    idText.length >= PRODUCT_BARCODE_ID_LENGTH
      ? idText
      : idText.padStart(PRODUCT_BARCODE_ID_LENGTH, '0');
  return `${PRODUCT_BARCODE_PREFIX}${padded}`;
}

export function normalizeBarcode(value: unknown): string {
  return normalizeBarcodeValue(value);
}

export function isBlankBarcode(value: unknown): boolean {
  return normalizeBarcode(value).length === 0;
}

export function deriveBarcodeFromSku(sku: unknown, fallbackId?: string | number): string {
  const candidate = normalizeBarcodeValue(sku);
  if (isCode128Valid(candidate)) return candidate;

  const numericFallback =
    typeof fallbackId === 'number' && Number.isInteger(fallbackId) && fallbackId >= 0
      ? buildProductBarcode(fallbackId)
      : `PRD${normalizeBarcodeValue(fallbackId ?? Date.now().toString().slice(-9))}`;
  if (isCode128Valid(numericFallback)) return numericFallback;

  return `PRD${Date.now().toString().slice(-9)}`;
}

export function makeUniqueBarcode(base: string, used: Set<string>): string {
  let candidate = base;
  let suffix = 1;
  while (!isCode128Valid(candidate) || used.has(candidate)) {
    candidate = `${base}-${suffix}`.slice(0, 64);
    suffix += 1;
  }
  return candidate;
}
