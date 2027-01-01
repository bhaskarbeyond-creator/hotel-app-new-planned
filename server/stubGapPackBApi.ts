/**
 * Stub-gap pack B — real PG16 backend logic for the destinations left as
 * STUB_OR_GAP after remediation R1-R5 (base d1ce252):
 *   - buyer.venues.map + buyer.venues.zones
 *   - buyer.invoices.gst-downloads + buyer.analytics.exports
 *   - agency.disputes.appeals + worker.safety.emergency
 *
 * Mounted surfaces:
 *   1. Existing Wave C binding routes (`/api/v1/wave-c-bindings/...`) gain real
 *      handlers wired in `waveCE2eApi.ts` (frontend contracts unchanged).
 *   2. Dedicated cross-role REST routes under `/api/v1/stub-gap-pack-b/...`
 *      (venue zone CRUD, artifact downloads, appeal responses, emergency
 *      contact directory, monitored SOS incident transitions).
 *
 * Invariants: every handler runs inside `withTenantTx(..., {role:'app_runtime'})`
 * under FORCE RLS; money is BigInt paise rendered as decimal strings; analytics
 * buckets with < 5 distinct workers are suppressed (M3 k>=5); no raw worker GPS
 * is accepted or stored (venue gate anchors are coarse buyer-entered property
 * configuration only); external SMS/call dispatch is never faked — it returns
 * 503 PROVIDER_UNAVAILABLE while the local escalation remains recorded.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PoolClient } from 'pg';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { Batch2Error } from './waveCBatch2Api';
import { validateVenueGeometry, type GeoJsonPolygon, type ZoneCapacitySpec } from './v4VenueGeometryValidator';
import {
  authenticateProductRequest,
  getOrInitAdminMfaService,
  resolveSessionDigestForMfa,
  type ProductApiContext,
} from './productApi';
import { AdminMfaError, buildStepUpIntentDigest, hashOpaqueToken } from './adminMfa';
import { containsTrustPiiOrExactGps } from './waveDApi';
import { batch3QueueCreate, batch3QueueDecide, batch3QueueRead } from './waveCBatch3Api';
import { safeTextSchema, paiseSchema } from '../src/navigation/waveC/contracts';

const P = 'atithi_product_v1.';
export function fail(status: number, code: string): never { throw new Batch2Error(status, code); }
const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const isUuid = (v: unknown): v is string => typeof v === 'string' && STRICT_UUID_REGEX.test(v);
const ref = (v: unknown): string => (isUuid(v) ? v : fail(422, 'INVALID_REFERENCE'));
const one = async (db: PoolClient, sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0];
const lock = async (db: PoolClient, key: string) => { await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]); };
const sameId = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const pgCode = (e: unknown): string => (typeof e === 'object' && e !== null && 'code' in e ? String((e as { code?: unknown }).code ?? '') : '');

/** Same safe-text policy as the Wave C bindings (NFKC + PII/GPS rejection). */
export function safeText(v: unknown): string {
  const parsed = safeTextSchema.safeParse(typeof v === 'string' ? v.normalize('NFKC').trim() : v);
  if (!parsed.success || !parsed.data || containsTrustPiiOrExactGps(parsed.data, true)
    || /\b(?:OTP|Bearer|token|password|secret)\b/i.test(parsed.data)) return fail(422, 'INVALID_SAFE_TEXT');
  return parsed.data;
}
function exactKeys(p: Record<string, unknown>, allowed: string[], required: string[]) {
  const keys = Object.keys(p);
  if (keys.some((k) => !allowed.includes(k)) || required.some((k) => !Object.hasOwn(p, k))) fail(422, 'INVALID_FIELDS');
}
function boundedInt(v: unknown, min: number, max: number, code: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) fail(422, code);
  return v as number;
}
export function validDateString(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
function exportWindow(p: Record<string, unknown>): { fromDate: string; toDate: string } {
  const fromDate = String(p.fromDate ?? ''), toDate = String(p.toDate ?? '');
  if (!validDateString(fromDate) || !validDateString(toDate) || toDate < fromDate
    || Date.parse(toDate) - Date.parse(fromDate) > 92 * 86_400_000) fail(422, 'INVALID_EXPORT_WINDOW');
  return { fromDate, toDate };
}
export function csvEscape(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}
export function sanitizeDownloadFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return cleaned.length >= 5 ? cleaned : 'download.csv';
}
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));

/** Decimal-string paise guard: BigInt-only money, never JS numbers. */
export function paiseString(v: unknown): string {
  if (!paiseSchema.safeParse(v).success) fail(422, 'INVALID_PAISE');
  return String(v);
}

// ---------------------------------------------------------------------------
// Pure artifact builders (unit-tested without a database)
// ---------------------------------------------------------------------------
export interface GstInvoiceCsvInput {
  invoiceNumber: string; issueDate: string; fyCode: string; sacCode: string;
  taxablePaise: string; gstPaise: string; totalPaise: string;
}
export function buildGstInvoiceCsv(inv: GstInvoiceCsvInput): string {
  const taxable = paiseString(inv.taxablePaise), gst = paiseString(inv.gstPaise), total = paiseString(inv.totalPaise);
  if (BigInt(taxable) + BigInt(gst) !== BigInt(total)) fail(422, 'INVOICE_TOTAL_MISMATCH');
  const row = [inv.invoiceNumber, inv.issueDate, inv.fyCode, inv.sacCode, taxable, gst, total].map(csvEscape).join(',');
  return `invoice_number,issue_date,fy_code,sac_code,taxable_paise,gst_paise,total_paise\n${row}\n`;
}

export const ANALYTICS_SUPPRESSION_MIN_K = 5;
export function distinctWorkerBand(distinctWorkers: number): string {
  if (!Number.isInteger(distinctWorkers) || distinctWorkers < ANALYTICS_SUPPRESSION_MIN_K) return 'SUPPRESSED';
  if (distinctWorkers < 10) return '5-9';
  if (distinctWorkers < 20) return '10-19';
  return '20+';
}
export interface AnalyticsBucketInput {
  roleCode: string; distinctWorkers: number; bookingCount: number; totalPaise: string;
}
export function buildAnalyticsCsv(input: {
  fromDate: string; toDate: string; distinctWorkerTotal: number; buckets: AnalyticsBucketInput[];
}): { body: string; rowCount: number; suppressedBucketCount: number } {
  const totalSuppressed = !Number.isInteger(input.distinctWorkerTotal) || input.distinctWorkerTotal < ANALYTICS_SUPPRESSION_MIN_K;
  const buckets = [...input.buckets].sort((a, b) => a.roleCode.localeCompare(b.roleCode));
  let suppressed = 0;
  const lines = buckets.map((b) => {
    const hide = totalSuppressed || !Number.isInteger(b.distinctWorkers) || b.distinctWorkers < ANALYTICS_SUPPRESSION_MIN_K;
    if (hide) { suppressed += 1; return [csvEscape(b.roleCode), 'SUPPRESSED', '', '', 'K_LT_5'].join(','); }
    return [csvEscape(b.roleCode), distinctWorkerBand(b.distinctWorkers), String(b.bookingCount), String(BigInt(paiseString(b.totalPaise))), 'NONE'].join(',');
  });
  const body = `role_code,distinct_workers_band,booking_count,total_paise,suppression\n${lines.join('\n')}${lines.length ? '\n' : ''}`;
  return { body, rowCount: lines.length, suppressedBucketCount: suppressed };
}

// ---------------------------------------------------------------------------
// Payload validators (pure)
// ---------------------------------------------------------------------------
export const CHECK_IN_RULES = ['QR_ONLY', 'QR_AND_MANUAL', 'MANUAL_ONLY', 'DISABLED'] as const;
export const VENUE_ZONE_FIELDS = [
  'venueLabel', 'zoneCode', 'radiusMeters', 'capacity', 'checkInRule',
  'checkInOpenBeforeMinutes', 'checkInCloseAfterMinutes',
  'gateLabel', 'gateLatitude', 'gateLongitude', 'active', 'geometry',
] as const;
export interface VenueZoneInput {
  venueLabel?: string; zoneCode?: string; radiusMeters?: number; capacity?: number;
  checkInRule?: string; checkInOpenBeforeMinutes?: number; checkInCloseAfterMinutes?: number;
  gateLabel?: string | null; gateLatitude?: number | null; gateLongitude?: number | null; active?: boolean;
}
const RAW_GPS_KEY = /(^|[^a-z])(gps|latitude|longitude|lat|lng|lon)([^a-z]|$)|worker/i;
// Venue zone polygon geometry (034b). Every geometry write is validated by
// v4VenueGeometryValidator against the whole venue (sibling zones on the same tenant, property
// and floor), so duplicate zone IDs and overlapping zones are refused, not just shape errors.
// Validated geometry is persisted to venue_geofence_configs.geometry_geojson. Legacy writes with
// no `geometry` key store NULL and are never given a fabricated polygon.
const GEOMETRY_KEYS = ['floorId', 'zoneType', 'capacity', 'polygon'] as const;

export interface VenueZoneGeometry {
  floorId: string;
  zoneType: string;
  capacity: ZoneCapacitySpec;
  polygon: GeoJsonPolygon;
}

export interface SiblingVenueZone {
  zoneCode: string;
  zoneName: string;
  isActive: boolean;
  radiusMeters: number;
  geometry: VenueZoneGeometry;
}

function parseGeometryShape(g: unknown): VenueZoneGeometry {
  if (g === null || typeof g !== 'object' || Array.isArray(g)) fail(422, 'INVALID_GEOMETRY');
  const obj = g as Record<string, unknown>;
  if (Object.keys(obj).some((k) => !(GEOMETRY_KEYS as readonly string[]).includes(k))) fail(422, 'INVALID_GEOMETRY');
  if (GEOMETRY_KEYS.some((k) => !Object.hasOwn(obj, k))) fail(422, 'INVALID_GEOMETRY');
  if (typeof obj.floorId !== 'string' || typeof obj.zoneType !== 'string') fail(422, 'INVALID_GEOMETRY');
  const cap = obj.capacity as Record<string, unknown> | null;
  if (cap === null || typeof cap !== 'object' || Array.isArray(cap)) fail(422, 'INVALID_GEOMETRY');
  if (obj.polygon === null || typeof obj.polygon !== 'object' || Array.isArray(obj.polygon)) fail(422, 'INVALID_GEOMETRY');
  return {
    floorId: obj.floorId as string,
    zoneType: obj.zoneType as string,
    capacity: cap as unknown as ZoneCapacitySpec,
    polygon: obj.polygon as unknown as GeoJsonPolygon,
  };
}

