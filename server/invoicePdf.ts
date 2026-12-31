/**
 * AtithiOps V14.46.1 — Hardened Server-Only GST Invoice PDF Generator (`@cantoo/pdf-lib`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Multi-page A4 pagination INCLUDING long wrapped headers AND oversized single line items (A-02, P1-01)
 * - Explicit `UNSUPPORTED_FONT_GLYPHS` error on non-Latin characters without custom font (P1-02)
 * - Strict `caApproved: true` gate: supplier GSTIN, optional recipient GSTIN, supplierAddress,
 *   6-digit SAC on every line, rate/exemptReason exclusivity, valid ISO date (P1-03)
 * - Explicit `COLUMN_WIDTH_OVERFLOW` rejection when fitted numeric values still exceed column width (A-03)
 * - Whitespace-preserving word-wrapping for descriptions, headers, and notes (A-08)
 * - Strict calendar ISO date & type checks rejecting non-string optional fields and control-only names (P2-02)
 * - Pure integer-paise arithmetic (zero floating-point rounding errors)
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from '@cantoo/pdf-lib';

export const DRAFT_TAX_BANNER = 'DRAFT — PENDING CA TAX SIGN-OFF';
export const MAX_GST_RATE_BPS = 2800; // 28.00%
export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;

const SAC_6_DIGIT_REGEX = /^\d{6}$/;
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const UNSUPPORTED_WINANSI_REGEX = /[^\x20-\x7E\u2014\n]/;

export class InvoicePdfError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'InvoicePdfError';
    this.code = code;
  }
}

export interface InvoiceLineItem {
  readonly description: string;
  readonly quantity: number;
  readonly unitPricePaise: number;
  readonly sacCode?: string;
}

export interface GenerateInvoicePdfInput {
  readonly invoiceNumber: string;
  readonly issuedAtDate: string;
  readonly supplierName: string;
  readonly supplierGstin?: string;
  readonly supplierAddress?: string;
  readonly customerName: string;
  readonly customerGstin?: string;
  readonly placeOfSupply?: string;
  readonly isInterState?: boolean;
  readonly gstRateBps?: number;
  readonly exemptReason?: string;
  readonly caApproved?: boolean;
  readonly lineItems: readonly InvoiceLineItem[];
  readonly notes?: string;
}

export interface ComputedInvoiceLine {
  readonly description: string;
  readonly quantity: number;
  readonly unitPricePaise: number;
  readonly lineTotalPaise: number;
  readonly sacCode: string;
}

export interface InvoiceTotals {
  readonly lines: readonly ComputedInvoiceLine[];
  readonly subtotalPaise: number;
  readonly gstRateBps: number;
  readonly taxPaise: number;
  readonly cgstPaise: number;
  readonly sgstPaise: number;
  readonly igstPaise: number;
  readonly totalPaise: number;
}

/**
 * Validates that text can be rendered cleanly by WinAnsi/Helvetica without silent data loss.
 * Replaces `₹` with `Rs. ` and throws `InvoicePdfError('UNSUPPORTED_FONT_GLYPHS', ...)` on
 * Telugu, Hindi, or any other non-Latin characters.
 */
function assertWinAnsiText(raw: string, field: string): string {
  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
    .replace(/₹/g, 'Rs. ')
    .trim();
  if (UNSUPPORTED_WINANSI_REGEX.test(normalized)) {
    throw new InvoicePdfError(
      'UNSUPPORTED_FONT_GLYPHS',
      `Field "${field}" contains non-Latin characters unsupported by the default WinAnsi font. Provide ASCII/Latin text or embed a Unicode font.`
    );
  }
  return normalized;
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new InvoicePdfError('INVALID_INPUT', `${field} must be a non-empty string.`);
  }
  const normalized = assertWinAnsiText(value, field);
  if (normalized.length === 0) {
    throw new InvoicePdfError('INVALID_INPUT', `${field} must be a non-empty string.`);
  }
  return normalized;
}

