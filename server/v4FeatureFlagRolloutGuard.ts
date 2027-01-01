/**
 * AtithiOps V4 — Zero-Dependency Deterministic Canary Feature-Flag Rollout Guard
 *
 * Evaluates staged Wave C / UI-polishing feature flags fail-closed with:
 *   - Global & flag-level emergency kill-switches (override every allowlist/percentage)
 *   - Strict 4-role allowlist ONLY (`ADMIN | BUYER | AGENCY | WORKER` — hard fails `SYSTEM`/`OPERATOR`)
 *   - Explicit 5-surface allowlist (`PUBLIC | BUYER | AGENCY | WORKER | ADMIN`)
 *   - Tenant deny-list, tenant allowlist, and canary tenant inclusion
 *   - Pure FIPS-180-4 SHA-256 stable percentage bucketing (`0..100`, strictly monotonic)
 *   - Explicit UTC expiration timestamps (`expiresAtIso`) & immutable frozen decision records
 *
 * Zero external runtime dependencies (zero `import` / `require`).
 */

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const ALLOWED_APP_SURFACES = ['PUBLIC', 'BUYER', 'AGENCY', 'WORKER', 'ADMIN'] as const;
export type AppSurface = (typeof ALLOWED_APP_SURFACES)[number];

export const STAGED_ROLLOUT_STAGES = [0, 5, 25, 100] as const;

export type FlagDecisionReason =
  | 'INVALID_FLAG_DEFINITION'
  | 'INVALID_EVALUATION_CONTEXT'
  | 'FORBIDDEN_ROLE'
  | 'GLOBAL_KILL_SWITCH_ACTIVE'
  | 'FLAG_KILL_SWITCH_ACTIVE'
  | 'FLAG_DISABLED'
  | 'FLAG_NOT_YET_ACTIVE'
  | 'FLAG_EXPIRED'
  | 'TENANT_DENIED'
  | 'ROLE_DENIED'
  | 'SURFACE_DENIED'
  | 'CANARY_TENANT_INCLUDED'
  | 'PERCENTAGE_ZERO'
  | 'ROLLOUT_BUCKET_INCLUDED'
  | 'ROLLOUT_BUCKET_EXCLUDED';

export interface FeatureFlagRolloutConfig {
  readonly key: string;
  readonly enabled: boolean;
  readonly killSwitch?: boolean;
  readonly rolloutPercent: number;
  readonly bucketSalt?: string;
  readonly startsAtIso?: string | null;
  readonly expiresAtIso: string;
  readonly allowedRoles?: readonly string[];
  readonly allowedSurfaces?: readonly string[];
  readonly allowedTenants?: readonly string[];
  readonly canaryTenants?: readonly string[];
  readonly deniedTenants?: readonly string[];
}

export interface GlobalFeatureFlagControl {
  readonly globalKillSwitch: boolean;
  readonly emergencyKilledFlags?: readonly string[];
}

export interface FlagEvaluationContext {
  readonly nowIso: string;
  readonly subjectId: string;
  readonly surface: string;
  readonly role?: string | null;
  readonly tenantId?: string | null;
}

export interface ImmutableFlagDecision {
  readonly flagKey: string;
  readonly enabled: boolean;
  readonly reason: FlagDecisionReason;
  readonly bucket: number | null;
  readonly rolloutPercent: number | null;
  readonly digestPrefix: string | null;
  readonly evaluatedAtIso: string;
  readonly matchedSurface: AppSurface | null;
  readonly matchedRole: AllowedFourRole | null;
  readonly matchedTenant: string | null;
  readonly detail: string;
}

export interface RolloutBucketResult {
  readonly bucket: number;
  readonly digestHex: string;
}

