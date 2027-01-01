/**
 * AtithiOps — Stub-gap pack A: DB-backed admin API (PG16, FORCE RLS, app_runtime).
 *
 * Mounted under `/api/v1/stub-gap-a/*` (ADMIN role only):
 *   SLA timers (admin.command.sla-timers)
 *     - GET  sla-timers                       list tenant timers
 *     - POST sla-timers                       create DISPATCH / CHECK_IN timer for an active booking (idempotent)
 *     - POST sla-timers/evaluate              sweep against the server clock: escalate / breach (CAS + event log)
 *     - POST sla-timers/:id/satisfy           manual satisfy (If-Match version, terminal)
 *   Scheduled exports (admin.reports.scheduled-exports)
 *     - GET  scheduled-exports/schedules      own schedules
 *     - POST scheduled-exports/schedules      create DAILY/WEEKLY schedule (idempotent)
 *     - GET  scheduled-exports/jobs           own jobs
 *     - POST scheduled-exports/jobs           one-off bookings CSV job for a closed period (idempotent)
 *     - POST scheduled-exports/run-due        materialize due schedules, then run the job queue
 *     - GET  scheduled-exports/jobs/:id/download  owner-only checksum-verified CSV download
 *   Outbound webhooks (admin.adapters.webhooks)
 *     - GET  webhooks/endpoints               list endpoints
 *     - POST webhooks/endpoints               register https endpoint (SSRF-guarded, idempotent)
 *     - GET  webhooks/deliveries              list deliveries
 *     - POST webhooks/deliveries              enqueue signed-envelope delivery (idempotent)
 *     - POST webhooks/deliveries/:id/requeue  dead-letter → one extra attempt (If-Match)
 *     - POST webhooks/dispatch                send due deliveries; 503 PROVIDER_UNAVAILABLE unless explicitly enabled
 *
 * Invariants: 401 unauthenticated / 403 CSRF or non-ADMIN / 404 cross-tenant or non-owner (IDOR-safe) /
 * 409 stale version, illegal transition, duplicate or idempotency reuse / 422 invalid input /
 * 503 DB_UNAVAILABLE, DB_ROLE_UNSAFE, PROVIDER_UNAVAILABLE. Clock = productApiCtx.nowMs().
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PoolClient } from 'pg';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { authenticateProductRequest, headerValue, type ProductApiContext } from './productApi';
import {
  EXPORT_CADENCE_MS,
  EXPORT_CADENCES,
  EXPORT_DEFAULT_MAX_ROWS,
  EXPORT_LEASE_MS,
  EXPORT_REPORT_KINDS,
  SLA_TIMER_KINDS,
  WEBHOOK_MAX_ATTEMPTS_DEFAULT,
  WEBHOOK_SEND_TIMEOUT_MS,
  buildBookingsCsv,
  canSlaTransition,
  canonicalJson,
  computeSlaWindow,
  decideWebhookAttempt,
  exportPeriodValid,
  exportRetryBackoffMs,
  sha256Hex,
  signWebhookBody,
  slaAutomaticTransitions,
  slaReasonCode,
  assertSafeWebhookTargetUrl,
  createEgressGuardedSender,
  webhookDispatchGate,
  type ExportCadence,
  type SlaState,
  type SlaTimerKind,
  type BookingExportRow,
} from './stubGapPackA';
import type { WaveCWebhookEgressOptions } from './waveCWebhookEgressGuard';

export const STUB_GAP_A_PREFIX = '/api/v1/stub-gap-a/';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_BODY_DRAIN_BYTES = 64 * 1024;
const DB_ROLE_CACHE_TTL_MS = 60_000;
const DISPATCH_BATCH = 10;
const SWEEP_BATCH = 500;
const JOB_BATCH = 10;

export type WebhookSender = (input: {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}) => Promise<{ ok: boolean; statusCode?: number; errorCode?: string }>;

export interface StubGapPackAApiContext {
  productApiCtx: ProductApiContext;
  pool: QueryablePool | null;
  txRole?: 'app_runtime';
  envLookup?: (key: string) => string | undefined;
  webhookSender?: WebhookSender;
  exportMaxRows?: number;
}

export class StubGapError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string
  ) {
    super(code);
  }
}

function fail(status: number, code: string, detail?: string): never {
  throw new StubGapError(status, code, detail);
}

// ── Generic HTTP helpers ────────────────────────────────────────────────────

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(extraHeaders ?? {}) });
  res.end(JSON.stringify(body));
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, code, error });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  let oversize = false;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    total += buf.length;
    // Drain a bounded amount so the 413 reaches the client intact; refuse outright beyond the hard cap.
    if (total > MAX_BODY_DRAIN_BYTES) fail(413, 'BODY_TOO_LARGE');
    if (total > MAX_BODY_BYTES) {
      oversize = true;
      continue;
    }
    chunks.push(buf);
  }
  if (oversize) fail(413, 'BODY_TOO_LARGE');
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return fail(422, 'INVALID_BODY');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(422, 'INVALID_BODY');
  return parsed as Record<string, unknown>;
}

function ifMatchVersion(req: IncomingMessage): number {
  const header = headerValue(req, 'if-match');
  if (typeof header !== 'string' || !/^"(0|[1-9][0-9]{0,8})"$/.test(header)) fail(409, 'VERSION_REQUIRED');
  return Number.parseInt(header.slice(1, -1), 10);
}

// ── Input validation ────────────────────────────────────────────────────────

function uuidField(value: unknown): string {
  if (typeof value !== 'string' || !STRICT_UUID_REGEX.test(value)) fail(422, 'INVALID_REFERENCE');
  return value.toLowerCase();
}

function enumField<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) fail(422, 'INVALID_FIELD');
  return value as T;
}

function idempotencyKeyField(body: Record<string, unknown>): string {
  const key = body.idempotencyKey;
  if (typeof key !== 'string' || !/^[A-Za-z0-9._:-]{4,128}$/.test(key)) fail(422, 'INVALID_IDEMPOTENCY_KEY');
  return key;
}

const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
function isoField(value: unknown): number {
  if (typeof value !== 'string' || !ISO_UTC_REGEX.test(value)) fail(422, 'INVALID_PERIOD');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) fail(422, 'INVALID_PERIOD');
  return ms;
}

const SECRET_WORD_REGEX = /\b(?:password|passwd|otp|secret|bearer|token|api[_-]?key)\b/i;
const LONG_DIGIT_RUN_REGEX = /(?:\p{Nd}[\s-]?){7,}/u;
const EXACT_GPS_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;

/** NFKC + invisible-format strip + control-char/secret/phone/Aadhaar-like/GPS rejection. */
function safeText(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string') fail(422, 'INVALID_TEXT');
  const text = value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim();
  if (text.length < min || text.length > max) fail(422, 'INVALID_TEXT');
  if (/[\u0000-\u001F\u007F-\u009F]/.test(text)) fail(422, 'INVALID_TEXT');
  if (SECRET_WORD_REGEX.test(text) || LONG_DIGIT_RUN_REGEX.test(text) || EXACT_GPS_REGEX.test(text)) {
    fail(422, 'INVALID_TEXT');
  }
  return text;
}

