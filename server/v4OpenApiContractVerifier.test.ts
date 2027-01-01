import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  READ_ONLY_403_EXEMPT_OPERATIONS,
  ADMIN_PENDING_ENDPOINTS_1,
  AGENCY_PENDING_ENDPOINTS_7,
  ALLOWED_FOUR_ROLES,
  BUYER_PENDING_ENDPOINTS_7,
  PUBLIC_CATALOG_ENDPOINTS_9,
  REQUIRED_V4_ENDPOINTS_31,
  WORKER_PENDING_ENDPOINTS_7,
  verifyOpenApiContract,
} from './v4OpenApiContractVerifier';

function buildCompleteV4Spec(options: {
  omitPaths?: readonly string[];
  roleEnum?: readonly string[];
  authResponses?: readonly string[];
  publicSecurityEmpty?: boolean;
  extraPathsYaml?: string;
  extraComponentsYaml?: string;
} = {}): string {
  const omitSet = new Set(options.omitPaths ?? []);
  const roles = options.roleEnum ?? ALLOWED_FOUR_ROLES;
  const authResp = options.authResponses ?? ['200', '401', '403', '405'];
  const pubSecEmpty = options.publicSecurityEmpty ?? true;

  const lines: string[] = [
    'openapi: 3.1.0',
    'info:',
    '  title: AtithiOps Product V1 API',
    '  version: 14.90.0',
    'components:',
    '  securitySchemes:',
    '    productBearer:',
    '      type: http',
    '      scheme: bearer',
    '      bearerFormat: "HMAC-SHA256 (aud: product-v1, max 8h TTL)"',
    '  schemas:',
    '    ProductRole:',
    '      type: string',
    `      enum: [${roles.join(', ')}]`,
    '    MaskedAadhaar:',
    '      type: string',
    "      pattern: '^XXXX-XXXX-\\d{4}$'",
    "      example: 'XXXX-XXXX-1234'",
    '    ContactMask:',
    '      type: string',
    "      example: '+91-XXXXXX4321'",
    '    SafeContactEmail:',
    '      type: string',
    "      example: 'ops-audit@example.test'",
  ];
  if (options.extraComponentsYaml) {
    lines.push(options.extraComponentsYaml);
  }
  lines.push('security:', '  - productBearer: []', 'paths:');

  for (const pubPath of PUBLIC_CATALOG_ENDPOINTS_9) {
    if (omitSet.has(pubPath)) continue;
    lines.push(`  ${pubPath}:`, '    get:', `      summary: Public catalog ${pubPath}`);
    if (pubSecEmpty) {
      lines.push('      security: []');
    }
    lines.push('      responses:', "        '200':", '          description: Public catalog payload');
  }

  const authenticated = [
    ...BUYER_PENDING_ENDPOINTS_7,
    ...AGENCY_PENDING_ENDPOINTS_7,
    ...ADMIN_PENDING_ENDPOINTS_1,
    ...WORKER_PENDING_ENDPOINTS_7,
  ];
  for (const authPath of authenticated) {
    if (omitSet.has(authPath)) continue;
    lines.push(
      `  ${authPath}:`,
      '    get:',
      `      summary: Authenticated endpoint ${authPath}`,
      '      responses:'
    );
    for (const code of authResp) {
      lines.push(`        '${code}':`, `          description: HTTP ${code}`);
    }
  }

  if (options.extraPathsYaml) {
    lines.push(options.extraPathsYaml);
  }

  return `${lines.join('\n')}\n`;
}

test('[V4-OPENAPI-01] Endpoint inventory totals exactly 31 routes (9 public + 7 buyer + 7 agency + 1 admin + 7 worker) and passes complete valid spec', () => {
  assert.equal(PUBLIC_CATALOG_ENDPOINTS_9.length, 9);
  assert.equal(BUYER_PENDING_ENDPOINTS_7.length, 7);
  assert.equal(AGENCY_PENDING_ENDPOINTS_7.length, 7);
  assert.equal(ADMIN_PENDING_ENDPOINTS_1.length, 1);
  assert.equal(WORKER_PENDING_ENDPOINTS_7.length, 7);
  assert.equal(new Set(REQUIRED_V4_ENDPOINTS_31).size, 31);

  const spec = buildCompleteV4Spec();
  const report = verifyOpenApiContract(spec);
  assert.equal(report.ok, true, `Unexpected findings: ${JSON.stringify(report.findings)}`);
  assert.equal(report.openApiVersion, '3.1.0');
  assert.equal(report.requiredEndpointCount, 31);
  assert.equal(report.verifiedRequiredEndpoints.length, 31);
  assert.deepEqual(report.missingEndpoints, []);
  assert.ok(report.roleEnumsChecked >= 1);
});

