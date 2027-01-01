/**
 * AtithiOps V14.29 — PostgreSQL 16 Repository for `atithi_product_v1`
 *
 * Implements the exact async `ProductRepository` contract defined in `server/productApi.ts`
 * strictly over forced-RLS tenant-scoped transactions (`withTenantTx`).
 * Never imports into frontend bundles (server-only module).
 */

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTenantTx, type QueryablePool } from './db';
import {
  ALLOWED_ASSIGNMENT_TRANSITIONS,
  ALLOWED_BOOKING_TRANSITIONS,
  ALLOWED_DISPUTE_TRANSITIONS,
  PRODUCT_TOKEN_AUDIENCE,
  ProductApiError,
  assertAttendanceTimeWindow,
  assertSafeAuditReason,
  computeEvidenceFingerprint,
  deriveSessionRefHandle,
  isBuyerAuthorizedForBooking,
  isValidEvidenceFingerprint,
  decodeUserCursor,
  encodeUserCursor,
  maskEmail,
  type ActiveCookieSessionItem,
  type AdminUserAuditAction,
  type AdminUserAuditSummary,
  type AdminUserListItem,
  type AdminUserRoleCounts,
  type AssignmentStatus,
  type BookingStatus,
  type DisputeStatus,
  type ListTenantUsersInput,
  type ListTenantUsersResult,
  type ProductAssignment,
  type ProductAttendanceEvent,
  type ProductBooking,
  type ProductDispute,
  type ProductReportRevision,
  type ProductRepository,
  type ProductSessionRecord,
  type ProductRole,
  type ProductUserRecord,
  type ProductWorkerRecord,
  type QrPurpose,
  type ReportStatus,
  type UpdateAdminUserRoleInput,
  type UpdateAdminUserRoleResult,
  type UpdateAdminUserStatusInput,
  type UpdateAdminUserStatusResult,
} from './productApi';
import type {
  CookieRevokeReason,
  CookieSessionLookupResult,
  CookieSessionRecord,
  CookieSessionRole,
} from './cookieSession';

function toIso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function mapUser(r: Record<string, unknown>): ProductUserRecord {
  return {
    tenantId: String(r.tenant_id),
    id: String(r.id),
    email: String(r.email).toLowerCase(),
    role: String(r.role) as ProductRole,
    displayName: String(r.display_name),
    propertyId: r.property_id ? String(r.property_id) : null,
    passwordHash: String(r.password_hash),
    active: Boolean(r.active),
    createdAt: toIso(r.created_at as Date | string | undefined) ?? '',
  };
}

function mapBooking(r: Record<string, unknown>): ProductBooking {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    buyerUserId: String(r.buyer_user_id),
    agencyTenantId: r.agency_tenant_id ? String(r.agency_tenant_id) : null,
    propertyId: String(r.property_id),
    title: String(r.title),
    roleCode: String(r.role_code),
    headcount: Number(r.headcount),
    startsAt: toIso(r.starts_at as Date | string) ?? '',
    endsAt: toIso(r.ends_at as Date | string) ?? '',
    status: String(r.status) as BookingStatus,
    rowVersion: Number(r.row_version),
    createdAt: toIso(r.created_at as Date | string) ?? '',
  };
}

function mapAssignment(r: Record<string, unknown>): ProductAssignment {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    seatNo: Number(r.seat_no),
    workerId: String(r.worker_id),
    workerUserId: r.worker_user_id ? String(r.worker_user_id) : null,
    workerAgencyId: r.worker_agency_id ? String(r.worker_agency_id) : null,
    workerName: r.worker_name ? String(r.worker_name) : String(r.worker_id),
    status: String(r.status) as AssignmentStatus,
    replacesId: r.replaces_id ? String(r.replaces_id) : null,
    rowVersion: Number(r.row_version),
    checkedInAt: toIso(r.checked_in_at as Date | string | null),
    checkedOutAt: toIso(r.checked_out_at as Date | string | null),
    createdAt: toIso(r.created_at as Date | string) ?? '',
  };
}

function mapReport(r: Record<string, unknown>): ProductReportRevision {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    revisionNo: Number(r.revision_no),
    submittedBy: String(r.submitted_by),
    verifiedHeadcount: Number(r.verified_headcount),
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    status: String(r.status) as ReportStatus,
    notes: String(r.notes ?? ''),
    evidenceFingerprint:
      typeof r.evidence_fingerprint === 'string' && r.evidence_fingerprint.length > 0
        ? r.evidence_fingerprint.toLowerCase()
        : null,
    createdAt: toIso(r.created_at as Date | string) ?? '',
  };
}

function mapDispute(r: Record<string, unknown>): ProductDispute {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    openedBy: String(r.opened_by),
    resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
    status: String(r.status) as DisputeStatus,
    evidenceNote: String(r.evidence_note),
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    rowVersion: Number(r.row_version),
    createdAt: toIso(r.created_at as Date | string) ?? '',
  };
}

function mapCookieSessionLookup(r: Record<string, unknown>): CookieSessionLookupResult {
  return {
    session: {
      sessionDigest: String(r.session_digest).toLowerCase(),
      tenantId: String(r.tenant_id).toLowerCase(),
      userId: String(r.user_id).toLowerCase(),
      role: String(r.role) as CookieSessionRole,
      createdAt: toIso(r.created_at as Date | string) ?? '',
      lastSeenAt: toIso(r.last_seen_at as Date | string) ?? '',
      idleExpiresAt: toIso(r.idle_expires_at as Date | string) ?? '',
      absoluteExpiresAt: toIso(r.absolute_expires_at as Date | string) ?? '',
      revokedAt: toIso(r.revoked_at as Date | string | null),
      revokeReason: r.revoke_reason ? (String(r.revoke_reason) as CookieRevokeReason) : null,
      rotatedToDigest: r.rotated_to_digest ? String(r.rotated_to_digest).toLowerCase() : null,
    },
    user: {
      id: String(r.user_id).toLowerCase(),
      tenantId: String(r.tenant_id).toLowerCase(),
      role: String(r.user_role) as CookieSessionRole,
      displayName: String(r.user_display_name),
      propertyId: r.user_property_id ? String(r.user_property_id).toLowerCase() : null,
      active: Boolean(r.user_active),
    },
  };
}

