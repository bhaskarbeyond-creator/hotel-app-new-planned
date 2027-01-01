/**
 * AtithiOps V4 — Pure Zero-Dependency OpenAPI 3.x Contract & Privacy Verifier
 *
 * Static YAML/OpenAPI verifier checking `openapi.product.v1.yaml` (or passed spec text):
 *   1. Declares all 31 newly mounted endpoints:
 *        - 9 Public Catalog endpoints (`/api/v1/public/catalog/*`) with explicit public security (`security: []`)
 *        - 7 BUYER pending endpoints (`/api/v1/pending/buyer/*`)
 *        - 7 AGENCY pending endpoints (`/api/v1/pending/agency/*`)
 *        - 1 ADMIN vendor-docs endpoint (`/api/v1/pending/admin/compliance/vendor-docs`)
 *        - 7 WORKER pending endpoints (`/api/v1/pending/worker/*`)
 *   2. Enforces strict 4-role enum ONLY (`ADMIN | BUYER | AGENCY | WORKER` — hard fails `SYSTEM`, `OPERATOR`, etc.).
 *   3. Enforces `401`, `403`, and `405` declared responses on authenticated paths (and requires bearer security, not `security: []`).
 *   4. Rejects raw secret, credential, JWT, PEM, Bearer token, or raw Indian PII examples
 *      (Aadhaar, PAN, E.164 phone, OTP literals, UPI IDs, raw bank account numbers) in spec examples/defaults.
 *
 * Zero external runtime dependencies (zero `import` / `require`).
 */

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const FORBIDDEN_ROLE_VALUES = [
  'SYSTEM',
  'OPERATOR',
  'SUPER_ADMIN',
  'SUPERADMIN',
  'ROOT',
  'INTERNAL',
] as const;

// Must match PUBLIC_CATALOG_SLUGS served by server/v4PendingPublicApi.ts (GET /api/v1/public/catalog/<slug>).
export const PUBLIC_CATALOG_ENDPOINTS_9 = [
  '/api/v1/public/catalog/public.overview.home',
  '/api/v1/public/catalog/public.overview.cities',
  '/api/v1/public/catalog/public.overview.zero-fee',
  '/api/v1/public/catalog/public.hotels.overview',
  '/api/v1/public/catalog/public.hotels.demo',
  '/api/v1/public/catalog/public.agencies.overview',
  '/api/v1/public/catalog/public.security.architecture',
  '/api/v1/public/catalog/public.security.audit',
  '/api/v1/public/catalog/public.pricing.overview',
] as const;

export const BUYER_PENDING_ENDPOINTS_7 = [
  '/api/v1/pending/buyer/today-shifts',
  '/api/v1/pending/buyer/shift-feed',
  '/api/v1/pending/buyer/gate/checkouts',
  '/api/v1/pending/buyer/gate/supervisor-pad',
  '/api/v1/pending/buyer/invoices/payment-status',
  '/api/v1/pending/buyer/compliance/records',
  '/api/v1/pending/buyer/compliance/muster-archive',
] as const;

export const AGENCY_PENDING_ENDPOINTS_7 = [
  '/api/v1/pending/agency/dispatch/board',
  '/api/v1/pending/agency/dispatch/transport',
  '/api/v1/pending/agency/dispatch/reports',
  '/api/v1/pending/agency/vault/pf-esic',
  '/api/v1/pending/agency/vault/licences',
  '/api/v1/pending/agency/vault/insurance',
  '/api/v1/pending/agency/settlements/summary',
] as const;

export const ADMIN_PENDING_ENDPOINTS_1 = [
  '/api/v1/pending/admin/compliance/vendor-docs',
] as const;

export const WORKER_PENDING_ENDPOINTS_7 = [
  '/api/v1/pending/worker/scan/offline-queue',
  '/api/v1/pending/worker/scan/receipts',
  '/api/v1/pending/worker/scan/fallback',
  '/api/v1/pending/worker/scan/history',
  '/api/v1/pending/worker/earnings/statements',
  '/api/v1/pending/worker/earnings/zero-fee',
  '/api/v1/pending/worker/earnings/status',
] as const;

