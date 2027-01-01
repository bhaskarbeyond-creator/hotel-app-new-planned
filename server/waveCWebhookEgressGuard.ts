/**
 * Wave C — webhook egress guard (post-DNS SSRF protection).
 *
 * Audit finding P0-4: `webhook_endpoints.target_url` only enforced `~ '^https://'`
 * (033u `:123`), so an operator could point a webhook at `https://127.0.0.1/…`,
 * `https://[::1]/…`, `https://169.254.169.254/latest/meta-data/`, an RFC1918 address, or embed
 * `user:pass@` credentials; and a `3xx` response could bounce the fetch anywhere.
 *
 * Two layers, deliberately split:
 *   1. `033z_webhook_egress_guard.sql` — string-level checks inside PostgreSQL (scheme, credentials,
 *      IP literals, internal suffixes) plus a per-tenant host allowlist. It cannot resolve DNS.
 *   2. this module — the pre-flight the *dispatcher* must run immediately before every request and
 *      every redirect hop: it resolves the host, rejects any private / loopback / link-local /
 *      metadata / unique-local / IPv4-mapped address, pins the vetted addresses, and caps redirects.
 *
 * Fail-closed: any resolver error, empty answer, or unrecognised address shape is a rejection.
 * No network is touched at import time and the resolver is injectable for offline tests.
 */

import { promises as dnsPromises } from 'node:dns';
import { isIP } from 'node:net';

export const WAVE_C_WEBHOOK_MAX_REDIRECTS = 2;

export type WaveCWebhookEgressCode =
  | 'WEBHOOK_TARGET_INVALID_URL'
  | 'WEBHOOK_TARGET_SCHEME_FORBIDDEN'
  | 'WEBHOOK_TARGET_CREDENTIALS_FORBIDDEN'
  | 'WEBHOOK_TARGET_IP_LITERAL_FORBIDDEN'
  | 'WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN'
  | 'WEBHOOK_TARGET_HOST_FORBIDDEN'
  | 'WEBHOOK_TARGET_NOT_ALLOWLISTED'
  | 'WEBHOOK_TARGET_PRIVATE_ADDRESS'
  | 'WEBHOOK_TARGET_DNS_FAILED'
  | 'WEBHOOK_REDIRECT_LIMIT_EXCEEDED'
  | 'WEBHOOK_REDIRECT_INVALID';

export interface WaveCWebhookDnsEntry {
  address: string;
  family: number;
}

export interface WaveCWebhookEgressOptions {
  /** Exact host or `*.suffix` entries. Empty/absent = no allowlist (only blocklist applies). */
  allowlist?: readonly string[];
  /** Maximum number of redirect hops that may be followed. Default 2, hard cap 2. */
  maxRedirects?: number;
  /** Textual `https` only; kept for tests that must prove `http` is refused. */
  allowHttp?: boolean;
  /** Injectable resolver (defaults to `dns.lookup(..., { all: true })`). */
  lookup?: (hostname: string) => Promise<WaveCWebhookDnsEntry[]>;
}

export interface WaveCWebhookEgressSuccess {
  ok: true;
  /** Canonicalised absolute URL (no credentials, https, allowlisted host). */
  url: URL;
  hostname: string;
  /** The exact addresses that were vetted — the dispatcher MUST dial one of these. */
  pinned: WaveCWebhookDnsEntry[];
}

export interface WaveCWebhookEgressFailure {
  ok: false;
  code: WaveCWebhookEgressCode;
  error: string;
  status: number;
}

export type WaveCWebhookEgressResult = WaveCWebhookEgressSuccess | WaveCWebhookEgressFailure;

/** Internal-only suffixes mirrored from `033z` `wave_c_webhook_host()`. */
const BLOCKED_HOST_SUFFIXES = [
  'localhost',
  'local',
  'localdomain',
  'internal',
  'intranet',
  'invalid',
  'test',
  'example',
  'onion',
  'home.arpa',
  'in-addr.arpa',
  'ip6.arpa',
] as const;

const BLOCKED_EXACT_HOSTS = new Set(['metadata.google.internal', 'metadata.goog', 'instance-data']);

function fail(code: WaveCWebhookEgressCode, error: string, status = 422): WaveCWebhookEgressFailure {
  return { ok: false, code, error, status };
}

