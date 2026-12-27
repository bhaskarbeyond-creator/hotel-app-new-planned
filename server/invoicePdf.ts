/**
 * AtithiOps V14.45.1 — Hardened Server-Only GST Invoice PDF Generator (`@cantoo/pdf-lib`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Multi-page A4 pagination with repeated column headers & `Page X of Y` footer (P1-01)
 * - Explicit `UNSUPPORTED_FONT_GLYPHS` error on non-Latin characters without custom font (P1-02)
 * - Strict `caApproved: true` gate requiring GSTIN, supplierAddress, 6-digit SAC, rate/exemptReason, valid ISO date (P1-03)
 * - Word-wrapping inside description column using `font.widthOfTextAtSize` (P2-01)
 * - Strict calendar ISO date validation & structured type errors (P2-02)
 * - Pure integer-paise arithmetic (zero floating-point rounding errors)
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';

export const DRAFT_TAX_BANNER = 'DRAFT — PENDING CA TAX SIGN-OFF';
export const MAX_GST_RATE_BPS = 2800; // 28.00%
export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;

const SAC_6_DIGIT_REGEX = /^\d{6}$/;
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const UNSUPPORTED_WINANSI_REGEX = /[^\x20-\x7E\u2014]/;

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
  const normalized = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/₹/g, 'Rs. ').trim();
  if (UNSUPPORTED_WINANSI_REGEX.test(normalized)) {
    throw new InvoicePdfError(
      'UNSUPPORTED_FONT_GLYPHS',
      `Field "${field}" contains non-Latin characters unsupported by the default WinAnsi font. Provide ASCII/Latin text or embed a Unicode font.`
    );
  }
  return normalized;
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new InvoicePdfError('INVALID_INPUT', `${field} must be a non-empty string.`);
  }
  return assertWinAnsiText(value, field);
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

function formatInrFromPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const rupeeStr = String(rupees).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}Rs. ${rupeeStr}.${rem}`;
}

/** Wraps text across multiple lines within `maxWidth` points using font metrics. */
function wrapTextToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  if (text.length === 0) return [''];
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  const pushOversizedWord = (word: string) => {
    let chunk = '';
    for (const ch of word) {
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

  for (const word of words) {
    if (!current) {
      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        current = word;
      } else {
        pushOversizedWord(word);
      }
      continue;
    }
    const candidate = `${current} ${word}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        current = word;
      } else {
        current = '';
        pushOversizedWord(word);
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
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

  if (input.caApproved === true && gstRateBps === 0) {
    if (typeof input.exemptReason !== 'string' || input.exemptReason.trim().length === 0) {
      throw new InvoicePdfError(
        'MISSING_TAX_OR_EXEMPT_REASON',
        'caApproved invoices require gstRateBps > 0 or an explicit exemptReason.'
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
  const placeOfSupply =
    input.placeOfSupply !== undefined
      ? assertWinAnsiText(
          typeof input.placeOfSupply === 'string' ? input.placeOfSupply : '',
          'placeOfSupply'
        )
      : undefined;
  const notes =
    input.notes !== undefined
      ? assertWinAnsiText(typeof input.notes === 'string' ? input.notes : '', 'notes')
      : undefined;
  const exemptReason =
    input.exemptReason !== undefined
      ? assertWinAnsiText(
          typeof input.exemptReason === 'string' ? input.exemptReason : '',
          'exemptReason'
        )
      : undefined;

  if (input.isInterState !== undefined && typeof input.isInterState !== 'boolean') {
    throw new InvoicePdfError('INVALID_INTERSTATE_FLAG', 'isInterState must be a boolean.');
  }
  const isInterState = input.isInterState === true;
  const isApproved = input.caApproved === true;

  let supplierGstin = 'PENDING_CA';
  if (input.supplierGstin !== undefined) {
    if (typeof input.supplierGstin !== 'string') {
      throw new InvoicePdfError('INVALID_GSTIN', 'supplierGstin must be a string.');
    }
    const clean = assertWinAnsiText(input.supplierGstin, 'supplierGstin').toUpperCase();
    if (clean.length > 0) supplierGstin = clean;
  }

  let supplierAddress: string | undefined;
  if (input.supplierAddress !== undefined) {
    if (typeof input.supplierAddress !== 'string') {
      throw new InvoicePdfError('INVALID_ADDRESS', 'supplierAddress must be a string.');
    }
    const clean = assertWinAnsiText(input.supplierAddress, 'supplierAddress');
    if (clean.length > 0) supplierAddress = clean;
  }

  let customerGstin = 'UNREGISTERED';
  if (input.customerGstin !== undefined) {
    if (typeof input.customerGstin !== 'string') {
      throw new InvoicePdfError('INVALID_GSTIN', 'customerGstin must be a string.');
    }
    const clean = assertWinAnsiText(input.customerGstin, 'customerGstin').toUpperCase();
    if (clean.length > 0) customerGstin = clean;
  }

  if (isApproved) {
    if (!GSTIN_REGEX.test(supplierGstin)) {
      throw new InvoicePdfError(
        'INVALID_SUPPLIER_GSTIN',
        'caApproved invoices require a valid 15-character Indian supplier GSTIN.'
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
  pdfDoc.setTitle(
    isApproved ? `Tax Invoice ${invoiceNumber}` : `${DRAFT_TAX_BANNER} - ${invoiceNumber}`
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

  const startNewPage = (isFirst: boolean) => {
    page = isFirst ? firstPage : pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    pages.push(page);
    y = A4_HEIGHT_PT - 42;

    if (!isApproved) {
      drawDraftBanner();
    }

    if (isFirst) {
      page.drawText(isApproved ? 'TAX INVOICE' : 'DRAFT INVOICE (UNAPPROVED)', {
        x: marginX,
        y: y - 16,
        size: 18,
        font: fontBold,
        color: ink,
      });
      page.drawText(`Invoice No: ${invoiceNumber}`, {
        x: A4_WIDTH_PT - marginX - 180,
        y: y - 10,
        size: 10,
        font: fontBold,
        color: ink,
      });
      page.drawText(`Date: ${issuedAtDate}`, {
        x: A4_WIDTH_PT - marginX - 180,
        y: y - 24,
        size: 9,
        font: fontRegular,
        color: muted,
      });
      y -= 44;

      page.drawLine({
        start: { x: marginX, y },
        end: { x: A4_WIDTH_PT - marginX, y },
        thickness: 1,
        color: border,
      });
      y -= 18;

      const colMid = marginX + contentWidth / 2 + 8;
      page.drawText('SUPPLIER', { x: marginX, y, size: 8, font: fontBold, color: muted });
      page.drawText('BILL TO', { x: colMid, y, size: 8, font: fontBold, color: muted });
      y -= 14;
      page.drawText(supplierName, { x: marginX, y, size: 10.5, font: fontBold, color: ink });
      page.drawText(customerName, { x: colMid, y, size: 10.5, font: fontBold, color: ink });
      y -= 13;

      page.drawText(`GSTIN: ${supplierGstin}`, { x: marginX, y, size: 8.5, font: fontRegular, color: muted });
      page.drawText(`GSTIN: ${customerGstin}`, { x: colMid, y, size: 8.5, font: fontRegular, color: muted });
      y -= 12;

      const addrLines = supplierAddress ? wrapTextToWidth(supplierAddress, fontRegular, 8.5, contentWidth / 2 - 12) : [];
      const posLines = placeOfSupply ? wrapTextToWidth(`Place of Supply: ${placeOfSupply}`, fontRegular, 8.5, contentWidth / 2 - 12) : [];
      const metaRows = Math.max(addrLines.length, posLines.length);
      for (let m = 0; m < metaRows; m += 1) {
        if (addrLines[m]) {
          page.drawText(addrLines[m], { x: marginX, y, size: 8.5, font: fontRegular, color: muted });
        }
        if (posLines[m]) {
          page.drawText(posLines[m], { x: colMid, y, size: 8.5, font: fontRegular, color: muted });
        }
        y -= 11;
      }
      y -= 10;
    } else {
      page.drawText(`Invoice No: ${invoiceNumber} (continued)`, {
        x: marginX,
        y: y - 12,
        size: 11,
        font: fontBold,
        color: ink,
      });
      page.drawText(`Date: ${issuedAtDate}`, {
        x: A4_WIDTH_PT - marginX - 130,
        y: y - 12,
        size: 9,
        font: fontRegular,
        color: muted,
      });
      y -= 26;
    }
  };

  startNewPage(true);
  drawTableHeader();

  // Render every single line item across pages with wrapped description text
  for (const line of totals.lines) {
    const wrappedDesc = wrapTextToWidth(line.description, fontRegular, 9, descColWidth);
    const rowH = Math.max(22, wrappedDesc.length * 11.5 + 9);

    if (y - rowH < bottomMargin) {
      startNewPage(false);
      drawTableHeader();
    }

    page.drawLine({
      start: { x: marginX, y: y - rowH },
      end: { x: A4_WIDTH_PT - marginX, y: y - rowH },
      thickness: 0.5,
      color: border,
    });

    for (let li = 0; li < wrappedDesc.length; li += 1) {
      page.drawText(wrappedDesc[li], {
        x: marginX + 8,
        y: y - 14 - li * 11.5,
        size: 9,
        font: fontRegular,
        color: ink,
      });
    }
    page.drawText(line.sacCode, { x: marginX + 245, y: y - 14, size: 8, font: fontRegular, color: muted });
    page.drawText(String(line.quantity), { x: marginX + 315, y: y - 14, size: 9, font: fontRegular, color: ink });
    page.drawText(formatInrFromPaise(line.unitPricePaise), {
      x: marginX + 355,
      y: y - 14,
      size: 9,
      font: fontRegular,
      color: ink,
    });
    page.drawText(formatInrFromPaise(line.lineTotalPaise), {
      x: marginX + 435,
      y: y - 14,
      size: 9,
      font: fontRegular,
      color: ink,
    });

    y -= rowH;
  }

  // Ensure enough room for totals summary + optional exempt reason + notes
  const summaryRequiredHeight = 96 + (exemptReason ? 16 : 0) + (notes ? 28 : 0);
  if (y - summaryRequiredHeight < bottomMargin) {
    startNewPage(false);
  }

  y -= 18;
  const summaryLabelX = marginX + 295;
  const summaryValueX = marginX + 420;
  const gstPct = `${(totals.gstRateBps / 100).toFixed(2)}%`;

  const drawSummaryRow = (label: string, value: string, bold = false) => {
    page.drawText(label, {
      x: summaryLabelX,
      y,
      size: bold ? 10 : 9,
      font: bold ? fontBold : fontRegular,
      color: bold ? ink : muted,
    });
    page.drawText(value, {
      x: summaryValueX,
      y,
      size: bold ? 10 : 9,
      font: bold ? fontBold : fontRegular,
      color: ink,
    });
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
    page.drawText(`Exempt Reason: ${exemptReason}`, {
      x: marginX,
      y,
      size: 8,
      font: fontRegular,
      color: muted,
    });
    y -= 12;
  }

  if (notes) {
    y -= 10;
    const noteLines = wrapTextToWidth(`Notes: ${notes}`, fontRegular, 8, contentWidth);
    for (const nLine of noteLines) {
      if (y < bottomMargin) {
        startNewPage(false);
      }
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