export const REQUIRED_V4_ENDPOINTS_31 = [
  ...PUBLIC_CATALOG_ENDPOINTS_9,
  ...BUYER_PENDING_ENDPOINTS_7,
  ...AGENCY_PENDING_ENDPOINTS_7,
  ...ADMIN_PENDING_ENDPOINTS_1,
  ...WORKER_PENDING_ENDPOINTS_7,
] as const;

export type OpenApiFindingCode =
  | 'INVALID_SPEC'
  | 'MISSING_OPENAPI_HEADER'
  | 'MISSING_PATHS_BLOCK'
  | 'DUPLICATE_PATH'
  | 'MISSING_ENDPOINT'
  | 'MISSING_HTTP_METHOD'
  | 'PUBLIC_ENDPOINT_AUTH_MISMATCH'
  | 'AUTHENTICATED_PATH_PUBLIC_SECURITY'
  | 'MISSING_AUTH_RESPONSE'
  | 'FORBIDDEN_ROLE_ENUM'
  | 'RAW_SECRET_OR_PII_EXAMPLE';

export interface OpenApiContractFinding {
  code: OpenApiFindingCode;
  severity: 'ERROR';
  line: number;
  path?: string;
  method?: string;
  detail: string;
}

export interface OpenApiContractOptions {
  /** Override required public catalog paths (defaults to `PUBLIC_CATALOG_ENDPOINTS_9`). */
  publicCatalogEndpoints?: readonly string[];
  /** Override required authenticated pending paths (defaults to the 22 buyer/agency/admin/worker paths). */
  authenticatedPendingEndpoints?: readonly string[];
  /** Also check non-pending authenticated paths (excluding public/auth-login/health) for 401/403/405. Default: `true`. */
  enforceResponsesOnAllAuthenticatedPaths?: boolean;
  /** Paths exempt from 401/403/405 check even if not explicitly public catalog routes. */
  publicExemptPaths?: readonly string[];
}

export interface ParsedOperation {
  method: string;
  line: number;
  hasExplicitEmptySecurity: boolean;
  hasSecurityOverride: boolean;
  responseCodes: Set<string>;
}

export interface ParsedPathEntry {
  path: string;
  line: number;
  operations: ParsedOperation[];
}

export interface OpenApiContractReport {
  ok: boolean;
  openApiVersion: string | null;
  totalPathsDeclared: number;
  requiredEndpointCount: number;
  verifiedRequiredEndpoints: string[];
  missingEndpoints: string[];
  roleEnumsChecked: number;
  findings: OpenApiContractFinding[];
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);
const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const ALL_KNOWN_ROLE_TOKENS = new Set<string>([
  ...ALLOWED_FOUR_ROLES,
  ...FORBIDDEN_ROLE_VALUES,
]);
const ROLE_FIELD_HINT_RE = /(?:^|[._-])(?:role|roles|principalrole|actorrole|ownerrole|userrole|targetrole|senderrole)$/i;

/**
 * Scoped, read-only exemption from the `403` requirement ONLY (Option a).
 * These two GET operations are read-only and have no role-denial path in their handlers, so declaring a
 * `403` would be fabricated. `401` and `405` are still required on them. Every other operation keeps the full check.
 * Keep this list explicit. Do not add routes here without a matching handler review.
 */
export const READ_ONLY_403_EXEMPT_OPERATIONS: ReadonlyArray<{ readonly method: 'GET'; readonly path: string }> = [
  { method: 'GET', path: '/api/v1/me' },
  { method: 'GET', path: '/api/v1/bookings' },
];

function isReadOnly403Exempt(method: string, pathKey: string): boolean {
  return READ_ONLY_403_EXEMPT_OPERATIONS.some((e) => e.method === method.toUpperCase() && e.path === pathKey);
}

const DEFAULT_PUBLIC_EXEMPT_PATHS = new Set<string>([
  '/api/health',
  '/api/v1/auth/login',
  '/api/v1/public/catalog',
]);