/** True when `hostname` is an internal/metadata name that must never be dialled. */
export function isWaveCBlockedWebhookHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  return BLOCKED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** `host` (exact) or `*.suffix` allowlist matching, mirroring the SQL guard. */
export function isWaveCWebhookHostAllowed(hostname: string, allowlist: readonly string[] | undefined): boolean {
  if (!allowlist || allowlist.length === 0) return true;
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  return allowlist.some((entry) => {
    const pattern = entry.trim().toLowerCase().replace(/\.$/, '');
    if (!pattern) return false;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      return host.endsWith(`.${suffix}`) && host.length > suffix.length + 1;
    }
    return host === pattern;
  });
}

function parseIpv4(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

/** Any IPv4 address that must never be reachable from an outbound webhook. */
export function isWaveCBlockedIpv4(address: string): boolean {
  const octets = parseIpv4(address);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // RFC1918
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local, incl. 169.254.169.254 metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 + 192.0.2.0/24 TEST-NET
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51) return true; // TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function expandIpv6(address: string): number[] | null {
  let text = address.trim().toLowerCase();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  const zoneIndex = text.indexOf('%');
  if (zoneIndex >= 0) text = text.slice(0, zoneIndex);
  // Embedded dotted-quad tail (e.g. ::ffff:127.0.0.1) -> two hextets.
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = parseIpv4(tail);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (head.length + rest.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (groups.length !== 8) return null;
  const words: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    words.push(parseInt(group, 16));
  }
  return words;
}