function assertSafePayload(value: unknown, depth = 0): void {
  if (depth > 6) fail(422, 'INVALID_PAYLOAD');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) fail(422, 'INVALID_PAYLOAD');
    return;
  }
  if (typeof value === 'string') {
    try {
      safeText(value, 0, 240);
    } catch {
      fail(422, 'INVALID_PAYLOAD');
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 50) fail(422, 'INVALID_PAYLOAD');
    value.forEach((v) => assertSafePayload(v, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 50) fail(422, 'INVALID_PAYLOAD');
    for (const [k, v] of entries) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k)) fail(422, 'INVALID_PAYLOAD');
      assertSafePayload(v, depth + 1);
    }
    return;
  }
  fail(422, 'INVALID_PAYLOAD');
}

function requestHash(body: Record<string, unknown>): string {
  const { idempotencyKey: _ignored, ...rest } = body;
  try {
    return sha256Hex(canonicalJson(rest));
  } catch {
    return fail(422, 'INVALID_BODY');
  }
}

// ── DB helpers ──────────────────────────────────────────────────────────────

interface TxCtx {
  tenantId: string;
  role?: 'app_runtime';
}

const P = 'atithi_product_v1';
const iso = (value: Date | string | number): string => new Date(value).toISOString();

/** Maps PG errors to honest HTTP codes without leaking SQL text. */
function mapError(err: unknown): { status: number; code: string } {
  if (err instanceof StubGapError) return { status: err.status, code: err.code };
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (code === '23505') return { status: 409, code: 'DUPLICATE' };
  if (code === '23503') return { status: 422, code: 'INVALID_REFERENCE' };
  if (code === '23514') return { status: 409, code: 'INVALID_STATE' };
  if (code === '42501') return { status: 403, code: 'FORBIDDEN' };
  console.error('[stub-gap-a] operation failed', code ? code.replace(/[^A-Z0-9]/g, '').slice(0, 16) : 'UNKNOWN');
  return { status: 503, code: 'DB_UNAVAILABLE' };
}

const roleCache = new WeakMap<QueryablePool, { safe: boolean; checkedAtMs: number }>();

async function dbRoleState(pool: QueryablePool, nowMs: number): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const cached = roleCache.get(pool);
  if (cached && nowMs - cached.checkedAtMs < DB_ROLE_CACHE_TTL_MS) return cached.safe ? 'ok' : 'unsafe';
  try {
    const res = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'
    );
    const row = res.rows[0];
    if (!row) return 'unavailable';
    const safe = !row.rolsuper && !row.rolbypassrls;
    roleCache.set(pool, { safe, checkedAtMs: nowMs });
    return safe ? 'ok' : 'unsafe';
  } catch {
    return 'unavailable';
  }
}

/** Replay-or-conflict for idempotent creates. Returns the stored row when the same request is replayed. */
function assertIdempotentReplay(storedHash: string, incomingHash: string): void {
  if (storedHash !== incomingHash) fail(409, 'IDEMPOTENCY_KEY_REUSED');
}

// ── A. SLA timers ───────────────────────────────────────────────────────────

interface SlaRow {
  id: string;
  booking_id: string;
  timer_kind: SlaTimerKind;
  starts_at: Date;
  escalate_at: Date;
  breach_at: Date;
  state: SlaState;
  version: number;
  request_sha256?: string;
}

const serializeSla = (r: SlaRow) => ({
  id: r.id,
  bookingId: r.booking_id,
  timerKind: r.timer_kind,
  state: r.state,
  version: r.version,
  startsAt: iso(r.starts_at),
  escalateAt: iso(r.escalate_at),
  breachAt: iso(r.breach_at),
});

const SLA_COLUMNS = `id, booking_id, timer_kind, starts_at, escalate_at, breach_at, state, version`;

async function listSlaTimers(pool: QueryablePool, tx: TxCtx) {
  return withTenantTx(pool, tx, async (c) => {
    const res = await c.query<SlaRow>(
      `SELECT ${SLA_COLUMNS} FROM ${P}.sla_timers WHERE tenant_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 100`,
      [tx.tenantId]
    );
    return res.rows.map(serializeSla);
  });
}

async function createSlaTimer(pool: QueryablePool, tx: TxCtx, actor: string, body: Record<string, unknown>) {
  const bookingId = uuidField(body.bookingId);
  const kind = enumField(body.timerKind, SLA_TIMER_KINDS);
  const key = idempotencyKeyField(body);
  const hash = requestHash(body);
  return withTenantTx(pool, tx, async (c) => {
    const prior = await c.query<SlaRow>(
      `SELECT ${SLA_COLUMNS}, request_sha256 FROM ${P}.sla_timers WHERE tenant_id = $1::uuid AND idempotency_key = $2`,
      [tx.tenantId, key]
    );
    if (prior.rowCount) {
      assertIdempotentReplay(prior.rows[0].request_sha256 ?? '', hash);
      return { ...serializeSla(prior.rows[0]), replayed: true };
    }
    const booking = await c.query<{ status: string; starts_at: Date }>(
      `SELECT status, starts_at FROM ${P}.bookings WHERE tenant_id = $1::uuid AND id = $2::uuid`,
      [tx.tenantId, bookingId]
    );
    if (!booking.rowCount) fail(404, 'NOT_FOUND');
    if (booking.rows[0].status === 'CLOSED' || booking.rows[0].status === 'CANCELLED') {
      fail(409, 'BOOKING_NOT_ACTIVE');
    }
    const dup = await c.query(
      `SELECT 1 FROM ${P}.sla_timers WHERE tenant_id = $1::uuid AND booking_id = $2::uuid AND timer_kind = $3`,
      [tx.tenantId, bookingId, kind]
    );
    if (dup.rowCount) fail(409, 'DUPLICATE_TIMER');
    const startsMs = new Date(booking.rows[0].starts_at).getTime();
    const window = computeSlaWindow(kind, startsMs);
    // Windows anchor to booking start, never to request time, so they are deterministic.
    const res = await c.query<SlaRow>(
      `INSERT INTO ${P}.sla_timers (tenant_id, id, booking_id, timer_kind, starts_at, escalate_at, breach_at,
                                    idempotency_key, request_sha256, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz, $8, $9, $10::uuid)
       RETURNING ${SLA_COLUMNS}`,
      [
        tx.tenantId,
        randomUUID(),
        bookingId,
        kind,
        iso(startsMs),
        iso(window.escalateAtMs),
        iso(window.breachAtMs),
        key,
        hash,
        actor,
      ]
    );
    return serializeSla(res.rows[0]);
  });
}

