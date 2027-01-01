/**
 * CSPRNG Single-Use Expiring Token Lifecycle Helper
 *
 * Designed for invitations, password resets, and MFA step-up grants:
 * - CSPRNG token generation (`crypto.randomBytes(32)`) -> 256-bit entropy
 * - Stores ONLY SHA-256 hex digest at rest (ZERO plaintext persistence)
 * - Constant-time digest verification (`crypto.timingSafeEqual`)
 * - Atomic single-use consumption (`409 TOKEN_ALREADY_USED`)
 * - Strict expiry enforcement (`410 TOKEN_EXPIRED`)
 * - Intent binding (`targetAction` + `targetId` mismatch -> `403 TOKEN_INTENT_MISMATCH`)
 * - Strict tenant scoping (zero cross-tenant existence or hash oracle leakage -> `404 TOKEN_NOT_FOUND`)
 */

import crypto from 'node:crypto';

export type TokenPurpose = 'INVITATION' | 'PASSWORD_RESET' | 'MFA_STEP_UP';

export type TokenLifecycleFailureCode =
  | 'TOKEN_INVALID'
  | 'TOKEN_NOT_FOUND'
  | 'TOKEN_INTENT_MISMATCH'
  | 'TOKEN_ALREADY_USED'
  | 'TOKEN_EXPIRED';

export class TokenLifecycleValidationError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'TokenLifecycleValidationError';
    this.code = code;
  }
}

export interface StoredSingleUseTokenRecord {
  readonly tokenId: string;
  readonly tenantId: string;
  readonly purpose: TokenPurpose;
  readonly targetAction: string;
  readonly targetId: string;
  readonly issuedToActorId: string | null;
  readonly tokenHashHex: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  consumedAtMs: number | null;
  consumedByActorId: string | null;
}

export interface IssueTokenInput {
  readonly tenantId: string;
  readonly purpose: TokenPurpose;
  readonly targetAction: string;
  readonly targetId: string;
  readonly issuedToActorId?: string | null;
  readonly ttlMs: number;
}

export interface IssuedTokenResult {
  readonly tokenId: string;
  /**
   * Returned ONCE at issuance for caller delivery; never persisted in the store.
   */
  readonly plaintextToken: string;
  readonly tenantId: string;
  readonly purpose: TokenPurpose;
  readonly targetAction: string;
  readonly targetId: string;
  readonly expiresAtMs: number;
}

export interface ConsumeTokenInput {
  readonly tenantId: string;
  readonly token: string;
  readonly expectedPurpose?: TokenPurpose;
  readonly expectedTargetAction: string;
  readonly expectedTargetId: string;
  readonly actorId?: string | null;
}

export type ConsumeTokenResult =
  | {
      readonly ok: true;
      readonly statusCode: 200;
      readonly tokenId: string;
      readonly purpose: TokenPurpose;
      readonly targetAction: string;
      readonly targetId: string;
      readonly consumedAtMs: number;
    }
  | {
      readonly ok: false;
      readonly statusCode: 401 | 403 | 404 | 409 | 410;
      readonly code: TokenLifecycleFailureCode;
      readonly message: string;
    };

export interface SingleUseTokenStore {
  insert(record: StoredSingleUseTokenRecord): Promise<void>;
  findByTokenId(tokenId: string): Promise<StoredSingleUseTokenRecord | null>;
  tryConsumeAtomic(params: {
    tokenId: string;
    tenantId: string;
    tokenHashHex: string;
    expectedPurpose?: TokenPurpose;
    expectedTargetAction: string;
    expectedTargetId: string;
    consumedAtMs: number;
    consumedByActorId: string | null;
  }): Promise<ConsumeTokenResult>;
}

const TOKEN_PREFIX = 'ao_sut_';
const MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days hard cap
const TOKEN_ID_RE = /^[a-f0-9]{24}$/;
const TOKEN_FORMAT_RE = /^ao_sut_([a-f0-9]{24})\.([A-Za-z0-9_-]{32,128})$/;

function assertNonEmptyString(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new TokenLifecycleValidationError(
      'INVALID_TOKEN_PARAMS',
      `${label} must be a non-empty string`
    );
  }
  return raw.trim();
}

function normalizeTenant(raw: unknown): string {
  return assertNonEmptyString(raw, 'tenantId').toLowerCase();
}

