import assert from 'node:assert/strict';
import test from 'node:test';

import {
  auditSourceTextForSecurityIssues,
  runStaticSecurityAudit,
  stripCommentsForSecurityAudit,
  type SecurityAuditRule,
} from './v4StaticSecurityAudit.ts';

const SINK_REACT = 'dangerously' + 'SetInnerHTML';
const SINK_INNER = 'inner' + 'HTML';
const SINK_OUTER = 'outer' + 'HTML';
const SINK_DOC_WRITE = 'document' + '.write';
const EXEC_EVAL = 'ev' + 'al(';
const EXEC_NEW_FN = 'new ' + 'Function(';

test('stripCommentsForSecurityAudit ignores comments cleanly while preserving line numbers', () => {
  const synthKey = 'sk_live_' + 'secret123';
  const src = [
    `// ${SINK_REACT} ${EXEC_EVAL}x) ${synthKey} dark:bg-black`,
    `/* ${SINK_INNER} = x; catch {} query(\`SELECT \${id}\`) */`,
    "const safeUrl = 'https://example.com/path/*not-a-comment*/';",
    'const rx = /https:\\/\\/example\\.com/;',
  ].join('\n');

  const stripped = stripCommentsForSecurityAudit(src);
  assert.equal(stripped.split('\n').length, src.split('\n').length);
  assert.equal(stripped.includes(SINK_REACT), false);
  assert.equal(stripped.includes(synthKey), false);
  assert.equal(stripped.includes('https://example.com/path/*not-a-comment*/'), true);
});

test('catches all 6 static security audit categories with expected severities and line numbers', () => {
  const unsafeServerSrc = [
    `const a = { ${SINK_REACT}: { __html: userBio } };`,
    `el.${SINK_INNER} = rawHtml;`,
    `el.${SINK_OUTER} = rawHtml;`,
    `${SINK_DOC_WRITE}(rawHtml);`,
    `const r1 = ${EXEC_EVAL}userCode);`,
    `const r2 = ${EXEC_NEW_FN}"a", userBody);`,
    'const awsKey = "' + 'AKIA' + 'IOSFODNN7EXAMPLE";',
    'const pem = "' + '-----BEGIN RSA ' + 'PRIVATE KEY-----";',
    'const bearer = "' + 'Bearer ' + 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";',
    'const stripe = "' + 'sk_live_' + '51H9xyzAbc123";',
    'const rzp = "' + 'rzp_live_' + '987654321xyz";',
    'void promise.catch(() => {});',
    'void promise.catch(() => undefined);',
    'try { risk(); } catch {}',
    'try { risk(); } catch (err) { /* swallowed */ }',
    'await pool.query(`SELECT * FROM users WHERE id = ${userId}`);',
    "await client.query(`SELECT * FROM users WHERE email = '${req.body.email}'`);",
  ].join('\n');

  const serverFindings = auditSourceTextForSecurityIssues('server/badSample.ts', unsafeServerSrc);
  const byRule = new Map<SecurityAuditRule, number[]>();
  for (const f of serverFindings) {
    const arr = byRule.get(f.rule) ?? [];
    arr.push(f.line);
    byRule.set(f.rule, arr);
    if (f.rule === 'SWALLOWED_ERROR') {
      assert.equal(f.severity, 'P1');
    } else {
      assert.equal(f.severity, 'P0');
    }
  }

  assert.deepEqual(byRule.get('UNSAFE_DOM_SINK'), [1, 2, 3, 4]);
  assert.deepEqual(byRule.get('DYNAMIC_CODE_EXEC'), [5, 6]);
  assert.deepEqual(byRule.get('HARDCODED_SECRET'), [7, 8, 9, 10, 11]);
  assert.deepEqual(byRule.get('SWALLOWED_ERROR'), [12, 13, 14, 15]);
  assert.deepEqual(byRule.get('UNPARAMETERIZED_SQL'), [16, 17]);

  const unsafeUiSrc = [
    'export function BadPanel() {',
    '  return <div className="bg-white dark:bg-slate-900 dark:text-white">bad</div>;',
    '}',
  ].join('\n');
  const uiFindings = auditSourceTextForSecurityIssues('src/components/BadPanel.tsx', unsafeUiSrc);
  assert.equal(uiFindings.length, 1);
  assert.equal(uiFindings[0].rule, 'FORBIDDEN_DARK_CLASS');
  assert.equal(uiFindings[0].severity, 'P1');
  assert.equal(uiFindings[0].line, 2);
});