async function evaluateSlaTimers(pool: QueryablePool, tx: TxCtx, actor: string, nowMs: number) {
  const nowIso = iso(nowMs);
  return withTenantTx(pool, tx, async (c) => {
    const due = await c.query<SlaRow>(
      `SELECT ${SLA_COLUMNS} FROM ${P}.sla_timers
        WHERE tenant_id = $1::uuid AND state IN ('PENDING', 'ESCALATED') AND escalate_at <= $2::timestamptz
        ORDER BY escalate_at, id LIMIT ${SWEEP_BATCH} FOR UPDATE SKIP LOCKED`,
      [tx.tenantId, nowIso]
    );
    let escalated = 0;
    let breached = 0;
    for (const row of due.rows) {
      let state: SlaState = row.state;
      let version = row.version;
      const steps = slaAutomaticTransitions(
        state,
        new Date(row.escalate_at).getTime(),
        new Date(row.breach_at).getTime(),
        nowMs
      );
      for (const to of steps) {
        const cas = await c.query<{ version: number }>(
          `UPDATE ${P}.sla_timers SET state = $4, version = version + 1, updated_at = $5::timestamptz
            WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = $6
            RETURNING version`,
          [tx.tenantId, row.id, version, to, nowIso, state]
        );
        if (!cas.rowCount) fail(409, 'STALE_VERSION');
        await c.query(
          `INSERT INTO ${P}.sla_timer_events (tenant_id, id, timer_id, from_state, to_state, reason_code, actor_user_id, server_now)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::uuid, $8::timestamptz)`,
          [tx.tenantId, randomUUID(), row.id, state, to, slaReasonCode(to), actor, nowIso]
        );
        state = to;
        version = cas.rows[0].version;
        if (to === 'ESCALATED') escalated += 1;
        else breached += 1;
      }
    }
    return { evaluated: due.rowCount ?? 0, escalated, breached, serverNow: nowIso };
  });
}

async function satisfySlaTimer(pool: QueryablePool, tx: TxCtx, actor: string, timerId: string, expectedVersion: number, nowMs: number) {
  const nowIso = iso(nowMs);
  return withTenantTx(pool, tx, async (c) => {
    const found = await c.query<SlaRow>(
      `SELECT ${SLA_COLUMNS} FROM ${P}.sla_timers WHERE tenant_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
      [tx.tenantId, timerId]
    );
    if (!found.rowCount) fail(404, 'NOT_FOUND');
    const row = found.rows[0];
    if (row.version !== expectedVersion) fail(409, 'STALE_VERSION');
    if (!canSlaTransition(row.state, 'SATISFIED')) fail(409, 'INVALID_TRANSITION');
    const cas = await c.query<SlaRow>(
      `UPDATE ${P}.sla_timers SET state = 'SATISFIED', version = version + 1, updated_at = $4::timestamptz
        WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = $5
        RETURNING ${SLA_COLUMNS}`,
      [tx.tenantId, timerId, expectedVersion, nowIso, row.state]
    );
    if (!cas.rowCount) fail(409, 'STALE_VERSION');
    await c.query(
      `INSERT INTO ${P}.sla_timer_events (tenant_id, id, timer_id, from_state, to_state, reason_code, actor_user_id, server_now)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, 'SATISFIED', 'MANUAL_SATISFIED', $5::uuid, $6::timestamptz)`,
      [tx.tenantId, randomUUID(), timerId, row.state, actor, nowIso]
    );
    return serializeSla(cas.rows[0]);
  });
}

// ── B. Scheduled exports ────────────────────────────────────────────────────

interface ScheduleRow {
  id: string;
  report_kind: string;
  cadence: ExportCadence;
  state: string;
  next_run_at: Date;
  version: number;
  created_by: string;
  request_sha256?: string;
}

const serializeSchedule = (r: ScheduleRow) => ({
  id: r.id,
  reportKind: r.report_kind,
  cadence: r.cadence,
  state: r.state,
  nextRunAt: iso(r.next_run_at),
  version: r.version,
});

interface JobRow {
  id: string;
  schedule_id: string | null;
  report_kind: string;
  period_start: Date;
  period_end: Date;
  state: string;
  attempts: number;
  max_attempts: number;
  version: number;
  row_count: number | null;
  artifact_sha256: string | null;
  last_error_code: string | null;
  finished_at: Date | null;
  request_sha256?: string;
}

const serializeJob = (r: JobRow) => ({
  id: r.id,
  scheduleId: r.schedule_id,
  reportKind: r.report_kind,
  periodStart: iso(r.period_start),
  periodEnd: iso(r.period_end),
  state: r.state,
  attempts: r.attempts,
  maxAttempts: r.max_attempts,
  version: r.version,
  rowCount: r.row_count,
  artifactSha256: r.artifact_sha256,
  lastErrorCode: r.last_error_code,
  finishedAt: r.finished_at ? iso(r.finished_at) : null,
});

const JOB_COLUMNS = `id, schedule_id, report_kind, period_start, period_end, state, attempts, max_attempts, version,
  row_count, artifact_sha256, last_error_code, finished_at`;

function reportKindField(value: unknown): 'BOOKINGS_CSV' {
  return enumField(value, EXPORT_REPORT_KINDS);
}

async function createExportSchedule(pool: QueryablePool, tx: TxCtx, actor: string, body: Record<string, unknown>, nowMs: number) {
  const reportKind = reportKindField(body.reportKind);
  const cadence = enumField(body.cadence, EXPORT_CADENCES);
  const key = idempotencyKeyField(body);
  const hash = requestHash(body);
  return withTenantTx(pool, tx, async (c) => {
    const prior = await c.query<ScheduleRow>(
      `SELECT id, report_kind, cadence, state, next_run_at, version, created_by, request_sha256
         FROM ${P}.export_schedules WHERE tenant_id = $1::uuid AND idempotency_key = $2`,
      [tx.tenantId, key]
    );
    if (prior.rowCount) {
      assertIdempotentReplay(prior.rows[0].request_sha256 ?? '', hash);
      return { ...serializeSchedule(prior.rows[0]), replayed: true };
    }
    // First run is one full cadence after creation, so the first period is [now, now + cadence).
    const firstRun = iso(nowMs + EXPORT_CADENCE_MS[cadence]);
    const res = await c.query<ScheduleRow>(
      `INSERT INTO ${P}.export_schedules (tenant_id, id, report_kind, cadence, next_run_at, idempotency_key, request_sha256, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::timestamptz, $6, $7, $8::uuid)
       RETURNING id, report_kind, cadence, state, next_run_at, version, created_by`,
      [tx.tenantId, randomUUID(), reportKind, cadence, firstRun, key, hash, actor]
    );
    return serializeSchedule(res.rows[0]);
  });
}

async function listExportSchedules(pool: QueryablePool, tx: TxCtx, actor: string) {
  return withTenantTx(pool, tx, async (c) => {
    const res = await c.query<ScheduleRow>(
      `SELECT id, report_kind, cadence, state, next_run_at, version, created_by FROM ${P}.export_schedules
        WHERE tenant_id = $1::uuid AND created_by = $2::uuid ORDER BY created_at DESC, id DESC LIMIT 100`,
      [tx.tenantId, actor]
    );
    return res.rows.map(serializeSchedule);
  });
}

async function createOneOffExportJob(pool: QueryablePool, tx: TxCtx, actor: string, body: Record<string, unknown>, nowMs: number) {
  const reportKind = reportKindField(body.reportKind);
  const startMs = isoField(body.periodStart);
  const endMs = isoField(body.periodEnd);
  const periodError = exportPeriodValid(startMs, endMs, nowMs);
  if (periodError) fail(422, periodError);
  const key = idempotencyKeyField(body);
  const hash = requestHash(body);
  return withTenantTx(pool, tx, async (c) => {
    const prior = await c.query<JobRow>(
      `SELECT ${JOB_COLUMNS}, request_sha256 FROM ${P}.export_jobs WHERE tenant_id = $1::uuid AND idempotency_key = $2`,
      [tx.tenantId, key]
    );
    if (prior.rowCount) {
      assertIdempotentReplay(prior.rows[0].request_sha256 ?? '', hash);
      return { ...serializeJob(prior.rows[0]), replayed: true };
    }
    const res = await c.query<JobRow>(
      `INSERT INTO ${P}.export_jobs (tenant_id, id, requested_by, report_kind, period_start, period_end, run_after,
                                     idempotency_key, request_sha256)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz, $8, $9)
       RETURNING ${JOB_COLUMNS}`,
      [tx.tenantId, randomUUID(), actor, reportKind, iso(startMs), iso(endMs), iso(nowMs), key, hash]
    );
    return serializeJob(res.rows[0]);
  });
}

async function listExportJobs(pool: QueryablePool, tx: TxCtx, actor: string) {
  return withTenantTx(pool, tx, async (c) => {
    const res = await c.query<JobRow>(
      `SELECT ${JOB_COLUMNS} FROM ${P}.export_jobs
        WHERE tenant_id = $1::uuid AND requested_by = $2::uuid ORDER BY created_at DESC, id DESC LIMIT 100`,
      [tx.tenantId, actor]
    );
    return res.rows.map(serializeJob);
  });
}

/** Materialize at most one occurrence per due schedule per call (no catch-up storms). CAS-advances next_run_at. */
export async function materializeDueExportSchedules(pool: QueryablePool, tx: TxCtx, nowMs: number): Promise<number> {
  const nowIso = iso(nowMs);
  return withTenantTx(pool, tx, async (c) => {
    const due = await c.query<ScheduleRow & { next_run_at: Date }>(
      `SELECT id, report_kind, cadence, state, next_run_at, version, created_by FROM ${P}.export_schedules
        WHERE tenant_id = $1::uuid AND state = 'ACTIVE' AND next_run_at <= $2::timestamptz
        ORDER BY next_run_at, id LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [tx.tenantId, nowIso]
    );
    let created = 0;
    for (const sched of due.rows) {
      const periodMs = EXPORT_CADENCE_MS[sched.cadence];
      const periodEndMs = new Date(sched.next_run_at).getTime();
      const periodStartMs = periodEndMs - periodMs;
      const occurrenceKey = `sched-${sched.id.replace(/-/g, '')}-${periodStartMs}`;
      const inserted = await c.query(
        `INSERT INTO ${P}.export_jobs (tenant_id, id, schedule_id, requested_by, report_kind, period_start, period_end,
                                       run_after, idempotency_key, request_sha256)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::timestamptz, $7::timestamptz, $8::timestamptz, $9, $10)
         ON CONFLICT DO NOTHING RETURNING id`,
        [
          tx.tenantId,
          randomUUID(),
          sched.id,
          sched.created_by,
          sched.report_kind,
          iso(periodStartMs),
          iso(periodEndMs),
          nowIso,
          occurrenceKey,
          sha256Hex(occurrenceKey),
        ]
      );
      created += inserted.rowCount ?? 0;
      const advanced = await c.query(
        `UPDATE ${P}.export_schedules SET next_run_at = $4::timestamptz, version = version + 1, updated_at = $5::timestamptz
          WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 RETURNING id`,
        [tx.tenantId, sched.id, sched.version, iso(periodEndMs + periodMs), nowIso]
      );
      if (!advanced.rowCount) fail(409, 'STALE_VERSION');
    }
    return created;
  });
}