function sha256Hex(plaintextToken: string): string {
  return crypto.createHash('sha256').update(plaintextToken, 'utf8').digest('hex');
}

function constantTimeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== 64 || bHex.length !== 64) {
    // Perform fixed-length dummy comparison to keep timing uniform
    const dummy = Buffer.alloc(32);
    crypto.timingSafeEqual(dummy, dummy);
    return false;
  }
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== 32 || bBuf.length !== 32) {
    const dummy = Buffer.alloc(32);
    crypto.timingSafeEqual(dummy, dummy);
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * In-memory atomic reference store mirroring PostgreSQL 16 conditional
 * `UPDATE ... WHERE consumed_at IS NULL` concurrency semantics.
 */
export class InMemorySingleUseTokenStore implements SingleUseTokenStore {
  private readonly records = new Map<string, StoredSingleUseTokenRecord>();

  public async insert(record: StoredSingleUseTokenRecord): Promise<void> {
    if (this.records.has(record.tokenId)) {
      throw new TokenLifecycleValidationError(
        'DUPLICATE_TOKEN_ID',
        'Token ID collision detected'
      );
    }
    this.records.set(record.tokenId, { ...record });
  }

  public async findByTokenId(
    tokenId: string
  ): Promise<StoredSingleUseTokenRecord | null> {
    const rec = this.records.get(tokenId);
    return rec ? { ...rec } : null;
  }

  /**
   * Simulates async DB latency BEFORE executing an atomic synchronous state check-and-flip,
   * guaranteeing only 1 concurrent consumer can ever transition `consumedAtMs: null -> now`.
   */
  public async tryConsumeAtomic(params: {
    tokenId: string;
    tenantId: string;
    tokenHashHex: string;
    expectedPurpose?: TokenPurpose;
    expectedTargetAction: string;
    expectedTargetId: string;
    consumedAtMs: number;
    consumedByActorId: string | null;
  }): Promise<ConsumeTokenResult> {
    await Promise.resolve();

    const rec = this.records.get(params.tokenId);
    if (!rec || rec.tenantId !== params.tenantId) {
      // Constant-time dummy work prevents existence/cross-tenant timing oracle
      constantTimeHexEqual(params.tokenHashHex, '0'.repeat(64));
      return {
        ok: false,
        statusCode: 404,
        code: 'TOKEN_NOT_FOUND',
        message: 'Token not found for tenant',
      };
    }

    if (!constantTimeHexEqual(rec.tokenHashHex, params.tokenHashHex)) {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_INVALID',
        message: 'Token verification failed',
      };
    }

    if (
      (params.expectedPurpose !== undefined && rec.purpose !== params.expectedPurpose) ||
      rec.targetAction !== params.expectedTargetAction ||
      rec.targetId !== params.expectedTargetId
    ) {
      return {
        ok: false,
        statusCode: 403,
        code: 'TOKEN_INTENT_MISMATCH',
        message: 'Token intent does not match target action or resource',
      };
    }

    if (rec.consumedAtMs !== null) {
      return {
        ok: false,
        statusCode: 409,
        code: 'TOKEN_ALREADY_USED',
        message: 'Single-use token has already been consumed',
      };
    }

    if (params.consumedAtMs >= rec.expiresAtMs) {
      return {
        ok: false,
        statusCode: 410,
        code: 'TOKEN_EXPIRED',
        message: 'Single-use token has expired',
      };
    }

    // Atomic state transition
    rec.consumedAtMs = params.consumedAtMs;
    rec.consumedByActorId = params.consumedByActorId;

    return {
      ok: true,
      statusCode: 200,
      tokenId: rec.tokenId,
      purpose: rec.purpose,
      targetAction: rec.targetAction,
      targetId: rec.targetId,
      consumedAtMs: rec.consumedAtMs,
    };
  }

  public snapshotRecordsForAudit(): ReadonlyArray<Readonly<StoredSingleUseTokenRecord>> {
    return Array.from(this.records.values()).map((r) => ({ ...r }));
  }
}

export interface TokenLifecycleOptions {
  readonly store: SingleUseTokenStore;
  readonly nowMs?: () => number;
}

export class SingleUseTokenService {
  private readonly store: SingleUseTokenStore;
  private readonly nowClock: () => number;