async function appendAudit(
  client: PoolClient,
  tenantId: string,
  actorId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await client.query(
    `INSERT INTO atithi_product_v1.audit_events
       (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [tenantId, crypto.randomUUID(), actorId, action, targetType, targetId, JSON.stringify(metadata)]
  );
}

async function computeLiveBookingEvidence(
  client: PoolClient,
  tenantId: string,
  bookingId: string
): Promise<{ verifiedHeadcount: number; unresolvedCheckIns: number; fingerprint: string }> {
  const [asgRes, evRes] = await Promise.all([
    client.query<{ id: string; status: string }>(
      `SELECT id, status
       FROM atithi_product_v1.assignments
       WHERE tenant_id = $1 AND booking_id = $2
         AND status IN ('OFFERED', 'ACCEPTED')`,
      [tenantId, bookingId]
    ),
    client.query<{ id: string; assignment_id: string; event_type: string }>(
      `SELECT id, assignment_id, event_type
       FROM atithi_product_v1.attendance_events
       WHERE tenant_id = $1 AND booking_id = $2`,
      [tenantId, bookingId]
    ),
  ]);
  const checkedIn = new Set<string>();
  const checkedOut = new Set<string>();
  for (const row of evRes.rows) {
    if (row.event_type === 'CHECK_IN') checkedIn.add(String(row.assignment_id).toLowerCase());
    if (row.event_type === 'CHECK_OUT') checkedOut.add(String(row.assignment_id).toLowerCase());
  }
  let verifiedHeadcount = 0;
  let unresolvedCheckIns = 0;
  for (const assignmentId of checkedIn) {
    if (checkedOut.has(assignmentId)) verifiedHeadcount += 1;
    else unresolvedCheckIns += 1;
  }
  const fingerprint = computeEvidenceFingerprint(
    asgRes.rows.map((r) => ({ id: String(r.id), status: String(r.status) })),
    evRes.rows.map((r) => ({ id: String(r.id), eventType: String(r.event_type) }))
  );
  return { verifiedHeadcount, unresolvedCheckIns, fingerprint };
}

const ASSIGNMENT_SELECT = `
  SELECT
    a.tenant_id, a.id, a.booking_id, a.seat_no, a.worker_id, a.status, a.replaces_id, a.row_version, a.created_at,
    w.user_id AS worker_user_id,
    w.agency_id AS worker_agency_id,
    w.display_name AS worker_name,
    (SELECT MIN(ae.recorded_at) FROM atithi_product_v1.attendance_events ae
      WHERE ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id AND ae.event_type = 'CHECK_IN') AS checked_in_at,
    (SELECT MAX(ae.recorded_at) FROM atithi_product_v1.attendance_events ae
      WHERE ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id AND ae.event_type = 'CHECK_OUT') AS checked_out_at
  FROM atithi_product_v1.assignments a
  LEFT JOIN atithi_product_v1.workers w
    ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
`;

export function createPgProductRepository(
  pool: QueryablePool,
  options?: { knownTenantIds?: readonly string[]; role?: 'app_runtime' }
): ProductRepository {
  const txRole = options?.role;
  const runTx = <T,>(tenantId: string, fn: (client: PoolClient) => Promise<T>) =>
    withTenantTx(pool, { tenantId, ...(txRole ? { role: txRole } : {}) }, fn);

  async function insertBearer(client: PoolClient, record: ProductSessionRecord) {
        const userRoleRes = await client.query<{ role: string }>(
          `SELECT role
           FROM atithi_product_v1.users
           WHERE tenant_id = $1 AND id = $2
           LIMIT 1`,
          [record.tenantId, record.userId]
        );
        const userRole = userRoleRes.rows[0]?.role ?? null;
        const idleWindowMs = userRole === 'ADMIN' ? 15 * 60 * 1000 : 30 * 60 * 1000;
        const parsedCreatedMs = Date.parse(record.createdAt);
        const parsedExpiresMs = Date.parse(record.expiresAt);
        const createdMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();
        const maxAbsoluteMs = createdMs + 8 * 60 * 60 * 1000;
        const effectiveExpiresMs = Number.isFinite(parsedExpiresMs)
          ? Math.max(createdMs, parsedExpiresMs)
          : maxAbsoluteMs;
        const idleExpiresMs = Math.min(
          effectiveExpiresMs,
          maxAbsoluteMs,
          createdMs + idleWindowMs
        );
        const isRevoked = record.revokedAt !== null;
        await client.query(
          `INSERT INTO atithi_product_v1.sessions
             (tenant_id, jti, user_id, token_hash, audience, expires_at, revoked_at, created_at, last_seen_at, idle_expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            record.tenantId,
            record.jti,
            record.userId,
            record.tokenHash,
            PRODUCT_TOKEN_AUDIENCE,
            record.expiresAt,
            record.revokedAt,
            new Date(createdMs).toISOString(),
            isRevoked ? null : new Date(createdMs).toISOString(),
            isRevoked ? null : new Date(idleExpiresMs).toISOString(),
          ]
        );
  }

  async function insertCookiePair(client: PoolClient, record: CookieSessionRecord, bearer?: ProductSessionRecord) {
    if (bearer) {
      if (bearer.tenantId !== record.tenantId || bearer.userId !== record.userId) throw new Error('SESSION_PAIR_MISMATCH');
      await insertBearer(client, bearer);
    }
    await client.query(
      `INSERT INTO atithi_product_v1.cookie_sessions
         (session_digest, tenant_id, user_id, role, created_at, last_seen_at, idle_expires_at, absolute_expires_at,
          revoked_at, revoke_reason, rotated_to_digest, bearer_jti)
       VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz, $8::timestamptz, $9, $10, $11, $12)`,
      [record.sessionDigest.toLowerCase(), record.tenantId, record.userId, record.role,
       record.createdAt, record.lastSeenAt, record.idleExpiresAt, record.absoluteExpiresAt,
       record.revokedAt, record.revokeReason, record.rotatedToDigest?.toLowerCase() ?? null, bearer?.jti ?? null]
    );
  }

  return {
    persistenceMode: 'postgres',

    async findUsersByEmail(email, opts) {
      const normalized = email.trim().toLowerCase();
      if (opts?.tenantId) {
        return runTx(opts.tenantId, async (client) => {
          const r = await client.query(
            `SELECT * FROM atithi_product_v1.users WHERE tenant_id = $1 AND lower(email) = $2 AND active = true`,
            [opts.tenantId, normalized]
          );
          return r.rows.map(mapUser);
        });
      }
      const tenantIds = options?.knownTenantIds ?? [];
      if (tenantIds.length === 0) {
        // P1-15: Return ALL matching active rows across tenants via SECURITY DEFINER helper;
        // caller returns 409 TENANT_SELECTION_REQUIRED when multiple rows match credentials. NEVER swallow DB errors!
        if (txRole) {
          const client = await pool.connect();
          let releaseErr: Error | undefined;
          try {
            await client.query('BEGIN');
            await client.query(`SET LOCAL ROLE ${txRole}`);
            const r = await client.query(
              `SELECT tenant_id, id, email, role, display_name, property_id, password_hash, active
               FROM atithi_product_v1.lookup_user_for_login($1)`,
              [normalized]
            );
            await client.query('COMMIT');
            return r.rows.map(mapUser);
          } catch (err) {
            try {
              await client.query('ROLLBACK');
            } catch (rbErr) {
              // Mark uncertain/poisoned client so pg destroys it instead of returning it to the pool
              releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
              console.warn('[product-pg-repo] lookupUsersByEmail rollback failed');
            }
            throw err;
          } finally {
            client.release(releaseErr);
          }
        }
        const r = await pool.query(
          `SELECT tenant_id, id, email, role, display_name, property_id, password_hash, active
           FROM atithi_product_v1.lookup_user_for_login($1)`,
          [normalized]
        );
        return r.rows.map(mapUser);
      }
      const matches: ProductUserRecord[] = [];
      for (const tid of tenantIds) {
        const rows = await runTx(tid, async (client) => {
          const r = await client.query(
            `SELECT * FROM atithi_product_v1.users WHERE tenant_id = $1 AND lower(email) = $2 AND active = true`,
            [tid, normalized]
          );
          return r.rows.map(mapUser);
        });
        matches.push(...rows);
      }
      return matches;
    },

    async getUserById(tenantId, userId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `SELECT * FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2`,
          [tenantId, userId]
        );
        return r.rows[0] ? mapUser(r.rows[0]) : null;
      });
    },

    async createSession(record) {
      await runTx(record.tenantId, client => insertBearer(client, record));
    },

    async isSessionActive(tenantId, jti, tokenHash, expectedRole, nowSec) {
      return runTx(tenantId, async (client) => {
        const r = await client.query<{ ok: number }>(
          `WITH eligible AS (
             SELECT s.tenant_id, s.jti, s.token_hash, s.audience
             FROM atithi_product_v1.sessions s
             JOIN atithi_product_v1.users u
               ON u.tenant_id = s.tenant_id AND u.id = s.user_id
             WHERE s.tenant_id = $1
               AND s.jti = $2
               AND s.token_hash = $3
               AND s.audience = $4
               AND s.revoked_at IS NULL
               AND s.expires_at > to_timestamp($5)
               AND s.last_seen_at IS NOT NULL
               AND s.idle_expires_at IS NOT NULL
               AND s.idle_expires_at > to_timestamp($5)
               AND s.created_at + INTERVAL '8 hours' > to_timestamp($5)
               AND u.active = true
               AND u.role = $6
           )
           UPDATE atithi_product_v1.sessions s
           SET last_seen_at = GREATEST(s.last_seen_at, to_timestamp($5)),
               idle_expires_at = LEAST(
                 s.expires_at,
                 s.created_at + INTERVAL '8 hours',
                 GREATEST(s.last_seen_at, to_timestamp($5)) +
                   CASE WHEN $6 = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END
               )
           FROM eligible e
           WHERE s.tenant_id = e.tenant_id
             AND s.jti = e.jti
             AND s.token_hash = e.token_hash
             AND s.audience = e.audience
             AND s.revoked_at IS NULL
             AND s.expires_at > to_timestamp($5)
             AND s.last_seen_at IS NOT NULL
             AND s.idle_expires_at IS NOT NULL
             AND s.idle_expires_at > to_timestamp($5)
             AND s.created_at + INTERVAL '8 hours' > to_timestamp($5)
           RETURNING 1 AS ok`,
          [tenantId, jti, tokenHash, PRODUCT_TOKEN_AUDIENCE, nowSec, expectedRole]
        );
        if (r.rowCount === 1) {
          // Unified idle clock: bearer use also slides the paired cookie, but only
          // while the cookie is still inside its idle window (never resurrect one).
          await client.query(
            `UPDATE atithi_product_v1.cookie_sessions
             SET last_seen_at = GREATEST(last_seen_at, to_timestamp($3)),
                 idle_expires_at = LEAST(
                   absolute_expires_at,
                   GREATEST(last_seen_at, to_timestamp($3)) +
                     CASE WHEN $4 = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END
                 )
             WHERE tenant_id = $1 AND bearer_jti = $2 AND revoked_at IS NULL
               AND idle_expires_at > to_timestamp($3)
               AND absolute_expires_at > to_timestamp($3)`,
            [tenantId, jti, nowSec, expectedRole]
          );
        }
        return r.rowCount === 1;
      });
    },

    async revokeSession(tenantId, jti, tokenHash) {
      await runTx(tenantId, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.cookie_sessions cs
           SET revoked_at = now(), revoke_reason = 'LOGOUT'
           WHERE cs.tenant_id = $1 AND cs.bearer_jti = $2 AND cs.revoked_at IS NULL
             AND EXISTS (SELECT 1 FROM atithi_product_v1.sessions s
                         WHERE s.tenant_id = cs.tenant_id AND s.jti = cs.bearer_jti
                           AND s.token_hash = $3)`,
          [tenantId, jti, tokenHash]
        );
        await client.query(
          `UPDATE atithi_product_v1.sessions
           SET revoked_at = COALESCE(revoked_at, now()),
               last_seen_at = CASE WHEN revoked_at IS NULL THEN NULL ELSE last_seen_at END,
               idle_expires_at = CASE WHEN revoked_at IS NULL THEN NULL ELSE idle_expires_at END
           WHERE tenant_id = $1 AND jti = $2 AND token_hash = $3`,
          [tenantId, jti, tokenHash]
        );
      });
    },

    async createCookieSession(record, bearer) {
      await runTx(record.tenantId, client => insertCookiePair(client, record, bearer));
    },

    async lookupCookieSession(sessionDigest) {
      const normalized = sessionDigest.trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(normalized)) return null;
      if (txRole) {
        const client = await pool.connect();
        let releaseErr: Error | undefined;
        try {
          await client.query('BEGIN');
          await client.query(`SET LOCAL ROLE ${txRole}`);
          const r = await client.query(
            `SELECT * FROM atithi_product_v1.lookup_cookie_session_by_digest($1)`,
            [normalized]
          );
          await client.query('COMMIT');
          return r.rows[0] ? mapCookieSessionLookup(r.rows[0]) : null;
        } catch (err) {
          try {
            await client.query('ROLLBACK');
          } catch (rbErr) {
            // Mark uncertain/poisoned client so pg destroys it instead of returning it to the pool
            releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
            console.warn('[product-pg-repo] lookupCookieSession rollback failed');
          }
          throw err;
        } finally {
          client.release(releaseErr);
        }
      }
      const r = await pool.query(
        `SELECT * FROM atithi_product_v1.lookup_cookie_session_by_digest($1)`,
        [normalized]
      );
      return r.rows[0] ? mapCookieSessionLookup(r.rows[0]) : null;
    },

    async touchCookieSession(tenantId, sessionDigest, lastSeenAt, idleExpiresAt) {
      return runTx(tenantId, async (client) => {
        const r = await client.query<{ bearer_jti: string | null; role: string }>(
          `UPDATE atithi_product_v1.cookie_sessions
           SET last_seen_at = GREATEST(last_seen_at, $3::timestamptz),
               idle_expires_at = GREATEST(idle_expires_at, LEAST($4::timestamptz, absolute_expires_at))
           WHERE tenant_id = $1
             AND session_digest = $2
             AND revoked_at IS NULL
             AND idle_expires_at > GREATEST($3::timestamptz, clock_timestamp())
             AND absolute_expires_at > GREATEST($3::timestamptz, clock_timestamp())
           RETURNING bearer_jti, role`,
          [tenantId, sessionDigest.toLowerCase(), lastSeenAt, idleExpiresAt]
        );
        if ((r.rowCount ?? 0) !== 1) return false;
        const bearerJti = r.rows[0]?.bearer_jti ?? null;
        if (bearerJti) {
          // Unified idle clock (cookie -> bearer): slide the paired bearer only
          // while it is still inside its own idle window (never resurrect one).
          await client.query(
            `UPDATE atithi_product_v1.sessions s
             SET last_seen_at = GREATEST(s.last_seen_at, $3::timestamptz),
                 idle_expires_at = LEAST(
                   s.expires_at,
                   s.created_at + INTERVAL '8 hours',
                   GREATEST(s.last_seen_at, $3::timestamptz) +
                     CASE WHEN $4 = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END
                 )
             WHERE s.tenant_id = $1 AND s.jti = $2 AND s.revoked_at IS NULL
               AND s.expires_at > $3::timestamptz
               AND s.last_seen_at IS NOT NULL
               AND s.idle_expires_at IS NOT NULL
               AND s.idle_expires_at > $3::timestamptz
               AND s.created_at + INTERVAL '8 hours' > $3::timestamptz`,
            [tenantId, bearerJti, lastSeenAt, r.rows[0]?.role ?? 'WORKER']
          );
        }
        return true;
      });
    },

    async rotateCookieSession(input) {
      await runTx(input.tenantId, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.cookie_sessions
           SET revoked_at = COALESCE(revoked_at, $3::timestamptz),
               revoke_reason = COALESCE(revoke_reason, 'ROTATED'),
               rotated_to_digest = COALESCE(rotated_to_digest, $4)
           WHERE tenant_id = $1 AND session_digest = $2`,
          [
            input.tenantId,
            input.oldSessionDigest.toLowerCase(),
            input.revokedAt,
            input.newRecord.sessionDigest.toLowerCase(),
          ]
        );
        if (input.newRecord.tenantId.toLowerCase() === input.tenantId.toLowerCase()) {
          await insertCookiePair(client, input.newRecord, input.bearer);
        }
      });
      if (input.newRecord.tenantId.toLowerCase() !== input.tenantId.toLowerCase()) {
        await this.createCookieSession(input.newRecord, input.bearer);
      }
    },

    async revokeCookieSession(input) {
      await runTx(input.tenantId, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.cookie_sessions
           SET revoked_at = COALESCE(revoked_at, $3::timestamptz),
               revoke_reason = COALESCE(revoke_reason, $4),
               rotated_to_digest = COALESCE(rotated_to_digest, $5)
           WHERE tenant_id = $1 AND session_digest = $2`,
          [
            input.tenantId,
            input.sessionDigest.toLowerCase(),
            input.revokedAt,
            input.reason,
            input.rotatedToDigest ? input.rotatedToDigest.toLowerCase() : null,
          ]
        );
      });
    },

    async listActiveCookieSessions(input) {
      return runTx(input.tenantId, async (client) => {
        const params: unknown[] = [input.tenantId, input.nowIso];
        const userFilterSql = input.userId ? 'AND cs.user_id = $3' : '';
        if (input.userId) {
          params.push(input.userId);
        }
        const r = await client.query<{
          session_digest: string;
          user_id: string;
          role: string;
          created_at: Date | string;
          last_seen_at: Date | string;
          idle_expires_at: Date | string;
          absolute_expires_at: Date | string;
          display_name: string;
        }>(
          `SELECT
             cs.session_digest,
             cs.user_id,
             cs.role,
             cs.created_at,
             cs.last_seen_at,
             cs.idle_expires_at,
             cs.absolute_expires_at,
             u.display_name
           FROM atithi_product_v1.cookie_sessions cs
           JOIN atithi_product_v1.users u
             ON u.tenant_id = cs.tenant_id AND u.id = cs.user_id
           LEFT JOIN atithi_product_v1.sessions s
             ON s.tenant_id = cs.tenant_id AND s.user_id = cs.user_id AND s.jti = cs.bearer_jti
           WHERE cs.tenant_id = $1
             AND cs.revoked_at IS NULL
             AND (
               (cs.idle_expires_at > $2::timestamptz AND cs.absolute_expires_at > $2::timestamptz)
               OR (s.revoked_at IS NULL AND s.idle_expires_at IS NOT NULL
                   AND s.idle_expires_at > $2::timestamptz
                   AND s.expires_at > $2::timestamptz
                   AND s.created_at + INTERVAL '8 hours' > $2::timestamptz)
             )
             AND u.active = true
             AND u.role = cs.role
             ${userFilterSql}
           ORDER BY cs.last_seen_at DESC, cs.created_at DESC`,
          params
        );
        const currentDigest = input.currentSessionDigest?.trim().toLowerCase() ?? null;
        return r.rows.map((row): ActiveCookieSessionItem => {
          const digest = String(row.session_digest).toLowerCase();
          return {
            sessionRef: deriveSessionRefHandle(digest),
            userId: String(row.user_id),
            displayName: String(row.display_name),
            role: String(row.role) as ProductRole,
            createdAt: toIso(row.created_at) ?? '',
            lastSeenAt: toIso(row.last_seen_at) ?? '',
            idleExpiresAt: toIso(row.idle_expires_at) ?? '',
            absoluteExpiresAt: toIso(row.absolute_expires_at) ?? '',
            isCurrent: Boolean(currentDigest && digest === currentDigest),
          };
        });
      });
    },

    async revokeCookieSessionByRef(input) {
      const targetRef = input.sessionRef.trim().toLowerCase();
      if (!/^sess_[0-9a-f]{16}$/.test(targetRef)) {
        return { status: 'NOT_FOUND' };
      }
      return runTx(input.tenantId, async (client) => {
        const r = await client.query<{
          session_digest: string;
          user_id: string;
        }>(
          `SELECT session_digest, user_id
           FROM atithi_product_v1.cookie_sessions
           WHERE tenant_id = $1
             AND revoked_at IS NULL
           FOR UPDATE`,
          [input.tenantId]
        );
        const match = r.rows.find(
          (row) => deriveSessionRefHandle(String(row.session_digest)) === targetRef
        );
        if (!match) {
          return { status: 'NOT_FOUND' };
        }
        const targetUserId = String(match.user_id);
        if (targetUserId !== input.actorUserId && input.actorRole !== 'ADMIN') {
          return { status: 'FORBIDDEN' };
        }
        const targetDigest = String(match.session_digest).toLowerCase();
        await client.query(
          `UPDATE atithi_product_v1.cookie_sessions
           SET revoked_at = COALESCE(revoked_at, $3::timestamptz),
               revoke_reason = COALESCE(revoke_reason, 'REVOKED')
           WHERE tenant_id = $1 AND session_digest = $2 AND revoked_at IS NULL`,
          [input.tenantId, targetDigest, input.nowIso]
        );
        return {
          status: 'REVOKED',
          targetDigest,
          targetUserId,
        };
      });
    },

    async revokeOtherCookieSessions(input) {
      return runTx(input.tenantId, async (client) => {
        const keepDigest = input.keepSessionDigest?.trim().toLowerCase() ?? null;
        // Sweep EVERY unrevoked cookie except the kept device — including rows
        // whose cookie idle clock has lapsed while the paired bearer was kept
        // alive by bearer-only use. The pair trigger revokes each bearer in-tx.
        const r = await client.query(
          `UPDATE atithi_product_v1.cookie_sessions
           SET revoked_at = COALESCE(revoked_at, $3::timestamptz),
               revoke_reason = COALESCE(revoke_reason, 'REVOKED')
           WHERE tenant_id = $1
             AND user_id = $2
             AND revoked_at IS NULL
             AND ($4::text IS NULL OR session_digest <> $4)`,
          [input.tenantId, input.userId, input.nowIso, keepDigest]
        );
        // Backstop for legacy rows whose cookie was revoked before pairing was
        // symmetric: also kill any still-active bearer paired to this user's
        // cookies (other than the kept device's bearer).
        await client.query(
          `UPDATE atithi_product_v1.sessions s
           SET revoked_at = $3::timestamptz
           WHERE s.tenant_id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL
             AND EXISTS (SELECT 1 FROM atithi_product_v1.cookie_sessions cs
                         WHERE cs.tenant_id = s.tenant_id AND cs.user_id = s.user_id
                           AND cs.bearer_jti = s.jti
                           AND ($4::text IS NULL OR cs.session_digest <> $4))`,
          [input.tenantId, input.userId, input.nowIso, keepDigest]
        );
        return r.rowCount ?? 0;
      });
    },

    async listTenantUsers(input: ListTenantUsersInput): Promise<ListTenantUsersResult> {
      return runTx(input.tenantId, async (client) => {
        const countsRes = await client.query<{
          count_all: number;
          count_admin: number;
          count_buyer: number;
          count_agency: number;
          count_worker: number;
        }>(
          `SELECT
             COUNT(*)::int AS count_all,
             COUNT(*) FILTER (WHERE role = 'ADMIN')::int AS count_admin,
             COUNT(*) FILTER (WHERE role = 'BUYER')::int AS count_buyer,
             COUNT(*) FILTER (WHERE role = 'AGENCY')::int AS count_agency,
             COUNT(*) FILTER (WHERE role = 'WORKER')::int AS count_worker
           FROM atithi_product_v1.users
           WHERE tenant_id = $1`,
          [input.tenantId]
        );

        const countsRow = countsRes.rows[0];
        const countsByRole: AdminUserRoleCounts = {
          ALL: Number(countsRow?.count_all ?? 0),
          ADMIN: Number(countsRow?.count_admin ?? 0),
          BUYER: Number(countsRow?.count_buyer ?? 0),
          AGENCY: Number(countsRow?.count_agency ?? 0),
          WORKER: Number(countsRow?.count_worker ?? 0),
        };

        const filterConditions: string[] = ['tenant_id = $1'];
        const filterParams: unknown[] = [input.tenantId];

        if (input.role && input.role !== 'ALL') {
          filterParams.push(input.role);
          filterConditions.push(`role = $${filterParams.length}`);
        }

        if (input.active === 'true') {
          filterConditions.push('active = true');
        } else if (input.active === 'false') {
          filterConditions.push('active = false');
        }

        if (input.q && input.q.trim().length > 0) {
          const escaped = input.q.trim().replace(/[%_\\]/g, '\\$&');
          filterParams.push(`%${escaped}%`);
          const paramIdx = filterParams.length;
          filterConditions.push(
            `(display_name ILIKE $${paramIdx} ESCAPE '\\' OR email ILIKE $${paramIdx} ESCAPE '\\')`
          );
        }

        const whereClause = filterConditions.join(' AND ');

        let total = countsByRole.ALL;
        const hasCustomFilters =
          (input.role && input.role !== 'ALL') ||
          (input.active && input.active !== 'all') ||
          (input.q && input.q.trim().length > 0);

        if (hasCustomFilters) {
          const countRes = await client.query<{ filtered_total: number }>(
            `SELECT COUNT(*)::int AS filtered_total FROM atithi_product_v1.users WHERE ${whereClause}`,
            filterParams
          );
          total = Number(countRes.rows[0]?.filtered_total ?? 0);
        }

        const itemConditions = [...filterConditions];
        const itemParams = [...filterParams];

        if (input.cursor) {
          const decoded = decodeUserCursor(input.cursor);
          if (decoded) {
            const [cursorCreatedAt, cursorId] = decoded;
            itemParams.push(cursorCreatedAt, cursorId);
            const cIdx = itemParams.length - 1;
            const idIdx = itemParams.length;
            itemConditions.push(
              `(created_at < $${cIdx}::timestamptz OR (created_at = $${cIdx}::timestamptz AND id < $${idIdx}::uuid))`
            );
          }
        }

        itemParams.push(input.limit + 1);
        const limitIdx = itemParams.length;

        const itemsRes = await client.query<{
          id: string;
          email: string;
          display_name: string;
          role: string;
          property_id: string | null;
          active: boolean;
          created_at: Date | string;
        }>(
          `SELECT id, email, display_name, role, property_id, active, created_at
           FROM atithi_product_v1.users
           WHERE ${itemConditions.join(' AND ')}
           ORDER BY created_at DESC, id DESC
           LIMIT $${limitIdx}`,
          itemParams
        );

        const rows = itemsRes.rows;
        const hasMore = rows.length > input.limit;
        const slice = hasMore ? rows.slice(0, input.limit) : rows;
        const lastRow = slice[slice.length - 1];
        const nextCursor =
          hasMore && lastRow
            ? encodeUserCursor(toIso(lastRow.created_at) ?? '', String(lastRow.id))
            : null;

        const items: AdminUserListItem[] = slice.map((row) => ({
          id: String(row.id),
          maskedEmail: maskEmail(String(row.email)),
          displayName: String(row.display_name),
          role: String(row.role) as ProductRole,
          propertyId: row.property_id ? String(row.property_id) : null,
          active: Boolean(row.active),
          createdAt: toIso(row.created_at) ?? '',
        }));

        return {
          items,
          nextCursor,
          total,
          countsByRole,
        };
      });
    },

    async updateAdminUserStatus(input: UpdateAdminUserStatusInput): Promise<UpdateAdminUserStatusResult> {
      const safeReason = assertSafeAuditReason(input.reason);
      const tid = input.tenantId.toLowerCase();
      const targetId = input.targetUserId.toLowerCase();
      const actorId = input.actorUserId.toLowerCase();
      return runTx(tid, async (client) => {
        const lockedRes = await client.query<{
          id: string;
          email: string;
          display_name: string;
          role: string;
          property_id: string | null;
          active: boolean;
          created_at: Date | string;
        }>(
          `SELECT id, email, display_name, role, property_id, active, created_at
           FROM atithi_product_v1.users
           WHERE tenant_id = $1
             AND (id = $2::uuid OR (role = 'ADMIN' AND active = true))
           ORDER BY id
           FOR UPDATE`,
          [tid, targetId]
        );
        const target = lockedRes.rows.find((row) => String(row.id).toLowerCase() === targetId);
        if (!target) {
          throw new ProductApiError(404, 'USER_NOT_FOUND');
        }
        if (!input.active && targetId === actorId) {
          throw new ProductApiError(
            409,
            'SELF_SUSPEND_FORBIDDEN',
            'You cannot suspend your own account.'
          );
        }
        const targetRole = String(target.role) as ProductRole;
        const previousActive = Boolean(target.active);
        if (!input.active && previousActive && targetRole === 'ADMIN') {
          const activeAdminCount = lockedRes.rows.filter(
            (row) => String(row.role) === 'ADMIN' && Boolean(row.active)
          ).length;
          if (activeAdminCount <= 1) {
            throw new ProductApiError(
              409,
              'LAST_ADMIN_PROTECTED',
              'Cannot suspend the last active administrator in this tenant.'
            );
          }
        }

        // DB guard (033s trg_users_admin_control_guard) requires the acting
        // admin's id transaction-locally; it fails closed without it.
        await client.query("SELECT set_config('app.actor_user_id', $1, true)", [actorId]);
        const updatedRes = await client.query<{
          id: string;
          email: string;
          display_name: string;
          role: string;
          property_id: string | null;
          active: boolean;
          created_at: Date | string;
        }>(
          `UPDATE atithi_product_v1.users
           SET active = $3
           WHERE tenant_id = $1 AND id = $2::uuid
           RETURNING id, email, display_name, role, property_id, active, created_at`,
          [tid, targetId, input.active]
        );
        const updatedRow = updatedRes.rows[0] ?? target;

        let revokedCookieSessions = 0;
        let revokedBearerSessions = 0;
        if (!input.active) {
          // Lock cookies first (same lock order as logout), then count bearer revocations
          // before the cookie-pair trigger can hide their affected-row count.
          const lockedCookies = await client.query<{ session_digest: string }>(
            `SELECT session_digest FROM atithi_product_v1.cookie_sessions
             WHERE tenant_id = $1 AND user_id = $2::uuid AND revoked_at IS NULL
             ORDER BY session_digest FOR UPDATE`,
            [tid, targetId]
          );
          const lockedCookieCount = lockedCookies.rows.length;
          const bearerRevRes = await client.query(
            `UPDATE atithi_product_v1.sessions
             SET revoked_at = COALESCE(revoked_at, $3::timestamptz)
             WHERE tenant_id = $1
               AND user_id = $2::uuid
               AND revoked_at IS NULL`,
            [tid, targetId, input.nowIso]
          );
          revokedBearerSessions = bearerRevRes.rowCount ?? 0;

          const cookieRevRes = await client.query(
            `UPDATE atithi_product_v1.cookie_sessions
             SET revoked_at = COALESCE(revoked_at, $3::timestamptz),
                 revoke_reason = COALESCE(revoke_reason, 'REVOKED')
             WHERE tenant_id = $1
               AND user_id = $2::uuid
               AND revoked_at IS NULL`,
            [tid, targetId, input.nowIso]
          );
          revokedCookieSessions = Math.max(cookieRevRes.rowCount ?? 0, lockedCookieCount);
        }

        const action: AdminUserAuditAction = input.active ? 'USER_REACTIVATED' : 'USER_SUSPENDED';
        const auditId = crypto.randomUUID();
        const metadata: Record<string, unknown> = {
          actorId,
          targetId: String(updatedRow.id),
          reason: safeReason,
          previousActive,
          nextActive: input.active,
          revokedCookieSessions,
          revokedBearerSessions,
        };
        await client.query(
          `INSERT INTO atithi_product_v1.audit_events
             (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [tid, auditId, actorId, action, 'USER', String(updatedRow.id), JSON.stringify(metadata)]
        );

        const auditEvent: AdminUserAuditSummary = {
          id: auditId,
          tenantId: tid,
          actorId,
          action,
          targetType: 'USER',
          targetId: String(updatedRow.id),
          reason: safeReason,
          metadata,
          createdAt: input.nowIso,
        };

        return {
          user: {
            id: String(updatedRow.id),
            maskedEmail: maskEmail(String(updatedRow.email)),
            displayName: String(updatedRow.display_name),
            role: String(updatedRow.role) as ProductRole,
            propertyId: updatedRow.property_id ? String(updatedRow.property_id) : null,
            active: Boolean(updatedRow.active),
            createdAt: toIso(updatedRow.created_at) ?? '',
          },
          revokedCookieSessions,
          revokedBearerSessions,
          auditEvent,
        };
      });
    },

    async updateAdminUserRole(input: UpdateAdminUserRoleInput): Promise<UpdateAdminUserRoleResult> {
      const safeReason = assertSafeAuditReason(input.reason);
      const tid = input.tenantId.toLowerCase();
      const targetId = input.targetUserId.toLowerCase();
      const actorId = input.actorUserId.toLowerCase();
      return runTx(tid, async (client) => {
        const lockedRes = await client.query<{
          id: string;
          email: string;
          display_name: string;
          role: string;
          property_id: string | null;
          active: boolean;
          created_at: Date | string;
        }>(
          `SELECT id, email, display_name, role, property_id, active, created_at
           FROM atithi_product_v1.users
           WHERE tenant_id = $1
             AND (id = $2::uuid OR (role = 'ADMIN' AND active = true))
           ORDER BY id
           FOR UPDATE`,
          [tid, targetId]
        );
        const target = lockedRes.rows.find((row) => String(row.id).toLowerCase() === targetId);
        if (!target) {
          throw new ProductApiError(404, 'USER_NOT_FOUND');
        }
        if (targetId === actorId) {
          throw new ProductApiError(
            409,
            'SELF_ROLE_CHANGE_FORBIDDEN',
            'You cannot change your own role.'
          );
        }
        const previousRole = String(target.role) as ProductRole;
        const targetActive = Boolean(target.active);
        if (previousRole === 'ADMIN' && targetActive && input.role !== 'ADMIN') {
          const activeAdminCount = lockedRes.rows.filter(
            (row) => String(row.role) === 'ADMIN' && Boolean(row.active)
          ).length;
          if (activeAdminCount <= 1) {
            throw new ProductApiError(
              409,
              'LAST_ADMIN_PROTECTED',
              'Cannot demote the last active administrator in this tenant.'
            );
          }
        }

        // DB guard (033s trg_users_admin_control_guard) requires the acting
        // admin's id transaction-locally; it fails closed without it.
        await client.query("SELECT set_config('app.actor_user_id', $1, true)", [actorId]);
        const updatedRes = await client.query<{
          id: string;
          email: string;
          display_name: string;
          role: string;
          property_id: string | null;
          active: boolean;
          created_at: Date | string;
        }>(
          `UPDATE atithi_product_v1.users
           SET role = $3
           WHERE tenant_id = $1 AND id = $2::uuid
           RETURNING id, email, display_name, role, property_id, active, created_at`,
          [tid, targetId, input.role]
        );
        const updatedRow = updatedRes.rows[0] ?? target;

        // Lock cookies first (same lock order as logout), then count bearer revocations
        // before the cookie-pair trigger can hide their affected-row count.
        const lockedCookies = await client.query<{ session_digest: string }>(
          `SELECT session_digest FROM atithi_product_v1.cookie_sessions
           WHERE tenant_id = $1 AND user_id = $2::uuid AND revoked_at IS NULL
           ORDER BY session_digest FOR UPDATE`,
          [tid, targetId]
        );
        const lockedCookieCount = lockedCookies.rows.length;
        const bearerRevRes = await client.query(
          `UPDATE atithi_product_v1.sessions
           SET revoked_at = COALESCE(revoked_at, $3::timestamptz)
           WHERE tenant_id = $1
             AND user_id = $2::uuid
             AND revoked_at IS NULL`,
          [tid, targetId, input.nowIso]
        );
        const revokedBearerSessions = bearerRevRes.rowCount ?? 0;

        const cookieRevRes = await client.query(
          `UPDATE atithi_product_v1.cookie_sessions
           SET revoked_at = COALESCE(revoked_at, $3::timestamptz),
               revoke_reason = COALESCE(revoke_reason, 'ROLE_CHANGED')
           WHERE tenant_id = $1
             AND user_id = $2::uuid
             AND revoked_at IS NULL`,
          [tid, targetId, input.nowIso]
        );
        const revokedCookieSessions = Math.max(cookieRevRes.rowCount ?? 0, lockedCookieCount);

        const auditId = crypto.randomUUID();
        const metadata: Record<string, unknown> = {
          actorId,
          targetId: String(updatedRow.id),
          reason: safeReason,
          previousRole,
          nextRole: input.role,
          revokedCookieSessions,
          revokedBearerSessions,
        };
        await client.query(
          `INSERT INTO atithi_product_v1.audit_events
             (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [tid, auditId, actorId, 'USER_ROLE_CHANGED', 'USER', String(updatedRow.id), JSON.stringify(metadata)]
        );

        const auditEvent: AdminUserAuditSummary = {
          id: auditId,
          tenantId: tid,
          actorId,
          action: 'USER_ROLE_CHANGED',
          targetType: 'USER',
          targetId: String(updatedRow.id),
          reason: safeReason,
          metadata,
          createdAt: input.nowIso,
        };

        return {
          user: {
            id: String(updatedRow.id),
            maskedEmail: maskEmail(String(updatedRow.email)),
            displayName: String(updatedRow.display_name),
            role: String(updatedRow.role) as ProductRole,
            propertyId: updatedRow.property_id ? String(updatedRow.property_id) : null,
            active: Boolean(updatedRow.active),
            createdAt: toIso(updatedRow.created_at) ?? '',
          },
          revokedCookieSessions,
          revokedBearerSessions,
          auditEvent,
        };
      });
    },

    async getIdempotencyRecord(tenantId, actorId, operation, idempotencyKey) {
      return runTx(tenantId, async (client) => {
        const r = await client.query<{
          request_fingerprint: string;
          response_status: number;
          response_body: Record<string, unknown>;
        }>(
          `SELECT request_fingerprint, response_status, response_body
           FROM atithi_product_v1.idempotency_keys
           WHERE tenant_id = $1 AND actor_id = $2 AND operation = $3 AND idempotency_key = $4`,
          [tenantId, actorId, operation, idempotencyKey]
        );
        const row = r.rows[0];
        if (!row) return null;
        return {
          requestFingerprint: row.request_fingerprint,
          responseStatus: Number(row.response_status),
          responseBody: row.response_body,
        };
      });
    },

    async saveIdempotencyRecord(tenantId, actorId, operation, idempotencyKey, record) {
      await runTx(tenantId, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.idempotency_keys
             (tenant_id, actor_id, operation, idempotency_key, request_fingerprint, response_status, response_body)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT (tenant_id, actor_id, operation, idempotency_key) DO NOTHING`,
          [
            tenantId,
            actorId,
            operation,
            idempotencyKey,
            record.requestFingerprint,
            record.responseStatus,
            JSON.stringify(record.responseBody),
          ]
        );
      });
    },

    async listBookings(tenantId, viewer, options) {
      return runTx(tenantId, async (client) => {
        const offset = options.cursor ? Number.parseInt(options.cursor, 10) : 0;
        const safeOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
        let roleFilter = '';
        let params: unknown[] = [tenantId];

        if (viewer.role === 'WORKER') {
          roleFilter = `AND EXISTS (
                 SELECT 1 FROM atithi_product_v1.assignments a
                 JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                 WHERE a.tenant_id = b.tenant_id
                   AND a.booking_id = b.id
                   AND a.status NOT IN ('REPLACED', 'DECLINED')
                   AND w.user_id = $2
               )`;
          params = [tenantId, viewer.sub];
        } else if (viewer.role === 'BUYER') {
          const userRes = await client.query<{ property_id: string | null; active: boolean }>(
            `SELECT property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2`,
            [tenantId, viewer.sub]
          );
          const buyerRow = userRes.rows[0];
          if (!buyerRow || !buyerRow.active) {
            return { items: [], nextCursor: null, total: 0 };
          }
          const buyerPropertyId = buyerRow.property_id ? String(buyerRow.property_id) : null;
          if (buyerPropertyId) {
            roleFilter = `AND (b.buyer_user_id = $2 OR b.property_id = $3)`;
            params = [tenantId, viewer.sub, buyerPropertyId];
          } else {
            roleFilter = `AND b.buyer_user_id = $2`;
            params = [tenantId, viewer.sub];
          }
        } else if (viewer.role === 'AGENCY') {
          roleFilter = `AND b.agency_tenant_id = $1
            AND (
              (
                b.status IN ('OPEN', 'ALLOCATED', 'IN_PROGRESS')
                AND NOT EXISTS (
                  SELECT 1 FROM atithi_product_v1.assignments a
                  WHERE a.tenant_id = b.tenant_id
                    AND a.booking_id = b.id
                    AND a.status NOT IN ('REPLACED', 'DECLINED')
                )
              )
              OR EXISTS (
                SELECT 1 FROM atithi_product_v1.assignments a
                JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                WHERE a.tenant_id = b.tenant_id
                  AND a.booking_id = b.id
                  AND a.status NOT IN ('REPLACED', 'DECLINED')
                  AND w.agency_id = $2
              )
            )`;
          params = [tenantId, viewer.sub];
        }

        const countRes = await client.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM atithi_product_v1.bookings b WHERE b.tenant_id = $1 ${roleFilter}`,
          params
        );
        const total = Number(countRes.rows[0]?.c ?? 0);
        const limitIdx = params.length + 1;
        const offsetIdx = params.length + 2;
        const rowsRes = await client.query(
          `SELECT b.* FROM atithi_product_v1.bookings b
           WHERE b.tenant_id = $1 ${roleFilter}
           ORDER BY b.created_at DESC, b.id ASC
           LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          [...params, options.limit, safeOffset]
        );
        const items = rowsRes.rows.map(mapBooking);
        const nextCursor = safeOffset + items.length < total ? String(safeOffset + items.length) : null;
        return { items, nextCursor, total };
      });
    },

    async getBooking(tenantId, bookingId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2`,
          [tenantId, bookingId]
        );
        return r.rows[0] ? mapBooking(r.rows[0]) : null;
      });
    },

    async isWorkerAssignedToBooking(tenantId, bookingId, userId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `SELECT 1 FROM atithi_product_v1.assignments a
           JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
           WHERE a.tenant_id = $1
             AND a.booking_id = $2
             AND a.status NOT IN ('REPLACED', 'DECLINED')
             AND w.user_id = $3
           LIMIT 1`,
          [tenantId, bookingId, userId]
        );
        return (r.rowCount ?? 0) > 0;
      });
    },

    async createBooking(input) {
      return runTx(input.tenantId, async (client) => {
        if (input.actorRole === 'BUYER') {
          const uRes = await client.query<{ id: string; property_id: string | null; active: boolean }>(
            `SELECT id, property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, input.actorId]
          );
          const u = uRes.rows[0];
          if (
            !u ||
            !u.active ||
            !u.property_id ||
            u.property_id.toLowerCase() !== input.booking.propertyId.toLowerCase()
          ) {
            throw new ProductApiError(403, 'FORBIDDEN', 'Buyer cannot create a booking for a foreign property.');
          }
        }
        const op = 'POST /api/v1/bookings';
        // idempotency_keys is append-only (SELECT, INSERT only for app_runtime);
        // serialize concurrent callers with a transaction-scoped advisory lock instead of FOR UPDATE.
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1 || '|' || $2 || '|' || $3 || '|' || $4, 0))`,
          [input.tenantId, input.actorId, op, input.idempotencyKey]
        );
        const existing = await client.query<{
          request_fingerprint: string;
          response_body: Record<string, unknown>;
        }>(
          `SELECT request_fingerprint, response_body
           FROM atithi_product_v1.idempotency_keys
           WHERE tenant_id = $1 AND actor_id = $2 AND operation = $3 AND idempotency_key = $4`,
          [input.tenantId, input.actorId, op, input.idempotencyKey]
        );
        if (existing.rows[0]) {
          if (existing.rows[0].request_fingerprint !== input.requestFingerprint) {
            throw new ProductApiError(409, 'IDEMPOTENCY_CONFLICT');
          }
          return {
            status: 200,
            body: { ...existing.rows[0].response_body, idempotentReplay: true },
            idempotentReplay: true,
          };
        }

        const inserted = await client.query(
          `INSERT INTO atithi_product_v1.bookings
             (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN', 1)
           RETURNING *`,
          [
            input.booking.tenantId,
            input.booking.id,
            input.booking.buyerUserId,
            input.booking.agencyTenantId,
            input.booking.propertyId,
            input.booking.title,
            input.booking.roleCode,
            input.booking.headcount,
            input.booking.startsAt,
            input.booking.endsAt,
          ]
        );
        const created = mapBooking(inserted.rows[0]);
        const body = { booking: created, idempotentReplay: false, persistenceMode: 'postgres' };
        await client.query(
          `INSERT INTO atithi_product_v1.idempotency_keys
             (tenant_id, actor_id, operation, idempotency_key, request_fingerprint, response_status, response_body)
           VALUES ($1, $2, $3, $4, $5, 201, $6::jsonb)
           ON CONFLICT (tenant_id, actor_id, operation, idempotency_key) DO NOTHING`,
          [input.tenantId, input.actorId, op, input.idempotencyKey, input.requestFingerprint, JSON.stringify(body)]
        );
        await appendAudit(client, input.tenantId, input.actorId, 'BOOKING_CREATED', 'booking', created.id);
        return { status: 201, body, idempotentReplay: false };
      });
    },

    async transitionBookingStatus(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      return runTx(input.tenantId, async (client) => {
        const curRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, input.bookingId]
        );
        if (!curRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const current = mapBooking(curRes.rows[0]);
        if (input.actorRole === 'BUYER') {
          const uRes = await client.query<{ id: string; property_id: string | null; active: boolean }>(
            `SELECT id, property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, input.actorId]
          );
          const u = uRes.rows[0];
          if (
            !u ||
            !u.active ||
            !isBuyerAuthorizedForBooking(current, {
              id: String(u.id),
              propertyId: u.property_id ? String(u.property_id) : null,
            })
          ) {
            throw new ProductApiError(403, 'FORBIDDEN');
          }
        }
        if (current.rowVersion !== input.expectedVersion) {
          throw new ProductApiError(409, 'STALE_VERSION', 'Booking was modified concurrently.');
        }
        if (!ALLOWED_BOOKING_TRANSITIONS[current.status].has(input.nextStatus)) {
          throw new ProductApiError(409, 'INVALID_STATE_TRANSITION', `${current.status} -> ${input.nextStatus}`);
        }
        if (input.nextStatus === 'ALLOCATED') {
          const r = await client.query<{ c: number }>(
            `SELECT COUNT(*)::int AS c
             FROM atithi_product_v1.assignments
             WHERE tenant_id = $1 AND booking_id = $2 AND status NOT IN ('REPLACED', 'DECLINED')`,
            [input.tenantId, input.bookingId]
          );
          if ((r.rows[0]?.c ?? 0) < 1) {
            throw new ProductApiError(409, 'PRECONDITION_FAILED', 'At least one active assignment is required.');
          }
        }
        if (input.nextStatus === 'IN_PROGRESS') {
          const r = await client.query<{ c: number }>(
            `SELECT COUNT(DISTINCT assignment_id)::int AS c FROM atithi_product_v1.attendance_events WHERE tenant_id = $1 AND booking_id = $2 AND event_type = 'CHECK_IN'`,
            [input.tenantId, input.bookingId]
          );
          if ((r.rows[0]?.c ?? 0) < 1) {
            throw new ProductApiError(409, 'PRECONDITION_FAILED', 'At least one CHECK_IN attendance event is required.');
          }
        }
        if (input.nextStatus === 'RECONCILING') {
          const r = await client.query<{ c: number }>(
            `SELECT COUNT(*)::int AS c FROM atithi_product_v1.report_revisions WHERE tenant_id = $1 AND booking_id = $2`,
            [input.tenantId, input.bookingId]
          );
          if ((r.rows[0]?.c ?? 0) < 1) {
            throw new ProductApiError(409, 'PRECONDITION_FAILED', 'Submit a report revision before reconciling.');
          }
        }
        if (input.nextStatus === 'CLOSED') {
          // P1-04 & P1-06: Require the LATEST report revision to be APPROVED, zero unresolved CHECK_INs, and matching dedicated evidence_fingerprint
          const r = await client.query<{ status: ReportStatus; evidence_fingerprint: string | null }>(
            `SELECT status, evidence_fingerprint
             FROM atithi_product_v1.report_revisions
             WHERE tenant_id = $1 AND booking_id = $2
             ORDER BY revision_no DESC
             LIMIT 1`,
            [input.tenantId, input.bookingId]
          );
          if (!r.rows[0] || r.rows[0].status !== 'APPROVED') {
            throw new ProductApiError(
              409,
              'PRECONDITION_FAILED',
              'The latest report revision must be APPROVED before closing.'
            );
          }
          const { unresolvedCheckIns, fingerprint: liveFp } = await computeLiveBookingEvidence(
            client,
            input.tenantId,
            input.bookingId
          );
          if (unresolvedCheckIns > 0) {
            throw new ProductApiError(
              409,
              'UNRESOLVED_ATTENDANCE',
              'Every checked-in worker must check out before closing the booking.'
            );
          }
          const expectedFp =
            typeof r.rows[0].evidence_fingerprint === 'string'
              ? r.rows[0].evidence_fingerprint.toLowerCase()
              : null;
          if (!isValidEvidenceFingerprint(expectedFp) || expectedFp !== liveFp) {
            throw new ProductApiError(
              409,
              'STALE_REPORT_SNAPSHOT',
              'Booking evidence changed or fingerprint missing after report approval. Submit and approve a fresh revision before closing.'
            );
          }
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.bookings
           SET status = $3, row_version = row_version + 1
           WHERE tenant_id = $1 AND id = $2 AND row_version = $4
           RETURNING *`,
          [input.tenantId, input.bookingId, input.nextStatus, current.rowVersion]
        );
        if (!upd.rows[0]) throw new ProductApiError(409, 'STALE_VERSION');
        await appendAudit(client, input.tenantId, input.actorId, 'BOOKING_STATUS_CHANGED', 'booking', input.bookingId, {
          from: current.status,
          to: input.nextStatus,
        });
        return mapBooking(upd.rows[0]);
      });
    },

    async listAssignmentsByBooking(tenantId, bookingId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `${ASSIGNMENT_SELECT} WHERE a.tenant_id = $1 AND a.booking_id = $2 ORDER BY a.seat_no ASC, a.created_at ASC`,
          [tenantId, bookingId]
        );
        return r.rows.map(mapAssignment);
      });
    },

    async getAssignment(tenantId, assignmentId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `${ASSIGNMENT_SELECT} WHERE a.tenant_id = $1 AND a.id = $2`,
          [tenantId, assignmentId]
        );
        return r.rows[0] ? mapAssignment(r.rows[0]) : null;
      });
    },

    async listWorkers(tenantId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `SELECT * FROM atithi_product_v1.workers WHERE tenant_id = $1 AND active = true ORDER BY display_name ASC`,
          [tenantId]
        );
        return r.rows.map((row): ProductWorkerRecord => ({
          tenantId: String(row.tenant_id),
          id: String(row.id),
          userId: row.user_id ? String(row.user_id) : null,
          agencyId: row.agency_id ? String(row.agency_id) : null,
          displayName: String(row.display_name),
          phoneHash: String(row.phone_hash),
          verified: Boolean(row.verified),
          active: Boolean(row.active),
        }));
      });
    },

    async replaceBookingAssignmentsAtomic(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      return runTx(input.tenantId, async (client) => {
        const bRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, input.bookingId]
        );
        if (!bRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const booking = mapBooking(bRes.rows[0]);
        if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
          throw new ProductApiError(409, 'BOOKING_TERMINAL', 'Cannot modify assignments on a closed or cancelled booking.');
        }
        if (booking.rowVersion !== input.expectedVersion) {
          throw new ProductApiError(409, 'STALE_VERSION');
        }

        const seenSeats = new Set<number>();
        const seenWorkers = new Set<string>();
        const workerIds: string[] = [];
        for (const seat of input.seats) {
          if (seat.seatNo < 1 || seat.seatNo > booking.headcount) {
            throw new ProductApiError(400, 'INVALID_SEAT_NO');
          }
          if (seenSeats.has(seat.seatNo)) throw new ProductApiError(400, 'DUPLICATE_SEAT_NO');
          seenSeats.add(seat.seatNo);
          const wid = seat.workerId.toLowerCase();
          if (seenWorkers.has(wid)) {
            throw new ProductApiError(409, 'DUPLICATE_WORKER_IN_BOOKING');
          }
          seenWorkers.add(wid);
          workerIds.push(wid);
        }

        // P1-03: Batch-verify all workers in 1 query while holding the booking lock (avoids per-seat N+1)
        const workersById = new Map<
          string,
          {
            id: string;
            active: boolean;
            verified: boolean;
            agency_id: string | null;
            agency_valid: boolean;
          }
        >();
        if (workerIds.length > 0) {
          const wRes = await client.query<{
            id: string;
            active: boolean;
            verified: boolean;
            agency_id: string | null;
            agency_valid: boolean;
          }>(
            `SELECT w.id, w.active, w.verified, w.agency_id,
                    EXISTS (
                      SELECT 1 FROM atithi_product_v1.users u
                      WHERE u.tenant_id = w.tenant_id
                        AND u.id = w.agency_id
                        AND u.role = 'AGENCY'
                        AND u.active = true
                    ) AS agency_valid
             FROM atithi_product_v1.workers w
             WHERE w.tenant_id = $1 AND w.id = ANY($2::uuid[])`,
            [input.tenantId, workerIds]
          );
          for (const row of wRes.rows) {
            workersById.set(String(row.id).toLowerCase(), row);
          }
        }

        for (const wid of workerIds) {
          const workerRow = workersById.get(wid);
          if (!workerRow) throw new ProductApiError(404, 'WORKER_NOT_FOUND');
          if (!workerRow.active || !workerRow.verified || !workerRow.agency_id || !workerRow.agency_valid) {
            throw new ProductApiError(
              409,
              'WORKER_NOT_ELIGIBLE',
              'Worker must be active, verified, and linked to an active agency in this tenant context.'
            );
          }
          if (input.actorRole === 'AGENCY' && String(workerRow.agency_id).toLowerCase() !== input.actorId.toLowerCase()) {
            throw new ProductApiError(
              403,
              'FORBIDDEN',
              'Agency may only assign workers owned by its own agency.'
            );
          }
        }

        const curRes = await client.query<{
          id: string;
          seat_no: number;
          worker_id: string;
          worker_agency_id: string | null;
          status: AssignmentStatus;
          has_attendance: boolean;
        }>(
          `SELECT a.id, a.seat_no, a.worker_id, w.agency_id AS worker_agency_id, a.status,
                  EXISTS (SELECT 1 FROM atithi_product_v1.attendance_events ae WHERE ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id) AS has_attendance
           FROM atithi_product_v1.assignments a
           LEFT JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
           WHERE a.tenant_id = $1 AND a.booking_id = $2 AND a.status IN ('OFFERED', 'ACCEPTED')
           FOR UPDATE OF a`,
          [input.tenantId, input.bookingId]
        );
        // P1-01: Non-ADMIN AGENCY may not overwrite/modify a booking containing another agency's active assignments
        if (input.actorRole === 'AGENCY') {
          for (const cur of curRes.rows) {
            if (
              !cur.worker_agency_id ||
              String(cur.worker_agency_id).toLowerCase() !== input.actorId.toLowerCase()
            ) {
              throw new ProductApiError(
                403,
                'FORBIDDEN',
                'Agency cannot modify a booking that contains assignments owned by another agency.'
              );
            }
          }
        }
        const incomingBySeat = new Map(input.seats.map((s) => [s.seatNo, s.workerId.toLowerCase()]));
        for (const cur of curRes.rows) {
          const nextWorker = incomingBySeat.get(Number(cur.seat_no));
          if (cur.has_attendance && nextWorker !== String(cur.worker_id).toLowerCase()) {
            throw new ProductApiError(409, 'ATTENDANCE_RECORDED_LOCKED');
          }
        }

        const keptSeats = new Set<number>();
        const replacedIdBySeat = new Map<number, string>();
        for (const cur of curRes.rows) {
          const seatNo = Number(cur.seat_no);
          if (incomingBySeat.get(seatNo) === String(cur.worker_id).toLowerCase()) {
            keptSeats.add(seatNo);
            continue;
          }
          replacedIdBySeat.set(seatNo, String(cur.id));
          await client.query(
            `UPDATE atithi_product_v1.assignments
             SET status = 'REPLACED', row_version = row_version + 1
             WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, cur.id]
          );
        }

        for (const seat of input.seats) {
          if (keptSeats.has(seat.seatNo)) continue;
          await client.query(
            `INSERT INTO atithi_product_v1.assignments
               (tenant_id, id, booking_id, seat_no, worker_id, status, replaces_id, row_version)
             VALUES ($1, $2, $3, $4, $5, 'OFFERED', $6, 1)`,
            [
              input.tenantId,
              crypto.randomUUID(),
              input.bookingId,
              seat.seatNo,
              seat.workerId,
              replacedIdBySeat.get(seat.seatNo) ?? null,
            ]
          );
        }

        const nextStatus = booking.status === 'OPEN' ? 'ALLOCATED' : booking.status;
        const updBook = await client.query(
          `UPDATE atithi_product_v1.bookings
           SET status = $3, row_version = row_version + 1
           WHERE tenant_id = $1 AND id = $2
           RETURNING *`,
          [input.tenantId, input.bookingId, nextStatus]
        );
        const listRes = await client.query(
          `${ASSIGNMENT_SELECT} WHERE a.tenant_id = $1 AND a.booking_id = $2 AND a.status IN ('OFFERED', 'ACCEPTED') ORDER BY a.seat_no ASC`,
          [input.tenantId, input.bookingId]
        );
        await appendAudit(client, input.tenantId, input.actorId, 'ROSTER_UPDATED', 'booking', input.bookingId, {
          seatCount: input.seats.length,
        });
        return { booking: mapBooking(updBook.rows[0]), assignments: listRes.rows.map(mapAssignment) };
      });
    },

    async updateAssignmentStatus(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      return runTx(input.tenantId, async (client) => {
        // P1-02: Lookup booking_id without lock, then lock booking -> assignment
        const refRes = await client.query<{ booking_id: string }>(
          `SELECT booking_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.assignmentId]
        );
        if (!refRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const bRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, refRes.rows[0].booking_id]
        );
        if (!bRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const booking = mapBooking(bRes.rows[0]);
        if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
          throw new ProductApiError(409, 'BOOKING_TERMINAL', 'Cannot modify assignments on a closed or cancelled booking.');
        }

        const curRes = await client.query(
          `SELECT a.*, w.user_id AS worker_user_id, w.agency_id AS worker_agency_id,
                  EXISTS (SELECT 1 FROM atithi_product_v1.attendance_events ae WHERE ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id) AS has_attendance
           FROM atithi_product_v1.assignments a
           LEFT JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
           WHERE a.tenant_id = $1 AND a.id = $2
           FOR UPDATE OF a`,
          [input.tenantId, input.assignmentId]
        );
        if (!curRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const row = curRes.rows[0];
        if (input.actor.role === 'WORKER' && String(row.worker_user_id ?? '') !== input.actor.sub) {
          throw new ProductApiError(403, 'FORBIDDEN');
        }
        if (
          input.actor.role === 'AGENCY' &&
          (!row.worker_agency_id || String(row.worker_agency_id).toLowerCase() !== input.actor.sub.toLowerCase())
        ) {
          throw new ProductApiError(
            403,
            'FORBIDDEN',
            'Agency may only update assignments for workers owned by its own agency.'
          );
        }
        const curVersion = Number(row.row_version);
        if (curVersion !== input.expectedVersion) {
          throw new ProductApiError(409, 'STALE_VERSION');
        }
        const curStatus = String(row.status) as AssignmentStatus;
        if (!ALLOWED_ASSIGNMENT_TRANSITIONS[curStatus].has(input.nextStatus)) {
          throw new ProductApiError(409, 'INVALID_STATE_TRANSITION');
        }
        if (input.nextStatus === 'REPLACED' && row.has_attendance) {
          throw new ProductApiError(409, 'ATTENDANCE_RECORDED_LOCKED');
        }
        await client.query(
          `UPDATE atithi_product_v1.assignments
           SET status = $3, row_version = row_version + 1
           WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.assignmentId, input.nextStatus]
        );
        const refreshed = await client.query(
          `${ASSIGNMENT_SELECT} WHERE a.tenant_id = $1 AND a.id = $2`,
          [input.tenantId, input.assignmentId]
        );
        return mapAssignment(refreshed.rows[0]);
      });
    },

    async createQrGrant(grant) {
      await runTx(grant.tenantId, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.qr_grants
             (tenant_id, jti, assignment_id, purpose, expires_at, consumed_at, created_by)
           VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
          [grant.tenantId, grant.jti, grant.assignmentId, grant.purpose, grant.expiresAt, grant.createdBy]
        );
      });
    },

    async consumeQrGrantAndClock(input) {
      return runTx(input.tenantId, async (client) => {
        // P1-02: Normalize lock order to booking -> assignment -> qr_grant to avoid deadlocks
        const refRes = await client.query<{ booking_id: string }>(
          `SELECT booking_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.assignmentId]
        );
        if (!refRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const bookingId = String(refRes.rows[0].booking_id);
        const bRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, bookingId]
        );
        if (!bRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        // P1-05: Reject clocking on terminal (CLOSED / CANCELLED) bookings inside the locked tx
        let booking = mapBooking(bRes.rows[0]);
        if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
          throw new ProductApiError(
            409,
            'BOOKING_TERMINAL',
            'Cannot clock in or out on a closed or cancelled booking.'
          );
        }
        assertAttendanceTimeWindow(input.purpose, booking.startsAt, booking.endsAt, input.nowIso);

        // Serialize with concurrent swap (lockSwapResourcesInOrder) via FOR UPDATE OF a
        const aRes = await client.query(
          `SELECT a.*, w.user_id AS worker_user_id, w.agency_id AS worker_agency_id
           FROM atithi_product_v1.assignments a
           LEFT JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
           WHERE a.tenant_id = $1 AND a.id = $2
           FOR UPDATE OF a`,
          [input.tenantId, input.assignmentId]
        );
        if (!aRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        if (String(aRes.rows[0].booking_id).toLowerCase() !== bookingId.toLowerCase()) {
          throw new ProductApiError(409, 'ASSIGNMENT_BOOKING_MISMATCH', 'Assignment booking changed during lock.');
        }
        if (
          input.actor.role === 'WORKER' &&
          String(aRes.rows[0].worker_user_id ?? '').toLowerCase() !== input.actor.sub.toLowerCase()
        ) {
          throw new ProductApiError(403, 'FORBIDDEN');
        }
        if (
          input.actor.role === 'AGENCY' &&
          (!aRes.rows[0].worker_agency_id ||
            String(aRes.rows[0].worker_agency_id).toLowerCase() !== input.actor.sub.toLowerCase())
        ) {
          throw new ProductApiError(
            403,
            'FORBIDDEN',
            'Agency may only clock attendance for workers owned by its own agency.'
          );
        }
        const assignmentStatus = String(aRes.rows[0].status) as AssignmentStatus;
        if (
          assignmentStatus === 'REPLACED' ||
          (input.purpose === 'CHECK_IN' && assignmentStatus !== 'ACCEPTED')
        ) {
          throw new ProductApiError(
            409,
            'ASSIGNMENT_NOT_ACCEPTED',
            assignmentStatus === 'REPLACED'
              ? 'Replaced assignment can no longer be used for attendance.'
              : 'Worker must accept the assignment before clocking in or out.'
          );
        }

        const gRes = await client.query<{
          assignment_id: string;
          purpose: QrPurpose;
          expires_at: Date;
          consumed_at: Date | null;
        }>(
          `SELECT assignment_id, purpose, expires_at, consumed_at
           FROM atithi_product_v1.qr_grants
           WHERE tenant_id = $1 AND jti = $2
           FOR UPDATE`,
          [input.tenantId, input.jti]
        );
        const grant = gRes.rows[0];
        if (!grant || String(grant.assignment_id).toLowerCase() !== input.assignmentId) {
          throw new ProductApiError(401, 'INVALID_QR_TOKEN', 'QR grant not found for assignment.');
        }
        if (grant.purpose !== input.purpose) {
          throw new ProductApiError(409, 'QR_PURPOSE_MISMATCH', `Token is bound to ${grant.purpose}.`);
        }
        if (grant.consumed_at !== null) {
          throw new ProductApiError(409, 'QR_ALREADY_USED', 'Single-use QR gate token has already been consumed.');
        }
        if (new Date(grant.expires_at).getTime() <= Date.parse(input.nowIso)) {
          throw new ProductApiError(401, 'INVALID_QR_TOKEN', 'QR token expired.');
        }
        const dupRes = await client.query(
          `SELECT 1 FROM atithi_product_v1.attendance_events
           WHERE tenant_id = $1 AND assignment_id = $2 AND event_type = $3 LIMIT 1`,
          [input.tenantId, input.assignmentId, input.purpose]
        );
        if ((dupRes.rowCount ?? 0) > 0) {
          throw new ProductApiError(
            409,
            'DUPLICATE_ATTENDANCE_EVENT',
            `${input.purpose} already recorded for this assignment.`
          );
        }
        if (input.purpose === 'CHECK_OUT') {
          const checkInRes = await client.query(
            `SELECT 1 FROM atithi_product_v1.attendance_events
             WHERE tenant_id = $1 AND assignment_id = $2 AND event_type = 'CHECK_IN' LIMIT 1`,
            [input.tenantId, input.assignmentId]
          );
          if ((checkInRes.rowCount ?? 0) === 0) {
            throw new ProductApiError(409, 'INVALID_CLOCK_SEQUENCE', 'Cannot CHECK_OUT before a recorded CHECK_IN event.');
          }
        }

        await client.query(
          `UPDATE atithi_product_v1.qr_grants SET consumed_at = $3 WHERE tenant_id = $1 AND jti = $2`,
          [input.tenantId, input.jti, input.nowIso]
        );
        const eventId = crypto.randomUUID();
        const evRes = await client.query(
          `INSERT INTO atithi_product_v1.attendance_events
             (tenant_id, id, assignment_id, booking_id, event_type, qr_jti, actor_id, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [input.tenantId, eventId, input.assignmentId, bookingId, input.purpose, input.jti, input.actor.sub, input.nowIso]
        );
        const evRow = evRes.rows[0];
        const event: ProductAttendanceEvent = {
          tenantId: String(evRow.tenant_id),
          id: String(evRow.id),
          assignmentId: String(evRow.assignment_id),
          bookingId: String(evRow.booking_id),
          eventType: String(evRow.event_type) as QrPurpose,
          qrJti: String(evRow.qr_jti),
          actorId: String(evRow.actor_id),
          recordedAt: toIso(evRow.recorded_at as Date | string) ?? input.nowIso,
        };

        if (input.purpose === 'CHECK_IN' && booking.status === 'ALLOCATED') {
          const upd = await client.query(
            `UPDATE atithi_product_v1.bookings SET status = 'IN_PROGRESS', row_version = row_version + 1
             WHERE tenant_id = $1 AND id = $2 RETURNING *`,
            [input.tenantId, bookingId]
          );
          booking = mapBooking(upd.rows[0]);
        }
        const refreshedAsg = await client.query(
          `${ASSIGNMENT_SELECT} WHERE a.tenant_id = $1 AND a.id = $2`,
          [input.tenantId, input.assignmentId]
        );
        return { event, assignment: mapAssignment(refreshedAsg.rows[0]), booking };
      });
    },

    async listReportsByBooking(tenantId, bookingId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `SELECT * FROM atithi_product_v1.report_revisions WHERE tenant_id = $1 AND booking_id = $2 ORDER BY revision_no ASC`,
          [tenantId, bookingId]
        );
        return r.rows.map(mapReport);
      });
    },

    async submitReportRevision(input) {
      return runTx(input.tenantId, async (client) => {
        const bRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, input.bookingId]
        );
        if (!bRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        let booking = mapBooking(bRes.rows[0]);
        if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
          throw new ProductApiError(409, 'INVALID_STATE_TRANSITION');
        }
        const revRes = await client.query<{ next_rev: number }>(
          `SELECT (COALESCE(MAX(revision_no), 0) + 1)::int AS next_rev
           FROM atithi_product_v1.report_revisions WHERE tenant_id = $1 AND booking_id = $2`,
          [input.tenantId, input.bookingId]
        );
        const { verifiedHeadcount, fingerprint } = await computeLiveBookingEvidence(
          client,
          input.tenantId,
          input.bookingId
        );
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.report_revisions
             (tenant_id, id, booking_id, revision_no, submitted_by, verified_headcount, approved_by, status, notes, evidence_fingerprint)
           VALUES ($1, $2, $3, $4, $5, $6, NULL, 'SUBMITTED', $7, $8)
           RETURNING *`,
          [
            input.tenantId,
            crypto.randomUUID(),
            input.bookingId,
            Number(revRes.rows[0]?.next_rev ?? 1),
            input.actorId,
            verifiedHeadcount,
            input.notes,
            fingerprint,
          ]
        );
        if (booking.status === 'IN_PROGRESS') {
          const upd = await client.query(
            `UPDATE atithi_product_v1.bookings SET status = 'RECONCILING', row_version = row_version + 1
             WHERE tenant_id = $1 AND id = $2 RETURNING *`,
            [input.tenantId, input.bookingId]
          );
          booking = mapBooking(upd.rows[0]);
        }
        return { report: mapReport(ins.rows[0]), booking };
      });
    },

    async reviewReportRevision(input) {
      return runTx(input.tenantId, async (client) => {
        // P1-02: Lock order booking -> report_revision
        const refRes = await client.query<{ booking_id: string }>(
          `SELECT booking_id FROM atithi_product_v1.report_revisions WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.reportId]
        );
        if (!refRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const bRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, refRes.rows[0].booking_id]
        );
        if (!bRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const rRes = await client.query(
          `SELECT * FROM atithi_product_v1.report_revisions WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, input.reportId]
        );
        if (!rRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const current = mapReport(rRes.rows[0]);
        if (current.status === 'APPROVED') {
          throw new ProductApiError(409, 'REPORT_ALREADY_APPROVED', 'Approved reports are immutable.');
        }
        if (current.submittedBy === input.actorId) {
          throw new ProductApiError(403, 'SELF_APPROVAL_FORBIDDEN', 'Submitter cannot approve their own report.');
        }
        let booking = mapBooking(bRes.rows[0]);
        const storedFp = current.evidenceFingerprint;
        if (input.nextStatus === 'APPROVED') {
          const latestRes = await client.query<{ max_rev: number }>(
            `SELECT COALESCE(MAX(revision_no), 0)::int AS max_rev
             FROM atithi_product_v1.report_revisions
             WHERE tenant_id = $1 AND booking_id = $2`,
            [input.tenantId, current.bookingId]
          );
          if (current.revisionNo < Number(latestRes.rows[0]?.max_rev ?? 0)) {
            throw new ProductApiError(
              409,
              'SUPERSEDED_REPORT_REVISION',
              'Only the latest report revision may be approved.'
            );
          }
          // P1-06: Reject approving a stale snapshot if completed shifts or dedicated evidence_fingerprint changed/missing
          const {
            verifiedHeadcount: liveVerified,
            unresolvedCheckIns,
            fingerprint: liveFp,
          } = await computeLiveBookingEvidence(client, input.tenantId, current.bookingId);
          if (
            liveVerified !== current.verifiedHeadcount ||
            !isValidEvidenceFingerprint(storedFp) ||
            storedFp !== liveFp
          ) {
            throw new ProductApiError(
              409,
              'STALE_REPORT_SNAPSHOT',
              'Attendance or roster evidence changed or fingerprint missing after report submission. Submit a fresh report revision before approving.'
            );
          }
          // P1-04: Automatic closure on report approval requires zero unresolved CHECK_INs
          if (booking.status === 'RECONCILING' && unresolvedCheckIns > 0) {
            throw new ProductApiError(
              409,
              'UNRESOLVED_ATTENDANCE',
              'Every checked-in worker must check out before closing the booking.'
            );
          }
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.report_revisions
           SET status = $3,
               approved_by = CASE WHEN $3 = 'APPROVED' THEN $4::uuid ELSE approved_by END,
               notes = COALESCE($5, notes)
           WHERE tenant_id = $1 AND id = $2
           RETURNING *`,
          [input.tenantId, input.reportId, input.nextStatus, input.actorId, input.notes ?? null]
        );
        if (input.nextStatus === 'APPROVED' && booking.status === 'RECONCILING') {
          const bUpd = await client.query(
            `UPDATE atithi_product_v1.bookings SET status = 'CLOSED', row_version = row_version + 1
             WHERE tenant_id = $1 AND id = $2 RETURNING *`,
            [input.tenantId, current.bookingId]
          );
          booking = mapBooking(bUpd.rows[0]);
        }
        return { report: mapReport(upd.rows[0]), booking };
      });
    },

    async listDisputesByBooking(tenantId, bookingId) {
      return runTx(tenantId, async (client) => {
        const r = await client.query(
          `SELECT * FROM atithi_product_v1.disputes WHERE tenant_id = $1 AND booking_id = $2 ORDER BY created_at DESC`,
          [tenantId, bookingId]
        );
        return r.rows.map(mapDispute);
      });
    },

    async openDispute(input) {
      return runTx(input.tenantId, async (client) => {
        const bRes = await client.query(
          `SELECT * FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.bookingId]
        );
        if (!bRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const booking = mapBooking(bRes.rows[0]);
        if (input.actor.role === 'WORKER') {
          const wRes = await client.query(
            `SELECT 1 FROM atithi_product_v1.assignments a
             JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
             WHERE a.tenant_id = $1 AND a.booking_id = $2
               AND a.status NOT IN ('REPLACED', 'DECLINED')
               AND w.user_id = $3
             LIMIT 1`,
            [input.tenantId, input.bookingId, input.actor.sub]
          );
          if ((wRes.rowCount ?? 0) === 0) throw new ProductApiError(403, 'FORBIDDEN');
        } else if (input.actor.role === 'BUYER') {
          if (booking.buyerUserId !== input.actor.sub) throw new ProductApiError(403, 'FORBIDDEN');
        } else if (input.actor.role === 'AGENCY') {
          const agRes = await client.query(
            `SELECT 1 FROM atithi_product_v1.assignments a
             JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
             WHERE a.tenant_id = $1 AND a.booking_id = $2
               AND a.status NOT IN ('REPLACED', 'DECLINED')
               AND w.agency_id = $3
             LIMIT 1`,
            [input.tenantId, input.bookingId, input.actor.sub]
          );
          if ((agRes.rowCount ?? 0) === 0) throw new ProductApiError(403, 'FORBIDDEN');
        } else if (input.actor.role !== 'ADMIN') {
          throw new ProductApiError(403, 'FORBIDDEN');
        }
        const disputeId = crypto.randomUUID();
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.disputes
             (tenant_id, id, booking_id, opened_by, status, evidence_note, row_version)
           VALUES ($1, $2, $3, $4, 'OPEN', $5, 1)
           RETURNING *`,
          [input.tenantId, disputeId, input.bookingId, input.actor.sub, input.evidenceNote]
        );
        await appendAudit(client, input.tenantId, input.actor.sub, 'DISPUTE_OPENED', 'dispute', disputeId, {
          bookingId: input.bookingId,
        });
        return mapDispute(ins.rows[0]);
      });
    },

    async updateDispute(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      return runTx(input.tenantId, async (client) => {
        const curRes = await client.query(
          `SELECT * FROM atithi_product_v1.disputes WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [input.tenantId, input.disputeId]
        );
        if (!curRes.rows[0]) throw new ProductApiError(404, 'NOT_FOUND');
        const current = mapDispute(curRes.rows[0]);
        if (current.rowVersion !== input.expectedVersion) {
          throw new ProductApiError(409, 'STALE_VERSION');
        }
        if (!ALLOWED_DISPUTE_TRANSITIONS[current.status].has(input.nextStatus)) {
          throw new ProductApiError(409, 'INVALID_STATE_TRANSITION');
        }
        if ((input.nextStatus === 'RESOLVED' || input.nextStatus === 'REJECTED') && current.openedBy === input.actorId) {
          throw new ProductApiError(403, 'SELF_RESOLUTION_FORBIDDEN', 'Dispute opener cannot resolve their own dispute.');
        }
        if ((input.nextStatus === 'RESOLVED' || input.nextStatus === 'REJECTED') && !input.resolutionNote) {
          throw new ProductApiError(400, 'RESOLUTION_NOTE_REQUIRED');
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.disputes
           SET status = $3,
               resolved_by = CASE WHEN $3 IN ('RESOLVED', 'REJECTED') THEN $4::uuid ELSE resolved_by END,
               resolution_note = COALESCE(NULLIF($5, ''), resolution_note),
               row_version = row_version + 1
           WHERE tenant_id = $1 AND id = $2 AND row_version = $6
           RETURNING *`,
          [input.tenantId, input.disputeId, input.nextStatus, input.actorId, input.resolutionNote ?? '', current.rowVersion]
        );
        if (!upd.rows[0]) throw new ProductApiError(409, 'STALE_VERSION');
        await appendAudit(
          client,
          input.tenantId,
          input.actorId,
          input.nextStatus === 'RESOLVED'
            ? 'DISPUTE_RESOLVED'
            : input.nextStatus === 'REJECTED'
              ? 'DISPUTE_REJECTED'
              : 'DISPUTE_UPDATED',
          'dispute',
          input.disputeId,
          { from: current.status, to: input.nextStatus }
        );
        return mapDispute(upd.rows[0]);
      });
    },
  };
}