export interface ExportRunSummary {
  claimed: number;
  succeeded: number;
  requeued: number;
  failed: number;
}

interface ClaimedJob {
  id: string;
  version: number;
  attempts: number;
  maxAttempts: number;
  periodStart: Date;
  periodEnd: Date;
}

/**
 * Job runner. Phase 1 claims due QUEUED jobs (and expired RUNNING leases) with CAS; phase 2 generates the
 * deterministic CSV and freezes artifact+checksum atomically; failures either re-queue with exponential
 * backoff or become FAILED. Row-limit breaches are terminal (non-retryable).
 */
export async function runExportJobs(
  pool: QueryablePool,
  tx: TxCtx,
  opts: { nowMs: number; maxRows: number; limit?: number }
): Promise<ExportRunSummary> {
  const nowIso = iso(opts.nowMs);
  const summary: ExportRunSummary = { claimed: 0, succeeded: 0, requeued: 0, failed: 0 };

  const claimed: ClaimedJob[] = await withTenantTx(pool, tx, async (c) => {
    const due = await c.query<JobRow & { run_after: Date; lease_until: Date | null }>(
      `SELECT id, state, attempts, max_attempts, version, period_start, period_end
         FROM ${P}.export_jobs
        WHERE tenant_id = $1::uuid
          AND ((state = 'QUEUED' AND run_after <= $2::timestamptz) OR (state = 'RUNNING' AND lease_until <= $2::timestamptz))
        ORDER BY run_after, id LIMIT ${opts.limit ?? JOB_BATCH} FOR UPDATE SKIP LOCKED`,
      [tx.tenantId, nowIso]
    );
    const out: ClaimedJob[] = [];
    for (const job of due.rows) {
      if (job.attempts >= job.max_attempts) {
        // Lease expired after the final attempt: fail closed instead of re-claiming forever.
        await c.query(
          `UPDATE ${P}.export_jobs SET state = 'FAILED', last_error_code = 'EXPORT_MAX_ATTEMPTS', lease_until = NULL,
                  finished_at = $4::timestamptz, version = version + 1, updated_at = $4::timestamptz
            WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3`,
          [tx.tenantId, job.id, job.version, nowIso]
        );
        summary.failed += 1;
        continue;
      }
      const cas = await c.query<{ version: number; attempts: number }>(
        `UPDATE ${P}.export_jobs SET state = 'RUNNING', attempts = attempts + 1, lease_until = $4::timestamptz,
                version = version + 1, updated_at = $5::timestamptz
          WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3
          RETURNING version, attempts`,
        [tx.tenantId, job.id, job.version, iso(opts.nowMs + EXPORT_LEASE_MS), nowIso]
      );
      if (!cas.rowCount) continue;
      out.push({
        id: job.id,
        version: cas.rows[0].version,
        attempts: cas.rows[0].attempts,
        maxAttempts: job.max_attempts,
        periodStart: job.period_start,
        periodEnd: job.period_end,
      });
    }
    return out;
  });

  summary.claimed = claimed.length;
  for (const job of claimed) {
    const outcome = await generateAndFinalizeExport(pool, tx, job, opts);
    if (outcome === 'SUCCEEDED') summary.succeeded += 1;
    else if (outcome === 'REQUEUED') summary.requeued += 1;
    else summary.failed += 1;
  }
  return summary;
}