/** Any IPv6 address that must never be reachable from an outbound webhook. */
export function isWaveCBlockedIpv6(address: string): boolean {
  const words = expandIpv6(address);
  if (!words) return false;
  const [w0, w1, w2, w3, w4, w5, w6, w7] = words;
  const allZeroPrefix = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0;
  if (allZeroPrefix && w5 === 0 && w6 === 0 && w7 === 0) return true; // :: unspecified
  if (allZeroPrefix && w5 === 0 && w6 === 0 && w7 === 1) return true; // ::1 loopback
  if (allZeroPrefix && w5 === 0xffff) {
    // IPv4-mapped (::ffff:0:0/96) and IPv4-translated (::ffff:0:0:0/96)
    const v4 = `${w6 >> 8}.${w6 & 0xff}.${w7 >> 8}.${w7 & 0xff}`;
    return isWaveCBlockedIpv4(v4);
  }
  if (w0 === 0x64 && w1 === 0xff9b) {
    // 64:ff9b::/96 NAT64 — the embedded IPv4 decides.
    const v4 = `${w6 >> 8}.${w6 & 0xff}.${w7 >> 8}.${w7 & 0xff}`;
    return isWaveCBlockedIpv4(v4);
  }
  if (w0 === 0x2002) {
    // 6to4 embeds an IPv4 address in the first 32 bits after the prefix.
    const v4 = `${w1 >> 8}.${w1 & 0xff}.${w2 >> 8}.${w2 & 0xff}`;
    return isWaveCBlockedIpv4(v4);
  }
  if ((w0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((w0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((w0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (w0 === 0x2001 && w1 === 0x0db8) return true; // documentation
  if (w0 === 0x2001 && w1 === 0x0000) return true; // Teredo 2001::/32 — embeds an obfuscated IPv4
  return false;
}

/** True for any address (v4 or v6) that must never be dialled. Unknown shapes fail closed. */
export function isWaveCBlockedWebhookAddress(address: string): boolean {
  const trimmed = address.trim();
  if (!trimmed) return true;
  const family = isIP(trimmed.startsWith('[') ? trimmed.slice(1, -1) : trimmed);
  if (family === 4) return isWaveCBlockedIpv4(trimmed);
  if (family === 6) return isWaveCBlockedIpv6(trimmed);
  return true; // not an address at all -> refuse
}

function normaliseAllowlist(allowlist: readonly string[] | undefined): string[] | undefined {
  if (!allowlist) return undefined;
  return allowlist.map((entry) => entry.trim().toLowerCase()).filter((entry) => entry.length > 0);
}

async function defaultLookup(hostname: string): Promise<WaveCWebhookDnsEntry[]> {
  const records = await dnsPromises.lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({ address: record.address, family: record.family }));
}

/**
 * Validates a webhook target **and** resolves it, returning the vetted, pinned addresses.
 * The caller must connect to one of `pinned`, never re-resolve (DNS-rebinding defence).
 */
export async function assessWaveCWebhookTarget(
  rawUrl: string,
  options: WaveCWebhookEgressOptions = {}
): Promise<WaveCWebhookEgressResult> {
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!raw) return fail('WEBHOOK_TARGET_INVALID_URL', 'Webhook target URL is required');

  const allowHttp = options.allowHttp === true;
  // Scheme is decided on the raw string first, so a scheme-less or relative target can never be
  // silently resolved against anything.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw);
  if (!scheme) {
    return fail('WEBHOOK_TARGET_SCHEME_FORBIDDEN', 'Webhook target must be an absolute https URL');
  }
  const protocol = scheme[1].toLowerCase();
  if (protocol !== 'https' && !(allowHttp && protocol === 'http')) {
    return fail('WEBHOOK_TARGET_SCHEME_FORBIDDEN', 'Webhook target must use https');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail('WEBHOOK_TARGET_INVALID_URL', 'Webhook target must be an absolute URL');
  }
  if (url.username || url.password) {
    return fail('WEBHOOK_TARGET_CREDENTIALS_FORBIDDEN', 'Webhook target must not embed credentials');
  }

  const hostname = url.hostname.toLowerCase();
  if (!hostname) return fail('WEBHOOK_TARGET_HOST_FORBIDDEN', 'Webhook target host is required');

  // Bracketed IPv6 literal or bare IPv4/IPv6 literal: never allowed, resolution is mandatory.
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (isIP(bare) !== 0) {
    return fail('WEBHOOK_TARGET_IP_LITERAL_FORBIDDEN', 'Webhook target must be a DNS name, never an IP literal');
  }
  if (isWaveCBlockedWebhookHostname(hostname)) {
    return fail('WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN', 'Webhook target must not address internal or metadata hosts');
  }

  const allowlist = normaliseAllowlist(options.allowlist);
  if (!isWaveCWebhookHostAllowed(hostname, allowlist)) {
    return fail('WEBHOOK_TARGET_NOT_ALLOWLISTED', 'Webhook target host is not on the tenant allowlist', 403);
  }
  if (url.port && !/^(443|80|8443)$/.test(url.port)) {
    // Only well-known outbound ports; arbitrary ports are a lateral-movement vector.
    return fail('WEBHOOK_TARGET_HOST_FORBIDDEN', 'Webhook target port is not permitted');
  }

  const lookup = options.lookup ?? defaultLookup;
  let records: WaveCWebhookDnsEntry[];
  try {
    records = await lookup(hostname);
  } catch {
    return fail('WEBHOOK_TARGET_DNS_FAILED', 'Webhook target host could not be resolved');
  }
  if (!Array.isArray(records) || records.length === 0) {
    return fail('WEBHOOK_TARGET_DNS_FAILED', 'Webhook target host did not resolve to any address');
  }
  // A single private answer poisons the whole target (round-robin rebinding defence).
  for (const record of records) {
    if (isWaveCBlockedWebhookAddress(record.address)) {
      return fail(
        'WEBHOOK_TARGET_PRIVATE_ADDRESS',
        'Webhook target resolves to a private, loopback, link-local or metadata address'
      );
    }
  }

  return {
    ok: true,
    url,
    hostname,
    pinned: records.map((record) => ({ address: record.address, family: record.family })),
  };
}

/**
 * Resolves and vets a redirect hop. `hop` is 1-based; anything beyond `maxRedirects`
 * (default 2, hard-capped at 2) is refused, and the hop target is fully re-vetted —
 * a 3xx can never be used to reach an address the initial check blocked.
 */
export async function assessWaveCWebhookRedirect(input: {
  location: string;
  hop: number;
  options?: WaveCWebhookEgressOptions;
}): Promise<WaveCWebhookEgressResult> {
  const options = input.options ?? {};
  const maxRedirects = Math.min(
    WAVE_C_WEBHOOK_MAX_REDIRECTS,
    Math.max(0, options.maxRedirects ?? WAVE_C_WEBHOOK_MAX_REDIRECTS)
  );
  if (!Number.isSafeInteger(input.hop) || input.hop < 1) {
    return fail('WEBHOOK_REDIRECT_INVALID', 'Redirect hop index must be a positive integer');
  }
  if (input.hop > maxRedirects) {
    return fail(
      'WEBHOOK_REDIRECT_LIMIT_EXCEEDED',
      `Webhook target exceeded the ${maxRedirects}-hop redirect limit`,
      502
    );
  }
  const raw = typeof input.location === 'string' ? input.location.trim() : '';
  if (!raw) return fail('WEBHOOK_REDIRECT_INVALID', 'Redirect target is missing a Location header', 502);
  return assessWaveCWebhookTarget(raw, options);
}

/** Structured log/audit payload for a refused egress attempt (never includes the full URL body). */
export function describeWaveCWebhookRejection(failure: WaveCWebhookEgressFailure): Record<string, unknown> {
  return {
    ok: false,
    code: failure.code,
    error: failure.error,
    status: failure.status,
    layer: 'webhook_egress_guard',
  };
}
