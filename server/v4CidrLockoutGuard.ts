/**
 * AtithiOps V4 — Strict IPv4/IPv6 CIDR Matcher, Trusted-Proxy Extractor & Admin Self-Lockout Guard
 *
 * Security Invariants:
 *   1. Pure `node:net` + `bigint` bitmask arithmetic — ZERO regex IP parsing hacks.
 *   2. Supports `/0../32` (IPv4) and `/0../128` (IPv6), plus bidirectional IPv4-mapped IPv6
 *      (`::ffff:a.b.c.d` / `::ffff:xxxx:yyyy`) normalization.
 *   3. Rejects malformed, non-canonical (host bits set), leading-zero/zone-id CIDRs, and
 *      unrestricted `0.0.0.0/0` or `::/0` wildcards unless explicit override is passed.
 *   4. Spoof-proof `X-Forwarded-For` resolution: only strips trusted proxy hops right-to-left
 *      when the direct TCP peer (`remoteAddress`) belongs to `trustedProxies` — leftmost
 *      attacker-injected headers are ignored.
 *   5. `assertAdminIpNotLockedOut(currentAdminIp, proposedRules)` rejects any ACL update that
 *      would lock out the active admin session with explicit `422 SELF_LOCKOUT_PREVENTED`.
 */

import net from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';

const IPV4_MAX_PREFIX = 32;
const IPV6_MAX_PREFIX = 128;
const IPV4_BITS = 32n;
const IPV6_BITS = 128n;
const ALL_ONES_32 = (1n << 32n) - 1n;
const ALL_ONES_128 = (1n << 128n) - 1n;
const IPV4_MAPPED_PREFIX = 0xffffn << 32n;
const CONTROL_OR_WS_RE = /[\s\r\n\0\x00-\x1f\x7f]/;

export type IpFamily = 4 | 6;

export type CidrGuardErrorCode =
  | 'INVALID_IP_ADDRESS'
  | 'MALFORMED_CIDR'
  | 'NON_CANONICAL_CIDR'
  | 'WILDCARD_CIDR_FORBIDDEN'
  | 'SELF_LOCKOUT_PREVENTED';

export class CidrLockoutError extends Error {
  public readonly status: 400 | 422;
  public readonly code: CidrGuardErrorCode;

  constructor(status: 400 | 422, code: CidrGuardErrorCode, message: string) {
    super(message);
    this.name = 'CidrLockoutError';
    this.status = status;
    this.code = code;
  }
}

export interface ParsedIpAddress {
  readonly family: IpFamily;
  readonly value: bigint;
  readonly normalized: string;
  readonly isIpv4MappedIpv6: boolean;
  readonly unmappedIpv4Value: bigint | null;
  readonly unmappedIpv4Normalized: string | null;
}

export interface ParsedCidr {
  readonly family: IpFamily;
  readonly prefixLength: number;
  readonly networkValue: bigint;
  readonly maskValue: bigint;
  readonly canonical: string;
  readonly original: string;
}

export interface ParseCidrOptions {
  /** Permit wide-open `0.0.0.0/0` or `::/0` CIDRs (default: `false`). */
  readonly allowOpenAllZeroCidr?: boolean;
  /** Require host bits outside the prefix mask to be zero (default: `true`). */
  readonly requireCanonicalNetwork?: boolean;
}

export type AdminCidrRuleEffect = 'ALLOW' | 'DENY';

export interface AdminCidrRuleInput {
  readonly cidr: string;
  readonly effect?: AdminCidrRuleEffect;
  readonly enabled?: boolean;
  readonly label?: string;
}

export type ProposedRuleInput = string | AdminCidrRuleInput;

export interface AdminLockoutCheckResult {
  readonly allowed: true;
  readonly normalizedAdminIp: string;
  readonly matchedAllowCidrs: readonly string[];
  readonly parsedRules: readonly {
    readonly parsed: ParsedCidr;
    readonly effect: AdminCidrRuleEffect;
    readonly enabled: boolean;
    readonly label?: string;
  }[];
}