async function generateAndFinalizeExport(
  pool: QueryablePool,
  tx: TxCtx,
  job: ClaimedJob,
  opts: { nowMs: number; maxRows: number }
): Promise<'SUCCEEDED' | 'REQUEUED' | 'FAILED'> {
  const nowIso = iso(opts.nowMs);
  let failure: { code: string; retryable: boolean } | null = null;
  try {
    const result = await withTenantTx(pool, tx, async (c) => {
      const rows = await c.query<{ id: string; status: string; role_code: string; headcount: number; starts_at: Date; ends_at: Date }>(
        `SELECT id, status, role_code, headcount, starts_at, ends_at FROM ${P}.bookings
          WHERE tenant_id = $1::uuid AND starts_at >= $2::timestamptz AND starts_at < $3::timestamptz
          ORDER BY starts_at, id LIMIT $4`,
        [tx.tenantId, iso(job.periodStart), iso(job.periodEnd), opts.maxRows + 1]
      );
      if ((rows.rowCount ?? 0) > opts.maxRows) {
        return { kind: 'FAIL' as const, code: 'EXPORT_ROW_LIMIT_EXCEEDED', retryable: false };
      }
      const data: BookingExportRow[] = rows.rows.map((r) => ({
        id: r.id,
        status: r.status,
        roleCode: r.role_code,
        headcount: r.headcount,
        startsAt: new Date(r.starts_at),
        endsAt: new Date(r.ends_at),
      }));
      const built = buildBookingsCsv(data);
      const upd = await c.query(
        `UPDATE ${P}.export_jobs SET state = 'SUCCEEDED', row_count = $4, artifact_csv = $5, artifact_sha256 = $6,
                lease_until = NULL, last_error_code = NULL, finished_at = $7::timestamptz,
                version = version + 1, updated_at = $7::timestamptz
          WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'RUNNING'`,
        [tx.tenantId, job.id, job.version, built.rowCount, built.csv, built.sha256, nowIso]
      );
      if (!upd.rowCount) return { kind: 'LOST' as const };
      return { kind: 'SUCCEEDED' as const };
    });
    if (result.kind === 'FAIL') failure = { code: result.code, retryable: result.retryable };
    else if (result.kind === 'LOST') return 'FAILED';
    else return 'SUCCEEDED';
  } catch {
    failure = { code: 'EXPORT_DB_ERROR', retryable: true };
  }

  // Failure path runs in its own transaction so the terminal/retry state is durable.
  const retryable = failure!.retryable;
  return withTenantTx(pool, tx, async (c) => {
    if (retryable && job.attempts < job.maxAttempts) {
      await c.query(
        `UPDATE ${P}.export_jobs SET state = 'QUEUED', run_after = $4::timestamptz, lease_until = NULL,
                last_error_code = $5, version = version + 1, updated_at = $6::timestamptz
          WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'RUNNING'`,
        [tx.tenantId, job.id, job.version, iso(opts.nowMs + exportRetryBackoffMs(job.attempts)), failure!.code, nowIso]
      );
      return 'REQUEUED' as const;
    }
    await c.query(
      `UPDATE ${P}.export_jobs SET state = 'FAILED', lease_until = NULL, last_error_code = $4,
              finished_at = $5::timestamptz, version = version + 1, updated_at = $5::timestamptz
        WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'RUNNING'`,
      [tx.tenantId, job.id, job.version, failure!.code, nowIso]
    );
    return 'FAILED' as const;
  });
}

async function downloadExportJob(pool: QueryablePool, tx: TxCtx, actor: string, jobId: string) {
  return withTenantTx(pool, tx, async (c) => {
    const res = await c.query<{ id: string; state: string; artifact_csv: string | null; artifact_sha256: string | null }>(
      `SELECT id, state, artifact_csv, artifact_sha256 FROM ${P}.export_jobs
        WHERE tenant_id = $1::uuid AND id = $2::uuid AND requested_by = $3::uuid`,
      [tx.tenantId, jobId, actor]
    );
    if (!res.rowCount) fail(404, 'NOT_FOUND');
    const row = res.rows[0];
    if (row.state !== 'SUCCEEDED' || row.artifact_csv === null || row.artifact_sha256 === null) {
      fail(409, 'JOB_NOT_READY');
    }
    if (sha256Hex(row.artifact_csv) !== row.artifact_sha256) fail(409, 'ARTIFACT_INTEGRITY_FAILED');
    return { csv: row.artifact_csv, sha256: row.artifact_sha256, jobId: row.id };
  });
}

// ── C. Outbound webhooks ────────────────────────────────────────────────────

interface EndpointRow {
  id: string;
  label: string;
  target_url: string;
  state: string;
  version: number;
  request_sha256?: string;
}

const serializeEndpoint = (r: EndpointRow) => ({
  id: r.id,
  label: r.label,
  targetUrl: r.target_url,
  state: r.state,
  version: r.version,
});

async function createWebhookEndpoint(pool: QueryablePool, tx: TxCtx, actor: string, body: Record<string, unknown>) {
  const label = safeText(body.label, 3, 60);
  if (typeof body.targetUrl !== 'string') fail(422, 'INVALID_TARGET_URL');
  const target = assertSafeWebhookTargetUrl(body.targetUrl);
  if (!target.ok) fail(422, target.code);
  const key = idempotencyKeyField(body);
  const hash = requestHash(body);
  return withTenantTx(pool, tx, async (c) => {
    const prior = await c.query<EndpointRow>(
      `SELECT id, label, target_url, state, version, request_sha256 FROM ${P}.webhook_endpoints
        WHERE tenant_id = $1::uuid AND idempotency_key = $2`,
      [tx.tenantId, key]
    );
    if (prior.rowCount) {
      assertIdempotentReplay(prior.rows[0].request_sha256 ?? '', hash);
      return { ...serializeEndpoint(prior.rows[0]), replayed: true };
    }
    const res = await c.query<EndpointRow>(
      `INSERT INTO ${P}.webhook_endpoints (tenant_id, id, label, target_url, idempotency_key, request_sha256, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid)
       RETURNING id, label, target_url, state, version`,
      [tx.tenantId, randomUUID(), label, target.url, key, hash, actor]
    );
    return serializeEndpoint(res.rows[0]);
  });
}

async function listWebhookEndpoints(pool: QueryablePool, tx: TxCtx) {
  return withTenantTx(pool, tx, async (c) => {
    const res = await c.query<EndpointRow>(
      `SELECT id, label, target_url, state, version FROM ${P}.webhook_endpoints
        WHERE tenant_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 100`,
      [tx.tenantId]
    );
    return res.rows.map(serializeEndpoint);
  });
}

interface DeliveryRow {
  id: string;
  endpoint_id: string;
  event_type: string;
  state: string;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date;
  version: number;
  last_status_code: number | null;
  last_error_code: string | null;
  request_sha256?: string;
}

const DELIVERY_COLUMNS = `id, endpoint_id, event_type, state, attempts, max_attempts, next_attempt_at, version,
  last_status_code, last_error_code`;