const FLAG_KEY_RE = /^[a-z][a-z0-9_]{2,63}$/;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const SUBJECT_OR_TENANT_RE = /^[A-Za-z0-9._:-]{2,128}$/;

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const FORBIDDEN_ROLE_SET = new Set<string>(['SYSTEM', 'OPERATOR', 'SUPER_ADMIN', 'ROOT']);
const ALLOWED_SURFACE_SET = new Set<string>(ALLOWED_APP_SURFACES);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_H_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function encodeUtf8Bytes(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure TypeScript FIPS-180-4 SHA-256 implementation with zero runtime dependencies.
 */
export function sha256Hex(input: string): string {
  const msg = encodeUtf8Bytes(input);
  const bitLen = BigInt(msg.length) * 8n;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
  view.setUint32(paddedLen - 4, Number(bitLen & 0xffffffffn), false);

  const H = new Uint32Array(SHA256_H_INIT);
  const W = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let t = 0; t < 16; t += 1) {
      W[t] = view.getUint32(offset + t * 4, false);
    }
    for (let t = 16; t < 64; t += 1) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }

    let a = H[0];
    let b = H[1];
    let c = H[2];
    let d = H[3];
    let e = H[4];
    let f = H[5];
    let g = H[6];
    let h = H[7];

    for (let t = 0; t < 64; t += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[t] + W[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  let hex = '';
  for (let i = 0; i < 8; i += 1) {
    hex += H[i].toString(16).padStart(8, '0');
  }
  return hex;
}

function parseStrictIsoTimestampMs(raw: string): number | null {
  const m = ISO_TS_RE.exec(raw);
  if (!m) return null;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const hour = Number.parseInt(m[4], 10);
  const min = Number.parseInt(m[5], 10);
  const sec = Number.parseInt(m[6], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || min > 59 || sec > 59) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  if (m[8] !== 'Z') {
    const tzH = Number.parseInt(m[10], 10);
    const tzM = Number.parseInt(m[11], 10);
    if (tzH > 23 || tzM > 59) return null;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Derives a deterministic SHA-256 rollout bucket in `0..99` so incrementing
 * `rolloutPercent` (`0 -> 5 -> 25 -> 100`) strictly preserves prior cohorts.
 */
export function computeRolloutBucket(
  flagKey: string,
  subjectKey: string,
  salt = 'atithiops-v4'
): RolloutBucketResult {
  const digestHex = sha256Hex(`${flagKey}:${salt}:${subjectKey}`);
  const sample = BigInt(`0x${digestHex.slice(0, 12)}`);
  const bucket = Number(sample % 100n);
  return { bucket, digestHex };
}

function freezeDecision(decision: ImmutableFlagDecision): ImmutableFlagDecision {
  return Object.freeze(decision);
}

/**
 * Validates a feature-flag definition fail-closed before evaluation.
 */
export function validateFeatureFlagConfig(
  flag: FeatureFlagRolloutConfig
): { ok: true; expiresAtMs: number; startsAtMs: number | null } | { ok: false; detail: string; forbiddenRole?: boolean } {
  if (!flag || typeof flag !== 'object') {
    return { ok: false, detail: 'Flag config must be an object' };
  }
  if (typeof flag.key !== 'string' || !FLAG_KEY_RE.test(flag.key)) {
    return { ok: false, detail: `Invalid flag key "${String(flag.key)}"` };
  }
  if (typeof flag.enabled !== 'boolean') {
    return { ok: false, detail: 'flag.enabled must be a boolean' };
  }
  if (
    typeof flag.rolloutPercent !== 'number' ||
    !Number.isInteger(flag.rolloutPercent) ||
    flag.rolloutPercent < 0 ||
    flag.rolloutPercent > 100
  ) {
    return { ok: false, detail: 'rolloutPercent must be an integer between 0 and 100' };
  }

  const expiresAtMs = typeof flag.expiresAtIso === 'string' ? parseStrictIsoTimestampMs(flag.expiresAtIso) : null;
  if (expiresAtMs === null) {
    return { ok: false, detail: 'expiresAtIso must be a valid ISO-8601 timestamp with timezone' };
  }

  let startsAtMs: number | null = null;
  if (flag.startsAtIso !== undefined && flag.startsAtIso !== null) {
    startsAtMs = typeof flag.startsAtIso === 'string' ? parseStrictIsoTimestampMs(flag.startsAtIso) : null;
    if (startsAtMs === null) {
      return { ok: false, detail: 'startsAtIso must be a valid ISO-8601 timestamp with timezone' };
    }
    if (startsAtMs >= expiresAtMs) {
      return { ok: false, detail: 'startsAtIso must precede expiresAtIso' };
    }
  }

  if (flag.allowedRoles !== undefined) {
    for (const rawRole of flag.allowedRoles) {
      const upper = typeof rawRole === 'string' ? rawRole.trim().toUpperCase() : '';
      if (FORBIDDEN_ROLE_SET.has(upper)) {
        return { ok: false, detail: `Forbidden role "${upper}" in allowedRoles`, forbiddenRole: true };
      }
      if (!ALLOWED_ROLE_SET.has(upper)) {
        return { ok: false, detail: `Unsupported role "${String(rawRole)}" in allowedRoles` };
      }
    }
  }

  if (flag.allowedSurfaces !== undefined) {
    for (const rawSurf of flag.allowedSurfaces) {
      const upper = typeof rawSurf === 'string' ? rawSurf.trim().toUpperCase() : '';
      if (!ALLOWED_SURFACE_SET.has(upper)) {
        return { ok: false, detail: `Unsupported surface "${String(rawSurf)}" in allowedSurfaces` };
      }
    }
  }

  for (const list of [flag.allowedTenants, flag.canaryTenants, flag.deniedTenants]) {
    if (list === undefined) continue;
    for (const item of list) {
      if (typeof item !== 'string' || !SUBJECT_OR_TENANT_RE.test(item)) {
        return { ok: false, detail: `Invalid tenant identifier "${String(item)}" in flag rule` };
      }
    }
  }

  return { ok: true, expiresAtMs, startsAtMs };
}

/**
 * Evaluates a feature flag deterministically and returns an immutable decision record.
 */
export function evaluateFeatureFlag(
  flag: FeatureFlagRolloutConfig,
  context: FlagEvaluationContext,
  globalControl: GlobalFeatureFlagControl = { globalKillSwitch: false }
): ImmutableFlagDecision {
  const evaluatedAtIso = typeof context?.nowIso === 'string' ? context.nowIso : '';
  const safeFlagKey = typeof flag?.key === 'string' ? flag.key : 'invalid_flag';

  const flagCheck = validateFeatureFlagConfig(flag);
  if (!flagCheck.ok) {
    return freezeDecision({
      flagKey: safeFlagKey,
      enabled: false,
      reason: flagCheck.forbiddenRole ? 'FORBIDDEN_ROLE' : 'INVALID_FLAG_DEFINITION',
      bucket: null,
      rolloutPercent: null,
      digestPrefix: null,
      evaluatedAtIso,
      matchedSurface: null,
      matchedRole: null,
      matchedTenant: null,
      detail: flagCheck.detail,
    });
  }

  // Validate evaluation context
  if (!context || typeof context !== 'object') {
    return freezeDecision({
      flagKey: flag.key,
      enabled: false,
      reason: 'INVALID_EVALUATION_CONTEXT',
      bucket: null,
      rolloutPercent: flag.rolloutPercent,
      digestPrefix: null,
      evaluatedAtIso,
      matchedSurface: null,
      matchedRole: null,
      matchedTenant: null,
      detail: 'Evaluation context must be an object',
    });
  }

  const nowMs = parseStrictIsoTimestampMs(context.nowIso);
  if (nowMs === null) {
    return freezeDecision({
      flagKey: flag.key,
      enabled: false,
      reason: 'INVALID_EVALUATION_CONTEXT',
      bucket: null,
      rolloutPercent: flag.rolloutPercent,
      digestPrefix: null,
      evaluatedAtIso,
      matchedSurface: null,
      matchedRole: null,
      matchedTenant: null,
      detail: 'context.nowIso must be a valid ISO-8601 timestamp',
    });
  }

  if (typeof context.subjectId !== 'string' || !SUBJECT_OR_TENANT_RE.test(context.subjectId)) {
    return freezeDecision({
      flagKey: flag.key,
      enabled: false,
      reason: 'INVALID_EVALUATION_CONTEXT',
      bucket: null,
      rolloutPercent: flag.rolloutPercent,
      digestPrefix: null,
      evaluatedAtIso,
      matchedSurface: null,
      matchedRole: null,
      matchedTenant: null,
      detail: 'context.subjectId is missing or invalid',
    });
  }

  const surfaceUpper = typeof context.surface === 'string' ? context.surface.trim().toUpperCase() : '';
  if (!ALLOWED_SURFACE_SET.has(surfaceUpper)) {
    return freezeDecision({
      flagKey: flag.key,
      enabled: false,
      reason: 'INVALID_EVALUATION_CONTEXT',
      bucket: null,
      rolloutPercent: flag.rolloutPercent,
      digestPrefix: null,
      evaluatedAtIso,
      matchedSurface: null,
      matchedRole: null,
      matchedTenant: null,
      detail: `Unsupported surface "${String(context.surface)}"`,
    });
  }
  const surface = surfaceUpper as AppSurface;

  let role: AllowedFourRole | null = null;
  if (context.role !== undefined && context.role !== null && context.role !== '') {
    if (typeof context.role !== 'string') {
      return freezeDecision({
        flagKey: flag.key,
        enabled: false,
        reason: 'INVALID_EVALUATION_CONTEXT',
        bucket: null,
        rolloutPercent: flag.rolloutPercent,
        digestPrefix: null,
        evaluatedAtIso,
        matchedSurface: surface,
        matchedRole: null,
        matchedTenant: null,
        detail: 'context.role must be a string',
      });
    }
    const roleUpper = context.role.trim().toUpperCase();
    if (FORBIDDEN_ROLE_SET.has(roleUpper)) {
      return freezeDecision({
        flagKey: flag.key,
        enabled: false,
        reason: 'FORBIDDEN_ROLE',
        bucket: null,
        rolloutPercent: flag.rolloutPercent,
        digestPrefix: null,
        evaluatedAtIso,
        matchedSurface: surface,
        matchedRole: null,
        matchedTenant: null,
        detail: `Role "${roleUpper}" is permanently forbidden`,
      });
    }
    if (!ALLOWED_ROLE_SET.has(roleUpper)) {
      return freezeDecision({
        flagKey: flag.key,
        enabled: false,
        reason: 'INVALID_EVALUATION_CONTEXT',
        bucket: null,
        rolloutPercent: flag.rolloutPercent,
        digestPrefix: null,
        evaluatedAtIso,
        matchedSurface: surface,
        matchedRole: null,
        matchedTenant: null,
        detail: `Unsupported role "${roleUpper}"`,
      });
    }
    role = roleUpper as AllowedFourRole;
  }

  let tenantId: string | null = null;
  if (context.tenantId !== undefined && context.tenantId !== null && context.tenantId !== '') {
    if (typeof context.tenantId !== 'string' || !SUBJECT_OR_TENANT_RE.test(context.tenantId)) {
      return freezeDecision({
        flagKey: flag.key,
        enabled: false,
        reason: 'INVALID_EVALUATION_CONTEXT',
        bucket: null,
        rolloutPercent: flag.rolloutPercent,
        digestPrefix: null,
        evaluatedAtIso,
        matchedSurface: surface,
        matchedRole: role,
        matchedTenant: null,
        detail: 'Invalid context.tenantId format',
      });
    }
    tenantId = context.tenantId;
  }

  const baseDecision = {
    flagKey: flag.key,
    rolloutPercent: flag.rolloutPercent,
    evaluatedAtIso,
    matchedSurface: surface,
    matchedRole: role,
    matchedTenant: tenantId,
  } as const;

  // 1. Global emergency kill-switch overrides ALL allowlists & percentages
  if (
    globalControl.globalKillSwitch === true ||
    globalControl.emergencyKilledFlags?.includes(flag.key)
  ) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'GLOBAL_KILL_SWITCH_ACTIVE',
      bucket: null,
      digestPrefix: null,
      detail: 'Disabled by global emergency kill-switch',
    });
  }

  // 2. Flag-level kill-switch
  if (flag.killSwitch === true) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'FLAG_KILL_SWITCH_ACTIVE',
      bucket: null,
      digestPrefix: null,
      detail: 'Disabled by flag-level kill-switch',
    });
  }

  // 3. Master toggle
  if (!flag.enabled) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'FLAG_DISABLED',
      bucket: null,
      digestPrefix: null,
      detail: 'Flag is disabled',
    });
  }

  // 4. Temporal start / expiration gates
  if (flagCheck.startsAtMs !== null && nowMs < flagCheck.startsAtMs) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'FLAG_NOT_YET_ACTIVE',
      bucket: null,
      digestPrefix: null,
      detail: `Flag becomes active at ${flag.startsAtIso}`,
    });
  }
  if (nowMs >= flagCheck.expiresAtMs) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'FLAG_EXPIRED',
      bucket: null,
      digestPrefix: null,
      detail: `Flag expired at ${flag.expiresAtIso}`,
    });
  }

  // 5. Explicit tenant deny-list
  if (tenantId && flag.deniedTenants?.includes(tenantId)) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'TENANT_DENIED',
      bucket: null,
      digestPrefix: null,
      detail: `Tenant "${tenantId}" is explicitly excluded`,
    });
  }

  // 6. Role & surface allowlists
  if (flag.allowedRoles && flag.allowedRoles.length > 0) {
    const allowedUpper = flag.allowedRoles.map((r) => r.trim().toUpperCase());
    if (!role || !allowedUpper.includes(role)) {
      return freezeDecision({
        ...baseDecision,
        enabled: false,
        reason: 'ROLE_DENIED',
        bucket: null,
        digestPrefix: null,
        detail: `Role "${role ?? 'NONE'}" not in allowedRoles`,
      });
    }
  }

  if (flag.allowedSurfaces && flag.allowedSurfaces.length > 0) {
    const allowedSurfUpper = flag.allowedSurfaces.map((s) => s.trim().toUpperCase());
    if (!allowedSurfUpper.includes(surface)) {
      return freezeDecision({
        ...baseDecision,
        enabled: false,
        reason: 'SURFACE_DENIED',
        bucket: null,
        digestPrefix: null,
        detail: `Surface "${surface}" not in allowedSurfaces`,
      });
    }
  }

  // 7. Tenant allowlist gate
  if (flag.allowedTenants && flag.allowedTenants.length > 0) {
    if (!tenantId || !flag.allowedTenants.includes(tenantId)) {
      return freezeDecision({
        ...baseDecision,
        enabled: false,
        reason: 'TENANT_DENIED',
        bucket: null,
        digestPrefix: null,
        detail: `Tenant "${tenantId ?? 'NONE'}" not in allowedTenants`,
      });
    }
  }

  // 8. Explicit canary tenant cohort inclusion (post-eligibility & post-expiry)
  if (tenantId && flag.canaryTenants?.includes(tenantId)) {
    return freezeDecision({
      ...baseDecision,
      enabled: true,
      reason: 'CANARY_TENANT_INCLUDED',
      bucket: null,
      digestPrefix: null,
      detail: `Enabled for canary tenant "${tenantId}"`,
    });
  }

  // 9. Deterministic SHA-256 percentage bucketing
  if (flag.rolloutPercent === 0) {
    return freezeDecision({
      ...baseDecision,
      enabled: false,
      reason: 'PERCENTAGE_ZERO',
      bucket: null,
      digestPrefix: null,
      detail: 'Staged rollout is at 0%',
    });
  }

  const bucketKey = tenantId ? `${tenantId}:${context.subjectId}` : context.subjectId;
  const { bucket, digestHex } = computeRolloutBucket(flag.key, bucketKey, flag.bucketSalt ?? 'atithiops-v4');
  const included = flag.rolloutPercent === 100 || bucket < flag.rolloutPercent;

  return freezeDecision({
    ...baseDecision,
    enabled: included,
    reason: included ? 'ROLLOUT_BUCKET_INCLUDED' : 'ROLLOUT_BUCKET_EXCLUDED',
    bucket,
    digestPrefix: digestHex.slice(0, 12),
    detail: included
      ? `SHA-256 bucket ${bucket} included in ${flag.rolloutPercent}% rollout`
      : `SHA-256 bucket ${bucket} excluded from ${flag.rolloutPercent}% rollout`,
  });
}

/**
 * Evaluates a map/array of staged rollout flags cleanly in one call.
 */
export function evaluateFeatureFlagBatch(
  flags: readonly FeatureFlagRolloutConfig[],
  context: FlagEvaluationContext,
  globalControl: GlobalFeatureFlagControl = { globalKillSwitch: false }
): Readonly<Record<string, ImmutableFlagDecision>> {
  const out: Record<string, ImmutableFlagDecision> = {};
  for (const flag of flags) {
    const decision = evaluateFeatureFlag(flag, context, globalControl);
    out[decision.flagKey] = decision;
  }
  return Object.freeze(out);
}
