/**
 * AtithiOps V14.45 — Server-Only GST Invoice PDF Generator (`@cantoo/pdf-lib`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Pure integer-paise arithmetic (zero floating-point rounding errors)
 * - Honesty invariant: stamps "DRAFT — PENDING CA TAX SIGN-OFF" whenever `caApproved !== true`
 * - Never fabricates unverified SAC codes or GST rates
 */

import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

export const DRAFT_TAX_BANNER = 'DRAFT — PENDING CA TAX SIGN-OFF';
export const MAX_GST_RATE_BPS = 2800; // 28.00%
export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;

const SAC_6_DIGIT_REGEX = /^\d{6}$/;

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
  readonly customerName: string;
  readonly customerGstin?: string;
  readonly placeOfSupply?: string;
  readonly isInterState?: boolean;
  readonly gstRateBps?: number;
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

function toSafeWinAnsi(raw: string): string {
  // Keep printable ASCII + WinAnsi em-dash (U+2014) so Helvetica encoding never throws
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E\u2014]/g, '')
    .trim();
}

function formatInrFromPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const rupeeStr = String(rupees).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}Rs. ${rupeeStr}.${rem}`;
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

/**
 * Pure integer-paise invoice math (BigInt half-up rounding for basis-point GST).
 * Throws explicit Error on negative, non-integer, unsafe, or empty inputs.
 */
export function computeInvoiceTotalsPaise(input: {
  readonly lineItems: readonly InvoiceLineItem[];
  readonly gstRateBps?: number;
  readonly isInterState?: boolean;
  readonly caApproved?: boolean;
}): InvoiceTotals {
  if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
    throw new Error('lineItems must contain at least one item.');
  }

  const gstRateBps = input.gstRateBps ?? 0;
  if (
    typeof gstRateBps !== 'number' ||
    !Number.isSafeInteger(gstRateBps) ||
    gstRateBps < 0 ||
    gstRateBps > MAX_GST_RATE_BPS
  ) {
    throw new Error(`gstRateBps must be a safe integer between 0 and ${MAX_GST_RATE_BPS}.`);
  }

  const lines: ComputedInvoiceLine[] = [];
  let subtotalBig = 0n;

  for (let i = 0; i < input.lineItems.length; i += 1) {
    const item = input.lineItems[i];
    if (!item || typeof item !== 'object') {
      throw new Error(`lineItems[${i}] must be an object.`);
    }
    const description = assertNonEmptyString(item.description, `lineItems[${i}].description`);
    if (
      typeof item.quantity !== 'number' ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new Error(`lineItems[${i}].quantity must be a positive safe integer.`);
    }
    if (
      typeof item.unitPricePaise !== 'number' ||
      !Number.isSafeInteger(item.unitPricePaise) ||
      item.unitPricePaise < 0
    ) {
      throw new Error(`lineItems[${i}].unitPricePaise must be a non-negative safe integer.`);
    }

    const lineTotalBig = BigInt(item.quantity) * BigInt(item.unitPricePaise);
    if (lineTotalBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`lineItems[${i}] total exceeds MAX_SAFE_INTEGER paise.`);
    }
    subtotalBig += lineTotalBig;
    if (subtotalBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('Invoice subtotal exceeds MAX_SAFE_INTEGER paise.');
    }

    let sacCode = input.caApproved === true ? 'UNSPECIFIED' : 'PENDING_CA';
    if (item.sacCode !== undefined) {
      const cleanSac = item.sacCode.trim();
      if (cleanSac.length > 0) {
        if (input.caApproved === true && !SAC_6_DIGIT_REGEX.test(cleanSac)) {
          throw new Error(`lineItems[${i}].sacCode must be a 6-digit SAC code when caApproved is true.`);
        }
        sacCode = SAC_6_DIGIT_REGEX.test(cleanSac) ? cleanSac : 'PENDING_CA';
      }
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
    throw new Error('Invoice total exceeds MAX_SAFE_INTEGER paise.');
  }

  const subtotalPaise = Number(subtotalBig);
  const taxPaise = Number(taxBig);
  const totalPaise = Number(totalBig);

  const cgstPaise = input.isInterState ? 0 : Math.floor(taxPaise / 2);
  const sgstPaise = input.isInterState ? 0 : taxPaise - cgstPaise;
  const igstPaise = input.isInterState ? taxPaise : 0;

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
  const invoiceNumber = assertNonEmptyString(input.invoiceNumber, 'invoiceNumber');
  const issuedAtDate = assertNonEmptyString(input.issuedAtDate, 'issuedAtDate');
  const supplierName = assertNonEmptyString(input.supplierName, 'supplierName');
  const customerName = assertNonEmptyString(input.customerName, 'customerName');

  const isApproved = input.caApproved === true;
  const totals = computeInvoiceTotalsPaise({
    lineItems: input.lineItems,
    gstRateBps: input.gstRateBps,
    isInterState: input.isInterState,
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

  const page = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  const marginX = 42;
  const contentWidth = A4_WIDTH_PT - marginX * 2;
  let y = A4_HEIGHT_PT - 42;

  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.8, 0.84, 0.88);
  const draftBg = rgb(1, 0.95, 0.78);
  const draftBorder = rgb(0.71, 0.33, 0.04);
  const draftInk = rgb(0.57, 0.25, 0.05);

  if (!isApproved) {
    page.drawRectangle({
      x: marginX,
      y: y - 30,
      width: contentWidth,
      height: 30,
      color: draftBg,
      borderColor: draftBorder,
      borderWidth: 1.2,
    });
    page.drawText(DRAFT_TAX_BANNER, {
      x: marginX + 12,
      y: y - 20,
      size: 11,
      font: fontBold,
      color: draftInk,
    });
    y -= 48;
  }

  // Document heading
  page.drawText(isApproved ? 'TAX INVOICE' : 'DRAFT INVOICE (UNAPPROVED)', {
    x: marginX,
    y: y - 16,
    size: 18,
    font: fontBold,
    color: ink,
  });
  page.drawText(`Invoice No: ${toSafeWinAnsi(invoiceNumber)}`, {
    x: A4_WIDTH_PT - marginX - 180,
    y: y - 10,
    size: 10,
    font: fontBold,
    color: ink,
  });
  page.drawText(`Date: ${toSafeWinAnsi(issuedAtDate)}`, {
    x: A4_WIDTH_PT - marginX - 180,
    y: y - 24,
    size: 9,
    font: fontRegular,
    color: muted,
  });
  y -= 44;

  // Divider
  page.drawLine({
    start: { x: marginX, y },
    end: { x: A4_WIDTH_PT - marginX, y },
    thickness: 1,
    color: border,
  });
  y -= 20;

  // Supplier & customer blocks
  const colMid = marginX + contentWidth / 2 + 8;
  page.drawText('SUPPLIER', { x: marginX, y, size: 8, font: fontBold, color: muted });
  page.drawText('BILL TO', { x: colMid, y, size: 8, font: fontBold, color: muted });
  y -= 14;
  page.drawText(toSafeWinAnsi(supplierName), { x: marginX, y, size: 11, font: fontBold, color: ink });
  page.drawText(toSafeWinAnsi(customerName), { x: colMid, y, size: 11, font: fontBold, color: ink });
  y -= 14;

  const supplierGstinLabel = input.supplierGstin ? toSafeWinAnsi(input.supplierGstin) : 'PENDING_CA';
  const customerGstinLabel = input.customerGstin ? toSafeWinAnsi(input.customerGstin) : 'UNREGISTERED';
  page.drawText(`GSTIN: ${supplierGstinLabel}`, { x: marginX, y, size: 9, font: fontRegular, color: muted });
  page.drawText(`GSTIN: ${customerGstinLabel}`, { x: colMid, y, size: 9, font: fontRegular, color: muted });
  y -= 13;

  if (input.placeOfSupply) {
    page.drawText(`Place of Supply: ${toSafeWinAnsi(input.placeOfSupply)}`, {
      x: colMid,
      y,
      size: 9,
      font: fontRegular,
      color: muted,
    });
  }
  y -= 24;

  // Table header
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

  // Line items (integer-paise values only)
  for (const line of totals.lines) {
    if (y < 140) break;
    const rowH = 22;
    page.drawLine({
      start: { x: marginX, y: y - rowH },
      end: { x: A4_WIDTH_PT - marginX, y: y - rowH },
      thickness: 0.5,
      color: border,
    });
    const desc = toSafeWinAnsi(line.description).slice(0, 44);
    page.drawText(desc, { x: marginX + 8, y: y - 15, size: 9, font: fontRegular, color: ink });
    page.drawText(line.sacCode, { x: marginX + 245, y: y - 15, size: 8, font: fontRegular, color: muted });
    page.drawText(String(line.quantity), { x: marginX + 315, y: y - 15, size: 9, font: fontRegular, color: ink });
    page.drawText(formatInrFromPaise(line.unitPricePaise), {
      x: marginX + 355,
      y: y - 15,
      size: 9,
      font: fontRegular,
      color: ink,
    });
    page.drawText(formatInrFromPaise(line.lineTotalPaise), {
      x: marginX + 435,
      y: y - 15,
      size: 9,
      font: fontRegular,
      color: ink,
    });
    y -= rowH;
  }

  y -= 18;
  const summaryLabelX = marginX + 300;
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
  if (input.isInterState) {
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

  if (input.notes) {
    y -= 16;
    page.drawText(`Notes: ${toSafeWinAnsi(input.notes).slice(0, 120)}`, {
      x: marginX,
      y,
      size: 8,
      font: fontRegular,
      color: muted,
    });
  }

  // Footer honesty line
  page.drawText(
    isApproved
      ? 'CA-approved tax invoice. Amounts computed in integer paise.'
      : `${DRAFT_TAX_BANNER} - Not valid as a final GST tax invoice.`,
    {
      x: marginX,
      y: 36,
      size: 8,
      font: fontRegular,
      color: isApproved ? muted : draftInk,
    }
  );

  // Use uncompressed content streams only? Keep standard pdf-lib save (with useObjectStreams: false for broad viewer compatibility)
  return pdfDoc.save({ useObjectStreams: false });
}