/**
 * Pure checker (no I/O). `geometry === undefined` means the request did not supply geometry, so
 * there is nothing to validate and the caller keeps the legacy behaviour. Pass `candidate` when the
 * zone already has stored geometry and only identity fields (code, radius, active) changed.
 */
export function checkVenueZoneGeometry(input: {
  propertyId: string;
  floor?: string;
  geometry: unknown;
  candidate?: VenueZoneGeometry | null;
  zoneCode: string;
  zoneName: string;
  isActive: boolean;
  radiusMeters: number;
  siblings: ReadonlyArray<SiblingVenueZone>;
}): VenueZoneGeometry | null {
  if (input.geometry === null) fail(422, 'INVALID_GEOMETRY'); // clearing geometry is not supported in this wave
  const own = input.geometry !== undefined ? parseGeometryShape(input.geometry) : (input.candidate ?? null);
  if (own === null) return null;
  const floorId = own.floorId;
  const zones = input.siblings
    // Siblings already exclude the row being updated (selfId). A sibling with the same zoneCode is a
    // DUPLICATE_ZONE_ID and must stay in the set so the validator refuses it.
    .filter((z) => z.geometry.floorId === floorId)
    .map((z) => ({
      zoneId: z.zoneCode,
      zoneName: z.zoneName,
      zoneType: z.geometry.zoneType,
      isActive: z.isActive,
      capacity: z.geometry.capacity,
      geofenceRadiusMeters: z.radiusMeters,
      polygon: z.geometry.polygon,
    }));
  zones.push({
    zoneId: input.zoneCode,
    zoneName: input.zoneName,
    zoneType: own.zoneType,
    isActive: input.isActive,
    capacity: own.capacity,
    geofenceRadiusMeters: input.radiusMeters,
    polygon: own.polygon,
  });
  const result = validateVenueGeometry({
    venueId: input.propertyId,
    floorId,
    updatedAtUtc: new Date().toISOString(),
    actorRole: 'BUYER',
    zones,
  });
  if (!result.valid) {
    throw new Batch2Error(
      422,
      'GEOMETRY_INVALID',
      result.violations.map((v) => ({ code: v.code, field: v.field, zoneId: v.zoneId, message: v.message })),
    );
  }
  return own;
}

export async function resolveVenueZoneGeometry(
  db: PoolClient,
  args: {
    tenant: string;
    propertyId: string;
    selfId: string | null;
    geometry: unknown;
    stored: unknown;
    zoneCode: string;
    zoneName: string;
    isActive: boolean;
    radiusMeters: number;
  },
): Promise<VenueZoneGeometry | null> {
  const candidate = (args.stored ?? null) as VenueZoneGeometry | null;
  // Fast path: nothing supplied and nothing stored means nothing to validate (legacy rows).
  if (args.geometry === undefined && candidate === null) return null;
  const floorHint = args.geometry !== undefined && args.geometry !== null && typeof args.geometry === 'object' && !Array.isArray(args.geometry)
    ? (args.geometry as Record<string, unknown>).floorId
    : candidate?.floorId;
  // Serialise geometry writes per venue inside the caller's transaction. Without this, two concurrent
  // creates could each read "no siblings" and both insert overlapping zones.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`venue-geometry:${args.tenant}:${args.propertyId}`]);
  const rows = (await db.query(
    `SELECT zone_code, venue_label, active, radius_meters, geometry_geojson FROM ${P}venue_geofence_configs
      WHERE tenant_id=$1 AND property_id=$2 AND geometry_geojson IS NOT NULL
        AND geometry_geojson->>'floorId' = $3 AND ($4::uuid IS NULL OR id <> $4::uuid)`,
    [args.tenant, args.propertyId, typeof floorHint === 'string' ? floorHint : '', args.selfId],
  )).rows;
  const siblings: SiblingVenueZone[] = rows.map((r) => ({
    zoneCode: r.zone_code as string,
    zoneName: r.venue_label as string,
    isActive: r.active as boolean,
    radiusMeters: r.radius_meters as number,
    geometry: r.geometry_geojson as VenueZoneGeometry,
  }));
  return checkVenueZoneGeometry({
    propertyId: args.propertyId,
    geometry: args.geometry,
    candidate,
    zoneCode: args.zoneCode,
    zoneName: args.zoneName,
    isActive: args.isActive,
    radiusMeters: args.radiusMeters,
    siblings,
  });
}

export function validateVenueZonePayload(p: Record<string, unknown>, mode: 'create' | 'patch'): VenueZoneInput {
  if (Object.keys(p).some((k) => RAW_GPS_KEY.test(k) && !(VENUE_ZONE_FIELDS as readonly string[]).includes(k))) {
    fail(422, 'RAW_GPS_FORBIDDEN');
  }
  exactKeys(p, [...VENUE_ZONE_FIELDS], mode === 'create' ? ['venueLabel', 'zoneCode', 'radiusMeters', 'capacity', 'checkInRule'] : []);
  // `geometry` is validated by resolveVenueZoneGeometry and persisted to geometry_geojson (034b).
  if (mode === 'patch' && Object.keys(p).length === 0) fail(422, 'INVALID_FIELDS');
  const out: VenueZoneInput = {};
  if (Object.hasOwn(p, 'venueLabel')) {
    const label = safeText(p.venueLabel);
    if (label.length < 3 || label.length > 120) fail(422, 'INVALID_LABEL');
    out.venueLabel = label;
  }
  if (Object.hasOwn(p, 'zoneCode')) {
    if (typeof p.zoneCode !== 'string' || !/^[A-Z0-9_-]{2,24}$/.test(p.zoneCode)) fail(422, 'INVALID_ZONE_CODE');
    out.zoneCode = p.zoneCode as string;
  }
  if (Object.hasOwn(p, 'radiusMeters')) out.radiusMeters = boundedInt(p.radiusMeters, 50, 1000, 'INVALID_RADIUS');
  if (Object.hasOwn(p, 'capacity')) out.capacity = boundedInt(p.capacity, 1, 10000, 'INVALID_CAPACITY');
  if (Object.hasOwn(p, 'checkInRule')) {
    if (typeof p.checkInRule !== 'string' || !(CHECK_IN_RULES as readonly string[]).includes(p.checkInRule)) fail(422, 'INVALID_CHECK_IN_RULE');
    out.checkInRule = p.checkInRule as string;
  }
  if (Object.hasOwn(p, 'checkInOpenBeforeMinutes')) out.checkInOpenBeforeMinutes = boundedInt(p.checkInOpenBeforeMinutes, 0, 480, 'INVALID_CHECK_IN_WINDOW');
  if (Object.hasOwn(p, 'checkInCloseAfterMinutes')) out.checkInCloseAfterMinutes = boundedInt(p.checkInCloseAfterMinutes, 0, 480, 'INVALID_CHECK_IN_WINDOW');
  if (Object.hasOwn(p, 'gateLabel')) {
    if (p.gateLabel === null) out.gateLabel = null;
    else {
      const label = safeText(p.gateLabel);
      if (label.length < 3 || label.length > 80) fail(422, 'INVALID_LABEL');
      out.gateLabel = label;
    }
  }
  const hasLat = Object.hasOwn(p, 'gateLatitude'), hasLng = Object.hasOwn(p, 'gateLongitude');
  if (mode === 'create' && hasLat !== hasLng) fail(422, 'INVALID_COORDINATES');
  if (hasLat || hasLng) {
    // Venue-level coarse gate anchor only. Numbers in global bounds, never (0,0);
    // patch pairing against the stored row is re-checked after the row lock.
    const lat = hasLat ? p.gateLatitude : null, lng = hasLng ? p.gateLongitude : null;
    if ((lat === null) !== (lng === null)) {
      if (mode === 'create') fail(422, 'INVALID_COORDINATES');
    } else if (lat !== null && lng !== null) {
      if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)
        || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) fail(422, 'INVALID_COORDINATES');
    }
    if (hasLat) out.gateLatitude = (lat === null ? null : lat as number);
    if (hasLng) out.gateLongitude = (lng === null ? null : lng as number);
  }
  if (Object.hasOwn(p, 'active')) {
    if (typeof p.active !== 'boolean') fail(422, 'INVALID_ACTIVE');
    out.active = p.active as boolean;
  }
  const windowOpen = out.checkInOpenBeforeMinutes ?? (mode === 'create' ? 60 : undefined);
  const windowClose = out.checkInCloseAfterMinutes ?? (mode === 'create' ? 60 : undefined);
  if (windowOpen !== undefined && windowClose !== undefined && windowOpen + windowClose < 1) fail(422, 'INVALID_CHECK_IN_WINDOW');
  return out;
}