const serializeDelivery = (r: DeliveryRow) => ({
  id: r.id,
  endpointId: r.endpoint_id,
  eventType: r.event_type,
  state: r.state,
  attempts: r.attempts,
  maxAttempts: r.max_attempts,
  nextAttemptAt: iso(r.next_attempt_at),
  version: r.version,
  lastStatusCode: r.last_status_code,
  lastErrorCode: r.last_error_code,
});

async function enqueueWebhookDelivery(pool: QueryablePool, tx: TxCtx, actor: string, body: Record<string, unknown>, nowMs: number) {
  const endpointId = uuidField(body.endpointId);
  const eventType = body.eventType;
  if (typeof eventType !== 'string' || !/^[A-Z][A-Z_.]{2,63}$/.test(eventType)) fail(422, 'INVALID_EVENT_TYPE');
  if (body.payload === null || typeof body.payload !== 'object' || Array.isArray(body.payload)) fail(422, 'INVALID_PAYLOAD');
  assertSafePayload(body.payload);
  const key = idempotencyKeyField(body);
  const hash = requestHash(body);
  const payloadJson = canonicalJson(body.payload);
  if (Buffer.byteLength(payloadJson, 'utf8') > 4096) fail(422, 'PAYLOAD_TOO_LARGE');
  return withTenantTx(pool, tx, async (c) => {
    const prior = await c.query<DeliveryRow>(
      `SELECT ${DELIVERY_COLUMNS}, request_sha256 FROM ${P}.webhook_deliveries
        WHERE tenant_id = $1::uuid AND idempotency_key = $2`,
      [tx.tenantId, key]
    );
    if (prior.rowCount) {
      assertIdempotentReplay(prior.rows[0].request_sha256 ?? '', hash);
      return { ...serializeDelivery(prior.rows[0]), replayed: true };
    }
    const endpoint = await c.query<{ state: string }>(
      `SELECT state FROM ${P}.webhook_endpoints WHERE tenant_id = $1::uuid AND id = $2::uuid`,
      [tx.tenantId, endpointId]
    );
    if (!endpoint.rowCount) fail(404, 'NOT_FOUND');
    if (endpoint.rows[0].state !== 'ACTIVE') fail(409, 'ENDPOINT_DISABLED');
    const deliveryId = randomUUID();
    const envelope = {
      deliveryId,
      eventType,
      createdAt: iso(nowMs),
      payload: body.payload,
    };
    const canonical = canonicalJson(envelope);
    if (Buffer.byteLength(canonical, 'utf8') > 8192) fail(422, 'PAYLOAD_TOO_LARGE');
    const res = await c.query<DeliveryRow>(
      `INSERT INTO ${P}.webhook_deliveries (tenant_id, id, endpoint_id, event_type, envelope_json, body_sha256,
                                            next_attempt_at, idempotency_key, request_sha256, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::jsonb, $6, $7::timestamptz, $8, $9, $10::uuid)
       RETURNING ${DELIVERY_COLUMNS}`,
      [
        tx.tenantId,
        deliveryId,
        endpointId,
        eventType,
        JSON.stringify(envelope),
        sha256Hex(canonical),
        iso(nowMs),
        key,
        hash,
        actor,
      ]
    );
    return serializeDelivery(res.rows[0]);
  });
}

async function listWebhookDeliveries(pool: QueryablePool, tx: TxCtx) {
  return withTenantTx(pool, tx, async (c) => {
    const res = await c.query<DeliveryRow>(
      `SELECT ${DELIVERY_COLUMNS} FROM ${P}.webhook_deliveries
        WHERE tenant_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 100`,
      [tx.tenantId]
    );
    return res.rows.map(serializeDelivery);
  });
}

async function requeueDeadLetter(pool: QueryablePool, tx: TxCtx, deliveryId: string, expectedVersion: number, nowMs: number) {
  const nowIso = iso(nowMs);
  return withTenantTx(pool, tx, async (c) => {
    const found = await c.query<DeliveryRow>(
      `SELECT ${DELIVERY_COLUMNS} FROM ${P}.webhook_deliveries WHERE tenant_id = $1::uuid AND id = $2::uuid FOR UPDATE`,
      [tx.tenantId, deliveryId]
    );
    if (!found.rowCount) fail(404, 'NOT_FOUND');
    const row = found.rows[0];
    if (row.version !== expectedVersion) fail(409, 'STALE_VERSION');
    if (row.state !== 'DEAD_LETTER') fail(409, 'INVALID_TRANSITION');
    if (row.attempts >= 20) fail(409, 'RETRY_BUDGET_EXHAUSTED');
    // Requeue grants exactly one additional attempt; attempt_no keeps increasing so the attempt log stays unique.
    const cas = await c.query<DeliveryRow>(
      `UPDATE ${P}.webhook_deliveries SET state = 'QUEUED', max_attempts = LEAST(20, attempts + 1),
              next_attempt_at = $4::timestamptz, dead_lettered_at = NULL, last_error_code = NULL,
              version = version + 1, updated_at = $4::timestamptz
        WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'DEAD_LETTER'
        RETURNING ${DELIVERY_COLUMNS}`,
      [tx.tenantId, deliveryId, expectedVersion, nowIso]
    );
    if (!cas.rowCount) fail(409, 'STALE_VERSION');
    return serializeDelivery(cas.rows[0]);
  });
}

export type WebhookCycleSummary = {
  claimed: number;
  delivered: number;
  retryScheduled: number;
  deadLettered: number;
};

interface ClaimedDelivery {
  id: string;
  version: number;
  attemptNo: number;
  maxAttempts: number;
  eventType: string;
  envelopeJson: unknown;
  bodySha256: string;
  targetUrl: string;
}

/** Default outbound sender: https only, redirects refused, bounded timeout. */
export const defaultWebhookSender: WebhookSender = async ({ url, headers, body, timeoutMs }) => {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      // Body is not used; cancelling releases the socket. A cancel failure cannot change the outcome.
      await res.body?.cancel();
    } catch (cancelErr) {
      void cancelErr;
    }
    if (res.status >= 200 && res.status < 300) return { ok: true, statusCode: res.status };
    return { ok: false, statusCode: res.status, errorCode: 'HTTP_ERROR' };
  } catch (err) {
    const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name?: unknown }).name) : '';
    return { ok: false, errorCode: name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR' };
  }
};

/**
 * Dispatch cycle. Phase 1 claims due deliveries (CAS to SENDING with a lease); phase 2 sends OUTSIDE any DB
 * transaction; phase 3 records the outcome with CAS plus an append-only attempt row. A crash between
 * phases leaves SENDING with an expired lease, which is re-claimed (at-least-once delivery).
 */