test('[V4-OPENAPI-02] Workspace openapi.product.v1.yaml declares all 31 required endpoints with valid 4-role enum and zero PII/secrets', () => {
  const diskSpec = fs
    .readFileSync(path.join(process.cwd(), 'openapi.product.v1.yaml'), 'utf8')
    .replace(/\r\n/g, '\n');
  const report = verifyOpenApiContract(diskSpec);
  // The two read-only GET operations (/me, /bookings) are exempt from the 403 requirement ONLY via the explicit
  // READ_ONLY_403_EXEMPT_OPERATIONS allowlist (Option a). 401 and 405 are still required on them (see [V4-OPENAPI-09]).
  assert.equal(report.ok, true, `Unexpected findings: ${JSON.stringify(report.findings)}`);
  assert.equal(report.openApiVersion, '3.1.0');
  assert.equal(report.requiredEndpointCount, 31);
  assert.equal(report.verifiedRequiredEndpoints.length, 31);
  assert.equal(report.missingEndpoints.length, 0, `Missing: ${JSON.stringify(report.missingEndpoints)}`);
  assert.equal(report.findings.length, 0, `Expected zero findings: ${JSON.stringify(report.findings)}`);
  assert.ok(report.roleEnumsChecked >= 1);
  assert.equal(
    report.findings.some((f) => f.code === 'FORBIDDEN_ROLE_ENUM'),
    false,
    'Existing openapi.product.v1.yaml must preserve 4-role enum discipline'
  );
  assert.equal(
    report.findings.some((f) => f.code === 'RAW_SECRET_OR_PII_EXAMPLE'),
    false,
    'Existing openapi.product.v1.yaml must contain zero raw secret/PII literals'
  );
});

test('[V4-OPENAPI-03] Detects missing endpoint across each surface (public catalog, buyer, agency, admin, worker)', () => {
  const sampleTargets = [
    PUBLIC_CATALOG_ENDPOINTS_9[0],
    BUYER_PENDING_ENDPOINTS_7[0],
    AGENCY_PENDING_ENDPOINTS_7[0],
    ADMIN_PENDING_ENDPOINTS_1[0],
    WORKER_PENDING_ENDPOINTS_7[0],
  ];

  const report = verifyOpenApiContract(buildCompleteV4Spec({ omitPaths: sampleTargets }));
  assert.equal(report.ok, false);
  assert.deepEqual(report.missingEndpoints.sort(), [...sampleTargets].sort());
  assert.equal(report.findings.filter((f) => f.code === 'MISSING_ENDPOINT').length, 5);
});

test('[V4-OPENAPI-04] Enforces strict 4-role enum ONLY (rejects SYSTEM, OPERATOR, SUPER_ADMIN in flow arrays and block lists)', () => {
  const withSystemFlow = verifyOpenApiContract(
    buildCompleteV4Spec({ roleEnum: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'SYSTEM'] })
  );
  assert.equal(withSystemFlow.ok, false);
  assert.ok(withSystemFlow.findings.some((f) => f.code === 'FORBIDDEN_ROLE_ENUM' && f.detail.includes('SYSTEM')));

  const withOperatorBlock = verifyOpenApiContract(
    buildCompleteV4Spec({
      extraComponentsYaml: [
        '    ActorRole:',
        '      type: string',
        '      enum:',
        '        - ADMIN',
        '        - OPERATOR',
      ].join('\n'),
    })
  );
  assert.equal(withOperatorBlock.ok, false);
  assert.ok(
    withOperatorBlock.findings.some((f) => f.code === 'FORBIDDEN_ROLE_ENUM' && f.detail.includes('OPERATOR'))
  );
});