export interface ClientIpRequestLike {
  readonly headers: IncomingHttpHeaders | Readonly<Record<string, string | string[] | undefined>>;
  readonly socket?: { readonly remoteAddress?: string | null };
}

export interface ExtractClientIpOptions {
  /** CIDRs of trusted reverse proxies / load balancers permitted to supply `X-Forwarded-For`. */
  readonly trustedProxies?: readonly string[];
  /** Reject `0.0.0.0/0` in trustedProxies (default `false` pass-through to parseCidr). */
  readonly allowOpenAllZeroProxy?: boolean;
}

export interface ExtractedClientIpResult {
  readonly ok: true;
  readonly clientIp: string;
  readonly parsed: ParsedIpAddress;
  readonly directPeerIp: string;
  readonly usedForwardedFor: boolean;
}

export type ExtractedClientIpOutcome =
  | ExtractedClientIpResult
  | {
      readonly ok: false;
      readonly code: 'INVALID_PEER_IP' | 'MALFORMED_XFF_HOP';
      readonly reason: string;
    };

function maskForPrefix(bits: bigint, prefixLength: number): bigint {
  if (prefixLength === 0) return 0n;
  const shift = bits - BigInt(prefixLength);
  const full = bits === IPV4_BITS ? ALL_ONES_32 : ALL_ONES_128;
  return (full << shift) & full;
}

function parseIpv4ToBigInt(rawIp: string): bigint {
  if (!net.isIPv4(rawIp)) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid IPv4 address "${rawIp}".`);
  }
  const parts = rawIp.split('.');
  if (parts.length !== 4) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid IPv4 octet count in "${rawIp}".`);
  }
  let acc = 0n;
  for (const part of parts) {
    // Reject leading zeros (e.g., "010") that create octal ambiguity across parsers
    if (part.length === 0 || (part.length > 1 && part.startsWith('0'))) {
      throw new CidrLockoutError(
        400,
        'INVALID_IP_ADDRESS',
        `Leading zero / invalid octet "${part}" in IPv4 "${rawIp}".`
      );
    }
    let val = 0;
    for (let i = 0; i < part.length; i += 1) {
      const code = part.charCodeAt(i);
      if (code < 48 || code > 57) {
        throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Non-digit in IPv4 "${rawIp}".`);
      }
      val = val * 10 + (code - 48);
    }
    if (val < 0 || val > 255) {
      throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `IPv4 octet out of range in "${rawIp}".`);
    }
    acc = (acc << 8n) | BigInt(val);
  }
  return acc;
}

function formatIpv4FromBigInt(value: bigint): string {
  const b0 = Number((value >> 24n) & 0xffn);
  const b1 = Number((value >> 16n) & 0xffn);
  const b2 = Number((value >> 8n) & 0xffn);
  const b3 = Number(value & 0xffn);
  return `${b0}.${b1}.${b2}.${b3}`;
}

function parseHexHextet(token: string, rawIp: string): bigint {
  if (token.length === 0 || token.length > 4) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid IPv6 hextet "${token}" in "${rawIp}".`);
  }
  let val = 0;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    let digit: number;
    if (code >= 48 && code <= 57) {
      digit = code - 48;
    } else if (code >= 65 && code <= 70) {
      digit = code - 55;
    } else if (code >= 97 && code <= 102) {
      digit = code - 87;
    } else {
      throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid hex char in IPv6 "${rawIp}".`);
    }
    val = (val << 4) | digit;
  }
  return BigInt(val);
}

function parseIpv6ToBigInt(rawIp: string): bigint {
  if (!net.isIPv6(rawIp)) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid IPv6 address "${rawIp}".`);
  }
  if (rawIp.includes('%')) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `IPv6 zone identifiers are forbidden ("${rawIp}").`);
  }

  const doubleColonParts = rawIp.split('::');
  if (doubleColonParts.length > 2) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Multiple "::" compressions in "${rawIp}".`);
  }

  const parseSide = (side: string, allowEmbeddedIpv4: boolean): bigint[] => {
    if (side === '') return [];
    const tokens = side.split(':');
    const out: bigint[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (!allowEmbeddedIpv4 || i !== tokens.length - 1) {
          throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Misplaced embedded IPv4 in "${rawIp}".`);
        }
        const v4 = parseIpv4ToBigInt(tok);
        out.push((v4 >> 16n) & 0xffffn, v4 & 0xffffn);
      } else {
        out.push(parseHexHextet(tok, rawIp));
      }
    }
    return out;
  };

  let hextets: bigint[];
  if (doubleColonParts.length === 2) {
    const left = parseSide(doubleColonParts[0], false);
    const right = parseSide(doubleColonParts[1], true);
    const missing = 8 - (left.length + right.length);
    if (missing < 1) {
      throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid "::" expansion in "${rawIp}".`);
    }
    hextets = [...left, ...new Array<bigint>(missing).fill(0n), ...right];
  } else {
    hextets = parseSide(doubleColonParts[0], true);
    if (hextets.length !== 8) {
      throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Expected 8 IPv6 hextets in "${rawIp}".`);
    }
  }

  let acc = 0n;
  for (const h of hextets) {
    acc = (acc << 16n) | h;
  }
  return acc;
}