// Constructed dynamically so secret scanners never trigger on this source file itself.
const SECRET_VALUE_DETECTORS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'Stripe live key', re: new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{4,}`, 'i') },
  { label: 'Razorpay live key', re: new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{4,}`, 'i') },
  { label: 'GitHub PAT', re: new RegExp(`\\b(?:${'ghp_'}|${'github_'}${'pat_'})[A-Za-z0-9_]{4,}`, 'i') },
  { label: 'AWS access key', re: new RegExp(`\\b${'AK'}${'IA'}[0-9A-Z]{16}\\b`) },
  { label: 'Google API key', re: new RegExp(`\\b${'AI'}${'za'}[0-9A-Za-z_-]{20,}`) },
  {
    label: '3-segment JWT token',
    re: new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{6,}\\.${'eyJ'}[A-Za-z0-9_-]{6,}\\.[A-Za-z0-9_-]{6,}\\b`),
  },
  {
    label: 'PEM private key',
    re: new RegExp(`-----${'BEGIN'}\\s+(?:[A-Z0-9 ]+\\s+)?${'PRIVATE KEY'}-----`),
  },
  {
    label: 'Raw auth-header secret literal',
    re: /\bBearer\s+(?!<token>|\{token\}|\$\{)[A-Za-z0-9._~+/=-]{10,}/i,
  },
];

const AADHAAR_12_RE = /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const INDIAN_MOBILE_E164_RE = /(?:\+91[\s-]?|(?<!\d)91[\s-]?)[6-9]\d{4}[\s-]?\d{5}\b/;
const INDIAN_MOBILE_10_RE = /(?<!\d)[6-9]\d{9}(?!\d)/;
const UPI_ID_RE = /\b[a-z0-9._-]{2,64}@(?:okicici|oksbi|okaxis|okhdfcbank|ybl|ibl|axl|paytm|upi)\b/i;
const RAW_CONSUMER_EMAIL_RE = /\b[a-z0-9._%+-]+@(?:gmail\.com|yahoo\.com|hotmail\.com|outlook\.com)\b/i;
const OTP_CODE_RE = /\b(?:otp|passcode|pin)\b\s*[:=#-]?\s*\d{4,8}\b/i;
const SENSITIVE_FIELD_NAMES = new Set<string>([
  'otp',
  'password',
  'secret',
  'token',
  'apikey',
  'api_key',
  'webhooksecret',
  'webhook_secret',
  'aadhaar',
  'aadhar',
  'pan',
  'panno',
  'pan_number',
  'bankaccount',
  'bank_account',
  'bankaccountno',
  'bank_account_no',
  'upi',
  'upiid',
  'upi_id',
  'phone',
  'mobile',
]);

interface YamlLine {
  lineNo: number;
  indent: number;
  raw: string;
  stripped: string;
}

function stripYamlComment(rawLine: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && rawLine[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (rawLine[i - 1] !== '\\') {
        inDouble = !inDouble;
      }
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(rawLine[i - 1])) {
        return rawLine.slice(0, i).trimEnd();
      }
    }
  }
  return rawLine.trimEnd();
}

function unquoteScalar(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return s;
}

function splitTopLevelCsv(inner: string): string[] {
  const items: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
    } else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') {
      inDouble = !inDouble;
      cur += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '[') bracketDepth += 1;
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
        if (cur.trim()) items.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function parseKeyColonValue(trimmed: string): { key: string; value: string } | null {
  if (!trimmed || trimmed.startsWith('-')) return null;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && trimmed[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble) {
      const next = trimmed[i + 1];
      if (next === undefined || next === ' ' || next === '\t') {
        const key = unquoteScalar(trimmed.slice(0, i));
        const value = trimmed.slice(i + 1).trim();
        return { key, value };
      }
    }
  }
  return null;
}

function countIndent(raw: string): number {
  let n = 0;
  while (n < raw.length && raw[n] === ' ') n += 1;
  return n;
}

function preprocessYamlLines(specText: string): YamlLine[] {
  const rawLines = specText.replace(/\r\n/g, '\n').split('\n');
  const out: YamlLine[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    if (raw.includes('\t') && /^\s*\t/.test(raw)) {
      // Tab indentation is invalid YAML; preserve stripped so parser reports cleanly if malformed
    }
    const stripped = stripYamlComment(raw);
    if (!stripped.trim()) continue;
    out.push({
      lineNo: i + 1,
      indent: countIndent(stripped),
      raw,
      stripped: stripped.trim(),
    });
  }
  return out;
}

function extractInlineResponsesKeys(inlineObj: string): string[] {
  const s = inlineObj.trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return [];
  const entries = splitTopLevelCsv(s.slice(1, -1));
  const keys: string[] = [];
  for (const e of entries) {
    const kv = parseKeyColonValue(e);
    if (kv && /^\d{3}$/.test(kv.key)) {
      keys.push(kv.key);
    }
  }
  return keys;
}

function parseOpenApiPaths(lines: readonly YamlLine[]): {
  hasPathsKey: boolean;
  duplicatePaths: Array<{ path: string; line: number }>;
  paths: Map<string, ParsedPathEntry>;
} {
  const paths = new Map<string, ParsedPathEntry>();
  const duplicatePaths: Array<{ path: string; line: number }> = [];

  const pathsIdx = lines.findIndex((l) => l.indent === 0 && l.stripped === 'paths:');
  if (pathsIdx === -1) {
    const emptyPathsIdx = lines.findIndex((l) => l.indent === 0 && /^paths:\s*\{\s*\}$/.test(l.stripped));
    return { hasPathsKey: emptyPathsIdx !== -1, duplicatePaths, paths };
  }

  let i = pathsIdx + 1;
  while (i < lines.length && lines[i].indent > 0) {
    const line = lines[i];
    const pathIndent = line.indent;
    const kv = parseKeyColonValue(line.stripped);
    if (!kv || !kv.key.startsWith('/')) {
      i += 1;
      continue;
    }

    const pathStr = kv.key;
    if (paths.has(pathStr)) {
      duplicatePaths.push({ path: pathStr, line: line.lineNo });
    }
    const entry: ParsedPathEntry = {
      path: pathStr,
      line: line.lineNo,
      operations: [],
    };
    paths.set(pathStr, entry);

    i += 1;
    // Scan inside this path block (indent > pathIndent)
    while (i < lines.length && lines[i].indent > pathIndent) {
      const opLine = lines[i];
      const opKv = parseKeyColonValue(opLine.stripped);
      if (opKv && HTTP_METHODS.has(opKv.key.toLowerCase())) {
        const opIndent = opLine.indent;
        const op: ParsedOperation = {
          method: opKv.key.toLowerCase(),
          line: opLine.lineNo,
          hasExplicitEmptySecurity: false,
          hasSecurityOverride: false,
          responseCodes: new Set<string>(),
        };
        entry.operations.push(op);

        i += 1;
        while (i < lines.length && lines[i].indent > opIndent) {
          const inner = lines[i];
          const innerKv = parseKeyColonValue(inner.stripped);
          if (innerKv && inner.indent <= opIndent + 4) {
            if (innerKv.key === 'security') {
              op.hasSecurityOverride = true;
              if (innerKv.value === '[]') {
                op.hasExplicitEmptySecurity = true;
              }
            } else if (innerKv.key === 'responses') {
              const respIndent = inner.indent;
              if (innerKv.value.startsWith('{')) {
                for (const code of extractInlineResponsesKeys(innerKv.value)) {
                  op.responseCodes.add(code);
                }
                i += 1;
                continue;
              }
              i += 1;
              while (i < lines.length && lines[i].indent > respIndent) {
                const rLine = lines[i];
                const rKv = parseKeyColonValue(rLine.stripped);
                // Direct response status child inside `responses:` (first sub-indent level)
                if (rKv && /^\d{3}$/.test(rKv.key)) {
                  op.responseCodes.add(rKv.key);
                  const statusIndent = rLine.indent;
                  i += 1;
                  while (i < lines.length && lines[i].indent > statusIndent) {
                    i += 1;
                  }
                  continue;
                }
                i += 1;
              }
              continue;
            }
          }
          i += 1;
        }
        continue;
      }
      i += 1;
    }
  }

  return { hasPathsKey: true, duplicatePaths, paths };
}

function checkRoleEnums(
  lines: readonly YamlLine[],
  findings: OpenApiContractFinding[]
): number {
  let checked = 0;
  const indentStack: Array<{ indent: number; key: string }> = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    while (indentStack.length > 0 && indentStack[indentStack.length - 1].indent >= line.indent) {
      indentStack.pop();
    }

    const kv = parseKeyColonValue(line.stripped);
    if (kv) {
      // Case 1: Inline flow object containing `enum: [...]` e.g. `role: { type: string, enum: [ADMIN, BUYER] }`
      if (kv.value.startsWith('{') && kv.value.endsWith('}')) {
        const inlineEntries = splitTopLevelCsv(kv.value.slice(1, -1));
        for (const sub of inlineEntries) {
          const subKv = parseKeyColonValue(sub);
          if (subKv && subKv.key === 'enum' && subKv.value.startsWith('[') && subKv.value.endsWith(']')) {
            const values = splitTopLevelCsv(subKv.value.slice(1, -1)).map(unquoteScalar);
            checked += validateEnumValues(kv.key, values, line.lineNo, findings);
          }
        }
      }

      // Case 2: `enum: [A, B, ...]`
      if (kv.key === 'enum' && kv.value.startsWith('[') && kv.value.endsWith(']')) {
        const parentKey = indentStack[indentStack.length - 1]?.key ?? '';
        const values = splitTopLevelCsv(kv.value.slice(1, -1)).map(unquoteScalar);
        checked += validateEnumValues(parentKey, values, line.lineNo, findings);
      } else if (kv.key === 'enum' && !kv.value) {
        // Case 3: Block list `- ADMIN`
        const parentKey = indentStack[indentStack.length - 1]?.key ?? '';
        const values: string[] = [];
        let j = idx + 1;
        while (j < lines.length && lines[j].indent > line.indent) {
          const itemLine = lines[j];
          if (itemLine.stripped.startsWith('-')) {
            values.push(unquoteScalar(itemLine.stripped.slice(1).trim()));
          }
          j += 1;
        }
        checked += validateEnumValues(parentKey, values, line.lineNo, findings);
      }

      indentStack.push({ indent: line.indent, key: kv.key });
    }
  }

  return checked;
}

function validateEnumValues(
  parentKey: string,
  values: readonly string[],
  line: number,
  findings: OpenApiContractFinding[]
): number {
  if (values.length === 0) return 0;
  const normalized = values.map((v) => v.trim().toUpperCase());
  const looksLikeRoleEnum =
    ROLE_FIELD_HINT_RE.test(parentKey) ||
    normalized.some((v) => ALL_KNOWN_ROLE_TOKENS.has(v));

  if (!looksLikeRoleEnum) return 0;

  const badRoles = values.filter((v) => !ALLOWED_ROLE_SET.has(v.trim()));
  if (badRoles.length > 0) {
    findings.push({
      code: 'FORBIDDEN_ROLE_ENUM',
      severity: 'ERROR',
      line,
      detail: `Role enum under "${parentKey || 'schema'}" contains disallowed role value(s): ${badRoles.join(', ')} (only ADMIN|BUYER|AGENCY|WORKER permitted)`,
    });
  }
  return 1;
}

function isLikelyMaskedOrTemplateValue(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (/^<(?:masked|redacted|example|uuid|token|secret)>$/i.test(s)) return true;
  if (/X{4,}|[*]{4,}/.test(s)) return true;
  if (/@(?:example\.(?:com|org|net|test)|atithiops\.test)\b/i.test(s)) return true;
  return false;
}

function inspectScalarForSecretOrPii(
  fieldName: string,
  scalarValue: string,
  line: number,
  isExampleContext: boolean,
  findings: OpenApiContractFinding[]
): void {
  const val = unquoteScalar(scalarValue).trim();
  if (!val) return;

  // Never flag schema regex `pattern:` values for format validation
  const normField = fieldName.toLowerCase();
  if (normField === 'pattern' || normField === '$ref' || normField === 'bearerformat') return;

  for (const det of SECRET_VALUE_DETECTORS) {
    if (det.re.test(val)) {
      findings.push({
        code: 'RAW_SECRET_OR_PII_EXAMPLE',
        severity: 'ERROR',
        line,
        detail: `${det.label} detected in OpenAPI field "${fieldName || 'value'}"`,
      });
      return;
    }
  }

  if (isLikelyMaskedOrTemplateValue(val)) return;

  // Only inspect PII value patterns in example/default/description/enum or sensitive fields
  if (!isExampleContext && !SENSITIVE_FIELD_NAMES.has(normField)) return;

  if (AADHAAR_12_RE.test(val)) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Unmasked 12-digit Aadhaar-like value in "${fieldName || 'example'}"`,
    });
    return;
  }
  if (PAN_RE.test(val)) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Unmasked Indian PAN literal in "${fieldName || 'example'}"`,
    });
    return;
  }
  if (INDIAN_MOBILE_E164_RE.test(val) || (SENSITIVE_FIELD_NAMES.has(normField) && INDIAN_MOBILE_10_RE.test(val))) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Unmasked Indian phone number in "${fieldName || 'example'}"`,
    });
    return;
  }
  if (UPI_ID_RE.test(val)) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Raw UPI handle literal in "${fieldName || 'example'}"`,
    });
    return;
  }
  if (RAW_CONSUMER_EMAIL_RE.test(val)) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Non-RFC-2606 consumer email address in "${fieldName || 'example'}"`,
    });
    return;
  }
  if (OTP_CODE_RE.test(val) || (normField === 'otp' && /^\d{4,8}$/.test(val))) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Raw OTP numeric literal in "${fieldName || 'example'}"`,
    });
    return;
  }
  if (
    (normField === 'bank_account_no' || normField === 'bankaccountno' || normField === 'bank_account' || normField === 'bankaccount') &&
    /^\d{9,18}$/.test(val)
  ) {
    findings.push({
      code: 'RAW_SECRET_OR_PII_EXAMPLE',
      severity: 'ERROR',
      line,
      detail: `Unmasked bank account number in "${fieldName || 'example'}"`,
    });
  }
}

function checkExamplesAndSecrets(
  lines: readonly YamlLine[],
  findings: OpenApiContractFinding[]
): void {
  const stack: Array<{ indent: number; key: string }> = [];
  for (const line of lines) {
    while (stack.length > 0 && stack[stack.length - 1].indent >= line.indent) {
      stack.pop();
    }
    const insideExampleBlock = stack.some(
      (s) => s.key === 'example' || s.key === 'examples' || s.key === 'default' || s.key === 'x-example'
    );

    if (line.stripped.startsWith('-')) {
      const val = line.stripped.slice(1).trim();
      const parentKey = stack[stack.length - 1]?.key ?? '';
      inspectScalarForSecretOrPii(parentKey, val, line.lineNo, insideExampleBlock, findings);
      continue;
    }

    const kv = parseKeyColonValue(line.stripped);
    if (!kv) continue;

    const isExampleKey =
      insideExampleBlock ||
      kv.key === 'example' ||
      kv.key === 'examples' ||
      kv.key === 'default' ||
      kv.key === 'x-example';

    if (kv.value.startsWith('{') && kv.value.endsWith('}')) {
      for (const item of splitTopLevelCsv(kv.value.slice(1, -1))) {
        const subKv = parseKeyColonValue(item);
        if (subKv) {
          const subIsExample =
            isExampleKey ||
            subKv.key === 'example' ||
            subKv.key === 'default' ||
            subKv.key === 'x-example';
          inspectScalarForSecretOrPii(
            subKv.key === 'example' || subKv.key === 'default' ? kv.key : subKv.key,
            subKv.value,
            line.lineNo,
            subIsExample,
            findings
          );
        }
      }
    } else if (kv.value) {
      const effectiveField =
        kv.key === 'example' || kv.key === 'default' || kv.key === 'value' || kv.key === 'x-example'
          ? (stack[stack.length - 1]?.key ?? kv.key)
          : kv.key;
      inspectScalarForSecretOrPii(effectiveField, kv.value, line.lineNo, isExampleKey, findings);
    }

    stack.push({ indent: line.indent, key: kv.key });
  }
}

export function verifyOpenApiContract(
  specText: string,
  options: OpenApiContractOptions = {}
): OpenApiContractReport {
  const findings: OpenApiContractFinding[] = [];
  const publicCatalog = [...(options.publicCatalogEndpoints ?? PUBLIC_CATALOG_ENDPOINTS_9)];
  const authenticatedPending = [
    ...(options.authenticatedPendingEndpoints ?? [
      ...BUYER_PENDING_ENDPOINTS_7,
      ...AGENCY_PENDING_ENDPOINTS_7,
      ...ADMIN_PENDING_ENDPOINTS_1,
      ...WORKER_PENDING_ENDPOINTS_7,
    ]),
  ];
  const requiredAll = [...publicCatalog, ...authenticatedPending];
  const enforceAllAuth = options.enforceResponsesOnAllAuthenticatedPaths ?? true;
  const publicExempt = new Set<string>([
    ...DEFAULT_PUBLIC_EXEMPT_PATHS,
    ...publicCatalog,
    ...(options.publicExemptPaths ?? []),
  ]);

  if (typeof specText !== 'string' || !specText.trim()) {
    findings.push({
      code: 'INVALID_SPEC',
      severity: 'ERROR',
      line: 1,
      detail: 'OpenAPI spec text must be a non-empty YAML string',
    });
    return {
      ok: false,
      openApiVersion: null,
      totalPathsDeclared: 0,
      requiredEndpointCount: requiredAll.length,
      verifiedRequiredEndpoints: [],
      missingEndpoints: requiredAll,
      roleEnumsChecked: 0,
      findings,
    };
  }

  // Reject raw tab indentation on YAML mapping lines
  const rawLines = specText.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < rawLines.length; i += 1) {
    if (/^\s*\t/.test(rawLines[i])) {
      findings.push({
        code: 'INVALID_SPEC',
        severity: 'ERROR',
        line: i + 1,
        detail: 'Invalid YAML: tab character used in line indentation',
      });
    }
  }

  const lines = preprocessYamlLines(specText);

  let openApiVersion: string | null = null;
  for (const line of lines) {
    if (line.indent === 0) {
      const kv = parseKeyColonValue(line.stripped);
      if (kv && kv.key === 'openapi') {
        openApiVersion = unquoteScalar(kv.value);
        break;
      }
    }
  }
  if (!openApiVersion || !/^3\.(?:0|1)\.\d+$/.test(openApiVersion)) {
    findings.push({
      code: 'MISSING_OPENAPI_HEADER',
      severity: 'ERROR',
      line: 1,
      detail: `Missing or unsupported OpenAPI 3.0.x/3.1.x header (got "${openApiVersion ?? 'none'}")`,
    });
  }

  const parsed = parseOpenApiPaths(lines);
  if (!parsed.hasPathsKey) {
    findings.push({
      code: 'MISSING_PATHS_BLOCK',
      severity: 'ERROR',
      line: 1,
      detail: 'Missing top-level `paths:` block in OpenAPI specification',
    });
  }

  for (const dup of parsed.duplicatePaths) {
    findings.push({
      code: 'DUPLICATE_PATH',
      severity: 'ERROR',
      line: dup.line,
      path: dup.path,
      detail: `Duplicate path entry "${dup.path}" in OpenAPI paths`,
    });
  }

  const verifiedRequiredEndpoints: string[] = [];
  const missingEndpoints: string[] = [];
  const requiredAuthSet = new Set<string>(authenticatedPending);

  // Verify all 9 public catalog endpoints
  for (const pubPath of publicCatalog) {
    const entry = parsed.paths.get(pubPath);
    if (!entry) {
      missingEndpoints.push(pubPath);
      findings.push({
        code: 'MISSING_ENDPOINT',
        severity: 'ERROR',
        line: 1,
        path: pubPath,
        detail: `Missing required public catalog endpoint: ${pubPath}`,
      });
      continue;
    }
    verifiedRequiredEndpoints.push(pubPath);
    const getOp = entry.operations.find((op) => op.method === 'get');
    if (!getOp) {
      findings.push({
        code: 'MISSING_HTTP_METHOD',
        severity: 'ERROR',
        line: entry.line,
        path: pubPath,
        method: 'GET',
        detail: `Public catalog endpoint ${pubPath} must declare a GET operation`,
      });
    } else if (!getOp.hasExplicitEmptySecurity) {
      findings.push({
        code: 'PUBLIC_ENDPOINT_AUTH_MISMATCH',
        severity: 'ERROR',
        line: getOp.line,
        path: pubPath,
        method: 'GET',
        detail: `Public catalog endpoint ${pubPath} GET must explicitly set \`security: []\``,
      });
    }
  }

  // Verify all 22 authenticated pending endpoints
  for (const authPath of authenticatedPending) {
    const entry = parsed.paths.get(authPath);
    if (!entry) {
      missingEndpoints.push(authPath);
      findings.push({
        code: 'MISSING_ENDPOINT',
        severity: 'ERROR',
        line: 1,
        path: authPath,
        detail: `Missing required authenticated pending endpoint: ${authPath}`,
      });
      continue;
    }
    verifiedRequiredEndpoints.push(authPath);
    if (entry.operations.length === 0) {
      findings.push({
        code: 'MISSING_HTTP_METHOD',
        severity: 'ERROR',
        line: entry.line,
        path: authPath,
        detail: `Authenticated endpoint ${authPath} has no HTTP operation defined`,
      });
    }
  }

  // Verify 401 / 403 / 405 responses on authenticated paths
  for (const [pathKey, entry] of parsed.paths.entries()) {
    const isRequiredAuthPath = requiredAuthSet.has(pathKey);
    const isPublicPath =
      publicExempt.has(pathKey) ||
      (entry.operations.length > 0 && entry.operations.every((op) => op.hasExplicitEmptySecurity));

    if (isRequiredAuthPath) {
      for (const op of entry.operations) {
        if (op.hasExplicitEmptySecurity) {
          findings.push({
            code: 'AUTHENTICATED_PATH_PUBLIC_SECURITY',
            severity: 'ERROR',
            line: op.line,
            path: pathKey,
            method: op.method.toUpperCase(),
            detail: `Authenticated endpoint ${op.method.toUpperCase()} ${pathKey} must not override security with []`,
          });
        }
        for (const requiredCode of ['401', '403', '405'] as const) {
          if (requiredCode === '403' && isReadOnly403Exempt(op.method, pathKey)) continue;
          if (!op.responseCodes.has(requiredCode)) {
            findings.push({
              code: 'MISSING_AUTH_RESPONSE',
              severity: 'ERROR',
              line: op.line,
              path: pathKey,
              method: op.method.toUpperCase(),
              detail: `Authenticated operation ${op.method.toUpperCase()} ${pathKey} missing required '${requiredCode}' response`,
            });
          }
        }
      }
      continue;
    }

    if (enforceAllAuth && !isPublicPath) {
      for (const op of entry.operations) {
        for (const requiredCode of ['401', '403', '405'] as const) {
          if (requiredCode === '403' && isReadOnly403Exempt(op.method, pathKey)) continue;
          if (!op.responseCodes.has(requiredCode)) {
            findings.push({
              code: 'MISSING_AUTH_RESPONSE',
              severity: 'ERROR',
              line: op.line,
              path: pathKey,
              method: op.method.toUpperCase(),
              detail: `Authenticated operation ${op.method.toUpperCase()} ${pathKey} missing required '${requiredCode}' response`,
            });
          }
        }
      }
    }
  }

  const roleEnumsChecked = checkRoleEnums(lines, findings);
  checkExamplesAndSecrets(lines, findings);

  return {
    ok: findings.length === 0,
    openApiVersion,
    totalPathsDeclared: parsed.paths.size,
    requiredEndpointCount: requiredAll.length,
    verifiedRequiredEndpoints,
    missingEndpoints,
    roleEnumsChecked,
    findings,
  };
}
