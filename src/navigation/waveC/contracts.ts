import * as z from 'zod/mini';
import type { AppSurface } from '../types';

export type WaveCShell = 'content' | 'table' | 'queue' | 'intake' | 'metric' | 'preference';
export type WaveCPhase = 'C0' | 'C1' | 'C2' | 'RESIDUAL';
export const WAVE_C_LOCALES = ['en', 'te', 'hi', 'ta', 'kn'] as const;
export type WaveCLocale = typeof WAVE_C_LOCALES[number];
export const MAX_PAISE = 999999999999999999n;
export const paiseSchema = z.string().check(z.refine((v) => /^(0|[1-9][0-9]{0,17})$/.test(v) && BigInt(v) <= MAX_PAISE));
export const safeTextSchema = z.string().check(z.refine((s) => s.length > 0 && s.length <= 240 && !/[\p{Cc}\p{Cf}]/u.test(s) &&
  !/(?:\b[A-Z]{5}\d{4}[A-Z]\b|\b\d{12}\b|\b[6-9]\d{9}\b|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|-?\d{1,3}\.\d{3,}\s*[,/]\s*-?\d{1,3}\.\d{3,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.)/iu.test(s.normalize('NFKC'))));
export const refSchema = z.string().check(z.refine((s) => /^[A-Za-z]{2,12}-[A-F0-9]{4,16}$/i.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)));
export const statusSchema = z.string().check(z.refine((s) => /^[A-Z][A-Z0-9_-]{0,48}$/.test(s)));
export const dateSchema = z.string().check(z.refine((s) => /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?$/.test(s) && Number.isFinite(Date.parse(s))));
export const countSchema = z.number().check(z.int(), z.minimum(0), z.maximum(1_000_000_000));

export type FieldKind = 'ref' | 'csv' | 'digest' | 'status' | 'date' | 'text' | 'count' | 'paise' | 'boolean' | 'band';
export interface FieldContract { readonly key: string; readonly kind: FieldKind; readonly label: string; readonly mobile: 'primary' | 'detail' | 'hidden'; readonly required?: boolean }
export interface WaveCContract {
  readonly id: string; readonly surface: AppSurface; readonly shell: WaveCShell; readonly phase: WaveCPhase;
  readonly fields: readonly FieldContract[];
  /** Explicitly proposed, not a claim of a mounted endpoint. */
  readonly requiredRoute?: string;
  readonly binding?: string;
  readonly contentHash?: string;
  readonly signature?: string;
  readonly approvalRef?: 'PENDING_LEGAL_COPY_REVIEW';
}
export interface LocalCopy { readonly title: string; readonly description: string; readonly paragraphs?: readonly string[] }
export type WaveCDictionary = Readonly<Record<string, LocalCopy>>;
export type CellValue = string | number | boolean | null;
export type Row = Readonly<Record<string, CellValue>>;
export interface DataPage { readonly items: readonly Row[]; readonly nextCursor: string | null }
export interface DecisionEvidence { readonly ref: string; readonly version: number; readonly makerIsCurrentUser: boolean; readonly before: readonly Row[]; readonly after: readonly Row[]; readonly amount_paise: string }
export const decisionSchema = z.strictObject({ ref: refSchema, version: countSchema, decision: z.enum(['APPROVED','REJECTED']), reason: safeTextSchema });
export const receiptSchema = z.object({ id: refSchema, status: statusSchema });
export const metricSchema = z.strictObject({ key: safeTextSchema, value: z.union([countSchema, paiseSchema, z.enum(['UNKNOWN','SUPPRESSED','5-9','10-19','20+'])]), kind: z.enum(['count','paise','band']) });
export function fieldSchema(kind: FieldKind) {
  switch (kind) {
    case 'ref': return refSchema;
    case 'csv': return z.string().check(z.refine(s=>s.length<=12000&&s.trim().split(/\r?\n/).length<=100&&s.trim().split(/\r?\n/).every(line=>/^[A-Z]{2,4}-[A-F0-9]{4,6},(?:BANQUET_SERVER|STEWARD|KITCHEN_HELPER|HOUSEKEEPING|CAPTAIN),[1-9][0-9]{0,2}$/.test(line))));
    case 'digest': return z.string().check(z.refine(s=>/^[0-9a-f]{64}$/.test(s)));
    case 'status': return statusSchema;
    case 'date': return dateSchema;
    case 'count': return countSchema;
    case 'paise': return paiseSchema;
    case 'boolean': return z.boolean();
    case 'band': return z.enum(['UNKNOWN','SUPPRESSED','5-9','10-19','20+']);
    case 'text': return safeTextSchema;
  }
}
/** Closed projection: only catalog-declared keys are returned; never render raw backend JSON. */
export function parseRow(fields: readonly FieldContract[], raw: unknown): Row | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: Record<string, CellValue> = {};
  for (const field of fields) {
    const val = r[field.key];
    if ((val === null || val === undefined) && field.required === false) { out[field.key] = null; continue; }
    const parsed = fieldSchema(field.kind).safeParse(val);
    if (!parsed.success) return null;
    out[field.key] = parsed.data as CellValue;
  }
  return out;
}