test('produces zero false positives on comments, regexes, safe SQL builders, and valid UI tokens', () => {
  const safeSrc = [
    `// Zero ${SINK_REACT}, ${EXEC_EVAL}, ` + 'AKIA' + 'IOSFODNN7EXAMPLE, dark:bg-black, or .catch(() => {})',
    '/* ' + '-----BEGIN ' + 'PRIVATE KEY----- ' + 'sk_live_' + 'fake0000 ' + 'rzp_live_' + 'fake0000 ' + 'Bearer ' + 'abcdef123456 */',
    `const guardRx = /${SINK_REACT}|${SINK_INNER}|\\bdark:|sk_live_[A-Za-z0-9]+/;`,
    'const authPrefixCheck = rawHeader.startsWith("Bearer ");',
    'const scrubbed = msg.replace(rx, "Bearer [REDACTED]");',
    'const authHeader = `Bearer ${runtimeToken}`;',
    'const cssToken = "--color-petrol-dark: var(--ao-petrol-dark)";',
    'const jsxText = "darkModeSupported: false";',
    'try { work(); } catch (err) { logger.error({ err }, "failed"); }',
    'const qs = await client.query(',
    '  `SELECT id, email FROM users WHERE ${scopeSql} AND ${ks.predicateSql} ${ks.orderBySql} LIMIT $${params.length}`,',
    '  params',
    ');',
    'await client.query(`SET LOCAL ROLE ${txRole}`);',
    'await client.query(`UPDATE tbl SET ${sets.join(\', \')} WHERE tenant_id = $1${extraWhere}`, vals);',
  ].join('\n');

  const findings = auditSourceTextForSecurityIssues('src/safeComponent.tsx', safeSrc);
  assert.deepEqual(findings, []);
});

test('runs against real server/ and src/ trees cleanly with zero self-findings and honest reporting', () => {
  const rootDir = process.cwd();
  const prodFindings = runStaticSecurityAudit(['server', 'src'], {
    rootDir,
    includeTests: false,
  });
  const fullFindings = runStaticSecurityAudit(['server', 'src'], {
    rootDir,
    includeTests: true,
  });

  // Security audit scanner itself must have zero self-findings
  const selfFindings = fullFindings.filter(
    (f) => f.filePath === 'server/v4StaticSecurityAudit.ts' || f.filePath === 'server/v4StaticSecurityAudit.test.ts'
  );
  assert.deepEqual(selfFindings, []);

  // Production server/ and src/ must have zero P0 or P1 findings
  const prodP0 = prodFindings.filter((f) => f.severity === 'P0');
  assert.equal(prodP0.length, 0, `Unexpected P0 in prod: ${JSON.stringify(prodP0)}`);
  const prodP1 = prodFindings.filter((f) => f.severity === 'P1');
  assert.equal(prodP1.length, 0, `Unexpected P1 in prod: ${JSON.stringify(prodP1)}`);

  // Production src/ must have zero FORBIDDEN_DARK_CLASS findings
  const prodDark = prodFindings.filter((f) => f.rule === 'FORBIDDEN_DARK_CLASS');
  assert.equal(prodDark.length, 0, `Unexpected dark: classes in src/: ${JSON.stringify(prodDark)}`);

  const summarize = (list: typeof prodFindings) => {
    const byRule: Record<string, number> = {};
    const bySeverity: Record<string, number> = { P0: 0, P1: 0 };
    for (const f of list) {
      byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
      bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    }
    return { total: list.length, bySeverity, byRule, findings: list };
  };

  console.info(
    JSON.stringify(
      {
        auditReport: ['server/', 'src/'],
        prod: summarize(prodFindings),
        fullTestIncludedSummary: {
          total: fullFindings.length,
          byRule: summarize(fullFindings).byRule,
          bySeverity: summarize(fullFindings).bySeverity,
        },
      },
      null,
      2
    )
  );
});
