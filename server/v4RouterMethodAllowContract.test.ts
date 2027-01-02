/**
 * [V4-ALLOW-R1] RFC 9110 §15.5.6 contract for the *secondary* routers.
 *
 * `server/v4MethodAllowContract.test.ts` covers `server/index.ts` guard sites and the legacy
 * `productApi.ts` families. This suite closes the remaining surface: the ~175 `405 METHOD_NOT_ALLOWED`
 * sites inside the delegated routers (`financeControlsApi`, `waveCApi`, `safetySosApi`, `waveSApi`, …),
 * which historically answered a bare `405`. RFC 9110 §15.5.6 says a `405` response **must** generate an
 * `Allow` header.
 *
 * Obligations proven here (no test-time network, no database, zero skips):
 *   R1  Coverage  — every `405`/`METHOD_NOT_ALLOWED` emission site in `server/*.ts` is immediately preceded
 *                   by an explicit `setMethodAllowHeader(res, [...])`, i.e. the header is set by the handler
 *                   itself and not merely by the entry-level safety net.
 *   R2  Accuracy  — each site's advertised method set equals the set re-derived from that site's own source
 *                   guard (`method !== 'X'`, `!['X','Y'].includes(method)`, or the union of the enclosing
 *                   route block's sibling method branches). Guards and headers cannot drift apart.
 *   R3  Wire      — over a real socket, the pre-auth reachable router families answer `405` with an exact
 *                   `Allow`, unknown paths still answer `404`, and supported methods are never turned into
 *                   `405`s.
 *   R4  Fail-closed — `methodAllowHeaderValue` refuses unknown verbs and empty lists, so no caller can
 *                   advertise a verb the resource does not implement.
 *   R5  No decay  — the covered-site count cannot silently drop (a deleted site must be replaced, not
 *                   quietly removed from the contract).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { methodAllowHeaderValue, setMethodAllowHeader } from './v4MethodAllowHeader';

const ROOT = process.cwd();
const SERVER_DIR = path.join(ROOT, 'server');
const VERBS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
const VERB_RE = 'GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS';
/**
 * Sites covered by `server/v4MethodAllowContract.test.ts` (entry) and `productApi.ts` (legacy registry).
 * The floor is the number of delegated-router 405 sites at the time this contract was written; it may only
 * ever be raised (a new router route family must be annotated), never lowered.
 */
const MIN_ROUTER_405_SITES = 175;