export const CONTACT_KINDS = ['VENUE_SECURITY', 'VENUE_MANAGER', 'AGENCY_DISPATCH', 'MEDICAL_DESK', 'NATIONAL_EMERGENCY'] as const;
export interface EmergencyContactInput {
  contactKind?: string; label?: string; contactRefMasked?: string; isPrimary?: boolean; active?: boolean;
}
export function validateEmergencyContactPayload(p: Record<string, unknown>, mode: 'create' | 'patch'): EmergencyContactInput {
  exactKeys(p, ['contactKind', 'label', 'contactRefMasked', 'isPrimary', 'active'],
    mode === 'create' ? ['contactKind', 'label', 'contactRefMasked'] : []);
  if (mode === 'patch' && Object.keys(p).length === 0) fail(422, 'INVALID_FIELDS');
  const out: EmergencyContactInput = {};
  if (Object.hasOwn(p, 'contactKind')) {
    if (typeof p.contactKind !== 'string' || !(CONTACT_KINDS as readonly string[]).includes(p.contactKind)) fail(422, 'INVALID_CONTACT_KIND');
    out.contactKind = p.contactKind as string;
  }
  if (Object.hasOwn(p, 'label')) {
    const label = safeText(p.label);
    if (label.length < 3 || label.length > 80) fail(422, 'INVALID_LABEL');
    out.label = label;
  }
  if (Object.hasOwn(p, 'contactRefMasked')) {
    // Masked operational reference only (e.g. +91-98****12); raw numbers are rejected.
    if (typeof p.contactRefMasked !== 'string' || !/^\+\d{2}-\d{2}\*{4}\d{2}$/.test(p.contactRefMasked)) fail(422, 'MASKED_CONTACT_REF_REQUIRED');
    out.contactRefMasked = p.contactRefMasked as string;
  }
  if (Object.hasOwn(p, 'isPrimary')) {
    if (typeof p.isPrimary !== 'boolean') fail(422, 'INVALID_PRIMARY');
    out.isPrimary = p.isPrimary as boolean;
  }
  if (Object.hasOwn(p, 'active')) {
    if (typeof p.active !== 'boolean') fail(422, 'INVALID_ACTIVE');
    out.active = p.active as boolean;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shared DB helpers
// ---------------------------------------------------------------------------
async function buyerProperty(db: PoolClient, actor: string): Promise<string> {
  const row = await one(db, `SELECT property_id FROM ${P}users WHERE id=$1 AND role='BUYER' AND active`, [actor]);
  if (!row?.property_id) fail(403, 'PROPERTY_REQUIRED');
  return row.property_id as string;
}
async function acceptedInvite(db: PoolClient, target: string, scope: string, role: string): Promise<boolean> {
  return !!(await one(db, `SELECT i.id FROM ${P}wave_c_invitation_versions i
    JOIN ${P}wave_c_invite_acceptances a ON (a.tenant_id,a.invitation_id)=(i.tenant_id,i.id)
    WHERE i.target_user_id=$1 AND i.scope_id=$2 AND i.target_role=$3 AND i.invite_state='ISSUE'
      AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invitation_versions n WHERE n.target_user_id=i.target_user_id AND n.scope_id=i.scope_id AND n.version>i.version)`,
  [target, scope, role]));
}
async function agencyScope(db: PoolClient, actor: string, owner: string): Promise<boolean> {
  if (sameId(actor, owner)) {
    return !!(await one(db, `SELECT 1 FROM ${P}users WHERE id=$1 AND role='AGENCY' AND active`, [actor]));
  }
  const team = await one(db, `SELECT member_state FROM ${P}wave_c_agency_team_versions
    WHERE agency_id=$1 AND member_id=$2 ORDER BY version DESC LIMIT 1`, [owner, actor]);
  return team?.member_state === 'ACTIVE' && (await acceptedInvite(db, actor, owner, 'AGENCY'));
}

// ---------------------------------------------------------------------------
// 1. Venue gate/zone CRUD on canonical venue_geofence_configs
// ---------------------------------------------------------------------------
const VENUE_COLS = `id,property_id,venue_label,zone_code,radius_meters,capacity,check_in_rule,
  check_in_open_before_minutes,check_in_close_after_minutes,gate_label,
  gate_latitude::text AS gate_latitude,gate_longitude::text AS gate_longitude,
  active,row_version,created_at,updated_at,geometry_geojson`;
function mapVenueRow(r: Record<string, unknown>) {
  return {
    id: r.id, propertyRef: r.property_id ?? null, venueLabel: r.venue_label, zoneCode: r.zone_code,
    radiusMeters: r.radius_meters, capacity: r.capacity, checkInRule: r.check_in_rule,
    checkInOpenBeforeMinutes: r.check_in_open_before_minutes, checkInCloseAfterMinutes: r.check_in_close_after_minutes,
    gateLabel: r.gate_label ?? null,
    gateLatitude: r.gate_latitude === null || r.gate_latitude === undefined ? null : Number(r.gate_latitude),
    gateLongitude: r.gate_longitude === null || r.gate_longitude === undefined ? null : Number(r.gate_longitude),
    active: r.active, version: r.row_version, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    geometry: r.geometry_geojson ?? null,
  };
}
export async function createVenueZone(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>) {
  const v = validateVenueZonePayload(payload, 'create');
  const property = await buyerProperty(db, actor);
  const geo = await resolveVenueZoneGeometry(db, { tenant, propertyId: property, selfId: null, geometry: payload.geometry, stored: null, zoneCode: v.zoneCode as string, zoneName: v.venueLabel as string, isActive: v.active ?? true, radiusMeters: v.radiusMeters as number });
  const id = randomUUID();
  try {
    const row = await one(db, `INSERT INTO ${P}venue_geofence_configs
      (tenant_id,id,buyer_user_id,property_id,venue_label,zone_code,radius_meters,capacity,check_in_rule,
       check_in_open_before_minutes,check_in_close_after_minutes,gate_label,gate_latitude,gate_longitude,active,row_version,geometry_geojson)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,1,$16::jsonb)
      RETURNING ${VENUE_COLS}`,
    [tenant, id, actor, property, v.venueLabel, v.zoneCode, v.radiusMeters, v.capacity, v.checkInRule,
      v.checkInOpenBeforeMinutes ?? 60, v.checkInCloseAfterMinutes ?? 60, v.gateLabel ?? null,
      v.gateLatitude ?? null, v.gateLongitude ?? null, v.active ?? true, geo === null ? null : JSON.stringify(geo)]);
    return mapVenueRow(row);
  } catch (e) {
    if (pgCode(e) === '23505') fail(409, 'ZONE_EXISTS');
    throw e;
  }
}
export async function listVenueZones(db: PoolClient, actor: string, opts: { activeOnly?: boolean; cursor?: string | null } = {}) {
  const rows = (await db.query(`SELECT ${VENUE_COLS} FROM ${P}venue_geofence_configs
    WHERE buyer_user_id=$1 AND ($2::boolean IS TRUE OR active)
      AND ($3::uuid IS NULL OR id>$3::uuid)
    ORDER BY id LIMIT 26`, [actor, opts.activeOnly ?? false, opts.cursor ?? null])).rows;
  return { items: rows.slice(0, 25).map((r) => mapVenueRow(r as Record<string, unknown>)), nextCursor: rows.length > 25 ? rows[24].id : null };
}
export async function updateVenueZone(db: PoolClient, actor: string, tenant: string, zoneId: string, expectedVersion: number, payload: Record<string, unknown>) {
  const v = validateVenueZonePayload(payload, 'patch');
  const current = await one(db, `SELECT * FROM ${P}venue_geofence_configs WHERE tenant_id=$1 AND id=$2 AND buyer_user_id=$3 FOR UPDATE`,
    [tenant, zoneId, actor]);
  if (!current) fail(404, 'NOT_FOUND');
  const geo = await resolveVenueZoneGeometry(db, { tenant, propertyId: current.property_id as string, selfId: zoneId, geometry: payload.geometry, stored: current.geometry_geojson, zoneCode: (v.zoneCode ?? current.zone_code) as string, zoneName: (v.venueLabel ?? current.venue_label) as string, isActive: (v.active ?? current.active) as boolean, radiusMeters: (v.radiusMeters ?? current.radius_meters) as number });
  const mergedLat = Object.hasOwn(v, 'gateLatitude') ? v.gateLatitude : (current.gate_latitude === null ? null : Number(current.gate_latitude));
  const mergedLng = Object.hasOwn(v, 'gateLongitude') ? v.gateLongitude : (current.gate_longitude === null ? null : Number(current.gate_longitude));
  if ((mergedLat === null) !== (mergedLng === null) || (mergedLat === 0 && mergedLng === 0)) fail(422, 'INVALID_COORDINATES');
  const mergedOpen = v.checkInOpenBeforeMinutes ?? current.check_in_open_before_minutes;
  const mergedClose = v.checkInCloseAfterMinutes ?? current.check_in_close_after_minutes;
  if (mergedOpen + mergedClose < 1) fail(422, 'INVALID_CHECK_IN_WINDOW');
  try {
    const row = await one(db, `UPDATE ${P}venue_geofence_configs SET
      venue_label=COALESCE($4,venue_label), zone_code=COALESCE($5,zone_code),
      radius_meters=COALESCE($6,radius_meters), capacity=COALESCE($7,capacity),
      check_in_rule=COALESCE($8,check_in_rule),
      check_in_open_before_minutes=COALESCE($9,check_in_open_before_minutes),
      check_in_close_after_minutes=COALESCE($10,check_in_close_after_minutes),
      gate_label=$11, gate_latitude=$12, gate_longitude=$13,
      active=COALESCE($14,active), row_version=row_version+1, updated_at=now(),
      geometry_geojson=COALESCE($16::jsonb,geometry_geojson)
      WHERE tenant_id=$1 AND id=$2 AND buyer_user_id=$3 AND row_version=$15
      RETURNING ${VENUE_COLS}`,
    [tenant, zoneId, actor,
      v.venueLabel ?? null, v.zoneCode ?? null, v.radiusMeters ?? null, v.capacity ?? null, v.checkInRule ?? null,
      v.checkInOpenBeforeMinutes ?? null, v.checkInCloseAfterMinutes ?? null,
      Object.hasOwn(v, 'gateLabel') ? v.gateLabel : current.gate_label,
      mergedLat, mergedLng, v.active ?? null, expectedVersion,
      payload.geometry !== undefined && geo !== null ? JSON.stringify(geo) : null]);
    if (!row) fail(409, 'STALE_VERSION');
    return mapVenueRow(row);
  } catch (e) {
    if (e instanceof Batch2Error) throw e;
    if (pgCode(e) === '23505') fail(409, 'ZONE_EXISTS');
    throw e;
  }
}
/** Wave C table read for buyer.venues.map (all) / buyer.venues.zones (active). */
export async function readVenueWavec(db: PoolClient, id: string, actor: string, cursor: string | null) {
  if (cursor && !isUuid(cursor)) fail(422, 'INVALID_CURSOR');
  const activeOnly = id === 'buyer.venues.zones';
  const statusKey = id === 'buyer.venues.zones' ? 'zones_status' : 'map_status';
  const page = await listVenueZones(db, actor, { activeOnly, cursor });
  return {
    items: page.items.map((z) => ({ recordRef: z.id, [statusKey]: z.active ? 'ACTIVE' : 'INACTIVE', updatedAt: z.updatedAt })),
    nextCursor: page.nextCursor,
  };
}
export async function venueTableWrite(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>) {
  const zone = await createVenueZone(db, actor, tenant, payload);
  return { subject: zone.id as string, status: 'SAVED', v: 1 };
}
export async function venueTableUpdate(db: PoolClient, actor: string, tenant: string, zoneId: string, expectedVersion: number, payload: Record<string, unknown>) {
  const zone = await updateVenueZone(db, actor, tenant, zoneId, expectedVersion, payload);
  return { subject: zone.id as string, status: 'SAVED', v: zone.version as number };
}

// ---------------------------------------------------------------------------
// 2. GST invoice + analytics export artifacts
// ---------------------------------------------------------------------------
const ARTIFACT_COLS = `id,owner_user_id,kind,invoice_id,report_key,from_date::text AS from_date,
  to_date::text AS to_date,row_count,distinct_worker_count,suppressed_bucket_count,
  body_text,digest_sha256,idempotency_key,created_at`;
function mapArtifact(r: Record<string, unknown>, includeBody = false) {
  const base: Record<string, unknown> = {
    id: r.id, kind: r.kind, invoiceRef: r.invoice_id ?? null, reportKey: r.report_key,
    fromDate: r.from_date, toDate: r.to_date, rowCount: r.row_count,
    distinctWorkerCount: Number(r.distinct_worker_count) >= ANALYTICS_SUPPRESSION_MIN_K ? r.distinct_worker_count : null,
    suppressedBucketCount: r.suppressed_bucket_count, digestSha256: r.digest_sha256,
    createdAt: iso(r.created_at),
  };
  if (includeBody) base.body = r.body_text;
  return base;
}
async function artifactByInvoice(db: PoolClient, actor: string, invoiceId: string) {
  return one(db, `SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
    WHERE owner_user_id=$1 AND invoice_id=$2 AND kind='GST_INVOICE_CSV'`, [actor, invoiceId]);
}
export async function generateGstArtifact(db: PoolClient, actor: string, tenant: string, invoiceIdRaw: unknown, idempotencyKey?: string) {
  const invoiceId = ref(invoiceIdRaw);
  const inv = await one(db, `SELECT id,invoice_number,issue_date::text AS issue_date,fy_code,sac_code,
    taxable_paise::text AS taxable_paise,gst_paise::text AS gst_paise,total_paise::text AS total_paise
    FROM ${P}gst_invoices WHERE id=$1 AND org_user_id=$2`, [invoiceId, actor]);
  if (!inv) fail(404, 'NOT_FOUND');
  const existing = await artifactByInvoice(db, actor, invoiceId);
  if (existing) return existing;
  const body = buildGstInvoiceCsv({
    invoiceNumber: String(inv.invoice_number), issueDate: String(inv.issue_date), fyCode: String(inv.fy_code),
    sacCode: String(inv.sac_code), taxablePaise: String(inv.taxable_paise),
    gstPaise: String(inv.gst_paise), totalPaise: String(inv.total_paise),
  });
  try {
    return await one(db, `INSERT INTO ${P}stub_gap_export_artifacts
      (tenant_id,id,owner_user_id,kind,invoice_id,report_key,from_date,to_date,row_count,
       distinct_worker_count,suppressed_bucket_count,body_text,digest_sha256,idempotency_key)
      VALUES($1,$2,$3,'GST_INVOICE_CSV',$4,'buyer.invoices.gst-downloads',$5::date,$5::date,1,0,0,$6,$7,$8)
      RETURNING ${ARTIFACT_COLS}`,
    [tenant, randomUUID(), actor, invoiceId, inv.issue_date, body, sha256Hex(body),
      idempotencyKey ?? `gm25_${invoiceId.replaceAll('-', '')}`]);
  } catch (e) {
    if (pgCode(e) === '23505') {
      const raced = await artifactByInvoice(db, actor, invoiceId);
      if (raced) return raced;
    }
    throw e;
  }
}
export async function readGstDownloadsWavec(db: PoolClient, actor: string, cursor: string | null) {
  if (cursor && !isUuid(cursor)) fail(422, 'INVALID_CURSOR');
  const rows = (await db.query(`SELECT i.id AS invoice_id,i.created_at,i.total_paise::text AS total_paise,a.id AS artifact_id
    FROM ${P}gst_invoices i
    LEFT JOIN ${P}stub_gap_export_artifacts a ON a.tenant_id=i.tenant_id AND a.invoice_id=i.id
      AND a.owner_user_id=$1 AND a.kind='GST_INVOICE_CSV'
    WHERE i.org_user_id=$1 AND ($2::uuid IS NULL OR i.id>$2::uuid)
    ORDER BY i.id LIMIT 26`, [actor, cursor])).rows;
  return {
    items: rows.slice(0, 25).map((r) => ({
      recordRef: r.invoice_id,
      gst_downloads_status: r.artifact_id ? 'GENERATED' : 'ISSUED',
      updatedAt: iso(r.created_at),
      amount_paise: String(r.total_paise),
    })),
    nextCursor: rows.length > 25 ? rows[24].invoice_id : null,
  };
}
async function logArtifactDownload(db: PoolClient, tenant: string, artifact: Record<string, unknown>, actor: string) {
  await db.query(`INSERT INTO ${P}stub_gap_export_downloads(tenant_id,id,artifact_id,actor_id,digest_sha256,idempotency_key)
    VALUES($1,$2,$3,$4,$5,$6)`, [tenant, randomUUID(), artifact.id, actor, artifact.digest_sha256, `gm25_${randomUUID()}`]);
}
export async function getGstDownload(db: PoolClient, actor: string, tenant: string, idRaw: unknown) {
  const id = ref(idRaw);
  let artifact = await one(db, `SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
    WHERE id=$1 AND owner_user_id=$2 AND kind='GST_INVOICE_CSV'`, [id, actor]);
  if (!artifact) artifact = await generateGstArtifact(db, actor, tenant, id);
  const inv = await one(db, `SELECT invoice_number FROM ${P}gst_invoices WHERE id=$1 AND org_user_id=$2`, [artifact.invoice_id, actor]);
  if (!inv) fail(404, 'NOT_FOUND');
  await logArtifactDownload(db, tenant, artifact, actor);
  return {
    body: String(artifact.body_text),
    filename: sanitizeDownloadFilename(`gst-invoice-${String(inv.invoice_number)}.csv`),
    contentType: 'text/csv; charset=utf-8', digest: String(artifact.digest_sha256), artifact,
  };
}
export async function createAnalyticsArtifact(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>, idempotencyKey?: string) {
  exactKeys(payload, ['fromDate', 'toDate', 'reportKey'], ['fromDate', 'toDate']);
  const { fromDate, toDate } = exportWindow(payload);
  const reportKey = payload.reportKey === undefined ? 'buyer.analytics.exports' : String(payload.reportKey);
  if (!/^[a-z0-9.-]{4,64}$/.test(reportKey)) fail(422, 'INVALID_REPORT_KEY');
  if (idempotencyKey) {
    const prior = await one(db, `SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
      WHERE owner_user_id=$1 AND idempotency_key=$2 AND kind='ANALYTICS_CSV'`, [actor, idempotencyKey]);
    if (prior) {
      if (prior.from_date !== fromDate || prior.to_date !== toDate || prior.report_key !== reportKey) fail(409, 'IDEMPOTENCY_CONFLICT');
      return prior;
    }
  }
  await lock(db, `sgpb-analytics:${tenant}:${actor}`);
  // Pre-aggregate invoices per role bucket separately from the worker join:
  // summing invoice paise across the assignments join would fan each invoice
  // out once per accepted assignment.
  const bucketRows = (await db.query(`WITH ib AS (
      SELECT b.id AS booking_id, b.role_code FROM ${P}bookings b
      JOIN ${P}gst_invoices i ON i.tenant_id=b.tenant_id AND i.booking_id=b.id
        AND i.org_user_id=$1 AND i.issue_date BETWEEN $2::date AND $3::date
      WHERE b.tenant_id=$4 AND b.buyer_user_id=$1
      GROUP BY b.id, b.role_code
    ), ip AS (
      SELECT b.role_code, count(DISTINCT b.id)::int AS booking_count, coalesce(sum(i.total_paise),0)::text AS total_paise
      FROM ${P}gst_invoices i
      JOIN ${P}bookings b ON b.tenant_id=i.tenant_id AND b.id=i.booking_id AND b.buyer_user_id=$1
      WHERE i.tenant_id=$4 AND i.org_user_id=$1 AND i.issue_date BETWEEN $2::date AND $3::date
      GROUP BY b.role_code
    ), wk AS (
      SELECT ib.role_code, count(DISTINCT a.worker_id)::int AS distinct_workers
      FROM ib LEFT JOIN ${P}assignments a ON a.tenant_id=$4 AND a.booking_id=ib.booking_id AND a.status='ACCEPTED'
      GROUP BY ib.role_code
    )
    SELECT ip.role_code, wk.distinct_workers, ip.booking_count, ip.total_paise
    FROM ip JOIN wk ON wk.role_code=ip.role_code ORDER BY ip.role_code LIMIT 101`, [actor, fromDate, toDate, tenant])).rows;
  if (bucketRows.length > 100) fail(422, 'EXPORT_WINDOW_TOO_LARGE');
  const total = await one(db, `SELECT count(DISTINCT a.worker_id)::int AS n
    FROM ${P}gst_invoices i
    JOIN ${P}bookings b ON b.tenant_id=i.tenant_id AND b.id=i.booking_id AND b.buyer_user_id=$1
    JOIN ${P}assignments a ON a.tenant_id=b.tenant_id AND a.booking_id=b.id AND a.status='ACCEPTED'
    WHERE i.tenant_id=$4 AND i.org_user_id=$1 AND i.issue_date BETWEEN $2::date AND $3::date`,
  [actor, fromDate, toDate, tenant]);
  const built = buildAnalyticsCsv({
    fromDate, toDate, distinctWorkerTotal: Number(total?.n ?? 0),
    buckets: bucketRows.map((r) => ({
      roleCode: String(r.role_code), distinctWorkers: Number(r.distinct_workers),
      bookingCount: Number(r.booking_count), totalPaise: String(r.total_paise),
    })),
  });
  try {
    return await one(db, `INSERT INTO ${P}stub_gap_export_artifacts
      (tenant_id,id,owner_user_id,kind,invoice_id,report_key,from_date,to_date,row_count,
       distinct_worker_count,suppressed_bucket_count,body_text,digest_sha256,idempotency_key)
      VALUES($1,$2,$3,'ANALYTICS_CSV',NULL,$4,$5::date,$6::date,$7,$8,$9,$10,$11,$12)
      RETURNING ${ARTIFACT_COLS}`,
    [tenant, randomUUID(), actor, reportKey, fromDate, toDate, built.rowCount,
      Number(total?.n ?? 0), built.suppressedBucketCount, built.body, sha256Hex(built.body),
      idempotencyKey ?? `gm25_${randomUUID()}`]);
  } catch (e) {
    if (pgCode(e) === '23505' && idempotencyKey) {
      const raced = await one(db, `SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
        WHERE owner_user_id=$1 AND idempotency_key=$2 AND kind='ANALYTICS_CSV'`, [actor, idempotencyKey]);
      if (raced) return raced;
    }
    throw e;
  }
}
export async function readAnalyticsExportsWavec(db: PoolClient, actor: string, cursor: string | null) {
  if (cursor && !isUuid(cursor)) fail(422, 'INVALID_CURSOR');
  const rows = (await db.query(`SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
    WHERE owner_user_id=$1 AND kind='ANALYTICS_CSV' AND ($2::uuid IS NULL OR id>$2::uuid)
    ORDER BY id LIMIT 26`, [actor, cursor])).rows;
  return {
    items: rows.slice(0, 25).map((r) => ({ recordRef: r.id, exports_status: 'GENERATED', updatedAt: iso(r.created_at) })),
    nextCursor: rows.length > 25 ? rows[24].id : null,
  };
}
export async function getAnalyticsDownload(db: PoolClient, actor: string, tenant: string, idRaw: unknown) {
  const id = ref(idRaw);
  const artifact = await one(db, `SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
    WHERE id=$1 AND owner_user_id=$2 AND kind='ANALYTICS_CSV'`, [id, actor]);
  if (!artifact) fail(404, 'NOT_FOUND');
  await logArtifactDownload(db, tenant, artifact, actor);
  return {
    body: String(artifact.body_text),
    filename: sanitizeDownloadFilename(`analytics-export-${String(artifact.id).slice(0, 8)}.csv`),
    contentType: 'text/csv; charset=utf-8', digest: String(artifact.digest_sha256), artifact,
  };
}
export async function gstTableWrite(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>, idempotencyKey: string) {
  exactKeys(payload, ['invoiceRef'], ['invoiceRef']);
  const artifact = await generateGstArtifact(db, actor, tenant, payload.invoiceRef, idempotencyKey);
  return { subject: String(artifact.id), status: 'SAVED', v: 1 };
}
export async function analyticsTableWrite(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>, idempotencyKey: string) {
  const artifact = await createAnalyticsArtifact(db, actor, tenant, payload, idempotencyKey);
  return { subject: String(artifact.id), status: 'SAVED', v: 1 };
}

// ---------------------------------------------------------------------------
// 3. Agency worker-appeal responses (canonical worker_appeals state machine)
// ---------------------------------------------------------------------------
const APPEAL_OUTCOMES = ['UPHOLD', 'DISMISS', 'REMAND'] as const;
type AppealOutcome = (typeof APPEAL_OUTCOMES)[number];
async function appealAgency(db: PoolClient, appealId: string) {
  return one(db, `SELECT wa.id,wa.status,wa.row_version,wa.worker_user_id,w.agency_id
    FROM ${P}worker_appeals wa
    LEFT JOIN ${P}workers w ON w.tenant_id=wa.tenant_id AND w.user_id=wa.worker_user_id
    WHERE wa.id=$1`, [appealId]);
}
export async function proposeAppealResponse(db: PoolClient, actor: string, tenant: string, appealIdRaw: unknown, outcomeRaw: unknown, noteRaw: unknown) {
  const appealId = ref(appealIdRaw);
  if (typeof outcomeRaw !== 'string' || !(APPEAL_OUTCOMES as readonly string[]).includes(outcomeRaw)) fail(422, 'INVALID_OUTCOME');
  const outcome = outcomeRaw as AppealOutcome;
  const note = safeText(noteRaw);
  if (note.length < 3) fail(422, 'INVALID_REASON');
  const found = await appealAgency(db, appealId);
  if (!found?.agency_id || !(await agencyScope(db, actor, String(found.agency_id)))) fail(404, 'NOT_FOUND');
  await lock(db, `sgpb-appeal:${tenant}:${appealId}`);
  const appeal = await one(db, `SELECT id,status,row_version FROM ${P}worker_appeals WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenant, appealId]);
  if (!appeal) fail(404, 'NOT_FOUND');
  if (appeal.status === 'UPHELD' || appeal.status === 'DISMISSED') fail(409, 'APPEAL_CLOSED');
  if (await one(db, `SELECT 1 FROM ${P}stub_gap_appeal_responses WHERE appeal_id=$1 AND state='PROPOSED'`, [appealId])) fail(409, 'PENDING_RESPONSE_EXISTS');
  const updated = await one(db, `UPDATE ${P}worker_appeals SET status='UNDER_REVIEW',row_version=row_version+1,updated_at=now()
    WHERE tenant_id=$1 AND id=$2 AND row_version=$3 RETURNING row_version`, [tenant, appealId, appeal.row_version]);
  if (!updated) fail(409, 'SOURCE_CHANGED');
  const responseId = randomUUID(), safetyId = randomUUID();
  await db.query(`INSERT INTO ${P}safety_case_events(tenant_id,id,appeal_id,actor_user_id,event_kind,reason,mfa_grant_id)
    VALUES($1,$2,$3,$4,'PROPOSAL_SUBMITTED',$5,$6)`, [tenant, safetyId, appealId, actor, note, `sgpb:${responseId}`]);
  await db.query(`INSERT INTO ${P}stub_gap_appeal_responses
    (tenant_id,id,version,appeal_id,agency_id,maker_id,checker_id,proposed_outcome,state,response_note,appeal_row_version,safety_proposal_event_id,grant_hash,intent_digest)
    VALUES($1,$2,1,$3,$4,$5,NULL,$6,'PROPOSED',$7,$8,$9,NULL,NULL)`,
  [tenant, responseId, appealId, found.agency_id, actor, outcome, note, updated.row_version, safetyId]);
  return { subject: responseId, status: 'PENDING', v: 1 };
}
export type AppealDecideConsume = (action?: string) => Promise<{ grantHash: string; intent: string }>;

// Cross-org checker: an ACTIVE ADMIN or BUYER of this tenant. AGENCY users file responses (maker) and never decide.
async function crossOrgCheckerScope(db: PoolClient, actor: string, tenant: string): Promise<boolean> {
  return !!(await one(db, `SELECT 1 FROM ${P}users WHERE tenant_id=$1::uuid AND id=$2::uuid AND role IN ('ADMIN','BUYER') AND active`, [tenant, actor]));
}
export async function decideAppealResponse(db: PoolClient, actor: string, tenant: string, responseIdRaw: unknown,
  expectedVersion: number, payload: Record<string, unknown>, consume: AppealDecideConsume) {
  const responseId = ref(responseIdRaw);
  await lock(db, `sgpb-appeal-decide:${tenant}:${responseId}`);
  const resp = await one(db, `SELECT * FROM ${P}stub_gap_appeal_responses WHERE id=$1 ORDER BY version DESC LIMIT 1`, [responseId]);
  if (!resp) fail(404, 'NOT_FOUND');
  if (sameId(resp.maker_id, actor)) fail(403, 'SELF_APPROVAL_FORBIDDEN');
  if (!(await crossOrgCheckerScope(db, actor, tenant))) fail(404, 'NOT_FOUND');
  if (expectedVersion !== 1 || payload.version !== 1 || Number(resp.version) !== 1) fail(409, 'STALE_VERSION');
  exactKeys(payload, ['version', 'decision', 'reason'], ['version', 'decision', 'reason']);
  if (payload.decision !== 'APPROVED' && payload.decision !== 'REJECTED') fail(422, 'INVALID_DECISION');
  const reason = safeText(payload.reason);
  if (reason.length < 3) fail(422, 'INVALID_REASON');
  const appeal = await one(db, `SELECT id,status,row_version FROM ${P}worker_appeals WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
    [tenant, resp.appeal_id]);
  if (!appeal) fail(404, 'NOT_FOUND');
  if (Number(appeal.row_version) !== Number(resp.appeal_row_version)) fail(409, 'SOURCE_CHANGED');
  if (appeal.status !== 'UNDER_REVIEW') fail(409, 'APPEAL_NOT_IN_REVIEW');
  const grant = await consume('WAVE_C_APPEAL_CHECKER_DECIDE');
  let state: string, newRv = Number(appeal.row_version);
  if (payload.decision === 'APPROVED') {
    const mapping: Record<AppealOutcome, { state: string; appealStatus: string }> = {
      UPHOLD: { state: 'UPHELD', appealStatus: 'UPHELD' },
      DISMISS: { state: 'DISMISSED', appealStatus: 'DISMISSED' },
      REMAND: { state: 'REMANDED', appealStatus: 'SUBMITTED' },
    };
    const m = mapping[resp.proposed_outcome as AppealOutcome];
    state = m.state;
    const upd = await one(db, `UPDATE ${P}worker_appeals SET status=$3,
      resolution_note=CASE WHEN $3='SUBMITTED' THEN NULL ELSE $4 END,
      row_version=row_version+1,updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND row_version=$5 RETURNING row_version`,
    [tenant, resp.appeal_id, m.appealStatus, resp.response_note, appeal.row_version]);
    if (!upd) fail(409, 'SOURCE_CHANGED');
    newRv = Number(upd.row_version);
  } else {
    state = 'REJECTED';
  }
  await db.query(`INSERT INTO ${P}safety_case_events
    (tenant_id,id,appeal_id,proposal_event_id,proposer_user_id,actor_user_id,event_kind,reason,mfa_grant_id)
    VALUES($1,$2,$3,$4,$5,$6,'DECISION_COMMITTED',$7,$8)`,
  [tenant, randomUUID(), resp.appeal_id, resp.safety_proposal_event_id, resp.maker_id, actor, reason, grant.grantHash]);
  await db.query(`INSERT INTO ${P}stub_gap_appeal_responses
    (tenant_id,id,version,appeal_id,agency_id,maker_id,checker_id,proposed_outcome,state,response_note,appeal_row_version,safety_proposal_event_id,grant_hash,intent_digest)
    VALUES($1,$2,2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
  [tenant, responseId, resp.appeal_id, resp.agency_id, resp.maker_id, actor, resp.proposed_outcome, state, reason, newRv,
    resp.safety_proposal_event_id, grant.grantHash, grant.intent]);
  return { subject: responseId, status: String(payload.decision), v: 2 };
}
const LATEST_RESPONSE_SQL = `SELECT r.*,(SELECT p.response_note FROM ${P}stub_gap_appeal_responses p
  WHERE p.tenant_id=r.tenant_id AND p.id=r.id AND p.version=1) AS proposal_note
  FROM ${P}stub_gap_appeal_responses r
  WHERE NOT EXISTS(SELECT 1 FROM ${P}stub_gap_appeal_responses n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.version>r.version)`;
function wavecAppealStatus(state: string): string {
  if (state === 'PROPOSED') return 'PENDING';
  if (state === 'REJECTED') return 'REJECTED';
  return 'APPROVED';
}
export async function readAppealQueueWavec(db: PoolClient, actor: string) {
  const rows = (await db.query(`${LATEST_RESPONSE_SQL}
    AND (r.agency_id=$1 OR EXISTS(SELECT 1 FROM ${P}wave_c_agency_team_versions m
      WHERE m.tenant_id=r.tenant_id AND m.agency_id=r.agency_id AND m.member_id=$1
        AND m.member_state='ACTIVE' AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_agency_team_versions n
          WHERE n.tenant_id=m.tenant_id AND n.agency_id=m.agency_id AND n.member_id=m.member_id AND n.version>m.version)))
    ORDER BY r.created_at DESC,r.id DESC LIMIT 100`, [actor])).rows;
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (!(await agencyScope(db, actor, String(r.agency_id)))) continue;
    out.push({
      id: r.id, version: r.version, makerIsCurrentUser: sameId(r.maker_id, actor),
      description: r.proposal_note ?? r.response_note, disputeRef: r.appeal_id,
      requestedValue: r.proposed_outcome,
      status: wavecAppealStatus(String(r.state)),
      reason: r.state === 'PROPOSED' ? null : r.response_note,
    });
  }
  // Legacy dispute-case reviews share this queue contract; merge both kinds.
  // Worker fairness appeals (real path) sort first.
  const legacy = await batch3QueueRead(db, 'agency.disputes.appeals', actor);
  return [...out, ...legacy];
}
export async function listAppealResponsesDedicated(db: PoolClient, actor: string, role: string) {
  const rows = role === 'WORKER'
    ? (await db.query(`${LATEST_RESPONSE_SQL.replace('FROM', 'FROM')} AND EXISTS(
        SELECT 1 FROM ${P}worker_appeals wa WHERE wa.tenant_id=r.tenant_id AND wa.id=r.appeal_id AND wa.worker_user_id=$1)
        ORDER BY r.created_at DESC,r.id DESC LIMIT 100`, [actor])).rows
    : (await db.query(`${LATEST_RESPONSE_SQL}
        AND (r.agency_id=$1 OR EXISTS(SELECT 1 FROM ${P}wave_c_agency_team_versions m
          WHERE m.tenant_id=r.tenant_id AND m.agency_id=r.agency_id AND m.member_id=$1 AND m.member_state='ACTIVE'))
        ORDER BY r.created_at DESC,r.id DESC LIMIT 100`, [actor])).rows;
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (role !== 'WORKER' && !(await agencyScope(db, actor, String(r.agency_id)))) continue;
    out.push({
      id: r.id, version: r.version, appealRef: r.appeal_id, agencyRef: r.agency_id,
      makerRef: r.maker_id, checkerRef: r.checker_id ?? null, outcome: r.proposed_outcome,
      state: r.state, status: wavecAppealStatus(String(r.state)),
      note: r.response_note, proposalNote: r.proposal_note ?? null,
      appealRowVersion: r.appeal_row_version, createdAt: iso(r.created_at),
    });
  }
  return out;
}
/** Wave C queue adapters (payload shapes unchanged from the frozen contracts). */
export async function appealQueueCreate(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>) {
  exactKeys(payload, ['targetRef', 'reason', 'value'], ['targetRef', 'reason', 'value']);
  // Genuine worker fairness appeals are answered against canonical
  // worker_appeals. Targets that are not in-scope worker appeals keep the
  // pre-existing Batch-3 dispute-case review flow (same frozen contract).
  const target = payload.targetRef;
  const found = typeof target === 'string' && isUuid(target) ? await appealAgency(db, target) : null;
  if (found?.agency_id && (await agencyScope(db, actor, String(found.agency_id)))) {
    return proposeAppealResponse(db, actor, tenant, payload.targetRef, payload.value, payload.reason);
  }
  return batch3QueueCreate(db, 'agency.disputes.appeals', actor, tenant, payload, safeText);
}
export async function appealQueueDecide(db: PoolClient, actor: string, tenant: string, responseId: string,
  expectedVersion: number, payload: Record<string, unknown>, consume: AppealDecideConsume) {
  const isReal = await one(db, `SELECT 1 FROM ${P}stub_gap_appeal_responses WHERE id=$1`, [responseId]);
  if (isReal) return decideAppealResponse(db, actor, tenant, responseId, expectedVersion, payload, consume);
  return batch3QueueDecide(db, 'agency.disputes.appeals', actor, tenant, responseId, expectedVersion, payload, safeText, consume);
}

// ---------------------------------------------------------------------------
// 4. Emergency contacts + monitored SOS incidents
// ---------------------------------------------------------------------------
function mapContact(r: Record<string, unknown>) {
  return {
    id: r.id, contactKind: r.contact_kind, label: r.label, contactRefMasked: r.contact_ref_masked,
    isPrimary: r.is_primary, active: r.active, propertyRef: r.property_id ?? null,
    version: r.row_version, updatedAt: iso(r.updated_at),
  };
}
const CONTACT_COLS = `id,property_id,contact_kind,label,contact_ref_masked,is_primary,active,row_version,updated_at`;
async function demotePrimary(db: PoolClient, tenant: string, buyerId: string, propertyId: string, kind: string, exceptId?: string) {
  await db.query(`UPDATE ${P}stub_gap_emergency_contacts SET is_primary=false,row_version=row_version+1
    WHERE tenant_id=$1 AND buyer_id=$2 AND property_id=$3 AND contact_kind=$4 AND is_primary AND active
      AND ($5::uuid IS NULL OR id<>$5::uuid)`, [tenant, buyerId, propertyId, kind, exceptId ?? null]);
}
export async function createEmergencyContact(db: PoolClient, actor: string, tenant: string, payload: Record<string, unknown>) {
  const v = validateEmergencyContactPayload(payload, 'create');
  const property = await buyerProperty(db, actor);
  if (v.isPrimary) await demotePrimary(db, tenant, actor, property, String(v.contactKind));
  try {
    const row = await one(db, `INSERT INTO ${P}stub_gap_emergency_contacts
      (tenant_id,id,buyer_id,property_id,contact_kind,label,contact_ref_masked,is_primary,active,row_version,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,1,$3) RETURNING ${CONTACT_COLS}`,
    [tenant, randomUUID(), actor, property, v.contactKind, v.label, v.contactRefMasked, v.isPrimary ?? false]);
    return mapContact(row);
  } catch (e) {
    if (pgCode(e) === '23505') fail(409, 'PRIMARY_CONTACT_EXISTS');
    throw e;
  }
}
export async function updateEmergencyContact(db: PoolClient, actor: string, tenant: string, contactId: string,
  expectedVersion: number, payload: Record<string, unknown>) {
  const v = validateEmergencyContactPayload(payload, 'patch');
  const current = await one(db, `SELECT * FROM ${P}stub_gap_emergency_contacts
    WHERE tenant_id=$1 AND id=$2 AND buyer_id=$3 FOR UPDATE`, [tenant, contactId, actor]);
  if (!current) fail(404, 'NOT_FOUND');
  if (v.isPrimary === true) await demotePrimary(db, tenant, actor, String(current.property_id), String(v.contactKind ?? current.contact_kind), contactId);
  try {
    const row = await one(db, `UPDATE ${P}stub_gap_emergency_contacts SET
      contact_kind=COALESCE($4,contact_kind), label=COALESCE($5,label),
      contact_ref_masked=COALESCE($6,contact_ref_masked), is_primary=COALESCE($7,is_primary),
      active=COALESCE($8,active), row_version=row_version+1
      WHERE tenant_id=$1 AND id=$2 AND buyer_id=$3 AND row_version=$9
      RETURNING ${CONTACT_COLS}`,
    [tenant, contactId, actor, v.contactKind ?? null, v.label ?? null, v.contactRefMasked ?? null,
      v.isPrimary ?? null, v.active ?? null, expectedVersion]);
    if (!row) fail(409, 'STALE_VERSION');
    return mapContact(row);
  } catch (e) {
    if (e instanceof Batch2Error) throw e;
    if (pgCode(e) === '23505') fail(409, 'PRIMARY_CONTACT_EXISTS');
    throw e;
  }
}
export async function listEmergencyContactsBuyer(db: PoolClient, actor: string) {
  const property = await buyerProperty(db, actor);
  const rows = (await db.query(`SELECT ${CONTACT_COLS} FROM ${P}stub_gap_emergency_contacts
    WHERE buyer_id=$1 AND property_id=$2 ORDER BY contact_kind,is_primary DESC,label,id LIMIT 100`, [actor, property])).rows;
  return rows.map((r) => mapContact(r as Record<string, unknown>));
}
export const NATIONAL_EMERGENCY_ENTRY = {
  id: null, contactKind: 'NATIONAL_EMERGENCY', label: 'National emergency 112',
  contactRefMasked: '112', isPrimary: true, active: true, propertyRef: null, version: null, updatedAt: null,
};
export async function getEmergencyDirectory(db: PoolClient, workerActor: string) {
  const props = (await db.query(`SELECT DISTINCT b.property_id FROM ${P}assignments a
    JOIN ${P}bookings b ON b.tenant_id=a.tenant_id AND b.id=a.booking_id
    JOIN ${P}workers w ON w.tenant_id=a.tenant_id AND w.id=a.worker_id
    WHERE w.user_id=$1 AND a.status='ACCEPTED'`, [workerActor])).rows;
  const propertyIds = props.map((r) => String(r.property_id));
  if (propertyIds.length === 0) return [NATIONAL_EMERGENCY_ENTRY];
  const rows = (await db.query(`SELECT ${CONTACT_COLS} FROM ${P}stub_gap_emergency_contacts
    WHERE property_id=ANY($1::uuid[]) AND active
    ORDER BY contact_kind,is_primary DESC,label,id LIMIT 100`, [propertyIds])).rows;
  return [NATIONAL_EMERGENCY_ENTRY, ...rows.map((r) => mapContact(r as Record<string, unknown>))];
}

export const SOS_ZONES = ['SERVICE_GATE', 'BANQUET_HALL', 'KITCHEN', 'STAFF_AREA', 'OTHER'] as const;
const findWorkerBooking = `SELECT b.id FROM ${P}bookings b
  JOIN ${P}assignments a ON (a.tenant_id,a.booking_id)=(b.tenant_id,b.id)
  JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id)
  WHERE b.id=$1 AND w.user_id=$2 AND a.status='ACCEPTED'`;
/** Worker SOS trigger: canonical sos_events row + incident v1 + safety audit. */
export async function triggerSosIncident(db: PoolClient, actor: string, tenant: string, sosId: string,
  bookingRaw: unknown, zoneRaw: unknown, idempotencyKey: string) {
  const booking = ref(bookingRaw);
  if (typeof zoneRaw !== 'string' || !(SOS_ZONES as readonly string[]).includes(zoneRaw)) fail(422, 'INVALID_OPTION');
  if (!(await one(db, findWorkerBooking, [booking, actor]))) fail(404, 'NOT_FOUND');
  await db.query(`INSERT INTO ${P}sos_events(id,tenant_id,worker_user_id,booking_id,coarse_zone,status,idempotency_key)
    VALUES($1,$2,$3,$4,$5,'TRIGGERED',$6)`, [sosId, tenant, actor, booking, zoneRaw, idempotencyKey]);
  await db.query(`INSERT INTO ${P}stub_gap_sos_incidents(tenant_id,sos_id,version,actor_id,state,note,provider_state)
    VALUES($1,$2,1,$3,'TRIGGERED','Worker SOS triggered from safety intake','LOCAL_RECORDED')`, [tenant, sosId, actor]);
  await db.query(`INSERT INTO ${P}safety_case_events(tenant_id,id,sos_id,actor_user_id,event_kind,reason)
    VALUES($1,$2,$3,$4,'REPORTED','Worker SOS triggered from safety intake')`, [tenant, randomUUID(), sosId, actor]);
  return sosId;
}
export async function emergencyIntake(db: PoolClient, actor: string, tenant: string, sosId: string,
  payload: Record<string, unknown>, idempotencyKey: string): Promise<string> {
  await triggerSosIncident(db, actor, tenant, sosId, payload.recordRef, payload.coarseZone, idempotencyKey);
  return 'LOGGED';
}
interface SosScope { sos: Record<string, unknown>; propertyId: string | null; agencyIds: string[] }
async function sosScope(db: PoolClient, actor: string, role: string, sosId: string): Promise<SosScope> {
  const sos = await one(db, `SELECT id,worker_user_id,booking_id,coarse_zone,status,created_at FROM ${P}sos_events WHERE id=$1`, [sosId]);
  if (!sos) fail(404, 'NOT_FOUND');
  let propertyId: string | null = null;
  const agencyIds: string[] = [];
  if (sos.booking_id) {
    const booking = await one(db, `SELECT property_id FROM ${P}bookings WHERE id=$1`, [sos.booking_id]);
    propertyId = booking?.property_id ?? null;
    const agencies = (await db.query(`SELECT DISTINCT w.agency_id FROM ${P}assignments a
      JOIN ${P}workers w ON w.tenant_id=a.tenant_id AND w.id=a.worker_id
      WHERE a.booking_id=$1 AND w.agency_id IS NOT NULL`, [sos.booking_id])).rows;
    for (const a of agencies) agencyIds.push(String(a.agency_id));
  }
  let allowed = false;
  if (role === 'ADMIN') allowed = true;
  else if (role === 'WORKER') allowed = sameId(sos.worker_user_id, actor);
  else if (role === 'BUYER') {
    const mine = await one(db, `SELECT property_id FROM ${P}users WHERE id=$1 AND role='BUYER' AND active`, [actor]);
    allowed = !!propertyId && sameId(mine?.property_id, propertyId);
  } else if (role === 'AGENCY') {
    for (const agencyId of agencyIds) { if (await agencyScope(db, actor, agencyId)) { allowed = true; break; } }
  }
  if (!allowed) fail(404, 'NOT_FOUND');
  return { sos, propertyId, agencyIds };
}
const SOS_TRANSITIONS: Record<string, string[]> = {
  TRIGGERED: ['ACKNOWLEDGED', 'ESCALATED'],
  ACKNOWLEDGED: ['ESCALATED', 'CONTAINED'],
  ESCALATED: ['CONTAINED', 'CLOSED'],
  CONTAINED: ['CLOSED'],
  CLOSED: [],
};
const SOS_ACTION_STATE: Record<string, string> = {
  ack: 'ACKNOWLEDGED', escalate: 'ESCALATED', contain: 'CONTAINED', close: 'CLOSED',
};
const SOS_ACTION_SAFETY_KIND: Record<string, string> = {
  ack: 'SOS_ACKED', escalate: 'SOS_ESCALATED', contain: 'TRIAGED', close: 'TRIAGED',
};
export async function transitionSosIncident(db: PoolClient, actor: string, role: string, tenant: string,
  sosIdRaw: unknown, action: string, noteRaw: unknown) {
  const sosId = ref(sosIdRaw);
  const nextState = SOS_ACTION_STATE[action];
  if (!nextState) fail(422, 'INVALID_ACTION');
  if (role === 'WORKER' && action !== 'escalate') fail(403, 'FORBIDDEN');
  const note = safeText(noteRaw);
  if (note.length < 3) fail(422, 'INVALID_REASON');
  await sosScope(db, actor, role, sosId);
  await lock(db, `sgpb-sos:${tenant}:${sosId}`);
  const latest = await one(db, `SELECT version,state FROM ${P}stub_gap_sos_incidents
    WHERE tenant_id=$1 AND sos_id=$2 ORDER BY version DESC LIMIT 1`, [tenant, sosId]);
  if (!latest) fail(409, 'SOS_INCIDENT_MISSING');
  if (!(SOS_TRANSITIONS[String(latest.state)] ?? []).includes(nextState)) fail(409, 'INVALID_STATE_TRANSITION');
  const version = Number(latest.version) + 1;
  await db.query(`INSERT INTO ${P}stub_gap_sos_incidents(tenant_id,sos_id,version,actor_id,state,note,provider_state)
    VALUES($1,$2,$3,$4,$5,$6,'LOCAL_RECORDED')`, [tenant, sosId, version, actor, nextState, note]);
  await db.query(`INSERT INTO ${P}safety_case_events(tenant_id,id,sos_id,actor_user_id,event_kind,reason)
    VALUES($1,$2,$3,$4,$5,$6)`, [tenant, randomUUID(), sosId, actor, SOS_ACTION_SAFETY_KIND[action], note]);
  return { sosRef: sosId, state: nextState, version };
}
export async function dispatchSosIncident(db: PoolClient, actor: string, role: string, tenant: string, sosIdRaw: unknown) {
  const sosId = ref(sosIdRaw);
  if (role === 'WORKER') fail(403, 'FORBIDDEN');
  await sosScope(db, actor, role, sosId);
  const latest = await one(db, `SELECT state FROM ${P}stub_gap_sos_incidents
    WHERE tenant_id=$1 AND sos_id=$2 ORDER BY version DESC LIMIT 1`, [tenant, sosId]);
  if (!latest) fail(409, 'SOS_INCIDENT_MISSING');
  if (latest.state !== 'ESCALATED') fail(409, 'NOT_ESCALATED');
  // No SMS/call provider adapter is configured in this pack. The local
  // escalation above remains the monitored record; external dispatch is
  // honestly unavailable instead of being faked.
  fail(503, 'PROVIDER_UNAVAILABLE');
}
export async function getSosIncident(db: PoolClient, actor: string, role: string, tenant: string, sosIdRaw: unknown) {
  const sosId = ref(sosIdRaw);
  const scope = await sosScope(db, actor, role, sosId);
  const history = (await db.query(`SELECT version,actor_id,state,note,provider_state,created_at
    FROM ${P}stub_gap_sos_incidents WHERE tenant_id=$1 AND sos_id=$2 ORDER BY version`, [tenant, sosId])).rows;
  const latest = history[history.length - 1];
  return {
    sosRef: sosId, coarseZone: scope.sos.coarse_zone, bookingRef: scope.sos.booking_id ?? null,
    state: latest?.state ?? 'UNRECORDED', version: latest?.version ?? 0,
    history: history.map((h) => ({
      version: h.version, state: h.state, actorRef: h.actor_id, note: h.note,
      providerState: h.provider_state, createdAt: iso(h.created_at),
    })),
  };
}

// ---------------------------------------------------------------------------
// Dedicated REST handler: /api/v1/stub-gap-pack-b/...
// ---------------------------------------------------------------------------
export interface StubGapPackBContext {
  pool: QueryablePool | null | undefined;
  productApiCtx: ProductApiContext;
}
const PREFIX = '/api/v1/stub-gap-pack-b/';
function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
async function parseBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let n = 0; const chunks: Buffer[] = [];
  for await (const c of req) {
    const b = Buffer.from(c as Buffer); n += b.length;
    if (n > 16384) fail(413, 'BODY_TOO_LARGE');
    chunks.push(b);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString());
    if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(422, 'INVALID_BODY');
    return v as Record<string, unknown>;
  } catch { return fail(422, 'INVALID_BODY'); }
}
function versionHeader(req: IncomingMessage): number {
  const h = req.headers['if-match'];
  if (typeof h !== 'string' || !/^"(0|[1-9][0-9]{0,8})"$/.test(h)) fail(409, 'VERSION_REQUIRED');
  return parseInt(h.slice(1, -1), 10);
}
type DownloadResult = { body: string; filename: string; contentType: string };

export async function handleStubGapPackBRequest(req: IncomingMessage, res: ServerResponse, ctx: StubGapPackBContext): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith(PREFIX)) return false;
  const seg = url.pathname.slice(PREFIX.length).split('/').filter(Boolean);
  const method = req.method ?? 'GET';
  try {
    const auth = await authenticateProductRequest(req, ctx.productApiCtx);
    if (!auth.ok) { sendJson(res, auth.status, { ok: false, code: auth.error }); return true; }
    if (auth.authMethod !== 'cookie') { sendJson(res, 403, { ok: false, code: 'FORBIDDEN' }); return true; }
    if (!isUuid(auth.claims.tenantId) || !isUuid(auth.claims.sub)) fail(403, 'FORBIDDEN');
    const tenant = auth.claims.tenantId, actor = auth.claims.sub, role = auth.claims.role;
    if (!ctx.pool) fail(503, 'DB_UNAVAILABLE');
    const payload = method === 'GET' ? null : await parseBody(req);
    const requireRole = (...roles: string[]) => { if (!roles.includes(role)) fail(403, 'FORBIDDEN'); };

    const [resource, param, sub] = seg;
    let status = 200;
    let data: unknown;
    let download: DownloadResult | undefined;
    const run = async <T>(fn: (db: PoolClient) => Promise<T>): Promise<T> => withTenantTx(ctx.pool!, { tenantId: tenant, role: 'app_runtime' }, async (db) => {
      const g = (await db.query("SELECT current_user AS role,rolsuper,rolbypassrls,current_setting('server_version_num')::int AS version FROM pg_roles WHERE rolname=current_user")).rows[0];
      if (!g || g.role !== 'app_runtime' || g.rolsuper || g.rolbypassrls || g.version < 160000 || g.version >= 170000) fail(503, 'DB_ROLE_UNSAFE');
      return fn(db);
    });

    if (resource === 'venue-zones' && seg.length === 1) {
      requireRole('BUYER');
      if (method === 'GET') data = await run((db) => listVenueZones(db, actor, { cursor: url.searchParams.get('cursor') }));
      else if (method === 'POST') { status = 201; data = await run((db) => createVenueZone(db, actor, tenant, payload!)); }
      else fail(405, 'METHOD_NOT_ALLOWED');
    } else if (resource === 'venue-zones' && seg.length === 2) {
      requireRole('BUYER');
      if (method !== 'PATCH') fail(405, 'METHOD_NOT_ALLOWED');
      const expected = versionHeader(req);
      data = await run((db) => updateVenueZone(db, actor, tenant, ref(param), expected, payload!));
    } else if (resource === 'gst-downloads' && seg.length === 1) {
      requireRole('BUYER');
      if (method === 'GET') {
        const cursor = url.searchParams.get('cursor');
        data = await run(async (db) => {
          const page = await readGstDownloadsWavec(db, actor, cursor);
          const artifacts = (await db.query(`SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
            WHERE owner_user_id=$1 AND kind='GST_INVOICE_CSV' ORDER BY created_at DESC LIMIT 25`, [actor])).rows;
          return { ...page, artifacts: artifacts.map((a) => mapArtifact(a as Record<string, unknown>)) };
        });
      } else if (method === 'POST') {
        status = 201;
        data = await run(async (db) => mapArtifact(await generateGstArtifact(db, actor, tenant, payload!.invoiceRef), true));
      } else fail(405, 'METHOD_NOT_ALLOWED');
    } else if (resource === 'gst-downloads' && seg.length === 3 && sub === 'download') {
      requireRole('BUYER');
      if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
      download = await run(async (db) => {
        const r = await getGstDownload(db, actor, tenant, param);
        return { body: r.body, filename: r.filename, contentType: r.contentType };
      });
    } else if (resource === 'analytics-exports' && seg.length === 1) {
      requireRole('BUYER');
      if (method === 'GET') {
        data = await run(async (db) => {
          const page = await readAnalyticsExportsWavec(db, actor, url.searchParams.get('cursor'));
          const rows = (await db.query(`SELECT ${ARTIFACT_COLS} FROM ${P}stub_gap_export_artifacts
            WHERE owner_user_id=$1 AND kind='ANALYTICS_CSV' ORDER BY created_at DESC LIMIT 26`, [actor])).rows;
          return { items: rows.slice(0, 25).map((r) => mapArtifact(r as Record<string, unknown>)), nextCursor: rows.length > 25 ? rows[24].id : page.nextCursor };
        });
      } else if (method === 'POST') {
        status = 201;
        data = await run(async (db) => mapArtifact(await createAnalyticsArtifact(db, actor, tenant, payload!), true));
      } else fail(405, 'METHOD_NOT_ALLOWED');
    } else if (resource === 'analytics-exports' && seg.length === 3 && sub === 'download') {
      requireRole('BUYER');
      if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
      download = await run(async (db) => {
        const r = await getAnalyticsDownload(db, actor, tenant, param);
        return { body: r.body, filename: r.filename, contentType: r.contentType };
      });
    } else if (resource === 'appeal-responses' && seg.length === 1) {
      if (method === 'GET') {
        requireRole('AGENCY', 'WORKER');
        data = await run((db) => listAppealResponsesDedicated(db, actor, role));
      } else if (method === 'POST') {
        requireRole('AGENCY');
        status = 201;
        data = await run(async (db) => {
          exactKeys(payload!, ['appealRef', 'outcome', 'reason'], ['appealRef', 'outcome', 'reason']);
          const r = await proposeAppealResponse(db, actor, tenant, payload!.appealRef, payload!.outcome, payload!.reason);
          return { id: r.subject, status: r.status, version: r.v };
        });
      } else fail(405, 'METHOD_NOT_ALLOWED');
    } else if (resource === 'appeal-responses' && seg.length === 3 && sub === 'decide') {
      // Cross-org checker: ADMIN or BUYER (MFA step-up). The maker (AGENCY) can never decide.
      requireRole('ADMIN', 'BUYER');
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      const expected = versionHeader(req);
      const responseId = ref(param);
      data = await run((db) => decideAppealResponse(db, actor, tenant, responseId, expected, payload!, async () => {
        const grant = req.headers['x-mfa-step-up'];
        if (typeof grant !== 'string') fail(403, 'MFA_REQUIRED');
        const intent = buildStepUpIntentDigest({
          tenantId: tenant, userId: actor, action: 'WAVE_C_APPEAL_CHECKER_DECIDE',
          method: 'POST', path: url.pathname, targetId: responseId, body: payload!,
        });
        await getOrInitAdminMfaService(ctx.productApiCtx).consumeActionStepUp({
          tenantId: tenant, userId: actor, sessionDigest: resolveSessionDigestForMfa(auth),
          intentDigest: intent, stepUpToken: grant as string, nowMs: ctx.productApiCtx.nowMs(), txClient: db,
        });
        return { grantHash: hashOpaqueToken(grant as string), intent };
      }));
    } else if (resource === 'emergency-contacts' && seg.length === 1) {
      requireRole('BUYER');
      if (method === 'GET') data = await run((db) => listEmergencyContactsBuyer(db, actor));
      else if (method === 'POST') { status = 201; data = await run((db) => createEmergencyContact(db, actor, tenant, payload!)); }
      else fail(405, 'METHOD_NOT_ALLOWED');
    } else if (resource === 'emergency-contacts' && seg.length === 2) {
      requireRole('BUYER');
      if (method !== 'PATCH') fail(405, 'METHOD_NOT_ALLOWED');
      const expected = versionHeader(req);
      data = await run((db) => updateEmergencyContact(db, actor, tenant, ref(param), expected, payload!));
    } else if (resource === 'emergency-directory' && seg.length === 1) {
      requireRole('WORKER');
      if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
      data = await run((db) => getEmergencyDirectory(db, actor));
    } else if (resource === 'sos' && seg.length === 2) {
      if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
      data = await run((db) => getSosIncident(db, actor, role, tenant, param));
    } else if (resource === 'sos' && seg.length === 3 && ['ack', 'escalate', 'contain', 'close', 'dispatch'].includes(sub)) {
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      if (sub === 'dispatch') {
        requireRole('BUYER', 'AGENCY', 'ADMIN');
        await run((db) => dispatchSosIncident(db, actor, role, tenant, param)); // always throws 503 after scope checks
        fail(503, 'PROVIDER_UNAVAILABLE');
      }
      if (sub === 'escalate') requireRole('BUYER', 'AGENCY', 'ADMIN', 'WORKER');
      else requireRole('BUYER', 'AGENCY', 'ADMIN');
      exactKeys(payload!, ['reason'], ['reason']);
      data = await run((db) => transitionSosIncident(db, actor, role, tenant, param, sub, payload!.reason));
    } else {
      fail(404, 'ROUTE_NOT_FOUND');
    }

    if (download) {
      const bodyBuffer = Buffer.from(download.body, 'utf8');
      res.writeHead(200, {
        'Content-Type': download.contentType,
        'Content-Disposition': `attachment; filename="${download.filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Length': String(bodyBuffer.length),
      });
      res.end(bodyBuffer);
      return true;
    }
    sendJson(res, status, { ok: true, data });
    return true;
  } catch (e) {
    if (e instanceof Batch2Error || e instanceof AdminMfaError) {
      sendJson(res, e.status, { ok: false, code: e.code });
    } else if (pgCode(e) === '23505') {
      sendJson(res, 409, { ok: false, code: 'CONFLICT' });
    } else if (pgCode(e) === '23514') {
      sendJson(res, 422, { ok: false, code: 'DB_VALIDATION_FAILED' });
    } else {
      console.error('[stub-gap-pack-b] operation failed', pgCode(e).replace(/[^A-Z0-9]/g, '').slice(0, 16) || 'UNKNOWN');
      sendJson(res, 503, { ok: false, code: 'DB_UNAVAILABLE' });
    }
    return true;
  }
}