  public constructor(options: TokenLifecycleOptions) {
    if (!options?.store) {
      throw new TokenLifecycleValidationError(
        'INVALID_STORE',
        'SingleUseTokenStore is required'
      );
    }
    this.store = options.store;
    this.nowClock = options.nowMs ?? (() => Date.now());
  }

  private resolveNowMs(): number {
    const now = this.nowClock();
    if (typeof now !== 'number' || !Number.isFinite(now) || now < 0) {
      throw new TokenLifecycleValidationError(
        'INVALID_CLOCK',
        'Clock nowMs must return a finite non-negative number'
      );
    }
    return Math.floor(now);
  }

  /**
   * Generates a CSPRNG single-use token, stores ONLY its SHA-256 hash at rest,
   * and returns the plaintext token once for delivery.
   */
  public async issue(input: IssueTokenInput): Promise<IssuedTokenResult> {
    const tenantId = normalizeTenant(input.tenantId);
    const targetAction = assertNonEmptyString(input.targetAction, 'targetAction');
    const targetId = assertNonEmptyString(input.targetId, 'targetId');

    if (
      typeof input.ttlMs !== 'number' ||
      !Number.isSafeInteger(input.ttlMs) ||
      input.ttlMs <= 0 ||
      input.ttlMs > MAX_TTL_MS
    ) {
      throw new TokenLifecycleValidationError(
        'INVALID_TTL',
        `ttlMs must be a positive safe integer <= ${MAX_TTL_MS}`
      );
    }

    const issuedToActorId =
      typeof input.issuedToActorId === 'string' && input.issuedToActorId.trim().length > 0
        ? input.issuedToActorId.trim()
        : null;

    const nowMs = this.resolveNowMs();
    const expiresAtMs = nowMs + input.ttlMs;

    const tokenId = crypto.randomBytes(12).toString('hex'); // 24 hex chars
    if (!TOKEN_ID_RE.test(tokenId)) {
      throw new TokenLifecycleValidationError('CSPRNG_FAILURE', 'Unexpected tokenId format');
    }
    const secret = crypto.randomBytes(32).toString('base64url'); // 256-bit CSPRNG entropy
    const plaintextToken = `${TOKEN_PREFIX}${tokenId}.${secret}`;
    const tokenHashHex = sha256Hex(plaintextToken);

    await this.store.insert({
      tokenId,
      tenantId,
      purpose: input.purpose,
      targetAction,
      targetId,
      issuedToActorId,
      tokenHashHex,
      createdAtMs: nowMs,
      expiresAtMs,
      consumedAtMs: null,
      consumedByActorId: null,
    });

    return {
      tokenId,
      plaintextToken,
      tenantId,
      purpose: input.purpose,
      targetAction,
      targetId,
      expiresAtMs,
    };
  }

  /**
   * Atomically verifies tenant scope, SHA-256 constant-time digest, intent binding,
   * single-use flag, and expiry before marking `consumedAtMs`.
   */
  public async consume(input: ConsumeTokenInput): Promise<ConsumeTokenResult> {
    const tenantId = normalizeTenant(input.tenantId);
    const expectedTargetAction = assertNonEmptyString(
      input.expectedTargetAction,
      'expectedTargetAction'
    );
    const expectedTargetId = assertNonEmptyString(
      input.expectedTargetId,
      'expectedTargetId'
    );

    if (typeof input.token !== 'string') {
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_INVALID',
        message: 'Malformed single-use token',
      };
    }

    const match = TOKEN_FORMAT_RE.exec(input.token.trim());
    if (!match) {
      constantTimeHexEqual('0'.repeat(64), '0'.repeat(64));
      return {
        ok: false,
        statusCode: 401,
        code: 'TOKEN_INVALID',
        message: 'Malformed single-use token',
      };
    }

    const tokenId = match[1];
    const candidateHashHex = sha256Hex(input.token.trim());
    const nowMs = this.resolveNowMs();
    const actorId =
      typeof input.actorId === 'string' && input.actorId.trim().length > 0
        ? input.actorId.trim()
        : null;

    return this.store.tryConsumeAtomic({
      tokenId,
      tenantId,
      tokenHashHex: candidateHashHex,
      expectedPurpose: input.expectedPurpose,
      expectedTargetAction,
      expectedTargetId,
      consumedAtMs: nowMs,
      consumedByActorId: actorId,
    });
  }
}
