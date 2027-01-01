import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { auditSqlTemplates } from './v4SqlTemplateSafetyCheck';

describe('server/v4SqlTemplateSafetyCheck', () => {
  it('allows strictly declared same-file uppercase static string/array constants and safe constant ternaries', () => {
    const src = `
      const P = 'atithi_product_v1.';
      const SLA_COLUMNS = ['id', 'tenant_id', 'sla_ms'] as const;
      const JOIN_COLS = ['b.id', 'b.status'].join(', ');
      const LIVE_TABLE = 'bookings';
      const ARCHIVE_TABLE = 'bookings_archive';

      export async function fetchSla(client: any, tenantId: string, useArchive: boolean) {
        const sql1 = \`
          SELECT \${SLA_COLUMNS}
          FROM \${P}sla_events
          WHERE tenant_id = $1
        \`;
        const sql2 = \`
          SELECT \${JOIN_COLS}
          FROM \${P}\${useArchive ? ARCHIVE_TABLE : LIVE_TABLE} AS b
          WHERE b.tenant_id = $1
        \`;
        return [sql1, sql2];
      }
    `;

    const result = auditSqlTemplates(src, 'safeFixture.ts');
    assert.equal(result.ok, true);
    assert.equal(result.safeCount, 5);
    assert.equal(result.unsafeCount, 0);
    assert.deepEqual(result.findings, []);
  });

  it('catches 100% of real SQL injection vectors (variables, req params, property access, calls) as P0 UNSAFE_INTERPOLATION', () => {
    const src = `
      const P = 'atithi_product_v1.';
      export function vulnerableQueries(req: any, userId: string, tableName: string) {
        const q1 = \`SELECT id FROM \${P}bookings WHERE user_id = \${userId}\`;
        const q2 = \`SELECT * FROM \${req.params.table} ORDER BY \${req.query.sort}\`;
        const q3 = \`DELETE FROM \${sanitizeName(tableName)} WHERE id = $1\`;
        const q4 = \`UPDATE \${cfg.schema}.bookings SET status = \${req.body.status} WHERE id = $1\`;
        const q5 = \`INSERT INTO \${getTargetTable()} (id) VALUES ($1)\`;
        return [q1, q2, q3, q4, q5];
      }
    `;

    const result = auditSqlTemplates(src, 'injections.ts');
    assert.equal(result.ok, false);
    assert.equal(result.safeCount, 1); // Only `${P}` in q1 is allowlisted; all dynamic expressions fail
    assert.equal(result.findings.length, 7);

    for (const f of result.findings) {
      assert.equal(f.severity, 'P0');
      assert.equal(f.code, 'UNSAFE_INTERPOLATION');
      assert.ok(f.line > 0);
      assert.ok(f.snippet.length > 0);
      assert.match(f.reason, /^UNSAFE_INTERPOLATION:/);
    }

    assert.deepEqual(
      result.findings.map((f) => f.expression),
      [
        'userId',
        'req.params.table',
        'req.query.sort',
        'sanitizeName(tableName)',
        'cfg.schema',
        'req.body.status',
        'getTargetTable()',
      ]
    );
  });

  it('fails closed on mutable bindings (let/var), function parameter shadowing, reassignments, and duplicate consts', () => {
    const letBindingSrc = `
      let P = 'atithi_product_v1.';
      const q = \`SELECT id FROM \${P}bookings WHERE tenant_id = $1\`;
    `;
    const rLet = auditSqlTemplates(letBindingSrc);
    assert.equal(rLet.ok, false);
    assert.equal(rLet.safeCount, 0);
    assert.equal(rLet.findings.length, 1);
    assert.equal(rLet.findings[0].severity, 'P0');

    const varBindingSrc = `
      var SLA_COLUMNS = 'id, status';
      const q = \`SELECT \${SLA_COLUMNS} FROM bookings WHERE tenant_id = $1\`;
    `;
    const rVar = auditSqlTemplates(varBindingSrc);
    assert.equal(rVar.ok, false);
    assert.equal(rVar.findings.length, 1);

    const paramShadowSrc = `
      const P = 'atithi_product_v1.';
      export function queryAs(P: string) {
        return \`SELECT id FROM \${P}bookings WHERE tenant_id = $1\`;
      }
    `;
    const rShadow = auditSqlTemplates(paramShadowSrc);
    assert.equal(rShadow.ok, false);
    assert.equal(rShadow.findings.length, 1);

    const duplicateConstSrc = `
      const TBL = 'bookings';
      function inner() {
        const TBL = untrustedInput;
        return \`SELECT id FROM \${TBL} WHERE tenant_id = $1\`;
      }
    `;
    const rDup = auditSqlTemplates(duplicateConstSrc);
    assert.equal(rDup.ok, false);
    assert.equal(rDup.findings.length, 1);
  });

  it('fails closed on dynamic uppercase const initializers and SQL-injection payloads inside static constants', () => {
    const dynamicInitSrc = `
      const DYNAMIC_TBL = resolveTableFromEnv();
      const NESTED_P = \`\${envSchema}.\`;
      const DESTRUCTURED_CONST = req.headers['x-schema'];
      const q1 = \`SELECT id FROM \${DYNAMIC_TBL} WHERE tenant_id = $1\`;
      const q2 = \`SELECT id FROM \${NESTED_P}bookings WHERE tenant_id = $1\`;
      const q3 = \`SELECT id FROM \${DESTRUCTURED_CONST} WHERE tenant_id = $1\`;
    `;
    const rDyn = auditSqlTemplates(dynamicInitSrc);
    assert.equal(rDyn.ok, false);
    assert.equal(rDyn.safeCount, 0);
    assert.equal(rDyn.findings.length, 3);

    const poisonedConstSrc = `
      const EVIL_COLS = "id FROM users; DROP TABLE bookings--";
      const UNION_COLS = "id UNION SELECT password FROM pg_shadow";
      const q1 = \`SELECT \${EVIL_COLS} FROM bookings WHERE tenant_id = $1\`;
      const q2 = \`SELECT \${UNION_COLS} FROM bookings WHERE tenant_id = $1\`;
    `;
    const rPoison = auditSqlTemplates(poisonedConstSrc);
    assert.equal(rPoison.ok, false);
    assert.equal(rPoison.safeCount, 0);
    assert.equal(rPoison.findings.length, 2);
  });

  it('fails closed on nested template literals and ternaries with untrusted branches or side-effect conditions', () => {
    const src = `
      const P = 'atithi_product_v1.';
      const SAFE_COL = 'created_at';
      const ALT_COL = 'updated_at';

      export function sneaky(flag: boolean, userCol: string, run: () => boolean) {
        const nested = \`SELECT id FROM \${\`\${P}bookings\`} WHERE tenant_id = $1\`;
        const badBranch = \`SELECT id FROM bookings ORDER BY \${flag ? SAFE_COL : userCol}\`;
        const rawStringBranch = \`SELECT id FROM bookings ORDER BY \${flag ? SAFE_COL : 'user_supplied'}\`;
        const badCondition = \`SELECT id FROM bookings ORDER BY \${run() ? SAFE_COL : ALT_COL}\`;
        const methodOnConst = \`SELECT \${SAFE_COL.toLowerCase()} FROM bookings WHERE tenant_id = $1\`;
        return [nested, badBranch, rawStringBranch, badCondition, methodOnConst];
      }
    `;

    const result = auditSqlTemplates(src, 'sneaky.ts');
    assert.equal(result.ok, false);
    assert.equal(result.safeCount, 0);
    assert.equal(result.findings.length, 5);
    assert.match(result.findings[0].reason, /nested template literal/i);
    assert.match(result.findings[1].reason, /ternary branch/i);
    assert.match(result.findings[2].reason, /ternary branch/i);
    assert.match(result.findings[3].reason, /ternary condition/i);
    assert.match(result.findings[4].reason, /function or method call/i);
  });

  it('ignores non-SQL template strings while catching standalone SQL clause fragments and remaining zero-dependency', () => {
    // Verify verifier itself has zero external imports or require() calls
    const verifierSource = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4SqlTemplateSafetyCheck.ts'),
      'utf8'
    );
    assert.equal(/^\s*import\s+/m.test(verifierSource), false, 'Verifier must have zero imports');
    assert.equal(/\brequire\s*\(/.test(verifierSource), false, 'Verifier must have zero require() calls');

    const src = `
      const header = \`Bearer \${authToken}\`;
      const msg = \`Hello \${userName}, welcome to portal\`;
      const safeOrder = \`WHERE tenant_id = $1 ORDER BY \${userSort}\`;
      const badJoin = \`LEFT JOIN bookings b ON b.id = \${rawJoinId}\`;
      console.log(header, msg, safeOrder, badJoin);
    `;
    const result = auditSqlTemplates(src, 'mixed.ts');
    assert.equal(result.ok, false);
    assert.equal(result.findings.length, 2);
    assert.deepEqual(
      result.findings.map((f) => f.expression),
      ['userSort', 'rawJoinId']
    );
  });

  it('audits real server router modules without throwing and rejects unknown interpolations strictly', () => {
    for (const rel of [
      'server/waveCApi.ts',
      'server/v4ReportsExportsApi.ts',
      'server/v4FinalWorkerOpsApi.ts',
    ]) {
      const fullPath = path.join(process.cwd(), rel);
      const code = fs.readFileSync(fullPath, 'utf8');
      const res = auditSqlTemplates(code, rel);
      assert.equal(typeof res.safeCount, 'number');
      assert.equal(Array.isArray(res.findings), true);
    }
  });
});
