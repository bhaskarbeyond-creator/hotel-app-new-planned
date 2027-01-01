/**
 * AtithiOps V4 — Zero-Dependency Multi-Key HMAC-SHA256 KeyRing Manager
 *
 * Security & Rotation Invariants:
 *   1. Lifecycle states per keyId:
 *      - `ACTIVE`      -> allowed to sign AND verify
 *      - `VERIFY_ONLY` -> allowed ONLY to verify during overlap/rotation window
 *      - `REVOKED`     -> hard rejected on BOTH sign AND verify (even for previously valid MACs)
 *   2. Enforces minimum 32-byte non-placeholder, non-low-entropy secrets AND pairwise
 *      distinct secret material across all keys (checked via SHA-256 in memory).
 *   3. Secret isolation: raw secret bytes are stored strictly inside private closure Maps
 *      wrapped in `crypto.KeyObject` / sealed Buffers; `JSON.stringify`, `util.inspect`,
 *      error messages, and metadata methods NEVER expose plaintext secret values.
 *   4. Deterministic signing `keyId` selection (`primarySigningKeyId` if set, otherwise
 *      deterministic descending code-point order among `ACTIVE` keys regardless of input order).
 *   5. Constant-time HMAC-SHA256 verification via `crypto.timingSafeEqual` with key-ID pinning.
 */

import crypto from 'node:crypto';

export const MIN_KEYRING_SECRET_BYTES = 32;

const SAFE_KEY_ID_RE = /^[A-Za-z0-9._:-]{2,64}$/;
const HEX64_RE = /^[0-9a-f]{64}$/i;
const PLACEHOLDER_SECRET_RE =
  /^(changeme|placeholder|todo|your[_-].*|<.*>|example|sample|dummy|test[_-]?secret|default)$/i;

export type KeyRingStatus = 'ACTIVE' | 'VERIFY_ONLY' | 'REVOKED';

export interface KeyRingEntryInput {
  readonly keyId: string;
  readonly secret: string | Buffer;
  readonly status: KeyRingStatus;
  readonly createdAt?: string;
  readonly expiresAtMs?: number;
}

export interface KeyRingConfig {
  readonly keys: readonly KeyRingEntryInput[];
  readonly primarySigningKeyId?: string;
  readonly minSecretBytes?: number;
}

export interface KeyRingMetadataEntry {
  readonly keyId: string;
  readonly status: KeyRingStatus;
  readonly isPrimarySigning: boolean;
  readonly createdAt: string | null;
  readonly expiresAtMs: number | null;
}

export interface SignedEnvelope {
  readonly keyId: string;
  readonly algorithm: 'HMAC-SHA256';
  readonly signatureHex: string;
  readonly token: string;
}

export type KeyRingVerifyErrorCode =
  | 'INVALID_KEY_ID'
  | 'INVALID_SIGNATURE_FORMAT'
  | 'UNKNOWN_KEY_ID'
  | 'KEY_REVOKED'
  | 'KEY_EXPIRED'
  | 'SIGNATURE_MISMATCH';

export type KeyRingVerifyResult =
  | {
      readonly ok: true;
      readonly keyId: string;
      readonly keyStatus: 'ACTIVE' | 'VERIFY_ONLY';
    }
  | {
      readonly ok: false;
      readonly code: KeyRingVerifyErrorCode;
      readonly keyId: string | null;
      readonly message: string;
    };

export type KeyRingConfigErrorCode =
  | 'EMPTY_KEYRING'
  | 'INVALID_KEY_ID'
  | 'DUPLICATE_KEY_ID'
  | 'INVALID_KEY_STATUS'
  | 'SECRET_MISSING'
  | 'SECRET_TOO_SHORT'
  | 'SECRET_PLACEHOLDER'
  | 'SECRET_LOW_ENTROPY'
  | 'DUPLICATE_SECRET_MATERIAL'
  | 'INVALID_PRIMARY_KEY_ID'
  | 'NO_ACTIVE_SIGNING_KEY'
  | 'KEY_NOT_ACTIVE'
  | 'KEY_EXPIRED'
  | 'KEY_REVOKED'
  | 'UNKNOWN_KEY_ID'
  | 'INVALID_KEYRING_JSON';

export class KeyRingError extends Error {
  readonly code: KeyRingConfigErrorCode;

  constructor(code: KeyRingConfigErrorCode, message: string) {
    super(message);
    this.name = 'KeyRingError';
    this.code = code;
  }
}

interface InternalStoredKey {
  readonly keyId: string;
  readonly status: KeyRingStatus;
  readonly keyObject: crypto.KeyObject;
  readonly secretDigestHex: string;
  readonly rawSecretCopyForRotation: Buffer;
  readonly createdAt: string | null;
  readonly expiresAtMs: number | null;
}

