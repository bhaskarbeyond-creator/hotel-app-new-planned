/**
 * Browser mirror of `server/v4LocaleDraftPreserver.ts` (exact strict contract).
 *
 * Purpose: preserve unsaved Wave C form edits cleanly across `en/te/hi/ta/kn`
 * locale switches in `WaveCDestinationRoute.tsx` without persisting any PII.
 *
 * Strict contract mirrored 1:1 from the server module (same result codes, same
 * blocklists, same TTL ceiling, same optimistic versioning, same canonical
 * digest). Storage is an in-memory module Map only — never `localStorage`,
 * `sessionStorage` or IndexedDB — so nothing survives a page reload and no
 * credentials, CSRF tokens or auth state can ever be retained. A snapshot is
 * cleared on explicit submit success, on logout and on tenant/user change.
 */

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type SupportedLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';
export type DraftPrimitive = string | number | boolean | null;

export interface WaveCDraftScope {
  tenantId: string;
  userId: string;
  role: AtithiRole | string;
  routeId: string;
  formId: string;
}

export interface WaveCSaveDraftInput extends WaveCDraftScope {
  locale: SupportedLocale | string;
  dirty: unknown;
  expectedVersion?: number;
  nowUtc: string;
  ttlMs?: number;
  fields: Record<string, unknown>;
}

export interface WaveCRestoreDraftInput extends WaveCDraftScope {
  targetLocale: SupportedLocale | string;
  nowUtc: string;
}

export interface WaveCPreservedDraftSnapshot {
  scope: {
    tenantId: string;
    userId: string;
    role: AtithiRole;
    routeId: string;
    formId: string;
  };
  savedInLocale: SupportedLocale;
  restoredInLocale: SupportedLocale;
  version: number;
  dirty: boolean;
  savedAtUtc: string;
  expiresAtUtc: string;
  fields: Record<string, DraftPrimitive>;
  digestSha256: string;
}

export interface WaveCSaveDraftResult {
  ok: boolean;
  code:
    | 'SAVED'
    | 'INVALID_INPUT'
    | 'INVALID_ROLE'
    | 'INVALID_LOCALE'
    | 'INVALID_TIMESTAMP'
    | 'INVALID_BOOLEAN_FLAG'
    | 'INVALID_TTL'
    | 'UNSAFE_PROTOTYPE_KEY'
    | 'VERSION_CONFLICT'
    | 'EMPTY_AFTER_PII_STRIP';
  blockedKeysStripped: ReadonlyArray<string>;
  snapshot?: WaveCPreservedDraftSnapshot;
  message: string;
}

export interface WaveCRestoreDraftResult {
  found: boolean;
  code:
    | 'RESTORED'
    | 'NOT_FOUND'
    | 'EXPIRED'
    | 'INVALID_INPUT'
    | 'INVALID_ROLE'
    | 'INVALID_LOCALE'
    | 'INVALID_TIMESTAMP'
    | 'INTEGRITY_MISMATCH';
  snapshot?: WaveCPreservedDraftSnapshot;
  message: string;
}

interface InternalDraftRecord {
  tenantId: string;
  userId: string;
  role: AtithiRole;
  routeId: string;
  formId: string;
  savedInLocale: SupportedLocale;
  version: number;
  dirty: boolean;
  savedAtUtc: string;
  savedAtMs: number;
  expiresAtUtc: string;
  expiresAtMs: number;
  fields: Map<string, DraftPrimitive>;
  digestSha256: string;
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const SUPPORTED_LOCALES = new Set<SupportedLocale>(['en', 'te', 'hi', 'ta', 'kn']);
const FORBIDDEN_PROTO_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

/** Hard TTL ceiling mirrors the server contract exactly: <= 30 minutes. */
export const MAX_ALLOWED_DRAFT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_TTL_MS = MAX_ALLOWED_DRAFT_TTL_MS;
const DEFAULT_MAX_DRAFTS = 250;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

// Strict PII/secret field name blocklist — identical fragments to the server,
// including zero raw Aadhaar/PAN/OTP/password/UPI/bank keys.
const BLOCKED_KEY_FRAGMENTS: ReadonlyArray<string> = [
  'aadhaar', 'aadhar', 'pan', 'otp', 'password', 'passcode', 'secret', 'token',
  'jwt', 'cookie', 'csrf', 'upi', 'vpa', 'bank', 'accountno', 'accountnumber',
  'acct', 'ifsc', 'iban', 'cvv', 'biometric', 'ssn',
];

const BLOCKED_VALUE_PATTERNS: ReadonlyArray<RegExp> = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/, // JWT
  /\b[A-Z]{5}\d{4}[A-Z]\b/, // Indian PAN
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, // 12-digit Aadhaar pattern
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/, // IFSC
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/, // provider API keys
];