export async function dispatchWebhookCycle(
  pool: QueryablePool,
  tx: TxCtx,
  opts: {
    nowMs: number;
    signingSecret: string;
    sender: WebhookSender;
    limit?: number;
    /** Egress policy override (allowlist / injected resolver). Production route leaves this unset. */
    egress?: WaveCWebhookEgressOptions;
  }
): Promise<WebhookCycleSummary> {
  const nowIso = iso(opts.nowMs);
  const summary: WebhookCycleSummary = { claimed: 0, delivered: 0, retryScheduled: 0, deadLettered: 0 };

  const claimed: ClaimedDelivery[] = await withTenantTx(pool, tx, async (c) => {
    const due = await c.query<{
      id: string;
      version: number;
      attempts: number;
      max_attempts: number;
      event_type: string;
      envelope_json: unknown;
      body_sha256: string;
      target_url: string;
      endpoint_state: string;
    }>(
      `SELECT d.id, d.version, d.attempts, d.max_attempts, d.event_type, d.envelope_json, d.body_sha256,
              e.target_url, e.state AS endpoint_state
         FROM ${P}.webhook_deliveries d
         JOIN ${P}.webhook_endpoints e ON (e.tenant_id, e.id) = (d.tenant_id, d.endpoint_id)
        WHERE d.tenant_id = $1::uuid
          AND ((d.state = 'QUEUED' AND d.next_attempt_at <= $2::timestamptz)
            OR (d.state = 'SENDING' AND d.lease_until <= $2::timestamptz))
        ORDER BY d.next_attempt_at, d.id LIMIT ${opts.limit ?? DISPATCH_BATCH} FOR UPDATE OF d SKIP LOCKED`,
      [tx.tenantId, nowIso]
    );
    const out: ClaimedDelivery[] = [];
    for (const row of due.rows) {
      if (row.endpoint_state !== 'ACTIVE' || row.attempts >= row.max_attempts) {
        const reason = row.endpoint_state !== 'ACTIVE' ? 'ENDPOINT_DISABLED' : 'RETRY_BUDGET_EXHAUSTED';
        await c.query(
          `UPDATE ${P}.webhook_deliveries SET state = 'DEAD_LETTER', dead_lettered_at = $4::timestamptz,
                  last_error_code = $5, lease_until = NULL, version = version + 1, updated_at = $4::timestamptz
            WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3`,
          [tx.tenantId, row.id, row.version, nowIso, reason]
        );
        summary.deadLettered += 1;
        continue;
      }
      const cas = await c.query<{ version: number }>(
        `UPDATE ${P}.webhook_deliveries SET state = 'SENDING', attempts = attempts + 1, lease_until = $4::timestamptz,
                version = version + 1, updated_at = $5::timestamptz
          WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 RETURNING version`,
        [tx.tenantId, row.id, row.version, iso(opts.nowMs + WEBHOOK_SEND_TIMEOUT_MS * 2), nowIso]
      );
      if (!cas.rowCount) continue;
      out.push({
        id: row.id,
        version: cas.rows[0].version,
        attemptNo: row.attempts + 1,
        maxAttempts: row.max_attempts,
        eventType: row.event_type,
        envelopeJson: row.envelope_json,
        bodySha256: row.body_sha256,
        targetUrl: row.target_url,
      });
    }
    return out;
  });

  summary.claimed = claimed.length;
  // Delivery-time SSRF enforcement (audit finding P0-4): every outbound fetch is wrapped in the
  // egress pre-flight. A private, loopback, link-local, metadata, NAT64/6to4-embedded or Teredo
  // target is refused with WEBHOOK_EGRESS_REJECTED and the underlying sender is never called.
  const guardedSender = createEgressGuardedSender(opts.sender, opts.egress ?? {});
  for (const item of claimed) {
    const body = canonicalJson(item.envelopeJson);
    let ok = false;
    let statusCode: number | undefined;
    let errorCode: string | undefined;
    let integrityFailed = false;
    if (sha256Hex(body) !== item.bodySha256) {
      integrityFailed = true;
      errorCode = 'BODY_INTEGRITY_FAILED';
    } else {
      const target = assertSafeWebhookTargetUrl(item.targetUrl);
      if (!target.ok) {
        integrityFailed = true;
        errorCode = 'INVALID_TARGET_URL';
      } else {
        const signature = signWebhookBody({
          secret: opts.signingSecret,
          timestampSec: Math.floor(opts.nowMs / 1000),
          body,
        });
        try {
          const sent = await guardedSender({
            url: target.url,
            headers: {
              'Content-Type': 'application/json',
              'X-Atithi-Event': item.eventType,
              'X-Atithi-Delivery': item.id,
              'X-Atithi-Signature': signature,
            },
            body,
            timeoutMs: WEBHOOK_SEND_TIMEOUT_MS,
          });
          ok = sent.ok;
          statusCode = sent.statusCode;
          errorCode = sent.ok ? undefined : sent.errorCode ?? 'NETWORK_ERROR';
        } catch {
          errorCode = 'NETWORK_ERROR';
        }
      }
    }

    const decision = integrityFailed
      ? ({ outcome: 'DEAD_LETTERED' } as const)
      : decideWebhookAttempt({ attempts: item.attemptNo, maxAttempts: item.maxAttempts, ok });

    await withTenantTx(pool, tx, async (c) => {
      const base = { status: statusCode ?? null, error: ok ? null : errorCode ?? 'NETWORK_ERROR' };
      if (decision.outcome === 'DELIVERED') {
        const cas = await c.query(
          `UPDATE ${P}.webhook_deliveries SET state = 'DELIVERED', delivered_at = $4::timestamptz, lease_until = NULL,
                  last_status_code = $5, last_error_code = NULL, version = version + 1, updated_at = $4::timestamptz
            WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'SENDING'`,
          [tx.tenantId, item.id, item.version, nowIso, base.status]
        );
        if (!cas.rowCount) return;
        summary.delivered += 1;
      } else if (decision.outcome === 'RETRY_SCHEDULED') {
        const cas = await c.query(
          `UPDATE ${P}.webhook_deliveries SET state = 'QUEUED', next_attempt_at = $4::timestamptz, lease_until = NULL,
                  last_status_code = $5, last_error_code = $6, version = version + 1, updated_at = $7::timestamptz
            WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'SENDING'`,
          [
            tx.tenantId,
            item.id,
            item.version,
            iso(opts.nowMs + decision.backoffSeconds * 1000),
            base.status,
            base.error,
            nowIso,
          ]
        );
        if (!cas.rowCount) return;
        summary.retryScheduled += 1;
      } else {
        const cas = await c.query(
          `UPDATE ${P}.webhook_deliveries SET state = 'DEAD_LETTER', dead_lettered_at = $4::timestamptz, lease_until = NULL,
                  last_status_code = $5, last_error_code = $6, version = version + 1, updated_at = $4::timestamptz
            WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $3 AND state = 'SENDING'`,
          [tx.tenantId, item.id, item.version, nowIso, base.status, base.error]
        );
        if (!cas.rowCount) return;
        summary.deadLettered += 1;
      }
      await c.query(
        `INSERT INTO ${P}.webhook_attempts (tenant_id, id, delivery_id, attempt_no, outcome, status_code, error_code,
                                            backoff_seconds, server_now)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9::timestamptz)`,
        [
          tx.tenantId,
          randomUUID(),
          item.id,
          item.attemptNo,
          decision.outcome,
          base.status,
          ok ? null : base.error,
          decision.outcome === 'RETRY_SCHEDULED' ? decision.backoffSeconds : 0,
          nowIso,
        ]
      );
    });
  }
  return summary;
}