export interface KeyRing {
  getSigningKeyId(preferredKeyId?: string): string;
  sign(
    payload: string | Buffer,
    options?: { readonly keyId?: string; readonly context?: string }
  ): SignedEnvelope;
  verify(
    payload: string | Buffer,
    signature: { readonly keyId: string; readonly signatureHex: string } | string,
    options?: { readonly context?: string; readonly nowMs?: number }
  ): KeyRingVerifyResult;
  rotate(
    nextActiveKey: {
      readonly keyId: string;
      readonly secret: string | Buffer;
      readonly createdAt?: string;
      readonly expiresAtMs?: number;
    },
    options?: { readonly retirePreviousActiveTo?: 'VERIFY_ONLY' | 'REVOKED' }
  ): KeyRing;
  revokeKey(keyId: string): KeyRing;
  listKeyMetadata(): readonly KeyRingMetadataEntry[];
  toJSON(): {
    readonly primarySigningKeyId: string | null;
    readonly keys: readonly KeyRingMetadataEntry[];
  };
}

function compareCodePointsDesc(a: string, b: string): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}

function normalizeAndValidateSecret(
  keyId: string,
  rawSecret: string | Buffer,
  minBytes: number
): { secretBuffer: Buffer; digestHex: string } {
  let buf: Buffer;
  let utf8Check: string;

  if (Buffer.isBuffer(rawSecret)) {
    if (rawSecret.length === 0) {
      throw new KeyRingError('SECRET_MISSING', `Secret for key "${keyId}" is missing.`);
    }
    buf = Buffer.from(rawSecret);
    utf8Check = buf.toString('utf8').trim();
  } else if (typeof rawSecret === 'string') {
    const trimmed = rawSecret.trim();
    if (!trimmed) {
      throw new KeyRingError('SECRET_MISSING', `Secret for key "${keyId}" is missing.`);
    }
    buf = Buffer.from(trimmed, 'utf8');
    utf8Check = trimmed;
  } else {
    throw new KeyRingError('SECRET_MISSING', `Secret for key "${keyId}" is missing.`);
  }

  if (PLACEHOLDER_SECRET_RE.test(utf8Check)) {
    throw new KeyRingError(
      'SECRET_PLACEHOLDER',
      `Secret for key "${keyId}" uses a forbidden placeholder value.`
    );
  }

  if (buf.length < minBytes) {
    throw new KeyRingError(
      'SECRET_TOO_SHORT',
      `Secret for key "${keyId}" must be at least ${minBytes} bytes.`
    );
  }

  // Reject uniform single-byte padding (e.g. 0x61 * 32 or "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
  const uniqueBytes = new Set(buf);
  if (uniqueBytes.size < 6) {
    throw new KeyRingError(
      'SECRET_LOW_ENTROPY',
      `Secret for key "${keyId}" lacks sufficient byte entropy.`
    );
  }

  const digestHex = crypto.createHash('sha256').update(buf).digest('hex');
  return { secretBuffer: buf, digestHex };
}

function buildHmacPayload(payload: string | Buffer, context?: string): Buffer {
  const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  if (context === undefined) {
    return payloadBuf;
  }
  return Buffer.concat([Buffer.from(`${context}\0`, 'utf8'), payloadBuf]);
}

function parseSignatureInput(
  signature: { readonly keyId: string; readonly signatureHex: string } | string
):
  | { ok: true; keyId: string; signatureHex: string }
  | { ok: false; code: 'INVALID_KEY_ID' | 'INVALID_SIGNATURE_FORMAT'; keyId: string | null } {
  let rawKeyId: string;
  let rawHex: string;

  if (typeof signature === 'string') {
    const trimmed = signature.trim();
    const lastDot = trimmed.lastIndexOf('.');
    if (lastDot <= 0 || lastDot === trimmed.length - 1) {
      return { ok: false, code: 'INVALID_SIGNATURE_FORMAT', keyId: null };
    }
    rawKeyId = trimmed.slice(0, lastDot);
    rawHex = trimmed.slice(lastDot + 1);
  } else if (signature && typeof signature === 'object') {
    rawKeyId = typeof signature.keyId === 'string' ? signature.keyId.trim() : '';
    rawHex = typeof signature.signatureHex === 'string' ? signature.signatureHex.trim() : '';
  } else {
    return { ok: false, code: 'INVALID_SIGNATURE_FORMAT', keyId: null };
  }

  if (!SAFE_KEY_ID_RE.test(rawKeyId)) {
    return { ok: false, code: 'INVALID_KEY_ID', keyId: null };
  }
  if (!HEX64_RE.test(rawHex)) {
    return { ok: false, code: 'INVALID_SIGNATURE_FORMAT', keyId: rawKeyId };
  }

  return { ok: true, keyId: rawKeyId, signatureHex: rawHex.toLowerCase() };
}