test('[V4-OPENAPI-05] Fails closed on missing 401/403/405 auth responses and security mismatches on public or authenticated paths', () => {
  // Missing 405 on authenticated paths
  const missing405 = verifyOpenApiContract(
    buildCompleteV4Spec({ authResponses: ['200', '401', '403'] })
  );
  assert.equal(missing405.ok, false);
  const authFindings405 = missing405.findings.filter((f) => f.code === 'MISSING_AUTH_RESPONSE');
  assert.equal(authFindings405.length, 22);
  assert.ok(authFindings405.every((f) => f.detail.includes("'405'")));

  // Missing 403 on an extra non-pending authenticated path (inline flow response object).
  // Uses a non-exempt path: GET /api/v1/bookings is the scoped read-only 403 exemption (see [V4-OPENAPI-09]).
  const extraAuthMissing403 = verifyOpenApiContract(
    buildCompleteV4Spec({
      extraPathsYaml: [
        '  /api/v1/bookings/fixture-extra:',
        '    get:',
        '      summary: Bookings list',
        "      responses: { '200': { description: OK }, '401': { description: Unauth }, '405': { description: Method } }",
      ].join('\n'),
    })
  );
  assert.equal(extraAuthMissing403.ok, false);
  assert.ok(
    extraAuthMissing403.findings.some(
      (f) => f.code === 'MISSING_AUTH_RESPONSE' && f.path === '/api/v1/bookings/fixture-extra' && f.detail.includes("'403'")
    )
  );

  // Public catalog route without explicit `security: []`
  const pubMissingEmptySec = verifyOpenApiContract(
    buildCompleteV4Spec({ publicSecurityEmpty: false })
  );
  assert.equal(pubMissingEmptySec.ok, false);
  assert.equal(
    pubMissingEmptySec.findings.filter((f) => f.code === 'PUBLIC_ENDPOINT_AUTH_MISMATCH').length,
    9
  );
});

test('[V4-OPENAPI-06] Rejects raw secret tokens, JWTs, PEM headers, Aadhaar, PAN, phone, UPI, and OTP examples while allowing masked/schema regex values', () => {
  const synthStripe = `${'sk_'}${'live_'}0123456789abcd`;
  const synthJwt = `${'eyJ'}hbGciOiJIUzI1NiJ9.${'eyJ'}zdWIiOiIxMjMifQ.sig987654`;
  const synthPem = `-----${'BEGIN'} RSA ${'PRIVATE KEY'}-----`;

  const leakyExamples = [
    `    LeakedStripe:\n      type: string\n      example: '${synthStripe}'`,
    `    LeakedJwt:\n      type: string\n      example: '${synthJwt}'`,
    `    LeakedPem:\n      type: string\n      example: '${synthPem}'`,
    "    LeakedAadhaar:\n      type: string\n      example: '1234 5678 9012'",
    "    LeakedPan:\n      type: string\n      example: 'ABCDE1234F'",
    "    LeakedPhone:\n      type: string\n      example: '+919876543210'",
    "    LeakedUpi:\n      type: string\n      example: 'ramesh.kumar@okicici'",
    "    LeakedOtp:\n      type: string\n      otp: '482910'",
  ];

  for (const leak of leakyExamples) {
    const res = verifyOpenApiContract(buildCompleteV4Spec({ extraComponentsYaml: leak }));
    assert.equal(res.ok, false, `Expected failure for leaked example:\n${leak}`);
    assert.ok(
      res.findings.some((f) => f.code === 'RAW_SECRET_OR_PII_EXAMPLE'),
      `Expected RAW_SECRET_OR_PII_EXAMPLE for:\n${leak}`
    );
  }
});

test('[V4-OPENAPI-07] Fails closed on empty, malformed, tab-indented, duplicate-path, or headerless YAML specs', () => {
  assert.equal(verifyOpenApiContract('').findings[0].code, 'INVALID_SPEC');
  assert.equal(verifyOpenApiContract('   \n  ').findings[0].code, 'INVALID_SPEC');

  const noHeader = verifyOpenApiContract('paths:\n  /api/v1/health:\n    get:\n      responses:\n        "200":\n          description: ok\n');
  assert.ok(noHeader.findings.some((f) => f.code === 'MISSING_OPENAPI_HEADER'));

  const noPaths = verifyOpenApiContract('openapi: 3.1.0\ninfo:\n  title: Test\n  version: 1.0.0\n');
  assert.ok(noPaths.findings.some((f) => f.code === 'MISSING_PATHS_BLOCK'));

  const tabIndented = verifyOpenApiContract(`${buildCompleteV4Spec()}\n\tbadKey: value\n`);
  assert.equal(tabIndented.ok, false);
  assert.ok(tabIndented.findings.some((f) => f.code === 'INVALID_SPEC'));

  const dupSpec = verifyOpenApiContract(
    buildCompleteV4Spec({
      extraPathsYaml: [
        `  ${ADMIN_PENDING_ENDPOINTS_1[0]}:`,
        '    get:',
        '      responses:',
        "        '200': { description: ok }",
        "        '401': { description: unauth }",
        "        '403': { description: forbidden }",
        "        '405': { description: method }",
      ].join('\n'),
    })
  );
  assert.equal(dupSpec.ok, false);
  assert.ok(dupSpec.findings.some((f) => f.code === 'DUPLICATE_PATH'));
});

