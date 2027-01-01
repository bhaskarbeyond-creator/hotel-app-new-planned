import { createHash } from 'node:crypto';

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type SupportedLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';
export type DraftPrimitive = string | number | boolean | null;

export interface DraftScope {
  tenantId: string;
  userId: string;
  role: AtithiRole | string;
  routeId: string;
  formId: string;
}

export interface SaveDraftInput extends DraftScope {
  locale: SupportedLocale | string;
  dirty: unknown;
  expectedVersion?: number;
  nowUtc: string;
  ttlMs?: number;
  fields: Record<string, unknown>;
}

export interface RestoreDraftInput extends DraftScope {
  targetLocale: SupportedLocale | string;
  nowUtc: string;
}

export interface PreservedDraftSnapshot {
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

export interface SaveDraftResult {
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
  snapshot?: PreservedDraftSnapshot;
  message: string;
}

export interface RestoreDraftResult {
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
  snapshot?: PreservedDraftSnapshot;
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
const FORBIDDEN_PROTO_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
]);

const MAX_ALLOWED_TTL_MS = 30 * 60 * 1000;
const MAX_FIELDS_PER_DRAFT = 200;
const MAX_STRING_VALUE_CHARS = 4096;
const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_DRAFTS = 250;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const UTC_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

// Strict PII/secret field name blocklist (never persisted in client/draft cache)
const BLOCKED_KEY_FRAGMENTS: ReadonlyArray<string> = [
  'aadhaar',
  'aadhar',
  'pan',
  'otp',
  'password',
  'passcode',
  'secret',
  'token',
  'jwt',
  'cookie',
  'csrf',
  'upi',
  'vpa',
  'bank',
  'accountno',
  'accountnumber',
  'acct',
  'ifsc',
  'iban',
  'cvv',
  'biometric',
  'ssn',
];

const BLOCKED_VALUE_PATTERNS: ReadonlyArray<RegExp> = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/, // JWT
  /\b[A-Z]{5}\d{4}[A-Z]\b/i, // Indian PAN (case-insensitive: lowercase input is still PII)
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, // 12-digit Aadhaar pattern
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/i, // IFSC (case-insensitive)
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/,
];

export function parseStrictUtcIsoMs(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = UTC_ISO_RE.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, '0')) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const dt = new Date(epochMs);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day ||
    dt.getUTCHours() !== hour ||
    dt.getUTCMinutes() !== minute ||
    dt.getUTCSeconds() !== second ||
    dt.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return epochMs;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) {
    return false;
  }
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function normalizeScopeId(val: unknown): string | null {
  if (typeof val !== 'string') {
    return null;
  }
  const trimmed = val.trim();
  if (trimmed.length === 0 || CONTROL_CHAR_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function makeStorageKey(scope: {
  tenantId: string;
  userId: string;
  role: AtithiRole;
  routeId: string;
  formId: string;
}): string {
  // Length-prefixed JSON tuple key prevents delimiter collisions across IDs
  return JSON.stringify([
    [scope.tenantId.length, scope.tenantId],
    [scope.userId.length, scope.userId],
    [scope.role.length, scope.role],
    [scope.routeId.length, scope.routeId],
    [scope.formId.length, scope.formId],
  ]);
}

// Fragments of 5 characters or fewer ("pan", "otp", "bank", ...) are too short for substring
// matching: "companyName" contains "pan" and "panelHeight" starts with it. They match on whole
// camelCase/snake_case tokens, or as a bounded prefix/suffix of the compacted key.
const SHORT_KEY_FRAGMENTS: ReadonlyArray<string> = BLOCKED_KEY_FRAGMENTS.filter((f) => f.length <= 5);
const SHORT_KEY_SUFFIXES: ReadonlyArray<string> = ['number', 'no', 'num', 'card', 'id', 'code', 'details', 'name', 'value', 'val'];

function isBlockedPiiOrSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalized.length === 0) {
    return true;
  }
  for (const frag of BLOCKED_KEY_FRAGMENTS) {
    if (frag.length > 5 && normalized.includes(frag)) {
      return true;
    }
  }
  const tokens = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
  for (const frag of SHORT_KEY_FRAGMENTS) {
    if (tokens.includes(frag)) {
      return true;
    }
    if (normalized.startsWith(frag)) {
      const rest = normalized.slice(frag.length);
      if (rest.length === 0 || SHORT_KEY_SUFFIXES.includes(rest)) {
        return true;
      }
    }
  }
  return false;
}