/**
 * Creates an isolated, zero-leakage multi-key HMAC-SHA256 KeyRing instance.
 */
export function createKeyRing(config: KeyRingConfig): KeyRing {
  if (!config || !Array.isArray(config.keys) || config.keys.length === 0) {
    throw new KeyRingError('EMPTY_KEYRING', 'KeyRing requires at least one key entry.');
  }

  const minSecretBytes = Math.max(
    MIN_KEYRING_SECRET_BYTES,
    config.minSecretBytes ?? MIN_KEYRING_SECRET_BYTES
  );

  // Store secrets exclusively inside closure-private Maps (never reachable on `this`).
  const keyMap = new Map<string, InternalStoredKey>();
  const digestOwners = new Map<string, string>();

  for (const entry of config.keys) {
    const keyId = typeof entry?.keyId === 'string' ? entry.keyId.trim() : '';
    if (!SAFE_KEY_ID_RE.test(keyId)) {
      throw new KeyRingError('INVALID_KEY_ID', 'Key entry contains an invalid keyId format.');
    }
    if (keyMap.has(keyId)) {
      throw new KeyRingError('DUPLICATE_KEY_ID', `Duplicate keyId "${keyId}" in keyring.`);
    }
    if (
      entry.status !== 'ACTIVE' &&
      entry.status !== 'VERIFY_ONLY' &&
      entry.status !== 'REVOKED'
    ) {
      throw new KeyRingError(
        'INVALID_KEY_STATUS',
        `Unsupported key status for keyId "${keyId}".`
      );
    }

    const { secretBuffer, digestHex } = normalizeAndValidateSecret(
      keyId,
      entry.secret,
      minSecretBytes
    );

    const existingOwner = digestOwners.get(digestHex);
    if (existingOwner) {
      throw new KeyRingError(
        'DUPLICATE_SECRET_MATERIAL',
        `Keys "${existingOwner}" and "${keyId}" must NOT share identical secret material.`
      );
    }
    digestOwners.set(digestHex, keyId);

    keyMap.set(keyId, {
      keyId,
      status: entry.status,
      keyObject: crypto.createSecretKey(secretBuffer),
      secretDigestHex: digestHex,
      rawSecretCopyForRotation: secretBuffer,
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null,
      expiresAtMs:
        typeof entry.expiresAtMs === 'number' && Number.isFinite(entry.expiresAtMs)
          ? entry.expiresAtMs
          : null,
    });
  }

  const activeKeyIds = [...keyMap.values()]
    .filter((k) => k.status === 'ACTIVE')
    .map((k) => k.keyId)
    .sort(compareCodePointsDesc);

  let resolvedPrimarySigningKeyId: string | null = null;
  if (config.primarySigningKeyId !== undefined) {
    const requestedPrimary = config.primarySigningKeyId.trim();
    const target = keyMap.get(requestedPrimary);
    if (!target || target.status !== 'ACTIVE') {
      throw new KeyRingError(
        'INVALID_PRIMARY_KEY_ID',
        `primarySigningKeyId "${requestedPrimary}" must refer to an ACTIVE key.`
      );
    }
    resolvedPrimarySigningKeyId = requestedPrimary;
  } else if (activeKeyIds.length > 0) {
    // Deterministic lexical descending selection independent of input array ordering
    resolvedPrimarySigningKeyId = activeKeyIds[0];
  }

  function resolveSigningKeyId(preferredKeyId?: string): string {
    if (preferredKeyId !== undefined) {
      const cleanId = preferredKeyId.trim();
      if (!SAFE_KEY_ID_RE.test(cleanId)) {
        throw new KeyRingError('INVALID_KEY_ID', 'Requested signing keyId format is invalid.');
      }
      const entry = keyMap.get(cleanId);
      if (!entry) {
        throw new KeyRingError('UNKNOWN_KEY_ID', `Signing keyId "${cleanId}" does not exist.`);
      }
      if (entry.status === 'REVOKED') {
        throw new KeyRingError('KEY_REVOKED', `Cannot sign with REVOKED keyId "${cleanId}".`);
      }
      if (entry.status !== 'ACTIVE') {
        throw new KeyRingError(
          'KEY_NOT_ACTIVE',
          `Cannot sign with ${entry.status} keyId "${cleanId}".`
        );
      }
      // Expired keys MUST NOT sign: enforce the same expiry invariant as verify()
      // so an expired ACTIVE key cannot mint tokens that would be rejected on verify.
      if (entry.expiresAtMs !== null && Date.now() >= entry.expiresAtMs) {
        throw new KeyRingError(
          'KEY_EXPIRED',
          `Cannot sign with expired keyId "${cleanId}".`
        );
      }
      return entry.keyId;
    }

    if (!resolvedPrimarySigningKeyId) {
      throw new KeyRingError('NO_ACTIVE_SIGNING_KEY', 'KeyRing has no ACTIVE signing key.');
    }
    // Expired keys MUST NOT sign: enforce the same expiry invariant as verify()
    // so an expired ACTIVE primary cannot mint tokens that would be rejected on verify.
    const primaryEntry = keyMap.get(resolvedPrimarySigningKeyId)!;
    if (primaryEntry.expiresAtMs !== null && Date.now() >= primaryEntry.expiresAtMs) {
      throw new KeyRingError(
        'KEY_EXPIRED',
        `Cannot sign with expired keyId "${resolvedPrimarySigningKeyId}".`
      );
    }
    return resolvedPrimarySigningKeyId;
  }

  const listKeyMetadata = (): readonly KeyRingMetadataEntry[] => {
    const sorted = [...keyMap.values()].sort((a, b) => compareCodePointsDesc(a.keyId, b.keyId));
    return Object.freeze(
      sorted.map((k) =>
        Object.freeze({
          keyId: k.keyId,
          status: k.status,
          isPrimarySigning: k.keyId === resolvedPrimarySigningKeyId,
          createdAt: k.createdAt,
          expiresAtMs: k.expiresAtMs,
        })
      )
    );
  };

  const toSafeSummary = () => ({
    primarySigningKeyId: resolvedPrimarySigningKeyId,
    keys: listKeyMetadata(),
  });

  const ring: KeyRing = {
    getSigningKeyId(preferredKeyId?: string): string {
      return resolveSigningKeyId(preferredKeyId);
    },

    sign(
      payload: string | Buffer,
      options?: { readonly keyId?: string; readonly context?: string }
    ): SignedEnvelope {
      const signingKeyId = resolveSigningKeyId(options?.keyId);
      const entry = keyMap.get(signingKeyId)!;
      const msg = buildHmacPayload(payload, options?.context);
      const signatureHex = crypto
        .createHmac('sha256', entry.keyObject)
        .update(msg)
        .digest('hex');

      return {
        keyId: signingKeyId,
        algorithm: 'HMAC-SHA256',
        signatureHex,
        token: `${signingKeyId}.${signatureHex}`,
      };
    },

    verify(
      payload: string | Buffer,
      signature: { readonly keyId: string; readonly signatureHex: string } | string,
      options?: { readonly context?: string; readonly nowMs?: number }
    ): KeyRingVerifyResult {
      const parsed = parseSignatureInput(signature);
      if (!parsed.ok) {
        return {
          ok: false,
          code: parsed.code,
          keyId: parsed.keyId,
          message:
            parsed.code === 'INVALID_KEY_ID'
              ? 'Signature keyId format is invalid.'
              : 'Signature must be a valid 64-char hex HMAC-SHA256 digest.',
        };
      }

      const entry = keyMap.get(parsed.keyId);
      if (!entry) {
        return {
          ok: false,
          code: 'UNKNOWN_KEY_ID',
          keyId: parsed.keyId,
          message: `Unknown keyId "${parsed.keyId}".`,
        };
      }

      if (entry.status === 'REVOKED') {
        return {
          ok: false,
          code: 'KEY_REVOKED',
          keyId: parsed.keyId,
          message: `KeyId "${parsed.keyId}" is REVOKED and hard-rejected.`,
        };
      }

      const nowMs = options?.nowMs ?? Date.now();
      if (entry.expiresAtMs !== null && nowMs >= entry.expiresAtMs) {
        return {
          ok: false,
          code: 'KEY_EXPIRED',
          keyId: parsed.keyId,
          message: `KeyId "${parsed.keyId}" has expired.`,
        };
      }

      const msg = buildHmacPayload(payload, options?.context);
      const expectedBuf = crypto.createHmac('sha256', entry.keyObject).update(msg).digest();
      const providedBuf = Buffer.from(parsed.signatureHex, 'hex');

      if (
        expectedBuf.length !== providedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        return {
          ok: false,
          code: 'SIGNATURE_MISMATCH',
          keyId: parsed.keyId,
          message: `HMAC-SHA256 signature verification failed for keyId "${parsed.keyId}".`,
        };
      }

      return {
        ok: true,
        keyId: entry.keyId,
        keyStatus: entry.status,
      };
    },

    rotate(nextActiveKey, options) {
      const retireTo = options?.retirePreviousActiveTo ?? 'VERIFY_ONLY';

      // Fail fast: rotating in an already-expired key would leave the new ring
      // with an expired primary (sign/verify both reject it) — reject upfront.
      if (
        typeof nextActiveKey.expiresAtMs === 'number' &&
        Number.isFinite(nextActiveKey.expiresAtMs) &&
        Date.now() >= nextActiveKey.expiresAtMs
      ) {
        throw new KeyRingError(
          'KEY_EXPIRED',
          `Cannot rotate in keyId "${nextActiveKey.keyId.trim()}" with an already-expired expiry.`
        );
      }

      const updatedEntries: KeyRingEntryInput[] = [];

      for (const existing of keyMap.values()) {
        updatedEntries.push({
          keyId: existing.keyId,
          secret: Buffer.from(existing.rawSecretCopyForRotation),
          status: existing.status === 'ACTIVE' ? retireTo : existing.status,
          ...(existing.createdAt ? { createdAt: existing.createdAt } : {}),
          ...(existing.expiresAtMs !== null ? { expiresAtMs: existing.expiresAtMs } : {}),
        });
      }

      updatedEntries.push({
        keyId: nextActiveKey.keyId,
        secret: nextActiveKey.secret,
        status: 'ACTIVE',
        ...(nextActiveKey.createdAt ? { createdAt: nextActiveKey.createdAt } : {}),
        ...(nextActiveKey.expiresAtMs !== undefined
          ? { expiresAtMs: nextActiveKey.expiresAtMs }
          : {}),
      });

      return createKeyRing({
        keys: updatedEntries,
        primarySigningKeyId: nextActiveKey.keyId.trim(),
        minSecretBytes,
      });
    },

    revokeKey(targetKeyId: string): KeyRing {
      const cleanId = targetKeyId.trim();
      if (!keyMap.has(cleanId)) {
        throw new KeyRingError('UNKNOWN_KEY_ID', `Cannot revoke unknown keyId "${cleanId}".`);
      }

      const updatedEntries: KeyRingEntryInput[] = [...keyMap.values()].map((existing) => ({
        keyId: existing.keyId,
        secret: Buffer.from(existing.rawSecretCopyForRotation),
        status: existing.keyId === cleanId ? 'REVOKED' : existing.status,
        ...(existing.createdAt ? { createdAt: existing.createdAt } : {}),
        ...(existing.expiresAtMs !== null ? { expiresAtMs: existing.expiresAtMs } : {}),
      }));

      const nextPrimary =
        resolvedPrimarySigningKeyId && resolvedPrimarySigningKeyId !== cleanId
          ? resolvedPrimarySigningKeyId
          : undefined;

      return createKeyRing({
        keys: updatedEntries,
        ...(nextPrimary ? { primarySigningKeyId: nextPrimary } : {}),
        minSecretBytes,
      });
    },

    listKeyMetadata,
    toJSON: toSafeSummary,
  };

  Object.defineProperty(ring, Symbol.for('nodejs.util.inspect.custom'), {
    enumerable: false,
    value: () => ({ KeyRing: toSafeSummary() }),
  });

  return Object.freeze(ring);
}

/**
 * Loads a KeyRing from an injected env map (`{ keys: [...], primarySigningKeyId? }`)
 * without reading `process.env` at module import time.
 */
export function createKeyRingFromEnv(
  env: Record<string, string | undefined>,
  envKey = 'V4_SIGNING_KEYRING_JSON',
  minSecretBytes = MIN_KEYRING_SECRET_BYTES
): KeyRing {
  const raw = env[envKey]?.trim();
  if (!raw) {
    throw new KeyRingError('EMPTY_KEYRING', `Environment variable "${envKey}" is missing.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new KeyRingError(
      'INVALID_KEYRING_JSON',
      `Environment variable "${envKey}" does not contain valid JSON.`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new KeyRingError(
      'INVALID_KEYRING_JSON',
      `Environment variable "${envKey}" must be a JSON object with a keys array.`
    );
  }
  const cfg = parsed as { keys?: KeyRingEntryInput[]; primarySigningKeyId?: string };
  return createKeyRing({
    keys: cfg.keys ?? [],
    ...(typeof cfg.primarySigningKeyId === 'string'
      ? { primarySigningKeyId: cfg.primarySigningKeyId }
      : {}),
    minSecretBytes,
  });
}