test('[V4-OPENAPI-08] Enforces strict zero external runtime dependencies in v4OpenApiContractVerifier.ts', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server', 'v4OpenApiContractVerifier.ts'), 'utf8');
  const codeWithoutComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/^\s*import\s+/m.test(codeWithoutComments), false, 'Must have zero runtime imports');
  assert.equal(/\brequire\s*\(/.test(codeWithoutComments), false, 'Must have zero require() calls');
});

test('[V4-OPENAPI-09] Read-only 403 exemption is scoped: only GET /api/v1/me and GET /api/v1/bookings skip 403, everything else still fails', () => {
  // The allowlist is exactly the two read-only GET operations.
  assert.deepEqual(
    READ_ONLY_403_EXEMPT_OPERATIONS.map((e) => `${e.method} ${e.path}`),
    ['GET /api/v1/me', 'GET /api/v1/bookings']
  );

  const diskSpec = fs
    .readFileSync(path.join(process.cwd(), 'openapi.product.v1.yaml'), 'utf8')
    .replace(/\r\n/g, '\n');
  const replaceOnce = (src: string, from: string, to: string): string => {
    assert.equal(src.split(from).length - 1, 1, `Fixture anchor must match exactly once: ${from.slice(0, 60)}`);
    return src.replace(from, to);
  };

  // 1. Removing 401 from an exempt GET operation still fails (the exemption covers 403 only).
  const no401Me = replaceOnce(diskSpec, "        '401': { description: Unauthorized or revoked }\n", '');
  const r401 = verifyOpenApiContract(no401Me);
  assert.equal(r401.ok, false);
  assert.ok(
    r401.findings.some((f) => f.code === 'MISSING_AUTH_RESPONSE' && f.method === 'GET' && f.path === '/api/v1/me' && f.detail.includes("'401'")),
    'GET /api/v1/me missing 401 must still fail'
  );

  // 2. A POST on the exempt path /api/v1/me is NOT exempt (method-scoped allowlist): missing 403 must fail.
  const postMe = replaceOnce(
    diskSpec,
    '  /api/v1/me:\n    get:\n',
    [
      '  /api/v1/me:',
      '    post:',
      '      summary: Fixture non-exempt write on /me',
      "      responses: { '200': { description: OK }, '401': { description: Unauth }, '405': { description: Method } }",
      '    get:',
      '',
    ].join('\n')
  );
  const rPost = verifyOpenApiContract(postMe);
  assert.equal(rPost.ok, false);
  assert.ok(
    rPost.findings.some((f) => f.code === 'MISSING_AUTH_RESPONSE' && f.method === 'POST' && f.path === '/api/v1/me' && f.detail.includes("'403'")),
    'POST /api/v1/me missing 403 must still fail (exemption is GET-only)'
  );

  // 3. A non-exempt route missing 403 still fails.
  const extraNonExempt = verifyOpenApiContract(
    buildCompleteV4Spec({
      extraPathsYaml: [
        '  /api/v1/me/extra:',
        '    get:',
        '      summary: Fixture non-exempt read',
        "      responses: { '200': { description: OK }, '401': { description: Unauth }, '405': { description: Method } }",
      ].join('\n'),
    })
  );
  assert.equal(extraNonExempt.ok, false);
  assert.ok(
    extraNonExempt.findings.some(
      (f) => f.code === 'MISSING_AUTH_RESPONSE' && f.path === '/api/v1/me/extra' && f.detail.includes("'403'")
    ),
    'A non-exempt authenticated route missing 403 must still fail'
  );
});