/**
 * Dependency-free synchronous SHA-256 (FIPS 180-4) producing lowercase hex,
 * byte-identical to `node:crypto` SHA-256 so client snapshots carry exactly
 * the same integrity digest format as the server contract.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bitLenHi = Math.floor((bytes.length / 0x20000000)) | 0;
  const bitLenLo = (bytes.length << 3) >>> 0;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi);
  dv.setUint32(paddedLen - 4, bitLenLo);
  const w = new Int32Array(64);
  const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e;
      e = (d + t1) | 0;
      d = c; c = b; b = a;
      a = (t1 + t2) | 0;
    }
    const next = [a, b, c, d, e, f, g, hh];
    h = h.map((x, i) => (x + next[i]) | 0);
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export function parseStrictUtcIsoMs(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = UTC_ISO_RE.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, '0')) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const dt = new Date(epochMs);
  if (
    dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day ||
    dt.getUTCHours() !== hour || dt.getUTCMinutes() !== minute || dt.getUTCSeconds() !== second ||
    dt.getUTCMilliseconds() !== ms
  ) return null;
  return epochMs;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function normalizeScopeId(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (trimmed.length === 0 || CONTROL_CHAR_RE.test(trimmed)) return null;
  return trimmed;
}

function makeStorageKey(scope: { tenantId: string; userId: string; role: string; routeId: string; formId: string }): string {
  // Length-prefixed JSON tuple key prevents delimiter collisions across IDs.
  return JSON.stringify([
    [scope.tenantId.length, scope.tenantId],
    [scope.userId.length, scope.userId],
    [scope.role.length, scope.role],
    [scope.routeId.length, scope.routeId],
    [scope.formId.length, scope.formId],
  ]);
}

function isBlockedPiiOrSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalized.length === 0) return true;
  for (const frag of BLOCKED_KEY_FRAGMENTS) {
    if (normalized.includes(frag)) return true;
  }
  return false;
}

function isBlockedPiiOrSecretValue(val: DraftPrimitive): boolean {
  if (typeof val !== 'string') return false;
  for (const regex of BLOCKED_VALUE_PATTERNS) {
    if (regex.test(val)) return true;
  }
  return false;
}

function computeDraftDigest(params: {
  tenantId: string; userId: string; role: AtithiRole; routeId: string; formId: string;
  savedInLocale: SupportedLocale; version: number; dirty: boolean;
  savedAtUtc: string; expiresAtUtc: string; fields: Map<string, DraftPrimitive>;
}): string {
  const sortedEntries = Array.from(params.fields.entries()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const canonical = JSON.stringify({
    schema: 'atithiops.v4.locale_draft_snapshot',
    scope: [
      ['tenantId', params.tenantId.length, params.tenantId],
      ['userId', params.userId.length, params.userId],
      ['role', params.role.length, params.role],
      ['routeId', params.routeId.length, params.routeId],
      ['formId', params.formId.length, params.formId],
    ],
    savedInLocale: params.savedInLocale,
    version: params.version,
    dirty: params.dirty,
    savedAtUtc: params.savedAtUtc,
    expiresAtUtc: params.expiresAtUtc,
    fields: sortedEntries.map(([k, v]) => [k.length, k, typeof v, v === null ? 'null' : String(v)]),
  });
  return sha256Hex(canonical);
}

function safeFieldsObject(fieldMap: Map<string, DraftPrimitive>): Record<string, DraftPrimitive> {
  const safeObj = Object.create(null) as Record<string, DraftPrimitive>;
  for (const [k, v] of fieldMap.entries()) {
    if (!FORBIDDEN_PROTO_KEYS.has(k)) {
      Object.defineProperty(safeObj, k, { value: v, writable: true, enumerable: true, configurable: true });
    }
  }
  return safeObj;
}

function buildPublicSnapshot(rec: InternalDraftRecord, restoredInLocale: SupportedLocale): WaveCPreservedDraftSnapshot {
  return {
    scope: {
      tenantId: rec.tenantId, userId: rec.userId, role: rec.role, routeId: rec.routeId, formId: rec.formId,
    },
    savedInLocale: rec.savedInLocale,
    restoredInLocale,
    version: rec.version,
    dirty: rec.dirty,
    savedAtUtc: rec.savedAtUtc,
    expiresAtUtc: rec.expiresAtUtc,
    fields: safeFieldsObject(rec.fields),
    digestSha256: rec.digestSha256,
  };
}

export class WaveCLocaleDraftPreserver {
  private readonly drafts = new Map<string, InternalDraftRecord>();
  private readonly maxDrafts: number;

  constructor(options?: { maxDrafts?: number }) {
    const cap = options?.maxDrafts ?? DEFAULT_MAX_DRAFTS;
    if (!Number.isInteger(cap) || cap < 1 || cap > 10_000) {
      throw new RangeError('maxDrafts must be an integer between 1 and 10000.');
    }
    this.maxDrafts = cap;
  }

  public size(): number {
    return this.drafts.size;
  }

  public evictExpired(nowMs: number): number {
    let evicted = 0;
    for (const [key, rec] of this.drafts.entries()) {
      if (nowMs >= rec.expiresAtMs) {
        this.drafts.delete(key);
        evicted += 1;
      }
    }
    return evicted;
  }

  public saveDraft(input: WaveCSaveDraftInput): WaveCSaveDraftResult {
    if (!isPlainRecord(input)) {
      return { ok: false, code: 'INVALID_INPUT', blockedKeysStripped: [], message: 'WaveCSaveDraftInput must be a plain object.' };
    }
    const tenantId = normalizeScopeId(input.tenantId);
    const userId = normalizeScopeId(input.userId);
    const routeId = normalizeScopeId(input.routeId);
    const formId = normalizeScopeId(input.formId);
    if (tenantId === null || userId === null || routeId === null || formId === null) {
      return { ok: false, code: 'INVALID_INPUT', blockedKeysStripped: [], message: 'tenantId, userId, routeId, and formId must be non-empty safe strings.' };
    }
    const rawRole = typeof input.role === 'string' ? input.role.trim() : '';
    if (!ALLOWED_ROLES.has(rawRole)) {
      return { ok: false, code: 'INVALID_ROLE', blockedKeysStripped: [], message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.' };
    }
    const role = rawRole as AtithiRole;
    const rawLocale = typeof input.locale === 'string' ? input.locale.trim().toLowerCase() : '';
    if (!SUPPORTED_LOCALES.has(rawLocale as SupportedLocale)) {
      return { ok: false, code: 'INVALID_LOCALE', blockedKeysStripped: [], message: 'Locale must be one of en, te, hi, ta, kn.' };
    }
    const locale = rawLocale as SupportedLocale;
    if (typeof input.dirty !== 'boolean') {
      return { ok: false, code: 'INVALID_BOOLEAN_FLAG', blockedKeysStripped: [], message: 'dirty flag must strictly be a boolean.' };
    }
    const nowMs = parseStrictUtcIsoMs(input.nowUtc);
    if (nowMs === null) {
      return { ok: false, code: 'INVALID_TIMESTAMP', blockedKeysStripped: [], message: 'nowUtc must be a valid strict UTC ISO-8601 timestamp.' };
    }
    const ttlMs = input.ttlMs ?? DEFAULT_TTL_MS;
    if (typeof ttlMs !== 'number' || !Number.isInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_ALLOWED_DRAFT_TTL_MS) {
      return { ok: false, code: 'INVALID_TTL', blockedKeysStripped: [], message: `ttlMs must be an integer within (0, ${MAX_ALLOWED_DRAFT_TTL_MS}] (<= 30m).` };
    }
    if (!isPlainRecord(input.fields)) {
      return { ok: false, code: 'INVALID_INPUT', blockedKeysStripped: [], message: 'fields must be a plain key-value object.' };
    }
    for (const rawKey of Object.getOwnPropertyNames(input.fields)) {
      if (FORBIDDEN_PROTO_KEYS.has(rawKey)) {
        return { ok: false, code: 'UNSAFE_PROTOTYPE_KEY', blockedKeysStripped: [], message: `Forbidden prototype key "${rawKey}" rejected.` };
      }
    }
    this.evictExpired(nowMs);
    const key = makeStorageKey({ tenantId, userId, role, routeId, formId });
    const existing = this.drafts.get(key);
    if (input.expectedVersion !== undefined) {
      const currentVersion = existing?.version ?? 0;
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion !== currentVersion) {
        return { ok: false, code: 'VERSION_CONFLICT', blockedKeysStripped: [], message: `Expected version ${String(input.expectedVersion)} does not match current version ${currentVersion}.` };
      }
    }
    const safeMap = new Map<string, DraftPrimitive>();
    if (existing !== undefined) {
      for (const [k, v] of existing.fields.entries()) safeMap.set(k, v);
    }
    const blockedKeysStripped: string[] = [];
    for (const fieldKey of Object.keys(input.fields)) {
      if (!Object.hasOwn(input.fields, fieldKey)) continue;
      if (FORBIDDEN_PROTO_KEYS.has(fieldKey)) {
        return { ok: false, code: 'UNSAFE_PROTOTYPE_KEY', blockedKeysStripped, message: `Forbidden prototype key "${fieldKey}" rejected.` };
      }
      const rawVal = (input.fields as Record<string, unknown>)[fieldKey];
      const isValidPrimitive =
        rawVal === null || typeof rawVal === 'string' || typeof rawVal === 'boolean' ||
        (typeof rawVal === 'number' && Number.isFinite(rawVal));
      if (!isValidPrimitive) {
        return { ok: false, code: 'INVALID_INPUT', blockedKeysStripped, message: `Field "${fieldKey}" contains unsupported or non-finite value.` };
      }
      if (isBlockedPiiOrSecretKey(fieldKey) || isBlockedPiiOrSecretValue(rawVal)) {
        blockedKeysStripped.push(fieldKey);
        safeMap.delete(fieldKey);
        continue;
      }
      safeMap.set(fieldKey, rawVal);
    }
    if (safeMap.size === 0) {
      return { ok: false, code: 'EMPTY_AFTER_PII_STRIP', blockedKeysStripped, message: 'No safe non-PII form fields remain to preserve.' };
    }
    if (existing === undefined && this.drafts.size >= this.maxDrafts) {
      const oldestKey = this.drafts.keys().next().value;
      if (oldestKey !== undefined) this.drafts.delete(oldestKey);
    } else if (existing !== undefined) {
      this.drafts.delete(key);
    }
    const nextVersion = (existing?.version ?? 0) + 1;
    const savedAtUtc = input.nowUtc.trim();
    const expiresAtMs = nowMs + ttlMs;
    const expiresAtUtc = new Date(expiresAtMs).toISOString();
    const digestSha256 = computeDraftDigest({
      tenantId, userId, role, routeId, formId, savedInLocale: locale,
      version: nextVersion, dirty: input.dirty, savedAtUtc, expiresAtUtc, fields: safeMap,
    });
    const record: InternalDraftRecord = {
      tenantId, userId, role, routeId, formId, savedInLocale: locale,
      version: nextVersion, dirty: input.dirty, savedAtUtc, savedAtMs: nowMs,
      expiresAtUtc, expiresAtMs, fields: safeMap, digestSha256,
    };
    this.drafts.set(key, record);
    return { ok: true, code: 'SAVED', blockedKeysStripped, snapshot: buildPublicSnapshot(record, locale), message: 'Draft snapshot saved safely.' };
  }

  public restoreDraft(input: WaveCRestoreDraftInput): WaveCRestoreDraftResult {
    if (!isPlainRecord(input)) {
      return { found: false, code: 'INVALID_INPUT', message: 'WaveCRestoreDraftInput must be a plain object.' };
    }
    const tenantId = normalizeScopeId(input.tenantId);
    const userId = normalizeScopeId(input.userId);
    const routeId = normalizeScopeId(input.routeId);
    const formId = normalizeScopeId(input.formId);
    if (tenantId === null || userId === null || routeId === null || formId === null) {
      return { found: false, code: 'INVALID_INPUT', message: 'Scope identifiers must be non-empty safe strings.' };
    }
    const rawRole = typeof input.role === 'string' ? input.role.trim() : '';
    if (!ALLOWED_ROLES.has(rawRole)) {
      return { found: false, code: 'INVALID_ROLE', message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.' };
    }
    const role = rawRole as AtithiRole;
    const rawLocale = typeof input.targetLocale === 'string' ? input.targetLocale.trim().toLowerCase() : '';
    if (!SUPPORTED_LOCALES.has(rawLocale as SupportedLocale)) {
      return { found: false, code: 'INVALID_LOCALE', message: 'targetLocale must be one of en, te, hi, ta, kn.' };
    }
    const targetLocale = rawLocale as SupportedLocale;
    const nowMs = parseStrictUtcIsoMs(input.nowUtc);
    if (nowMs === null) {
      return { found: false, code: 'INVALID_TIMESTAMP', message: 'nowUtc must be a valid strict UTC ISO-8601 timestamp.' };
    }
    const key = makeStorageKey({ tenantId, userId, role, routeId, formId });
    const rec = this.drafts.get(key);
    if (rec === undefined) {
      return { found: false, code: 'NOT_FOUND', message: 'No preserved draft found for this tenant/user/route/form scope.' };
    }
    if (nowMs >= rec.expiresAtMs) {
      this.drafts.delete(key);
      return { found: false, code: 'EXPIRED', message: 'Preserved draft expired beyond TTL and was evicted.' };
    }
    const expectedDigest = computeDraftDigest({
      tenantId: rec.tenantId, userId: rec.userId, role: rec.role, routeId: rec.routeId, formId: rec.formId,
      savedInLocale: rec.savedInLocale, version: rec.version, dirty: rec.dirty,
      savedAtUtc: rec.savedAtUtc, expiresAtUtc: rec.expiresAtUtc, fields: rec.fields,
    });
    if (expectedDigest !== rec.digestSha256) {
      this.drafts.delete(key);
      return { found: false, code: 'INTEGRITY_MISMATCH', message: 'Draft integrity verification failed; snapshot cleared.' };
    }
    this.drafts.delete(key);
    this.drafts.set(key, rec);
    return { found: true, code: 'RESTORED', snapshot: buildPublicSnapshot(rec, targetLocale), message: `Draft restored cleanly for locale ${targetLocale}.` };
  }

  public clearDraft(scope: WaveCDraftScope): boolean {
    if (!isPlainRecord(scope)) return false;
    const tenantId = normalizeScopeId(scope.tenantId);
    const userId = normalizeScopeId(scope.userId);
    const routeId = normalizeScopeId(scope.routeId);
    const formId = normalizeScopeId(scope.formId);
    const rawRole = typeof scope.role === 'string' ? scope.role.trim() : '';
    if (tenantId === null || userId === null || routeId === null || formId === null || !ALLOWED_ROLES.has(rawRole)) return false;
    const key = makeStorageKey({ tenantId, userId, role: rawRole as AtithiRole, routeId, formId });
    return this.drafts.delete(key);
  }

  public clearPrincipalDrafts(params: { tenantId: string; userId?: string }): number {
    if (!isPlainRecord(params)) return 0;
    const tenantId = normalizeScopeId(params.tenantId);
    if (tenantId === null) return 0;
    const userId = params.userId !== undefined ? normalizeScopeId(params.userId) : undefined;
    if (params.userId !== undefined && userId === null) return 0;
    let cleared = 0;
    for (const [key, rec] of this.drafts.entries()) {
      if (rec.tenantId === tenantId && (userId === undefined || rec.userId === userId)) {
        this.drafts.delete(key);
        cleared += 1;
      }
    }
    return cleared;
  }
}

/** Application-wide singleton: one in-memory store per browser tab/worker. */
export const waveCLocaleDrafts = new WaveCLocaleDraftPreserver();

/**
 * Purge every preserved draft for a principal. Called on logout and when the
 * signed-in user/tenant changes (P1 hygiene: snapshots must never outlive the
 * session that created them).
 */
export function clearWaveCDraftsForPrincipal(params: { tenantId: string; userId?: string }): number {
  return waveCLocaleDrafts.clearPrincipalDrafts(params);
}