/**
 * Computes RFC 5952 canonical lowercase compressed text for a 128-bit IPv6 integer.
 */
function formatCanonicalIpv6(value: bigint): string {
  const high96 = value >> 32n;
  if (high96 === 0xffffn) {
    return `::ffff:${formatIpv4FromBigInt(value & ALL_ONES_32)}`;
  }

  const groups: number[] = [];
  for (let shift = 112n; shift >= 0n; shift -= 16n) {
    groups.push(Number((value >> shift) & 0xffffn));
  }

  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (curStart === -1) {
        curStart = i;
        curLen = 1;
      } else {
        curLen += 1;
      }
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(':');
  }

  const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
  const right = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(':');
  return `${left}::${right}`;
}

/**
 * Strictly parses an IPv4 or IPv6 address (including `::ffff:a.b.c.d`) using `node:net` + `bigint`.
 */
export function parseIpAddress(rawInput: unknown): ParsedIpAddress {
  if (typeof rawInput !== 'string') {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', 'IP address must be a string.');
  }
  const trimmed = rawInput.trim();
  if (!trimmed || CONTROL_OR_WS_RE.test(trimmed)) {
    throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Invalid or empty IP address "${rawInput}".`);
  }

  const ipVersion = net.isIP(trimmed);
  if (ipVersion === 4) {
    const value = parseIpv4ToBigInt(trimmed);
    return Object.freeze({
      family: 4,
      value,
      normalized: formatIpv4FromBigInt(value),
      isIpv4MappedIpv6: false,
      unmappedIpv4Value: null,
      unmappedIpv4Normalized: null,
    });
  }

  if (ipVersion === 6) {
    const value = parseIpv6ToBigInt(trimmed);
    const isMapped = (value >> 32n) === 0xffffn;
    const unmappedVal = isMapped ? value & ALL_ONES_32 : null;
    return Object.freeze({
      family: 6,
      value,
      normalized: formatCanonicalIpv6(value),
      isIpv4MappedIpv6: isMapped,
      unmappedIpv4Value: unmappedVal,
      unmappedIpv4Normalized: unmappedVal !== null ? formatIpv4FromBigInt(unmappedVal) : null,
    });
  }

  throw new CidrLockoutError(400, 'INVALID_IP_ADDRESS', `Unrecognized IP address "${rawInput}".`);
}

function parsePrefixLength(rawPrefix: string, maxPrefix: number, originalCidr: string): number {
  if (rawPrefix.length === 0) {
    throw new CidrLockoutError(400, 'MALFORMED_CIDR', `Empty prefix length in CIDR "${originalCidr}".`);
  }
  if (rawPrefix.length > 1 && rawPrefix.startsWith('0')) {
    throw new CidrLockoutError(
      400,
      'MALFORMED_CIDR',
      `Leading zeros in CIDR prefix "${rawPrefix}" are forbidden ("${originalCidr}").`
    );
  }
  let parsed = 0;
  for (let i = 0; i < rawPrefix.length; i += 1) {
    const code = rawPrefix.charCodeAt(i);
    if (code < 48 || code > 57) {
      throw new CidrLockoutError(400, 'MALFORMED_CIDR', `Non-numeric prefix length in "${originalCidr}".`);
    }
    parsed = parsed * 10 + (code - 48);
  }
  if (parsed < 0 || parsed > maxPrefix) {
    throw new CidrLockoutError(
      400,
      'MALFORMED_CIDR',
      `Prefix length /${parsed} out of range (0..${maxPrefix}) in "${originalCidr}".`
    );
  }
  return parsed;
}

/**
 * Strictly parses an IPv4 (`/0../32`) or IPv6 (`/0../128`) CIDR block.
 * Rejects malformed strings, host bits set (`non-canonical CIDR`), and
 * `0.0.0.0/0` or `::/0` unless `allowOpenAllZeroCidr: true`.
 */
export function parseCidr(rawCidr: unknown, options: ParseCidrOptions = {}): ParsedCidr {
  if (typeof rawCidr !== 'string') {
    throw new CidrLockoutError(400, 'MALFORMED_CIDR', 'CIDR entry must be a string.');
  }
  const trimmed = rawCidr.trim();
  if (!trimmed || CONTROL_OR_WS_RE.test(trimmed)) {
    throw new CidrLockoutError(400, 'MALFORMED_CIDR', `Invalid or empty CIDR "${rawCidr}".`);
  }

  const slashParts = trimmed.split('/');
  if (slashParts.length !== 2) {
    throw new CidrLockoutError(
      400,
      'MALFORMED_CIDR',
      `CIDR "${rawCidr}" must contain exactly one "/" prefix separator.`
    );
  }

  const [ipPart, prefixPart] = slashParts;
  let parsedIp: ParsedIpAddress;
  try {
    parsedIp = parseIpAddress(ipPart);
  } catch {
    throw new CidrLockoutError(400, 'MALFORMED_CIDR', `Invalid network address "${ipPart}" in CIDR "${rawCidr}".`);
  }

  const bits = parsedIp.family === 4 ? IPV4_BITS : IPV6_BITS;
  const maxPrefix = parsedIp.family === 4 ? IPV4_MAX_PREFIX : IPV6_MAX_PREFIX;
  const prefixLength = parsePrefixLength(prefixPart, maxPrefix, trimmed);

  if (prefixLength === 0 && !options.allowOpenAllZeroCidr) {
    throw new CidrLockoutError(
      400,
      'WILDCARD_CIDR_FORBIDDEN',
      `Unrestricted wildcard CIDR "${trimmed}" (/0) is forbidden without explicit override.`
    );
  }

  const maskValue = maskForPrefix(bits, prefixLength);
  const fullBits = parsedIp.family === 4 ? ALL_ONES_32 : ALL_ONES_128;
  const hostMask = fullBits ^ maskValue;
  const requireCanonical = options.requireCanonicalNetwork ?? true;

  if (requireCanonical && (parsedIp.value & hostMask) !== 0n) {
    const canonicalNet =
      parsedIp.family === 4
        ? `${formatIpv4FromBigInt(parsedIp.value & maskValue)}/${prefixLength}`
        : `${formatCanonicalIpv6(parsedIp.value & maskValue)}/${prefixLength}`;
    throw new CidrLockoutError(
      400,
      'NON_CANONICAL_CIDR',
      `Non-canonical CIDR "${trimmed}" has non-zero host bits (expected "${canonicalNet}").`
    );
  }

  const networkValue = parsedIp.value & maskValue;
  const canonicalNetworkStr =
    parsedIp.family === 4 ? formatIpv4FromBigInt(networkValue) : formatCanonicalIpv6(networkValue);

  return Object.freeze({
    family: parsedIp.family,
    prefixLength,
    networkValue,
    maskValue,
    canonical: `${canonicalNetworkStr}/${prefixLength}`,
    original: trimmed,
  });
}

/**
 * Checks whether an IP address (string or `ParsedIpAddress`) falls within a parsed CIDR block.
 * Seamlessly bridges IPv4-mapped IPv6 (`::ffff:a.b.c.d`) <-> IPv4 CIDRs and vice-versa.
 */
export function isIpInCidr(
  ipInput: string | ParsedIpAddress,
  cidrInput: string | ParsedCidr,
  options: ParseCidrOptions = {}
): boolean {
  const parsedIp = typeof ipInput === 'string' ? parseIpAddress(ipInput) : ipInput;
  const cidr = typeof cidrInput === 'string' ? parseCidr(cidrInput, options) : cidrInput;

  if (parsedIp.family === cidr.family) {
    return (parsedIp.value & cidr.maskValue) === cidr.networkValue;
  }

  // IPv4-mapped IPv6 address (e.g. ::ffff:203.0.113.5) checked against IPv4 CIDR
  if (parsedIp.family === 6 && parsedIp.isIpv4MappedIpv6 && parsedIp.unmappedIpv4Value !== null && cidr.family === 4) {
    return (parsedIp.unmappedIpv4Value & cidr.maskValue) === cidr.networkValue;
  }

  // Plain IPv4 address checked against IPv4-mapped IPv6 CIDR (e.g. ::ffff:203.0.113.0/120)
  if (parsedIp.family === 4 && cidr.family === 6) {
    const mappedV6Value = IPV4_MAPPED_PREFIX | parsedIp.value;
    return (mappedV6Value & cidr.maskValue) === cidr.networkValue;
  }

  return false;
}

/**
 * Extracts authoritative client IP from a request using rightmost-trusted-proxy traversal.
 * Never trusts `X-Forwarded-For` when `socket.remoteAddress` is missing or not a trusted proxy.
 */
export function extractClientIpFromRequest(
  req: ClientIpRequestLike,
  options: ExtractClientIpOptions = {}
): ExtractedClientIpOutcome {
  const rawPeer = req?.socket?.remoteAddress?.trim() ?? '';
  if (!rawPeer) {
    return {
      ok: false,
      code: 'INVALID_PEER_IP',
      reason: 'Missing TCP socket remoteAddress.',
    };
  }

  let peerIp: ParsedIpAddress;
  try {
    peerIp = parseIpAddress(rawPeer);
  } catch {
    return {
      ok: false,
      code: 'INVALID_PEER_IP',
      reason: `Invalid TCP socket remoteAddress "${rawPeer}".`,
    };
  }

  const trustedProxyCidrs = (options.trustedProxies ?? []).map((cidr) =>
    parseCidr(cidr, { allowOpenAllZeroCidr: options.allowOpenAllZeroProxy ?? false })
  );

  const isPeerTrustedProxy = trustedProxyCidrs.some((cidr) => isIpInCidr(peerIp, cidr));
  if (!isPeerTrustedProxy) {
    return {
      ok: true,
      clientIp: peerIp.unmappedIpv4Normalized ?? peerIp.normalized,
      parsed: peerIp,
      directPeerIp: peerIp.normalized,
      usedForwardedFor: false,
    };
  }

  const rawXff = req.headers?.['x-forwarded-for'];
  const xffHeaderList = Array.isArray(rawXff) ? rawXff : typeof rawXff === 'string' ? [rawXff] : [];
  const xffTokens = xffHeaderList
    .flatMap((line) => line.split(','))
    .map((tok) => tok.trim())
    .filter((tok) => tok.length > 0);

  if (xffTokens.length === 0) {
    return {
      ok: true,
      clientIp: peerIp.unmappedIpv4Normalized ?? peerIp.normalized,
      parsed: peerIp,
      directPeerIp: peerIp.normalized,
      usedForwardedFor: false,
    };
  }

  // Walk X-Forwarded-For from rightmost to leftmost; skip trusted proxies,
  // stop at the FIRST (rightmost) untrusted hop — immune to attacker leftmost spoofing.
  for (let i = xffTokens.length - 1; i >= 0; i -= 1) {
    const hopRaw = xffTokens[i];
    let hopParsed: ParsedIpAddress;
    try {
      hopParsed = parseIpAddress(hopRaw);
    } catch {
      return {
        ok: false,
        code: 'MALFORMED_XFF_HOP',
        reason: `Malformed IP hop "${hopRaw}" encountered in X-Forwarded-For chain.`,
      };
    }

    const isTrustedHop = trustedProxyCidrs.some((cidr) => isIpInCidr(hopParsed, cidr));
    if (!isTrustedHop) {
      return {
        ok: true,
        clientIp: hopParsed.unmappedIpv4Normalized ?? hopParsed.normalized,
        parsed: hopParsed,
        directPeerIp: peerIp.normalized,
        usedForwardedFor: true,
      };
    }
  }

  // Every hop in the chain belonged to trusted proxies; use leftmost trusted hop cleanly.
  const leftmost = parseIpAddress(xffTokens[0]);
  return {
    ok: true,
    clientIp: leftmost.unmappedIpv4Normalized ?? leftmost.normalized,
    parsed: leftmost,
    directPeerIp: peerIp.normalized,
    usedForwardedFor: true,
  };
}

/**
 * Self-lockout prevention check: validates every proposed CIDR rule strictly AND guarantees
 * `currentAdminIp` remains permitted after applying `proposedRules`.
 * Throws `CidrLockoutError(422, 'SELF_LOCKOUT_PREVENTED', ...)` whenever the admin IP
 * would be blocked or zero active ALLOW rules remain.
 */
export function assertAdminIpNotLockedOut(
  currentAdminIp: string,
  proposedRules: readonly ProposedRuleInput[],
  options: ParseCidrOptions = {}
): AdminLockoutCheckResult {
  let adminIp: ParsedIpAddress;
  try {
    adminIp = parseIpAddress(currentAdminIp);
  } catch {
    throw new CidrLockoutError(
      422,
      'SELF_LOCKOUT_PREVENTED',
      'Cannot verify admin IP reachability: currentAdminIp is missing or invalid.'
    );
  }

  if (!Array.isArray(proposedRules)) {
    throw new CidrLockoutError(400, 'MALFORMED_CIDR', 'proposedRules must be an array.');
  }

  const parsedRules = proposedRules.map((item) => {
    const rawCidr = typeof item === 'string' ? item : item?.cidr;
    const effect: AdminCidrRuleEffect =
      typeof item === 'string' ? 'ALLOW' : item?.effect === 'DENY' ? 'DENY' : 'ALLOW';
    const enabled = typeof item === 'string' ? true : (item?.enabled ?? true);
    const label = typeof item === 'string' ? undefined : item?.label;
    const parsed = parseCidr(rawCidr, options);
    return Object.freeze({
      parsed,
      effect,
      enabled,
      ...(label !== undefined ? { label } : {}),
    });
  });

  const enabledAllowRules = parsedRules.filter((r) => r.enabled && r.effect === 'ALLOW');
  if (enabledAllowRules.length === 0) {
    throw new CidrLockoutError(
      422,
      'SELF_LOCKOUT_PREVENTED',
      'Proposed ACL has zero enabled ALLOW CIDR rules and would lock out all admins.'
    );
  }

  const matchingDeny = parsedRules.find(
    (r) => r.enabled && r.effect === 'DENY' && isIpInCidr(adminIp, r.parsed, options)
  );
  if (matchingDeny) {
    throw new CidrLockoutError(
      422,
      'SELF_LOCKOUT_PREVENTED',
      `Proposed DENY rule "${matchingDeny.parsed.canonical}" matches current admin IP "${adminIp.normalized}".`
    );
  }

  const matchedAllowCidrs = enabledAllowRules
    .filter((r) => isIpInCidr(adminIp, r.parsed, options))
    .map((r) => r.parsed.canonical);

  if (matchedAllowCidrs.length === 0) {
    throw new CidrLockoutError(
      422,
      'SELF_LOCKOUT_PREVENTED',
      `Current admin IP "${adminIp.normalized}" does not match any enabled ALLOW rule in proposed ACL.`
    );
  }

  return Object.freeze({
    allowed: true,
    normalizedAdminIp: adminIp.unmappedIpv4Normalized ?? adminIp.normalized,
    matchedAllowCidrs: Object.freeze(matchedAllowCidrs),
    parsedRules: Object.freeze(parsedRules),
  });
}