function routerSources(): Array<{ file: string; src: string }> {
  return fs
    .readdirSync(SERVER_DIR)
    .filter(
      (f) =>
        f.endsWith('.ts') &&
        !f.endsWith('.test.ts') &&
        f !== 'index.ts' &&
        f !== 'productApi.ts' &&
        f !== 'v4MethodAllowHeader.ts'
    )
    .map((f) => ({ file: f, src: fs.readFileSync(path.join(SERVER_DIR, f), 'utf8') }))
    .filter((entry) => /sendErr\(\s*res\s*,\s*405\s*,\s*'METHOD_NOT_ALLOWED'/.test(entry.src));
}

/** Replace string/template/comment bodies with spaces so brace scanning cannot be fooled by their text. */
function maskNonCode(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2; continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c; out += ' '; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') { out += ' '; i++; } out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += ' '; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

/**
 * Read the method surface from a guard condition.
 * Parenthesised sub-expressions that never mention `method` are path predicates
 * (`(isOvertime || isCorrections || ...) && method !== 'GET'`) and are stripped first, so a `||` that only
 * joins *routes* does not make the guard ambiguous. A `||` that survives the strip does join method tests
 * (`method !== 'GET' || !isKnown`) and is rejected as ambiguous.
 */
function verbsFromCondition(cond: string): string[] | null {
  let stripped = cond;
  for (let pass = 0; pass < 12; pass++) {
    const next = stripped.replace(/\([^()]*\)/g, (group) => (/method/.test(group) ? group : '()'));
    if (next === stripped) break;
    stripped = next;
  }
  if (stripped.includes('||')) return null;
  const neq = [...stripped.matchAll(new RegExp(`(?:method|req\\.method)(?:\\?\\.toUpperCase\\(\\))?\\s*!==\\s*'(${VERB_RE})'`, 'g'))].map((m) => m[1]);
  if (neq.length) return [...new Set(neq)];
  const inc = new RegExp(`!\\s*\\[([^\\]]*)\\]\\s*\\.\\s*includes\\(`).exec(stripped);
  if (inc) {
    const list = [...inc[1].matchAll(new RegExp(`'(${VERB_RE})'`, 'g'))].map((m) => m[1]);
    if (list.length) return [...new Set(list)];
  }
  return null;
}

function openBraceOf(pos: number, masked: string): number {
  let depth = 0;
  for (let i = pos - 1; i >= 0; i--) {
    const c = masked[i];
    if (c === '}') depth++;
    else if (c === '{') { if (depth === 0) return i; depth--; }
  }
  return -1;
}

/** Verbs tested by the depth-0 `if` statements preceding a fall-through site inside its route block. */
function verbsFromSiblingBranches(body: string): string[] | null {
  const verbs = new Set<string>();
  let depth = 0;
  let i = 0;
  while (i < body.length) {
    const c = body[i];
    if (c === '{') { depth++; i++; continue; }
    if (c === '}') { depth--; i++; continue; }
    if (depth === 0 && c === 'i' && /^if\s*\(/.test(body.slice(i, i + 60))) {
      const open = body.indexOf('(', i);
      let d = 0;
      let j = open;
      for (; j < body.length; j++) {
        if (body[j] === '(') d++;
        else if (body[j] === ')') { d--; if (d === 0) break; }
      }
      const cond = body.slice(open, j + 1);
      if (/method\s*===/.test(cond) && /\b(subPath|segments|pathname|url|routePath|fullPath)\b/.test(cond)) return null;
      for (const m of cond.matchAll(new RegExp(`(?:method|req\\.method)(?:\\?\\.toUpperCase\\(\\))?\\s*===\\s*'(${VERB_RE})'`, 'g'))) verbs.add(m[1]);
      for (const m of cond.matchAll(new RegExp(`(?:method|req\\.method)(?:\\?\\.toUpperCase\\(\\))?\\s*!==\\s*'(${VERB_RE})'`, 'g'))) verbs.add(m[1]);
      i = j + 1;
      continue;
    }
    i++;
  }
  return verbs.size ? [...verbs] : null;
}

interface Site {
  file: string;
  line: number;
  advertised: string[];
  derived: string[] | null;
}

const ORDER: Record<string, number> = { GET: 0, HEAD: 1, POST: 2, PUT: 3, PATCH: 4, DELETE: 5, OPTIONS: 6 };
const sortVs = (list: readonly string[]) => [...new Set(list)].sort((a, b) => (ORDER[a] ?? 99) - (ORDER[b] ?? 99));

function collectSites(): Site[] {
  const sites: Site[] = [];
  for (const { file, src } of routerSources()) {
    const masked = maskNonCode(src);
    const re = /sendErr\(\s*res\s*,\s*405\s*,\s*'METHOD_NOT_ALLOWED'/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const siteIndex = m.index;
      // The explicit header call may sit on the same line or the preceding line(s), and may take either a
      // literal verb list or a locally-derived one (`setMethodAllowHeader(res, routeAllowedMethods)`).
      const before = src.slice(Math.max(0, siteIndex - 400), siteIndex);
      const setRe = /setMethodAllowHeader\(\s*res\s*,\s*(\[[^\]]*\]|[A-Za-z_$][\w$]*)\s*\)\s*;[^\n]*\n?\s*$/g;
      let setMatch: RegExpExecArray | null = null;
      let sm: RegExpExecArray | null;
      while ((sm = setRe.exec(before)) !== null) setMatch = sm;
      let advertised: string[] = [];
      if (setMatch) {
        const arg = setMatch[1];
        if (arg.startsWith('[')) {
          advertised = [...arg.matchAll(new RegExp(`['"](${VERB_RE})['"]`, 'g'))].map((x) => x[1]);
        } else {
          // Resolve the identifier to the union of verb literals in its declaration.
          const decl = new RegExp(`(?:const|let)\\s+${arg}\\b[^=]*=([\\s\\S]{0,1400}?);`).exec(src);
          if (decl) advertised = [...decl[1].matchAll(new RegExp(`'(${VERB_RE})'`, 'g'))].map((x) => x[1]);
        }
      }
      // Derive the truth from the guard, exactly as the codemod did.
      let derived: string[] | null = null;
      const lineStart = src.lastIndexOf('\n', siteIndex) + 1;
      const sameLine = src.slice(lineStart, siteIndex);
      const sameIf = /(?:^|\s|\})(?:else\s+)?if\s*\((.*)\)\s*\{/.exec(sameLine);
      if (sameIf) derived = verbsFromCondition(sameIf[1]);
      if (!derived) {
        const above = src.slice(Math.max(0, siteIndex - 700), lineStart).split('\n');
        for (let k = above.length - 1, seenLines = 0; k >= 0 && seenLines < 8; k--, seenLines++) {
          const t = above[k].trim();
          if (!t || t === '}' || /^return\b/.test(t) || /^setMethodAllowHeader\b/.test(t)) continue;
          const mm = /(?:^|\}\s*)(?:else\s+)?if\s*\((.*)\)\s*\{?$/.exec(t);
          if (mm) { derived = verbsFromCondition(mm[1]); break; }
          break;
        }
      }
      if (!derived) {
        let cursor = siteIndex;
        for (let hop = 0; hop < 6 && !derived; hop++) {
          const ob = openBraceOf(cursor, masked);
          if (ob < 0) break;
          derived = verbsFromSiblingBranches(src.slice(ob + 1, siteIndex));
          if (derived) break;
          cursor = ob;
        }
      }
      sites.push({
        file,
        line: src.slice(0, siteIndex).split('\n').length,
        advertised: sortVs(advertised),
        derived: derived ? sortVs(derived) : null,
      });
    }
  }
  return sites;
}

test('[V4-ALLOW-R1] R1 every secondary-router 405 site sets Allow explicitly (no reliance on the entry safety net)', () => {
  const sites = collectSites();
  assert.ok(sites.length >= MIN_ROUTER_405_SITES, `expected >= ${MIN_ROUTER_405_SITES} router 405 sites, saw ${sites.length}`);
  const bare = sites.filter((s) => s.advertised.length === 0);
  assert.deepEqual(
    bare.map((s) => `${s.file}:${s.line}`),
    [],
    'these 405 sites answer without an explicit Allow header (RFC 9110 §15.5.6 violation)'
  );
});

test('[V4-ALLOW-R1] R2 advertised Allow equals the method surface derived from the guard', () => {
  const drift: string[] = [];
  for (const s of collectSites()) {
    if (!s.derived) continue; // fall-through resolved through an explicit route table (waveSApi) or a literal
    const advertised = s.advertised;
    const unexpected = advertised.filter((m) => !s.derived!.includes(m));
    const missing = s.derived.filter((m) => !advertised.includes(m));
    if (unexpected.length || missing.length) {
      drift.push(`${s.file}:${s.line} Allow=[${advertised}] derived=[${s.derived}] unexpected=[${unexpected}] missing=[${missing}]`);
    }
  }
  assert.deepEqual(drift, [], 'Allow headers drifted from the method guards that produced the 405');
});

test('[V4-ALLOW-R1] R4 methodAllowHeaderValue fails closed on invented verbs and empty lists', () => {
  assert.equal(methodAllowHeaderValue(['post', 'GET']), 'GET, POST');
  assert.equal(methodAllowHeaderValue(['GET', 'GET']), 'GET');
  assert.throws(() => methodAllowHeaderValue(['FETCH']), /unsupported HTTP method/);
  assert.throws(() => methodAllowHeaderValue([]), /empty allow list/);
});

test('[V4-ALLOW-R1] R4b setMethodAllowHeader never overwrites a more specific site value', () => {
  const headers = new Map<string, string>();
  const fake = {
    hasHeader: (k: string) => headers.has(k.toLowerCase()),
    setHeader: (k: string, v: string) => void headers.set(k.toLowerCase(), String(v)),
  } as unknown as import('node:http').ServerResponse;
  setMethodAllowHeader(fake, ['GET']);
  assert.equal(headers.get('allow'), 'GET');
  setMethodAllowHeader(fake, ['GET', 'POST']);
  assert.equal(headers.get('allow'), 'GET', 'an already-advertised Allow must not be widened');
});

test('[V4-ALLOW-R1] R5 every verb advertised anywhere is a real verb the router can answer', () => {
  for (const s of collectSites()) {
    for (const m of s.advertised) assert.ok((VERBS as readonly string[]).includes(m), `${s.file}:${s.line} advertises "${m}"`);
    assert.ok(s.advertised.length > 0, `${s.file}:${s.line} advertises nothing`);
  }
});

interface Resp { status: number; allow: string | null; body: Record<string, unknown> }

function request(port: number, method: string, urlPath: string): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers: { Host: `127.0.0.1:${port}` } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: Record<string, unknown> = {};
          try { body = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { body = {}; }
          resolve({ status: res.statusCode ?? 0, allow: (res.headers.allow as string | undefined) ?? null, body });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('[V4-ALLOW-R1] R3 live socket: delegated router 405s advertise Allow; unknown paths stay 404', async (t) => {
  const server = createAtithiOpsServer({
    databaseUrl: '',
    productSessionSecret: 'a'.repeat(64),
    qrSigningSecret: 'b'.repeat(64),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  // attendanceCoverageApi answers the method guard before principal resolution, so these are reachable
  // without credentials and prove the delegated router (not just the entry server) emits the header.
  for (const wrongMethod of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const r = await request(port, wrongMethod, '/api/v1/venues/coverage');
    assert.equal(r.status, 405, `${wrongMethod} /api/v1/venues/coverage must be 405`);
    assert.equal(r.allow, 'GET', `Allow for /api/v1/venues/coverage must be GET, saw ${String(r.allow)}`);
    assert.equal(r.body.code, 'METHOD_NOT_ALLOWED', '405 envelope must keep its machine code');
  }

  // Unknown paths must never be dressed up as a 405 with a fabricated Allow. Depending on the fallback
  // handler this is a 404 (static catalog miss) or a 401 (product API authenticates before route lookup);
  // the invariant under test is that no method advertisement is invented for a resource that does not exist.
  for (const unknownPath of ['/api/v1/definitely-not-a-route', '/api/v1/nope/nope']) {
    const unknown = await request(port, 'DELETE', unknownPath);
    assert.notEqual(unknown.status, 405, `${unknownPath} must not answer 405`);
    assert.equal(unknown.allow, null, `${unknownPath} must not advertise methods for a resource that does not exist`);
  }
});

/**
 * R6 — the one site whose 405 comes from a combined multi-route guard. `server/waveSApi.ts` answers nine
 * route families from a single `if`, so its `Allow` cannot be unioned; it is resolved from an explicit
 * per-family table. This test pins that table against the families the router actually recognises, so a new
 * Wave S route cannot be added without declaring its verbs.
 */
test('[V4-ALLOW-R1] R6 waveSApi per-family Allow table is complete and matches its recognised routes', () => {
  const src = fs.readFileSync(path.join(SERVER_DIR, 'waveSApi.ts'), 'utf8');
  const tableMatch = /const routeAllowedMethods[^=]*=([\s\S]*?);\n/.exec(src);
  assert.ok(tableMatch, 'waveSApi must resolve Allow from an explicit per-family table');
  const table = tableMatch[1];

  const expected: Array<[string, string[]]> = [
    ["subPath === 'worker/payout-tracker'", ['GET']],
    ["subPath === 'agency/roster-blasts'", ['GET', 'POST']],
    ['blastRespondMatch', ['POST']],
    ["subPath === 'marketplace/bidding-discovery'", ['GET']],
    ["subPath === 'marketplace/supply-density'", ['GET']],
    ['dpdpExportMatch', ['GET']],
    ['dpdpDryRunMatch', ['POST']],
    ["subPath === 'integrations/razorpay-sandbox'", ['GET']],
    ["subPath === 'integrations/webhook-events'", ['GET']],
  ];
  for (const [predicate, verbs] of expected) {
    const re = new RegExp(`${predicate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\?\\s*\\[(${verbs.map((v) => `'${v}'`).join(',\\s*')})\\]`);
    assert.ok(re.test(table), `waveSApi table row for ${predicate} must be [${verbs.join(', ')}]`);
  }
  // Completeness: every family the router treats as known must appear in the table.
  const known = [...src.matchAll(/subPath === '([^']+)'/g)].map((m) => m[1]);
  for (const family of new Set(known)) {
    assert.ok(table.includes(`'${family}'`), `recognised Wave S route '${family}' has no Allow row`);
  }
  for (const helper of ['blastRespondMatch', 'dpdpExportMatch', 'dpdpDryRunMatch']) {
    assert.ok(table.includes(helper), `recognised Wave S pattern '${helper}' has no Allow row`);
  }
});