function assertOptionalWinAnsiString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new InvoicePdfError('INVALID_INPUT', `${field} must be a string when provided.`);
  }
  const normalized = assertWinAnsiText(value, field);
  return normalized.length > 0 ? normalized : undefined;
}

/** Strict calendar-valid YYYY-MM-DD validator (rejects impossible dates like 2027-02-30). */
function assertStrictIsoDate(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new InvoicePdfError('INVALID_DATE', `${field} must be an ISO date string (YYYY-MM-DD).`);
  }
  const trimmed = value.trim();
  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw new InvoicePdfError('INVALID_DATE', `${field} must match strict YYYY-MM-DD format.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new InvoicePdfError('INVALID_DATE', `${field} is not a valid calendar date (${trimmed}).`);
  }
  return trimmed;
}

export function formatInrFromPaise(paise: number | bigint): string {
  const wholePaise =
    typeof paise === 'bigint'
      ? paise
      : Number.isFinite(paise)
        ? BigInt(Number.isInteger(paise) ? paise : Math.round(paise))
        : 0n;
  const sign = wholePaise < 0n ? '-' : '';
  const absPaise = wholePaise < 0n ? -wholePaise : wholePaise;
  const rupeesStr = (absPaise / 100n).toString();
  const rem = (absPaise % 100n).toString().padStart(2, '0');
  const groupedRupees =
    rupeesStr.length <= 3
      ? rupeesStr
      : `${rupeesStr.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${rupeesStr.slice(-3)}`;
  return `${sign}Rs. ${groupedRupees}.${rem}`;
}

/** Wraps text across multiple lines within `maxWidth` points while preserving explicit newlines and internal spacing. */
function wrapTextToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  if (text.length === 0) return [''];
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    if (paragraph.length === 0) {
      lines.push('');
      continue;
    }
    const tokens = paragraph.match(/\S+| +/g) ?? [''];
    let current = '';

    const pushOversizedToken = (token: string) => {
      let chunk = '';
      for (const ch of token) {
        const candidate = chunk + ch;
        if (chunk.length > 0 && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk.length > 0) {
        current = chunk;
      }
    };

    for (const token of tokens) {
      const isSpace = token.startsWith(' ');
      if (!current) {
        if (isSpace) {
          // Preserve leading indentation inside explicit lines
          if (font.widthOfTextAtSize(token, fontSize) <= maxWidth) {
            current = token;
          }
          continue;
        }
        if (font.widthOfTextAtSize(token, fontSize) <= maxWidth) {
          current = token;
        } else {
          pushOversizedToken(token);
        }
        continue;
      }

      const candidate = `${current}${token}`;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else if (isSpace) {
        // Keep trailing single/explicit space on current line when splitting at margin
        lines.push(current);
        current = '';
      } else {
        // Do not strip explicit spaces before wrapping (A-08)
        lines.push(current);
        if (font.widthOfTextAtSize(token, fontSize) <= maxWidth) {
          current = token;
        } else {
          current = '';
          pushOversizedToken(token);
        }
      }
    }
    if (current.length > 0) {
      lines.push(current);
    }
  }
  return lines.length > 0 ? lines : [''];
}

/**
 * Draws single-line text scaled down gently inside `maxWidth`.
 * Never silently overflows past `minSize`: throws `InvoicePdfError('COLUMN_WIDTH_OVERFLOW', ...)`
 * if the value still cannot fit inside its column.
 */
function drawFittedText(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  font: PDFFont,
  baseSize: number,
  color: RGB,
  fieldLabel = 'value'
): void {
  let size = baseSize;
  const minSize = 5.5;
  while (size > minSize && font.widthOfTextAtSize(text, size) > maxWidth) {
    size = Math.max(minSize, size - 0.25);
  }
  if (font.widthOfTextAtSize(text, size) > maxWidth) {
    throw new InvoicePdfError(
      'COLUMN_WIDTH_OVERFLOW',
      `Field "${fieldLabel}" ("${text.slice(0, 32)}") exceeds column width (${maxWidth.toFixed(1)}pt) even at ${minSize}pt.`
    );
  }
  page.drawText(text, { x, y, size, font, color });
}

/**
 * Pure integer-paise invoice math (BigInt half-up rounding for basis-point GST).
 * Throws `InvoicePdfError` on invalid, negative, non-integer, unsafe, or incomplete approved inputs.
 */
export function computeInvoiceTotalsPaise(input: {
  readonly lineItems: readonly InvoiceLineItem[];
  readonly gstRateBps?: number;
  readonly exemptReason?: string;
  readonly isInterState?: boolean;
  readonly caApproved?: boolean;
}): InvoiceTotals {
  if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
    throw new InvoicePdfError('INVALID_LINE_ITEMS', 'lineItems must contain at least one item.');
  }

  if (input.isInterState !== undefined && typeof input.isInterState !== 'boolean') {
    throw new InvoicePdfError('INVALID_INTERSTATE_FLAG', 'isInterState must be a boolean.');
  }

  const gstRateBps = input.gstRateBps ?? 0;
  if (
    typeof gstRateBps !== 'number' ||
    !Number.isSafeInteger(gstRateBps) ||
    gstRateBps < 0 ||
    gstRateBps > MAX_GST_RATE_BPS
  ) {
    throw new InvoicePdfError(
      'INVALID_GST_RATE',
      `gstRateBps must be a safe integer between 0 and ${MAX_GST_RATE_BPS}.`
    );
  }

  const cleanExemptReason = assertOptionalWinAnsiString(input.exemptReason, 'exemptReason');
  if (input.caApproved === true) {
    if (gstRateBps === 0 && !cleanExemptReason) {
      throw new InvoicePdfError(
        'MISSING_TAX_OR_EXEMPT_REASON',
        'caApproved invoices require gstRateBps > 0 or an explicit exemptReason.'
      );
    }
    if (gstRateBps > 0 && cleanExemptReason) {
      throw new InvoicePdfError(
        'CONTRADICTORY_TAX_AND_EXEMPT_REASON',
        'caApproved invoices cannot specify both gstRateBps > 0 and an exemptReason.'
      );
    }
  }

  const lines: ComputedInvoiceLine[] = [];
  let subtotalBig = 0n;

  for (let i = 0; i < input.lineItems.length; i += 1) {
    const item = input.lineItems[i];
    if (!item || typeof item !== 'object') {
      throw new InvoicePdfError('INVALID_LINE_ITEMS', `lineItems[${i}] must be an object.`);
    }
    const description = assertNonEmptyString(item.description, `lineItems[${i}].description`);
    if (
      typeof item.quantity !== 'number' ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new InvoicePdfError(
        'INVALID_QUANTITY',
        `lineItems[${i}].quantity must be a positive safe integer.`
      );
    }
    if (
      typeof item.unitPricePaise !== 'number' ||
      !Number.isSafeInteger(item.unitPricePaise) ||
      item.unitPricePaise < 0
    ) {
      throw new InvoicePdfError(
        'INVALID_UNIT_PRICE',
        `lineItems[${i}].unitPricePaise must be a non-negative safe integer.`
      );
    }

    const lineTotalBig = BigInt(item.quantity) * BigInt(item.unitPricePaise);
    if (lineTotalBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new InvoicePdfError(
        'AMOUNT_OVERFLOW',
        `lineItems[${i}] total exceeds MAX_SAFE_INTEGER paise.`
      );
    }
    subtotalBig += lineTotalBig;
    if (subtotalBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new InvoicePdfError('AMOUNT_OVERFLOW', 'Invoice subtotal exceeds MAX_SAFE_INTEGER paise.');
    }

    let sacCode = 'PENDING_CA';
    if (item.sacCode !== undefined) {
      if (typeof item.sacCode !== 'string') {
        throw new InvoicePdfError('INVALID_SAC_CODE', `lineItems[${i}].sacCode must be a string.`);
      }
      const cleanSac = item.sacCode.trim();
      if (cleanSac.length > 0) {
        if (!SAC_6_DIGIT_REGEX.test(cleanSac)) {
          if (input.caApproved === true) {
            throw new InvoicePdfError(
              'INVALID_SAC_CODE',
              `lineItems[${i}].sacCode must be a 6-digit SAC code when caApproved is true.`
            );
          }
          sacCode = 'PENDING_CA';
        } else {
          sacCode = cleanSac;
        }
      }
    }

    if (input.caApproved === true && !SAC_6_DIGIT_REGEX.test(sacCode)) {
      throw new InvoicePdfError(
        'MISSING_SAC_CODE',
        `lineItems[${i}].sacCode must be a valid 6-digit SAC code when caApproved is true.`
      );
    }

    lines.push({
      description,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: Number(lineTotalBig),
      sacCode,
    });
  }

  const taxBig = (subtotalBig * BigInt(gstRateBps) + 5000n) / 10000n;
  const totalBig = subtotalBig + taxBig;
  if (totalBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new InvoicePdfError('AMOUNT_OVERFLOW', 'Invoice total exceeds MAX_SAFE_INTEGER paise.');
  }

  const subtotalPaise = Number(subtotalBig);
  const taxPaise = Number(taxBig);
  const totalPaise = Number(totalBig);

  const isInterState = input.isInterState === true;
  const cgstPaise = isInterState ? 0 : Math.floor(taxPaise / 2);
  const sgstPaise = isInterState ? 0 : taxPaise - cgstPaise;
  const igstPaise = isInterState ? taxPaise : 0;

  return {
    lines,
    subtotalPaise,
    gstRateBps,
    taxPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalPaise,
  };
}

/**
 * Generates an A4 GST invoice PDF (`Uint8Array`) strictly on the server using `@cantoo/pdf-lib`.
 * Stamps "DRAFT — PENDING CA TAX SIGN-OFF" visibly whenever `caApproved !== true`.
 */
export async function generateInvoicePdfBytes(
  input: GenerateInvoicePdfInput
): Promise<Uint8Array> {
  if (!input || typeof input !== 'object') {
    throw new InvoicePdfError('INVALID_INPUT', 'Invoice input must be an object.');
  }

  const invoiceNumber = assertNonEmptyString(input.invoiceNumber, 'invoiceNumber');
  const issuedAtDate = assertStrictIsoDate(input.issuedAtDate, 'issuedAtDate');
  const supplierName = assertNonEmptyString(input.supplierName, 'supplierName');
  const customerName = assertNonEmptyString(input.customerName, 'customerName');
  const placeOfSupply = assertOptionalWinAnsiString(input.placeOfSupply, 'placeOfSupply');
  const notes = assertOptionalWinAnsiString(input.notes, 'notes');
  const exemptReason = assertOptionalWinAnsiString(input.exemptReason, 'exemptReason');

  if (input.isInterState !== undefined && typeof input.isInterState !== 'boolean') {
    throw new InvoicePdfError('INVALID_INTERSTATE_FLAG', 'isInterState must be a boolean.');
  }
  const isInterState = input.isInterState === true;
  const isApproved = input.caApproved === true;

  const rawSupplierGstin = assertOptionalWinAnsiString(input.supplierGstin, 'supplierGstin');
  const supplierGstin = rawSupplierGstin ? rawSupplierGstin.toUpperCase() : 'PENDING_CA';

  const supplierAddress = assertOptionalWinAnsiString(input.supplierAddress, 'supplierAddress');

  const rawCustomerGstin = assertOptionalWinAnsiString(input.customerGstin, 'customerGstin');
  const customerGstin = rawCustomerGstin ? rawCustomerGstin.toUpperCase() : 'UNREGISTERED';

  if (isApproved) {
    if (!GSTIN_REGEX.test(supplierGstin)) {
      throw new InvoicePdfError(
        'INVALID_SUPPLIER_GSTIN',
        'caApproved invoices require a valid 15-character Indian supplier GSTIN.'
      );
    }
    if (rawCustomerGstin && !GSTIN_REGEX.test(customerGstin)) {
      throw new InvoicePdfError(
        'INVALID_CUSTOMER_GSTIN',
        'caApproved invoices with customerGstin must provide a valid 15-character Indian GSTIN.'
      );
    }
    if (!supplierAddress) {
      throw new InvoicePdfError(
        'MISSING_SUPPLIER_ADDRESS',
        'caApproved invoices require a non-empty supplierAddress.'
      );
    }
  }

  const totals = computeInvoiceTotalsPaise({
    lineItems: input.lineItems,
    gstRateBps: input.gstRateBps,
    exemptReason,
    isInterState,
    caApproved: isApproved,
  });

  const pdfDoc = await PDFDocument.create();
  const singleLineTitleInv = invoiceNumber.replace(/\s+/g, ' ');
  pdfDoc.setTitle(
    isApproved ? `Tax Invoice ${singleLineTitleInv}` : `${DRAFT_TAX_BANNER} - ${singleLineTitleInv}`
  );
  pdfDoc.setCreator('AtithiOps Billing');
  pdfDoc.setProducer('@cantoo/pdf-lib');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const marginX = 42;
  const contentWidth = A4_WIDTH_PT - marginX * 2;
  const bottomMargin = 58;
  const descColWidth = 228;
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.8, 0.84, 0.88);
  const draftBg = rgb(1, 0.95, 0.78);
  const draftBorder = rgb(0.71, 0.33, 0.04);
  const draftInk = rgb(0.57, 0.25, 0.05);

  const pages: PDFPage[] = [];
  const firstPage = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  let page: PDFPage = firstPage;
  let y = A4_HEIGHT_PT - 42;

  const drawDraftBanner = () => {
    page.drawRectangle({
      x: marginX,
      y: y - 28,
      width: contentWidth,
      height: 28,
      color: draftBg,
      borderColor: draftBorder,
      borderWidth: 1.2,
    });
    page.drawText(DRAFT_TAX_BANNER, {
      x: marginX + 12,
      y: y - 18,
      size: 10.5,
      font: fontBold,
      color: draftInk,
    });
    y -= 42;
  };

  const drawTableHeader = () => {
    const headerH = 22;
    page.drawRectangle({
      x: marginX,
      y: y - headerH,
      width: contentWidth,
      height: headerH,
      color: rgb(0.95, 0.96, 0.98),
      borderColor: border,
      borderWidth: 0.75,
    });
    page.drawText('Description', { x: marginX + 8, y: y - 15, size: 9, font: fontBold, color: ink });
    page.drawText('SAC', { x: marginX + 245, y: y - 15, size: 9, font: fontBold, color: ink });
    page.drawText('Qty', { x: marginX + 315, y: y - 15, size: 9, font: fontBold, color: ink });
    page.drawText('Rate', { x: marginX + 355, y: y - 15, size: 9, font: fontBold, color: ink });
    page.drawText('Amount', { x: marginX + 435, y: y - 15, size: 9, font: fontBold, color: ink });
    y -= headerH;
  };

  const addBarePage = (isFirst: boolean) => {
    page = isFirst ? firstPage : pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    pages.push(page);
    y = A4_HEIGHT_PT - 42;
    if (!isApproved) {
      drawDraftBanner();
    }
  };

  /** Truncates text to fit strictly on a single line within `maxWidth` points. */
  const truncateToSingleLine = (
    text: string,
    font: PDFFont,
    fontSize: number,
    maxWidth: number
  ): string => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (font.widthOfTextAtSize(clean, fontSize) <= maxWidth) return clean;
    const ellipsis = '...';
    let out = clean;
    while (out.length > 0 && font.widthOfTextAtSize(`${out}${ellipsis}`, fontSize) > maxWidth) {
      out = out.slice(0, -1);
    }
    return `${out}${ellipsis}`;
  };

  /** Compact single-line continuation banner (never wraps into multi-page headers, always keeps suffix) (A-02). */
  const drawContinuationBanner = (labelPrefix: string, suffix = ' (cont.)') => {
    const maxWidth = contentWidth - 135;
    const suffixWidth = fontBold.widthOfTextAtSize(suffix, 9.5);
    const shortPrefix = truncateToSingleLine(
      labelPrefix,
      fontBold,
      9.5,
      Math.max(40, maxWidth - suffixWidth)
    );
    const bannerY = y - 12;
    page.drawText(`${shortPrefix}${suffix}`, {
      x: marginX,
      y: bannerY,
      size: 9.5,
      font: fontBold,
      color: ink,
    });
    page.drawText(`Date: ${issuedAtDate}`, {
      x: A4_WIDTH_PT - marginX - 125,
      y: bannerY,
      size: 9,
      font: fontRegular,
      color: muted,
    });
    y -= 24;
  };

  const ensureHeaderRoom = (requiredHeight: number, continuationTitle: string) => {
    if (y - requiredHeight < bottomMargin) {
      addBarePage(false);
      drawContinuationBanner(continuationTitle);
    }
  };

  const startNewPage = (isFirst: boolean) => {
    addBarePage(isFirst);

    if (isFirst) {
      const headingLeft = isApproved ? 'TAX INVOICE' : 'DRAFT INVOICE (UNAPPROVED)';
      const rightColX = A4_WIDTH_PT - marginX - 185;
      const rightColWidth = 185;

      page.drawText(headingLeft, {
        x: marginX,
        y: y - 16,
        size: isApproved ? 18 : 15,
        font: fontBold,
        color: ink,
      });

      const invLines = wrapTextToWidth(`Invoice No: ${invoiceNumber}`, fontBold, 9.5, rightColWidth);
      let invY = y - 10;
      const firstBlockTop = y;
      let spilledInv = false;
      for (const invLine of invLines) {
        if (invY - 12 < bottomMargin) {
          addBarePage(false);
          invY = y - 12;
          spilledInv = true;
        }
        page.drawText(invLine, {
          x: spilledInv ? marginX : rightColX,
          y: invY,
          size: 9.5,
          font: fontBold,
          color: ink,
        });
        invY -= 12;
      }
      if (invY - 12 < bottomMargin) {
        addBarePage(false);
        invY = y - 12;
        spilledInv = true;
      }
      page.drawText(`Date: ${issuedAtDate}`, {
        x: spilledInv ? marginX : rightColX,
        y: invY,
        size: 9,
        font: fontRegular,
        color: muted,
      });
      y = spilledInv ? invY - 14 : Math.min(firstBlockTop - 40, invY - 14);

      ensureHeaderRoom(32, 'Invoice Header');
      page.drawLine({
        start: { x: marginX, y },
        end: { x: A4_WIDTH_PT - marginX, y },
        thickness: 1,
        color: border,
      });
      y -= 18;

      const colWidth = contentWidth / 2 - 12;
      const colMid = marginX + contentWidth / 2 + 8;
      ensureHeaderRoom(28, 'Invoice Parties');
      page.drawText('SUPPLIER', { x: marginX, y, size: 8, font: fontBold, color: muted });
      page.drawText('BILL TO', { x: colMid, y, size: 8, font: fontBold, color: muted });
      y -= 14;

      const supNameLines = wrapTextToWidth(supplierName, fontBold, 10, colWidth);
      const custNameLines = wrapTextToWidth(customerName, fontBold, 10, colWidth);
      const nameRows = Math.max(supNameLines.length, custNameLines.length);
      for (let nr = 0; nr < nameRows; nr += 1) {
        ensureHeaderRoom(15, 'Invoice Parties');
        if (supNameLines[nr]) {
          page.drawText(supNameLines[nr], { x: marginX, y, size: 10, font: fontBold, color: ink });
        }
        if (custNameLines[nr]) {
          page.drawText(custNameLines[nr], { x: colMid, y, size: 10, font: fontBold, color: ink });
        }
        y -= 13;
      }

      ensureHeaderRoom(14, 'Invoice Parties');
      drawFittedText(
        page,
        `GSTIN: ${supplierGstin}`,
        marginX,
        y,
        colWidth,
        fontRegular,
        8.5,
        muted,
        'supplierGstin'
      );
      drawFittedText(
        page,
        `GSTIN: ${customerGstin}`,
        colMid,
        y,
        colWidth,
        fontRegular,
        8.5,
        muted,
        'customerGstin'
      );
      y -= 12;

      const addrLines = supplierAddress
        ? wrapTextToWidth(supplierAddress, fontRegular, 8.5, colWidth)
        : [];
      const posLines = placeOfSupply
        ? wrapTextToWidth(`Place of Supply: ${placeOfSupply}`, fontRegular, 8.5, colWidth)
        : [];
      const metaRows = Math.max(addrLines.length, posLines.length);
      for (let m = 0; m < metaRows; m += 1) {
        ensureHeaderRoom(13, 'Invoice Parties');
        if (addrLines[m]) {
          page.drawText(addrLines[m], { x: marginX, y, size: 8.5, font: fontRegular, color: muted });
        }
        if (posLines[m]) {
          page.drawText(posLines[m], { x: colMid, y, size: 8.5, font: fontRegular, color: muted });
        }
        y -= 11;
      }
      y -= 10;

      // Ensure table header + at least one line item fit before starting the table
      ensureHeaderRoom(48, `Invoice ${singleLineTitleInv}`);
    } else {
      drawContinuationBanner(`Invoice ${singleLineTitleInv}`);
    }
  };

  startNewPage(true);
  drawTableHeader();

  // Render every line item across pages — splitting even multi-page single descriptions cleanly (P1-01)
  const lineStep = 11.5;
  const rowPadTop = 14;
  const rowPadBottom = 8;

  for (const line of totals.lines) {
    const wrappedDesc = wrapTextToWidth(line.description, fontRegular, 9, descColWidth);
    let lineIndex = 0;
    let isFirstChunk = true;

    while (lineIndex < wrappedDesc.length) {
      const minChunkHeight = Math.max(isFirstChunk ? 22 : 18, rowPadTop + rowPadBottom);
      if (y - minChunkHeight < bottomMargin) {
        startNewPage(false);
        drawTableHeader();
      }
      // Recheck remaining height after any continuation banner + table header (A-02)
      if (y - minChunkHeight < bottomMargin) {
        throw new InvoicePdfError(
          'PAGE_LAYOUT_OVERFLOW',
          'Insufficient vertical page space remaining after drawing continuation header.'
        );
      }
      const usableHeight = y - bottomMargin - rowPadBottom - 4;
      let maxLinesHere = Math.max(1, Math.floor(usableHeight / lineStep));
      while (
        maxLinesHere > 1 &&
        y - Math.max(isFirstChunk ? 22 : 18, maxLinesHere * lineStep + rowPadBottom + 3) <
          bottomMargin
      ) {
        maxLinesHere -= 1;
      }
      const chunk = wrappedDesc.slice(lineIndex, lineIndex + maxLinesHere);
      const chunkH = Math.max(isFirstChunk ? 22 : 18, chunk.length * lineStep + rowPadBottom + 3);

      for (let ci = 0; ci < chunk.length; ci += 1) {
        page.drawText(chunk[ci], {
          x: marginX + 8,
          y: y - rowPadTop - ci * lineStep,
          size: 9,
          font: fontRegular,
          color: ink,
        });
      }

      if (isFirstChunk) {
        drawFittedText(
          page,
          line.sacCode,
          marginX + 245,
          y - rowPadTop,
          64,
          fontRegular,
          8,
          muted,
          'sacCode'
        );
        drawFittedText(
          page,
          String(line.quantity),
          marginX + 315,
          y - rowPadTop,
          36,
          fontRegular,
          9,
          ink,
          'quantity'
        );
        drawFittedText(
          page,
          formatInrFromPaise(line.unitPricePaise),
          marginX + 355,
          y - rowPadTop,
          74,
          fontRegular,
          9,
          ink,
          'unitPrice'
        );
        drawFittedText(
          page,
          formatInrFromPaise(line.lineTotalPaise),
          marginX + 435,
          y - rowPadTop,
          contentWidth - 441,
          fontRegular,
          9,
          ink,
          'lineTotal'
        );
      }

      y -= chunkH;
      const isLastChunk = lineIndex + chunk.length >= wrappedDesc.length;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: A4_WIDTH_PT - marginX, y },
        thickness: isLastChunk ? 0.5 : 0.25,
        color: border,
      });
      lineIndex += chunk.length;
      isFirstChunk = false;
    }
  }

  // Ensure enough room for totals summary + optional exempt reason
  const summaryRequiredHeight = 96 + (exemptReason ? 16 : 0);
  if (y - summaryRequiredHeight < bottomMargin) {
    startNewPage(false);
  }

  y -= 18;
  const summaryLabelX = marginX + 290;
  const summaryValueX = marginX + 415;
  const summaryValueWidth = contentWidth - 419;
  const gstPct = `${(totals.gstRateBps / 100).toFixed(2)}%`;

  const drawSummaryRow = (label: string, value: string, bold = false) => {
    page.drawText(label, {
      x: summaryLabelX,
      y,
      size: bold ? 10 : 9,
      font: bold ? fontBold : fontRegular,
      color: bold ? ink : muted,
    });
    drawFittedText(
      page,
      value,
      summaryValueX,
      y,
      summaryValueWidth,
      bold ? fontBold : fontRegular,
      bold ? 10 : 9,
      ink,
      label
    );
    y -= 16;
  };

  drawSummaryRow('Subtotal', formatInrFromPaise(totals.subtotalPaise));
  if (isInterState) {
    drawSummaryRow(`IGST (${gstPct})`, formatInrFromPaise(totals.igstPaise));
  } else {
    const halfPct = `${(totals.gstRateBps / 200).toFixed(2)}%`;
    drawSummaryRow(`CGST (${halfPct})`, formatInrFromPaise(totals.cgstPaise));
    drawSummaryRow(`SGST (${halfPct})`, formatInrFromPaise(totals.sgstPaise));
  }
  page.drawLine({
    start: { x: summaryLabelX, y: y + 6 },
    end: { x: A4_WIDTH_PT - marginX, y: y + 6 },
    thickness: 1,
    color: ink,
  });
  y -= 4;
  drawSummaryRow('Grand Total', formatInrFromPaise(totals.totalPaise), true);

  if (exemptReason) {
    y -= 8;
    const exemptLines = wrapTextToWidth(`Exempt Reason: ${exemptReason}`, fontRegular, 8, contentWidth);
    for (const eLine of exemptLines) {
      if (y - 11 < bottomMargin) startNewPage(false);
      page.drawText(eLine, { x: marginX, y, size: 8, font: fontRegular, color: muted });
      y -= 11;
    }
  }

  if (notes) {
    y -= 10;
    const noteLines = wrapTextToWidth(`Notes: ${notes}`, fontRegular, 8, contentWidth);
    for (const nLine of noteLines) {
      if (y - 11 < bottomMargin) startNewPage(false);
      page.drawText(nLine, { x: marginX, y, size: 8, font: fontRegular, color: muted });
      y -= 11;
    }
  }

  // Stamp footer honesty line + "Page X of Y" on EVERY page
  const totalPages = pages.length;
  const footerText = isApproved
    ? 'CA-approved tax invoice. Amounts computed in integer paise.'
    : `${DRAFT_TAX_BANNER} - Not valid as a final GST tax invoice.`;
  for (let idx = 0; idx < totalPages; idx += 1) {
    const p = pages[idx];
    p.drawText(footerText, {
      x: marginX,
      y: 34,
      size: 8,
      font: fontRegular,
      color: isApproved ? muted : draftInk,
    });
    p.drawText(`Page ${idx + 1} of ${totalPages}`, {
      x: A4_WIDTH_PT - marginX - 60,
      y: 34,
      size: 8,
      font: fontBold,
      color: muted,
    });
  }

  return pdfDoc.save({ useObjectStreams: false });
}