// ── Router ──────────────────────────────────────────────────────────────────

export async function handleStubGapPackARequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: StubGapPackAApiContext
): Promise<boolean> {
  const parsed = new URL(req.url ?? '/', 'http://localhost');
  if (!parsed.pathname.startsWith(STUB_GAP_A_PREFIX)) return false;
  const sub = parsed.pathname.slice(STUB_GAP_A_PREFIX.length).replace(/\/+$/, '');
  const method = (req.method ?? 'GET').toUpperCase();
  const nowMs = ctx.productApiCtx.nowMs();

  try {
    if (!ctx.productApiCtx.productSessionSecret) {
      sendErr(res, 401, 'UNAUTHORIZED', 'Verified product session required');
      return true;
    }
    const auth = await authenticateProductRequest(req, ctx.productApiCtx);
    if (!auth.ok) {
      if (auth.status === 403) sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF check failed');
      else sendErr(res, 401, auth.error, auth.reason ?? 'Verified product session required');
      return true;
    }
    if (String(auth.claims.role ?? '') !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'ADMIN role required for stub-gap pack A');
      return true;
    }
    const tenantId = auth.claims.tenantId.toLowerCase();
    const actor = auth.claims.sub.toLowerCase();
    if (!ctx.pool) {
      sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
      return true;
    }
    const roleState = await dbRoleState(ctx.pool, nowMs);
    if (roleState === 'unsafe') {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must be non-superuser without BYPASSRLS');
      return true;
    }
    if (roleState === 'unavailable') {
      sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
      return true;
    }
    const pool = ctx.pool;
    const tx: TxCtx = { tenantId, role: ctx.txRole };
    const envLookup = ctx.envLookup ?? ((key: string) => process.env[key]);
    const segs = sub.split('/');

    const created = (data: unknown) => {
      const replayed = typeof data === 'object' && data !== null && 'replayed' in data && (data as { replayed?: boolean }).replayed === true;
      sendJson(res, replayed ? 200 : 201, { ok: true, data });
    };
    const ok = (data: unknown) => sendJson(res, 200, { ok: true, data });

    // ── SLA timers ──
    if (segs[0] === 'sla-timers' && segs.length === 1) {
      if (method === 'GET') {
        ok(await listSlaTimers(pool, tx));
        return true;
      }
      if (method === 'POST') {
        created(await createSlaTimer(pool, tx, actor, await readJsonBody(req)));
        return true;
      }
      fail(405, 'METHOD_NOT_ALLOWED');
    }
    if (segs[0] === 'sla-timers' && segs.length === 2 && segs[1] === 'evaluate') {
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      await readJsonBody(req);
      ok(await evaluateSlaTimers(pool, tx, actor, nowMs));
      return true;
    }
    if (segs[0] === 'sla-timers' && segs.length === 3 && segs[2] === 'satisfy') {
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      const timerId = uuidField(segs[1]);
      const version = ifMatchVersion(req);
      await readJsonBody(req);
      ok(await satisfySlaTimer(pool, tx, actor, timerId, version, nowMs));
      return true;
    }

    // ── Scheduled exports ──
    if (segs[0] === 'scheduled-exports' && segs[1] === 'schedules' && segs.length === 2) {
      if (method === 'GET') {
        ok(await listExportSchedules(pool, tx, actor));
        return true;
      }
      if (method === 'POST') {
        created(await createExportSchedule(pool, tx, actor, await readJsonBody(req), nowMs));
        return true;
      }
      fail(405, 'METHOD_NOT_ALLOWED');
    }
    if (segs[0] === 'scheduled-exports' && segs[1] === 'jobs' && segs.length === 2) {
      if (method === 'GET') {
        ok(await listExportJobs(pool, tx, actor));
        return true;
      }
      if (method === 'POST') {
        created(await createOneOffExportJob(pool, tx, actor, await readJsonBody(req), nowMs));
        return true;
      }
      fail(405, 'METHOD_NOT_ALLOWED');
    }
    if (segs[0] === 'scheduled-exports' && segs[1] === 'run-due' && segs.length === 2) {
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      await readJsonBody(req);
      const materialized = await materializeDueExportSchedules(pool, tx, nowMs);
      const run = await runExportJobs(pool, tx, { nowMs, maxRows: ctx.exportMaxRows ?? EXPORT_DEFAULT_MAX_ROWS });
      ok({ schedulesMaterialized: materialized, ...run, serverNow: iso(nowMs) });
      return true;
    }
    if (segs[0] === 'scheduled-exports' && segs[1] === 'jobs' && segs.length === 4 && segs[3] === 'download') {
      if (method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
      const jobId = uuidField(segs[2]);
      const artifact = await downloadExportJob(pool, tx, actor, jobId);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="bookings-${artifact.jobId}.csv"`,
        'X-Artifact-Sha256': artifact.sha256,
        'Cache-Control': 'no-store',
      });
      res.end(artifact.csv);
      return true;
    }

    // ── Webhooks ──
    if (segs[0] === 'webhooks' && segs[1] === 'endpoints' && segs.length === 2) {
      if (method === 'GET') {
        ok(await listWebhookEndpoints(pool, tx));
        return true;
      }
      if (method === 'POST') {
        created(await createWebhookEndpoint(pool, tx, actor, await readJsonBody(req)));
        return true;
      }
      fail(405, 'METHOD_NOT_ALLOWED');
    }
    if (segs[0] === 'webhooks' && segs[1] === 'deliveries' && segs.length === 2) {
      if (method === 'GET') {
        ok(await listWebhookDeliveries(pool, tx));
        return true;
      }
      if (method === 'POST') {
        created(await enqueueWebhookDelivery(pool, tx, actor, await readJsonBody(req), nowMs));
        return true;
      }
      fail(405, 'METHOD_NOT_ALLOWED');
    }
    if (segs[0] === 'webhooks' && segs[1] === 'deliveries' && segs.length === 4 && segs[3] === 'requeue') {
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      const deliveryId = uuidField(segs[2]);
      const version = ifMatchVersion(req);
      await readJsonBody(req);
      ok(await requeueDeadLetter(pool, tx, deliveryId, version, nowMs));
      return true;
    }
    if (segs[0] === 'webhooks' && segs[1] === 'dispatch' && segs.length === 2) {
      if (method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
      await readJsonBody(req);
      const gate = webhookDispatchGate(envLookup);
      if (!gate.enabled) {
        sendErr(res, 503, 'PROVIDER_UNAVAILABLE', 'Outbound webhook dispatch is disabled in this environment');
        return true;
      }
      const summary = await dispatchWebhookCycle(pool, tx, {
        nowMs,
        signingSecret: gate.signingSecret,
        sender: ctx.webhookSender ?? defaultWebhookSender,
      });
      ok({ ...summary, serverNow: iso(nowMs) });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Unknown stub-gap pack A route');
    return true;
  } catch (err) {
    const mapped = mapError(err);
    sendErr(res, mapped.status, mapped.code, mapped.code);
    return true;
  }
}