function isBlockedPiiOrSecretValue(val: DraftPrimitive): boolean {
  if (typeof val === 'number') {
    // A 12-digit Aadhaar (or PAN/IFSC-like) value can be sent as a JS number: check its text form too.
    val = String(val);
  }
  if (typeof val !== 'string') {
    return false;
  }
  for (const regex of BLOCKED_VALUE_PATTERNS) {
    if (regex.test(val)) {
      return true;
    }
  }
  return false;
}

function computeDraftDigest(params: {
  tenantId: string;
  userId: string;
  role: AtithiRole;
  routeId: string;
  formId: string;
  savedInLocale: SupportedLocale;
  version: number;
  dirty: boolean;
  savedAtUtc: string;
  expiresAtUtc: string;
  fields: Map<string, DraftPrimitive>;
}): string {
  const sortedEntries = Array.from(params.fields.entries()).sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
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
    fields: sortedEntries.map(([k, v]) => [
      k.length,
      k,
      typeof v,
      v === null ? 'null' : String(v),
    ]),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function safeFieldsObject(
  fieldMap: Map<string, DraftPrimitive>,
): Record<string, DraftPrimitive> {
  const safeObj = Object.create(null) as Record<string, DraftPrimitive>;
  for (const [k, v] of fieldMap.entries()) {
    if (!FORBIDDEN_PROTO_KEYS.has(k)) {
      Object.defineProperty(safeObj, k, {
        value: v,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return safeObj;
}

function buildPublicSnapshot(
  rec: InternalDraftRecord,
  restoredInLocale: SupportedLocale,
): PreservedDraftSnapshot {
  return {
    scope: {
      tenantId: rec.tenantId,
      userId: rec.userId,
      role: rec.role,
      routeId: rec.routeId,
      formId: rec.formId,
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

export class LocaleDraftPreserver {
  private readonly drafts = new Map<string, InternalDraftRecord>();
  // Last version of a removed draft, per storage key. Keeps versions monotonic after clear,
  // expiry, or eviction so a stale writer cannot match a recreated draft. Bounded; the oldest
  // tombstone is dropped first (documented limit).
  private readonly versionTombstones = new Map<string, number>();
  private readonly maxDrafts: number;
  private readonly maxTombstones: number;

  constructor(options?: { maxDrafts?: number }) {
    const cap = options?.maxDrafts ?? DEFAULT_MAX_DRAFTS;
    if (!Number.isInteger(cap) || cap < 1 || cap > 10_000) {
      throw new RangeError('maxDrafts must be an integer between 1 and 10000.');
    }
    this.maxDrafts = cap;
    this.maxTombstones = Math.max(1000, cap * 4);
  }

  private dropRecord(key: string, rec: InternalDraftRecord): void {
    this.drafts.delete(key);
    this.versionTombstones.delete(key);
    this.versionTombstones.set(key, rec.version);
    while (this.versionTombstones.size > this.maxTombstones) {
      const oldest = this.versionTombstones.keys().next().value;
      if (oldest === undefined) break;
      this.versionTombstones.delete(oldest);
    }
  }

  public size(): number {
    return this.drafts.size;
  }

  public evictExpired(nowMs: number): number {
    let evicted = 0;
    for (const [key, rec] of this.drafts.entries()) {
      if (nowMs >= rec.expiresAtMs) {
        this.dropRecord(key, rec);
        evicted += 1;
      }
    }
    return evicted;
  }

  private fairEvictionKey(): string | undefined {
    const counts = new Map<string, { count: number; oldestKey: string }>();
    for (const [k, rec] of this.drafts.entries()) {
      const principal = JSON.stringify([rec.tenantId, rec.userId]);
      const entry = counts.get(principal);
      if (entry === undefined) {
        counts.set(principal, { count: 1, oldestKey: k });
      } else {
        entry.count += 1;
      }
    }
    let best: { count: number; oldestKey: string } | undefined;
    for (const entry of counts.values()) {
      if (best === undefined || entry.count > best.count) best = entry;
    }
    return best?.oldestKey;
  }

  public saveDraft(input: SaveDraftInput): SaveDraftResult {
    if (!isPlainRecord(input)) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        blockedKeysStripped: [],
        message: 'SaveDraftInput must be a plain object.',
      };
    }

    const tenantId = normalizeScopeId(input.tenantId);
    const userId = normalizeScopeId(input.userId);
    const routeId = normalizeScopeId(input.routeId);
    const formId = normalizeScopeId(input.formId);
    if (
      tenantId === null ||
      userId === null ||
      routeId === null ||
      formId === null
    ) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        blockedKeysStripped: [],
        message: 'tenantId, userId, routeId, and formId must be non-empty safe strings.',
      };
    }

    const rawRole = typeof input.role === 'string' ? input.role.trim() : '';
    if (!ALLOWED_ROLES.has(rawRole)) {
      return {
        ok: false,
        code: 'INVALID_ROLE',
        blockedKeysStripped: [],
        message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.',
      };
    }
    const role = rawRole as AtithiRole;

    const rawLocale =
      typeof input.locale === 'string' ? input.locale.trim().toLowerCase() : '';
    if (!SUPPORTED_LOCALES.has(rawLocale as SupportedLocale)) {
      return {
        ok: false,
        code: 'INVALID_LOCALE',
        blockedKeysStripped: [],
        message: 'Locale must be one of en, te, hi, ta, kn.',
      };
    }
    const locale = rawLocale as SupportedLocale;

    if (typeof input.dirty !== 'boolean') {
      return {
        ok: false,
        code: 'INVALID_BOOLEAN_FLAG',
        blockedKeysStripped: [],
        message: 'dirty flag must strictly be a boolean.',
      };
    }

    const nowMs = parseStrictUtcIsoMs(input.nowUtc);
    if (nowMs === null) {
      return {
        ok: false,
        code: 'INVALID_TIMESTAMP',
        blockedKeysStripped: [],
        message: 'nowUtc must be a valid strict UTC ISO-8601 timestamp.',
      };
    }

    const ttlMs = input.ttlMs === undefined ? DEFAULT_TTL_MS : input.ttlMs;
    if (
      typeof ttlMs !== 'number' ||
      !Number.isInteger(ttlMs) ||
      ttlMs <= 0 ||
      ttlMs > MAX_ALLOWED_TTL_MS
    ) {
      return {
        ok: false,
        code: 'INVALID_TTL',
        blockedKeysStripped: [],
        message: `ttlMs must be an integer within (0, ${MAX_ALLOWED_TTL_MS}] (<= 30m).`,
      };
    }

    if (!isPlainRecord(input.fields)) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        blockedKeysStripped: [],
        message: 'fields must be a plain key-value object.',
      };
    }

    if (Object.keys(input.fields).length > MAX_FIELDS_PER_DRAFT) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        blockedKeysStripped: [],
        message: `A draft may hold at most ${MAX_FIELDS_PER_DRAFT} fields.`,
      };
    }

    // Prototype safety check before processing fields
    for (const rawKey of Object.getOwnPropertyNames(input.fields)) {
      if (FORBIDDEN_PROTO_KEYS.has(rawKey)) {
        return {
          ok: false,
          code: 'UNSAFE_PROTOTYPE_KEY',
          blockedKeysStripped: [],
          message: `Forbidden prototype key "${rawKey}" rejected.`,
        };
      }
    }

    // Evict expired drafts first
    this.evictExpired(nowMs);

    const key = makeStorageKey({ tenantId, userId, role, routeId, formId });
    const existing = this.drafts.get(key);

    if (input.expectedVersion !== undefined) {
      const currentVersion = existing?.version ?? 0;
      if (
        !Number.isInteger(input.expectedVersion) ||
        input.expectedVersion !== currentVersion
      ) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          blockedKeysStripped: [],
          message: `Expected version ${String(input.expectedVersion)} does not match current version ${currentVersion}.`,
        };
      }
    }

    const safeMap = new Map<string, DraftPrimitive>();
    if (existing !== undefined) {
      for (const [k, v] of existing.fields.entries()) {
        safeMap.set(k, v);
      }
    }

    const blockedKeysStripped: string[] = [];
    for (const fieldKey of Object.keys(input.fields)) {
      if (!Object.hasOwn(input.fields, fieldKey)) {
        continue;
      }
      if (FORBIDDEN_PROTO_KEYS.has(fieldKey)) {
        return {
          ok: false,
          code: 'UNSAFE_PROTOTYPE_KEY',
          blockedKeysStripped,
          message: `Forbidden prototype key "${fieldKey}" rejected.`,
        };
      }

      const rawVal = input.fields[fieldKey];
      const isValidPrimitive =
        rawVal === null ||
        typeof rawVal === 'string' ||
        typeof rawVal === 'boolean' ||
        (typeof rawVal === 'number' && Number.isFinite(rawVal));

      if (
        !isValidPrimitive ||
        (typeof rawVal === 'string' && rawVal.length > MAX_STRING_VALUE_CHARS)
      ) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          blockedKeysStripped,
          message: `Field "${fieldKey}" is unsupported, non-finite, or longer than ${MAX_STRING_VALUE_CHARS} characters.`,
        };
      }

      if (
        isBlockedPiiOrSecretKey(fieldKey) ||
        isBlockedPiiOrSecretValue(rawVal)
      ) {
        blockedKeysStripped.push(fieldKey);
        safeMap.delete(fieldKey);
        continue;
      }

      safeMap.set(fieldKey, rawVal);
    }

    if (safeMap.size === 0) {
      return {
        ok: false,
        code: 'EMPTY_AFTER_PII_STRIP',
        blockedKeysStripped,
        message: 'No safe non-PII form fields remain to preserve.',
      };
    }

    if (existing === undefined) {
      // Bounded cap. When full, evict the oldest draft of the principal holding the most drafts
      // (fair share), so a flooding principal evicts its own drafts, not another principal's.
      if (this.drafts.size >= this.maxDrafts) {
        const victimKey = this.fairEvictionKey();
        const victim = victimKey === undefined ? undefined : this.drafts.get(victimKey);
        if (victimKey !== undefined && victim !== undefined) this.dropRecord(victimKey, victim);
      }
    } else {
      // Refresh LRU insertion order
      this.drafts.delete(key);
    }

    // Versions stay monotonic even after a clear/expiry/eviction (see versionTombstones).
    const floor = existing === undefined ? (this.versionTombstones.get(key) ?? 0) : 0;
    this.versionTombstones.delete(key);
    const nextVersion = Math.max(existing?.version ?? 0, floor) + 1;
    const savedAtUtc = input.nowUtc.trim();
    const expiresAtMs = nowMs + ttlMs;
    const expiresAtUtc = new Date(expiresAtMs).toISOString();
    const digestSha256 = computeDraftDigest({
      tenantId,
      userId,
      role,
      routeId,
      formId,
      savedInLocale: locale,
      version: nextVersion,
      dirty: input.dirty,
      savedAtUtc,
      expiresAtUtc,
      fields: safeMap,
    });

    const record: InternalDraftRecord = {
      tenantId,
      userId,
      role,
      routeId,
      formId,
      savedInLocale: locale,
      version: nextVersion,
      dirty: input.dirty,
      savedAtUtc,
      savedAtMs: nowMs,
      expiresAtUtc,
      expiresAtMs,
      fields: safeMap,
      digestSha256,
    };

    this.drafts.set(key, record);

    return {
      ok: true,
      code: 'SAVED',
      blockedKeysStripped,
      snapshot: buildPublicSnapshot(record, locale),
      message: 'Draft snapshot saved safely.',
    };
  }

  public restoreDraft(input: RestoreDraftInput): RestoreDraftResult {
    if (!isPlainRecord(input)) {
      return {
        found: false,
        code: 'INVALID_INPUT',
        message: 'RestoreDraftInput must be a plain object.',
      };
    }

    const tenantId = normalizeScopeId(input.tenantId);
    const userId = normalizeScopeId(input.userId);
    const routeId = normalizeScopeId(input.routeId);
    const formId = normalizeScopeId(input.formId);
    if (
      tenantId === null ||
      userId === null ||
      routeId === null ||
      formId === null
    ) {
      return {
        found: false,
        code: 'INVALID_INPUT',
        message: 'Scope identifiers must be non-empty safe strings.',
      };
    }

    const rawRole = typeof input.role === 'string' ? input.role.trim() : '';
    if (!ALLOWED_ROLES.has(rawRole)) {
      return {
        found: false,
        code: 'INVALID_ROLE',
        message: 'Role must strictly be ADMIN, BUYER, AGENCY, or WORKER.',
      };
    }
    const role = rawRole as AtithiRole;

    const rawLocale =
      typeof input.targetLocale === 'string'
        ? input.targetLocale.trim().toLowerCase()
        : '';
    if (!SUPPORTED_LOCALES.has(rawLocale as SupportedLocale)) {
      return {
        found: false,
        code: 'INVALID_LOCALE',
        message: 'targetLocale must be one of en, te, hi, ta, kn.',
      };
    }
    const targetLocale = rawLocale as SupportedLocale;

    const nowMs = parseStrictUtcIsoMs(input.nowUtc);
    if (nowMs === null) {
      return {
        found: false,
        code: 'INVALID_TIMESTAMP',
        message: 'nowUtc must be a valid strict UTC ISO-8601 timestamp.',
      };
    }

    const key = makeStorageKey({ tenantId, userId, role, routeId, formId });
    const rec = this.drafts.get(key);
    if (rec === undefined) {
      return {
        found: false,
        code: 'NOT_FOUND',
        message: 'No preserved draft found for this tenant/user/route/form scope.',
      };
    }

    if (nowMs >= rec.expiresAtMs) {
      this.dropRecord(key, rec);
      return {
        found: false,
        code: 'EXPIRED',
        message: 'Preserved draft expired beyond TTL and was evicted.',
      };
    }

    const expectedDigest = computeDraftDigest({
      tenantId: rec.tenantId,
      userId: rec.userId,
      role: rec.role,
      routeId: rec.routeId,
      formId: rec.formId,
      savedInLocale: rec.savedInLocale,
      version: rec.version,
      dirty: rec.dirty,
      savedAtUtc: rec.savedAtUtc,
      expiresAtUtc: rec.expiresAtUtc,
      fields: rec.fields,
    });
    if (expectedDigest !== rec.digestSha256) {
      this.dropRecord(key, rec);
      return {
        found: false,
        code: 'INTEGRITY_MISMATCH',
        message: 'Draft integrity verification failed; snapshot cleared.',
      };
    }

    // Touch LRU order on restore
    this.drafts.delete(key);
    this.drafts.set(key, rec);

    return {
      found: true,
      code: 'RESTORED',
      snapshot: buildPublicSnapshot(rec, targetLocale),
      message: `Draft restored cleanly for locale ${targetLocale}.`,
    };
  }

  public clearDraft(scope: DraftScope): boolean {
    if (!isPlainRecord(scope)) {
      return false;
    }
    const tenantId = normalizeScopeId(scope.tenantId);
    const userId = normalizeScopeId(scope.userId);
    const routeId = normalizeScopeId(scope.routeId);
    const formId = normalizeScopeId(scope.formId);
    const rawRole = typeof scope.role === 'string' ? scope.role.trim() : '';
    if (
      tenantId === null ||
      userId === null ||
      routeId === null ||
      formId === null ||
      !ALLOWED_ROLES.has(rawRole)
    ) {
      return false;
    }
    const key = makeStorageKey({
      tenantId,
      userId,
      role: rawRole as AtithiRole,
      routeId,
      formId,
    });
    const rec = this.drafts.get(key);
    if (rec === undefined) {
      return false;
    }
    this.dropRecord(key, rec);
    return true;
  }

  public clearPrincipalDrafts(params: {
    tenantId: string;
    userId?: string;
  }): number {
    if (!isPlainRecord(params)) {
      return 0;
    }
    const tenantId = normalizeScopeId(params.tenantId);
    if (tenantId === null) {
      return 0;
    }
    const userId =
      params.userId !== undefined ? normalizeScopeId(params.userId) : undefined;
    if (params.userId !== undefined && userId === null) {
      return 0;
    }

    let cleared = 0;
    for (const [key, rec] of this.drafts.entries()) {
      if (
        rec.tenantId === tenantId &&
        (userId === undefined || rec.userId === userId)
      ) {
        this.dropRecord(key, rec);
        cleared += 1;
      }
    }
    return cleared;
  }
}
