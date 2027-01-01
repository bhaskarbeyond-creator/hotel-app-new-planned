#!/usr/bin/env node
/**
 * AtithiOps UI Rollout Gates & Non-Increasing Ratchet (Wave UI-00)
 *
 * Zero external dependencies — Node built-ins only.
 * Usage:
 *   node scripts/check-ui-rollout-gates.mjs                  # Verify gates & ratchet vs baseline
 *   node scripts/check-ui-rollout-gates.mjs --write-baseline # Capture scripts/ui-rollout-baseline.json
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASELINE_PATH = path.join(ROOT, 'scripts', 'ui-rollout-baseline.json');
const EXPECTED_LOCKFILE_SHA256 =
  '9d6d6bd9e2fbfd58d97db91a2b917f86c9f36f1d15925ae016ee5f5e3dff9f71';
const EXPECTED_TITLE = 'AtithiOps — Banquet &amp; Event Staffing Trust OS (V14.78)';
const EXPECTED_ENV_CONTRACT =
  'ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;';

const WRITE_BASELINE = process.argv.includes('--write-baseline');
const IS_CI =
  process.env.CI === 'true' ||
  process.env.CI === '1' ||
  process.env.GITHUB_ACTIONS === 'true' ||
  process.env.GITHUB_ACTIONS === '1';

if (WRITE_BASELINE && IS_CI) {
  console.error('FAIL: --write-baseline is forbidden inside CI / GitHub Actions.');
  process.exit(1);
}

const SOURCE_EXTS = new Set(['.ts', '.tsx', '.css', '.html', '.mjs', '.js']);

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
}

function walkFiles(dir, { excludeTests = true } = {}) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, { excludeTests }));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (!SOURCE_EXTS.has(ext)) continue;
      if (excludeTests && /\.test\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      results.push(full);
    }
  }
  return results.sort();
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replaceAll(path.sep, '/');
}

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function extractUiKitHexes() {
  const webCssPath = path.join(ROOT, 'ui-kit', 'tokens', 'web.css');
  const css = readText(webCssPath);
  const matches = css.match(/#[0-9A-Fa-f]{6}\b/g) || [];
  return new Set(matches.map((h) => h.toUpperCase()));
}

function collectMetrics() {
  const srcDir = path.join(ROOT, 'src');
  const srcFiles = walkFiles(srcDir, { excludeTests: true });
  const uiKitHexes = extractUiKitHexes();

  let legacyHexOccurrences = 0;
  const uniqueHexes = new Set();
  const uniqueHexesOutsideUiKit = new Set();

  let bgWhiteCount = 0;
  let textSlateCount = 0;
  let textGrayCount = 0;
  let minHeightViolations = 0;

  const hexRe = /#[0-9A-Fa-f]{6}\b/g;
  const bgWhiteRe = /\bbg-white\b/g;
  const textSlateRe = /\btext-slate-\d+\b/g;
  const textGrayRe = /\btext-gray-\d+\b/g;
  const minHViolationRe = /\bmin-h-\[(?:32|36|40)px\]/g;

  for (const file of srcFiles) {
    const text = readText(file);
    const hexMatches = text.match(hexRe) || [];
    legacyHexOccurrences += hexMatches.length;
    for (const raw of hexMatches) {
      const upper = raw.toUpperCase();
      uniqueHexes.add(upper);
      if (!uiKitHexes.has(upper)) {
        uniqueHexesOutsideUiKit.add(upper);
      }
    }

    bgWhiteCount += (text.match(bgWhiteRe) || []).length;
    textSlateCount += (text.match(textSlateRe) || []).length;
    textGrayCount += (text.match(textGrayRe) || []).length;
    minHeightViolations += (text.match(minHViolationRe) || []).length;
  }

  // dist/ bundle metrics
  const distDir = path.join(ROOT, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  let bundle = null;
  if (fs.existsSync(distIndexPath)) {
    const distHtml = readText(distIndexPath);
    const entryMatch = distHtml.match(/<script[^>]+type="module"[^>]+src="\/([^"]+\.js)"/);
    const entryRel = entryMatch ? entryMatch[1] : null;
    const entryFile = entryRel ? path.join(distDir, entryRel) : null;
    const entryJsGzBytes =
      entryFile && fs.existsSync(entryFile) ? gzipSync(fs.readFileSync(entryFile)).length : 0;

    const cssMatches = [...distHtml.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+\.css)"/g)];
    let initialCssGzBytes = 0;
    const initialCssFiles = [];
    for (const m of cssMatches) {
      const cssFile = path.join(distDir, m[1]);
      if (fs.existsSync(cssFile)) {
        initialCssFiles.push(m[1]);
        initialCssGzBytes += gzipSync(fs.readFileSync(cssFile)).length;
      }
    }

    const assetsDir = path.join(distDir, 'assets');
    let largestLazyChunkGzBytes = 0;
    let largestLazyChunkName = '';
    if (fs.existsSync(assetsDir)) {
      for (const name of fs.readdirSync(assetsDir).sort()) {
        if (!name.endsWith('.js')) continue;
        const assetRel = `assets/${name}`;
        if (assetRel === entryRel) continue;
        const gz = gzipSync(fs.readFileSync(path.join(assetsDir, name))).length;
        if (gz > largestLazyChunkGzBytes) {
          largestLazyChunkGzBytes = gz;
          largestLazyChunkName = assetRel;
        }
      }
    }

    bundle = {
      entryJsFile: entryRel,
      entryJsGzBytes,
      largestLazyChunkName,
      largestLazyChunkGzBytes,
      initialCssFiles,
      initialCssGzBytes,
    };
  }

  return {
    legacyHexOccurrences,
    uniqueHexCount: uniqueHexes.size,
    uniqueHexesOutsideUiKitCount: uniqueHexesOutsideUiKit.size,
    uniqueHexesOutsideUiKit: [...uniqueHexesOutsideUiKit].sort(),
    legacyTailwind: {
      bgWhite: bgWhiteCount,
      textSlate: textSlateCount,
      textGray: textGrayCount,
      total: bgWhiteCount + textSlateCount + textGrayCount,
    },
    touchTargetViolations: minHeightViolations,
    bundle,
  };
}

function runStaticGates() {
  const srcFiles = walkFiles(path.join(ROOT, 'src'), { excludeTests: true });
  const darkClassRe = /(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/;
  const darkMediaRe = /prefers-color-scheme\s*:\s*dark/i;
  const darkScriptRe = /classList\.(?:add|toggle)\(\s*[^)]*['"`]dark['"`]/i;
  const darkColorSchemeRe = /color-scheme\s*:\s*[^;}\n"'`]*\bdark\b/i;
  const darkMetaRe = /name\s*=\s*['"]color-scheme['"][^>]*content\s*=\s*['"][^'"]*\bdark\b/i;
  const externalFontRe = /fonts\.(?:googleapis|gstatic)\.com/i;
  const hexRe = /#[0-9A-Fa-f]{6}\b/;

  // 1. Dark-mode ban in src/ and index.html
  let darkHits = 0;
  const darkTargets = [path.join(ROOT, 'index.html'), ...srcFiles];
  for (const file of darkTargets) {
    if (!fs.existsSync(file)) continue;
    const text = readText(file);
    if (
      darkClassRe.test(text) ||
      darkMediaRe.test(text) ||
      darkScriptRe.test(text) ||
      darkColorSchemeRe.test(text) ||
      darkMetaRe.test(text)
    ) {
      fail(`Dark-mode violation in ${rel(file)}`);
      darkHits += 1;
    }
  }
  if (darkHits === 0) console.log('DARK-MODE BAN: PASS (0 violations in src/ and index.html)');

  // 2. External Google Fonts ban in index.html, vite.config.ts, and src/
  const fontTargets = [
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'vite.config.ts'),
    ...srcFiles,
  ];
  let fontHits = 0;
  for (const file of fontTargets) {
    if (!fs.existsSync(file)) continue;
    const text = readText(file);
    if (externalFontRe.test(text)) {
      fail(`External Google Fonts reference found in ${rel(file)}`);
      fontHits += 1;
    }
  }
  if (fontHits === 0) {
    console.log('EXTERNAL FONT BAN: PASS (0 Google Fonts refs in index.html, vite.config.ts, src/)');
  }

  // 3. src/ui/ token purity (zero raw 6-digit hexes, zero localStorage)
  const uiFiles = walkFiles(path.join(ROOT, 'src', 'ui'), { excludeTests: true });
  let uiPureHits = 0;
  for (const file of uiFiles) {
    const text = readText(file);
    if (hexRe.test(text)) {
      fail(`Raw 6-digit hex found in src/ui/ primitive ${rel(file)} (use --ao-* tokens only)`);
      uiPureHits += 1;
    }
    if (/\blocalStorage\b/.test(text)) {
      fail(`Forbidden localStorage usage found in ${rel(file)}`);
      uiPureHits += 1;
    }
  }
  if (uiFiles.length > 0 && uiPureHits === 0) {
    console.log(`SRC/UI PURITY GATE: PASS (${uiFiles.length} files, 0 raw hexes, 0 localStorage)`);
  }

  // 4. index.html exact title contract
  const indexHtmlPath = path.join(ROOT, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    fail('index.html is missing — cannot verify <title> contract');
  } else {
    const indexHtml = readText(indexHtmlPath);
    if (!indexHtml.includes(`<title>${EXPECTED_TITLE}</title>`)) {
      fail(`index.html <title> contract violated (expected "${EXPECTED_TITLE}")`);
    } else {
      console.log('INDEX TITLE CONTRACT: PASS');
    }
  }

  // 5. Frozen-path safety: .env.example contract
  const envExamplePath = path.join(ROOT, '.env.example');
  if (!fs.existsSync(envExamplePath)) {
    fail('.env.example is missing');
  } else {
    const envText = readText(envExamplePath);
    if (!envText.includes(EXPECTED_ENV_CONTRACT)) {
      fail(`.env.example missing required contract line: "${EXPECTED_ENV_CONTRACT}"`);
    } else {
      console.log('ENV CONTRACT GATE: PASS');
    }
  }

  // 6. Frozen-path safety: package-lock.json sha256 (CRLF -> LF normalized for Windows checkouts)
  const lockPath = path.join(ROOT, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const normalizedLock = fs.readFileSync(lockPath, 'utf8').replace(/\r\n/g, '\n');
    const sha = createHash('sha256').update(normalizedLock, 'utf8').digest('hex');
    if (sha !== EXPECTED_LOCKFILE_SHA256) {
      fail(
        `package-lock.json sha256 mismatch (expected ${EXPECTED_LOCKFILE_SHA256}, got ${sha})`
      );
    } else {
      console.log(`LOCKFILE SHA256 GATE: PASS (${sha.slice(0, 16)}...)`);
    }
  } else if (process.env.CI) {
    fail('package-lock.json is missing in CI');
  } else {
    console.log('LOCKFILE SHA256 GATE: SKIP (package-lock.json not present in local container workspace)');
  }

  // 7. Frozen-path safety: protect all frozen paths except explicit V4-08A.1 allowlist when .git is available
  const V4_08A1_ALLOWED_PATHS = new Set([
    '.github/workflows/ci.yml',
    'db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql',
    'db/migrations/024_v4_08a3_mfa_step_up.sql',
    'db/migrations/025_v4_08s4_compliance_reviews.sql',
    'db/migrations/026_v4_08e1_scheduling.sql',
    'db/migrations/027_v4_08e2_attendance_coverage.sql',
    'db/migrations/028_v4_08e3_standby_replacements.sql',
    'db/migrations/029_v4_08e_hardening.sql',
    'db/migrations/030_v4_08f1_unified_approvals.sql',
    'db/migrations/031_v4_08h1_safety_sos_incidents.sql',
    'db/migrations/032_v4_08h2_standby_callouts.sql',
    'db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql',
    'db/migrations/033b_v4_08h2_standby_callouts_hardening.sql',
    'server/adapters/config.ts',
    'server/adapters/index.ts',
    'server/adapters/types.ts',
    'server/adminMfa.ts',
    'server/adminMfa.test.ts',
    'server/attendanceCoverageApi.ts',
    'server/attendanceCoverageApi.test.ts',
    'server/cookieSession.ts',
    'server/cookieSession.test.ts',
    'server/externalAdapters.test.ts',
    'server/index.ts',
    'server/governanceSettingsApi.ts', // Wave C owner-authorized mounted GM25 compatibility repair.
    'server/integrations.test.ts',
    'server/payoutWorker.ts',
    'server/pilotGoldenPath.test.ts',
    'server/productApi.ts',
    'server/productPgRepository.ts',
    'server/safetySosApi.ts',
    'server/safetySosApi.test.ts',
    'server/securityProviderPipelineMigration.test.ts',
    'server/server.test.ts',
    'server/standbyCalloutsApi.ts',
    'server/standbyCalloutsApi.test.ts',
    'server/standbyCalloutsMigration.test.ts',
    'server/schedulingApi.ts',
    'server/schedulingApi.test.ts',
    'server/standbyReplacementApi.ts',
    'server/standbyReplacementApi.test.ts',
    'server/teamReliabilityApi.ts',
    'server/unifiedApprovalsApi.ts',
    'server/unifiedApprovalsApi.test.ts',
    'server/waveBApi.ts',
    'server/waveB.test.ts',
    'server/waveCApi.ts',
    'server/waveCBindings.pg16.test.ts',
    'server/waveCE2eApi.ts',
    'server/waveCBatch2Api.ts',
    'server/waveCBatch3Api.ts',
    'server/v4ModuleWiringStatus.test.ts', // [V4-WIRE-T14] wiring regression guards (owner-approved).
    'docs/V4_MODULE_WIRING_STATUS.md', // [V4-WIRE-T14] regenerated from the live classifier (owner-approved).
    'src/navigation/waveC/batch3Contracts.ts',
    'db/migrations/033n_wave_c_batch2_tables.sql',
    'db/migrations/033o_wave_c_batch3_tables.sql',
    'server/waveCE2e.pg16.test.ts',
    'server/stubGapPackBApi.ts',
    'server/stubGapPackB.pg16.test.ts',
    'db/migrations/033v_stub_gap_pack_b.sql',
    'db/migrations/033m_wave_c_e2e_tables.sql',
    'server/waveC.test.ts',
    'server/waveDApi.ts',
    'server/waveD.test.ts',
    'server/waveFApi.ts',
    'server/waveF.test.ts',
    'server/waveIApi.ts',
    'server/waveI.test.ts',
    'server/waveRApi.ts',
    'server/waveR.test.ts',
    'server/waveT.test.ts',
    'server/waveUApi.ts',
    'server/auth.ts',
    'scripts/check-ui-rollout-gates.mjs',
    // Narrow owner-approved isolated slices already merged at 27b48d1 (033s, 033u) + 033x canonical effects B.
    'db/migrations/033s_symmetric_session_revocation.sql',
    'db/migrations/033u_stub_gap_pack_a.sql',
    'db/migrations/033x_canonical_effects_b.sql',
    'server/symmetricSessionRevocation.pg16.test.ts',
    'server/stubGapPackA.ts',
    'server/stubGapPackAApi.ts',
    'server/stubGapPackA.test.ts',
    'server/stubGapPackA.pg16.test.ts',
    'server/waveCCanonicalEffectsB.ts',
    'server/waveCCanonicalEffectsB.test.ts',
    'server/waveCCanonicalEffectsB.pg16.test.ts',
  ]);
  const FROZEN_PATHS = [
    'ui-kit/',
    'server/',
    'db/',
    'package.json',
    'package-lock.json',
    '.env.example',
    'docs/',
    'metadata.json',
  ];
  // Owner mandate R1-R5 at f0fb028 explicitly requires these narrow changes.
  // Content-bound exceptions: any future change/deletion remains disallowed.
  // ui-kit, package.json, package-lock, metadata and baseline are NOT exempted.
  const R1_R5_EXACT_BLOBS = new Map([
    ['db/migrations/033r_wave_c_fk_indexes_and_user_control.sql', 'ffa0263e658a55e3935a491f557be6909aaea4c6'],
    ['server/v4FinalAdminOpsApi.ts', '75b0ec150525e23dd063bdc64db08627bdd349e1'],
    ['server/v4FinalAgencyOpsApi.ts', 'a5ac349ccb67a073b9eeb4bd84d4787b80120f9b'],
    ['server/v4FinalBuyerOpsApi.ts', 'fd943892f6cdfeaa662cb391f7869ab604c1fa5e'],
    ['server/v4ReportsExportsApi.ts', '6cbec14f51625bb1b76ddbb7121122f343eb4f78'],
    ['server/waveEApi.ts', '9382a6a451587a3acea13e6722287e027a2dac72'],
    ['server/wavePApi.ts', '499bdbb19e0e6348c2c8dd5c98cd321ac7635c4d'],
    ['server/waveSApi.ts', '577f888ae3ff77e2839086936529b55ad20d655b'],
    ['db/migrations/033p_session_pair_revocation.sql', 'c34339b5980f822aefd5f05a12a10ad8d24053b5'],
    ['db/migrations/033q_booking_quota_and_mask.sql', '03b1509f4ed68f16f8f4fed5a39de06bd2adaa2c'],
    ['docs/UI_UX_CSS_JS_MANDATE.md', 'c0e6fe10bc2ef48e256d9c4ad8716a0cc7e0e731'],
    ['server/legacyMoney.test.ts', 'af971612253db007192d619844c6f7f511d21204'],
    ['server/legacyMoney.ts', 'd71bfd6792143c4b648e9b4979e422432302074a'],
  ]);
  // Content-bound exact-blob manifest for already-merged audit/v4-isolated-slices files.
  // Never exempts ui-kit/, package-lock.json, or metadata.json; any future edit/deletion fails closed.
  const AUDIT_BLOBS_PATH = path.join(ROOT, 'scripts', 'audit-inherited-exact-blobs.json');
  const NEVER_AUDIT_EXEMPT_PREFIXES = ['ui-kit/', 'package-lock.json', 'metadata.json'];
  const currentRefName =
    process.env.GITHUB_HEAD_REF?.trim() ||
    process.env.GITHUB_REF_NAME?.trim() ||
    (fs.existsSync(path.join(ROOT, '.git'))
      ? execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
      : '');
  const isAuditBranchRun =
    currentRefName.startsWith('audit/') ||
    (!IS_CI && currentRefName === 'main' && fs.existsSync(AUDIT_BLOBS_PATH));
  const AUDIT_INHERITED_EXACT_BLOBS = new Map();
  if (isAuditBranchRun && fs.existsSync(AUDIT_BLOBS_PATH)) {
    const rawAuditBlobs = JSON.parse(fs.readFileSync(AUDIT_BLOBS_PATH, 'utf8'));
    if (rawAuditBlobs && typeof rawAuditBlobs === 'object' && rawAuditBlobs.blobs && typeof rawAuditBlobs.blobs === 'object') {
      for (const [relPath, sha] of Object.entries(rawAuditBlobs.blobs)) {
        if (
          typeof sha === 'string' &&
          /^[0-9a-f]{40}$/.test(sha) &&
          !NEVER_AUDIT_EXEMPT_PREFIXES.some((prefix) => relPath === prefix || relPath.startsWith(prefix))
        ) {
          AUDIT_INHERITED_EXACT_BLOBS.set(relPath, sha);
        }
      }
    }
  }
  const hashFileBlob = (norm) => {
    const abs = path.join(ROOT, norm);
    const exact = execFileSync('git', ['hash-object', '--', norm], {
      cwd: ROOT, encoding: 'utf8',
    }).trim();
    return { exact, abs };
  };
  const isDisallowedFrozenPath = (p) => {
    const norm = p.trim().replaceAll('\\', '/');
    if (!norm || V4_08A1_ALLOWED_PATHS.has(norm)) return false;
    const expected = AUDIT_INHERITED_EXACT_BLOBS.get(norm) ?? R1_R5_EXACT_BLOBS.get(norm);
    if (!expected || !fs.existsSync(path.join(ROOT, norm))) return true;
    const { exact, abs } = hashFileBlob(norm);
    if (exact === expected) return false;
    // On Windows CRLF checkouts, compare canonical LF blob SHA (matches Linux CI).
    if (process.platform === 'win32') {
      const normalized = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
      const lfHash = execFileSync('git', ['hash-object', '--stdin'], {
        cwd: ROOT, input: normalized, encoding: 'utf8',
      }).trim();
      return lfHash !== expected;
    }
    return true;
  };
  const resolveGitBaseCommit = () => {
    const ghBase = process.env.GITHUB_BASE_REF?.trim();
    if (ghBase) {
      if (!/^[A-Za-z0-9._/-]+$/.test(ghBase) || ghBase.includes('..')) {
        throw new Error(`Invalid GITHUB_BASE_REF '${ghBase}'`);
      }
      return execFileSync('git', ['merge-base', 'HEAD', `origin/${ghBase}`], {
        cwd: ROOT,
        encoding: 'utf8',
      }).trim();
    }
    try {
      const mb = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (mb && headSha && mb !== headSha) {
        return mb;
      }
    } catch {
      // origin/main unavailable locally
    }
    return 'HEAD~1';
  };

  let resolvedBaseCommit = null;
  if (fs.existsSync(path.join(ROOT, '.git'))) {
    try {
      const rawDirty = execFileSync('git', ['status', '--porcelain', '-uall', '--', ...FROZEN_PATHS], {
        cwd: ROOT,
        encoding: 'utf8',
      });
      const dirty = rawDirty
        .replace(/\r\n/g, '\n')
        .split('\n')
        .filter((line) => line.length > 3)
        .flatMap((line) => {
          const body = line.slice(3).trim();
          return body.includes(' -> ') ? body.split(' -> ') : [body];
        })
        .filter(isDisallowedFrozenPath);
      if (dirty.length > 0) {
        fail(`Frozen paths have disallowed working-tree modifications:\n${dirty.join('\n')}`);
      }
      resolvedBaseCommit = resolveGitBaseCommit();
      let headDiff = [];
      try {
        const rawDiff = execFileSync(
          'git',
          ['diff', '--name-only', resolvedBaseCommit, 'HEAD', '--', ...FROZEN_PATHS],
          {
            cwd: ROOT,
            encoding: 'utf8',
          }
        );
        headDiff = rawDiff
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((line) => line.trim())
          .filter(isDisallowedFrozenPath);
      } catch (diffErr) {
        if (process.env.GITHUB_BASE_REF || IS_CI) {
          throw diffErr;
        }
      }
      if (headDiff.length > 0) {
        fail(`Frozen paths modified relative to ${resolvedBaseCommit}:\n${headDiff.join('\n')}`);
      }
      if (dirty.length === 0 && headDiff.length === 0) {
        console.log(
          `FROZEN PATHS GATE: PASS (0 disallowed edits across ${FROZEN_PATHS.length} frozen paths vs ${resolvedBaseCommit}; V4_08A1_ALLOWED_PATHS=${V4_08A1_ALLOWED_PATHS.size})`
        );
      }
    } catch (err) {
      fail(`Frozen paths git check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    console.log(
      `FROZEN PATHS GATE: SKIP (.git not present in container workspace; guards ${FROZEN_PATHS.join(', ')} except V4_08A1_ALLOWED_PATHS=${V4_08A1_ALLOWED_PATHS.size} in CI)`
    );
  }

  // 8. Protect scripts/ui-rollout-baseline.json so thresholds cannot be raised or keys deleted
  if (!WRITE_BASELINE && fs.existsSync(BASELINE_PATH)) {
    const curBaseline = JSON.parse(readText(BASELINE_PATH));
    if (fs.existsSync(path.join(ROOT, '.git'))) {
      let prevRaw = null;
      const baseRef = resolvedBaseCommit ?? resolveGitBaseCommit();
      try {
        prevRaw = execFileSync('git', ['show', `${baseRef}:scripts/ui-rollout-baseline.json`], {
          cwd: ROOT,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch (showErr) {
        if (process.env.GITHUB_BASE_REF || IS_CI) {
          fail(
            `Failed to read base baseline ${baseRef}:scripts/ui-rollout-baseline.json: ${showErr instanceof Error ? showErr.message : String(showErr)}`
          );
        }
        try {
          prevRaw = execFileSync('git', ['show', 'HEAD:scripts/ui-rollout-baseline.json'], {
            cwd: ROOT,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          });
        } catch {
          prevRaw = null;
        }
      }
      if (prevRaw) {
        const prev = JSON.parse(prevRaw);
        const baselinePairs = [
          ['legacyHexOccurrences', curBaseline.legacyHexOccurrences, prev.legacyHexOccurrences],
          ['uniqueHexesOutsideUiKitCount', curBaseline.uniqueHexesOutsideUiKitCount, prev.uniqueHexesOutsideUiKitCount],
          ['legacyTailwind.bgWhite', curBaseline.legacyTailwind?.bgWhite, prev.legacyTailwind?.bgWhite],
          ['legacyTailwind.textSlate', curBaseline.legacyTailwind?.textSlate, prev.legacyTailwind?.textSlate],
          ['legacyTailwind.textGray', curBaseline.legacyTailwind?.textGray, prev.legacyTailwind?.textGray],
          ['touchTargetViolations', curBaseline.touchTargetViolations, prev.touchTargetViolations],
          ['bundle.entryJsGzBytes', curBaseline.bundle?.entryJsGzBytes, prev.bundle?.entryJsGzBytes],
          ['bundle.largestLazyChunkGzBytes', curBaseline.bundle?.largestLazyChunkGzBytes, prev.bundle?.largestLazyChunkGzBytes],
          ['bundle.initialCssGzBytes', curBaseline.bundle?.initialCssGzBytes, prev.bundle?.initialCssGzBytes],
        ];
        let raised = false;
        for (const [label, curVal, prevVal] of baselinePairs) {
          if (typeof prevVal !== 'number' || !Number.isFinite(prevVal)) {
            fail(`Base baseline missing required numeric key ${label}`);
            raised = true;
            continue;
          }
          if (typeof curVal !== 'number' || !Number.isFinite(curVal)) {
            fail(`scripts/ui-rollout-baseline.json deleted or corrupted required key ${label} (was ${prevVal})`);
            raised = true;
            continue;
          }
          if (curVal > prevVal) {
            fail(
              `scripts/ui-rollout-baseline.json raised ${label} from ${prevVal} to ${curVal} (baseline cannot be raised)`
            );
            raised = true;
          }
        }
        if (!raised) {
          console.log('BASELINE PROTECTION GATE: PASS (scripts/ui-rollout-baseline.json not raised or weakened)');
        }
      } else if (IS_CI) {
        fail('Unable to resolve prior scripts/ui-rollout-baseline.json in CI');
      } else {
        console.log('BASELINE PROTECTION GATE: PASS (no prior baseline ref to compare locally)');
      }
    } else {
      console.log(
        'BASELINE PROTECTION GATE: SKIP (.git not present locally; CI blocks raising or deleting keys in scripts/ui-rollout-baseline.json)'
      );
    }
  }
}

function compareRatchet(current, baseline) {
  const checks = [
    ['legacyHexOccurrences', current.legacyHexOccurrences, baseline.legacyHexOccurrences],
    [
      'uniqueHexesOutsideUiKitCount',
      current.uniqueHexesOutsideUiKitCount,
      baseline.uniqueHexesOutsideUiKitCount,
    ],
    ['legacyTailwind.bgWhite', current.legacyTailwind.bgWhite, baseline.legacyTailwind.bgWhite],
    [
      'legacyTailwind.textSlate',
      current.legacyTailwind.textSlate,
      baseline.legacyTailwind.textSlate,
    ],
    ['legacyTailwind.textGray', current.legacyTailwind.textGray, baseline.legacyTailwind.textGray],
    ['touchTargetViolations', current.touchTargetViolations, baseline.touchTargetViolations],
  ];

  if (!baseline.bundle) {
    fail('scripts/ui-rollout-baseline.json is missing bundle metrics');
  } else if (!current.bundle || !current.bundle.entryJsFile || current.bundle.entryJsGzBytes === 0) {
    fail(
      'Missing dist/ build or entry JS chunk (entryJsGzBytes === 0) — fail-closed; run `npm run build` first.'
    );
  } else {
    checks.push(
      ['bundle.entryJsGzBytes', current.bundle.entryJsGzBytes, baseline.bundle.entryJsGzBytes],
      [
        'bundle.largestLazyChunkGzBytes',
        current.bundle.largestLazyChunkGzBytes,
        baseline.bundle.largestLazyChunkGzBytes,
      ],
      [
        'bundle.initialCssGzBytes',
        current.bundle.initialCssGzBytes,
        baseline.bundle.initialCssGzBytes,
      ]
    );
  }

  let regressed = 0;
  for (const [label, cur, base] of checks) {
    if (typeof cur !== 'number' || !Number.isFinite(cur)) {
      fail(`Missing or non-numeric current metric '${label}': ${String(cur)}`);
      regressed += 1;
      continue;
    }
    if (typeof base !== 'number' || !Number.isFinite(base)) {
      fail(`Missing or deleted baseline key '${label}' (fail-closed): ${String(base)}`);
      regressed += 1;
      continue;
    }
    const delta = cur - base;
    if (cur > base) {
      fail(`Ratchet regression in ${label}: ${cur} > baseline ${base} (+${delta})`);
      regressed += 1;
    } else {
      console.log(`RATCHET OK: ${label} = ${cur} (baseline ${base}, delta ${delta})`);
    }
  }
  if (regressed === 0) {
    console.log('RATCHET GATE: PASS (all metrics non-increasing)');
  }
  return regressed === 0;
}

function printMetricsSummary(metrics) {
  console.log('\n--- UI Rollout Metrics ---');
  console.log(
    `Legacy 6-digit hexes in src/: ${metrics.legacyHexOccurrences} (${metrics.uniqueHexCount} unique, ${metrics.uniqueHexesOutsideUiKitCount} outside ui-kit/tokens/web.css)`
  );
  console.log(
    `Legacy Tailwind classes: total=${metrics.legacyTailwind.total} (bg-white=${metrics.legacyTailwind.bgWhite}, text-slate-*=${metrics.legacyTailwind.textSlate}, text-gray-*=${metrics.legacyTailwind.textGray})`
  );
  console.log(`Touch-target violations (min-h-[32|36|40px]): ${metrics.touchTargetViolations}`);
  if (metrics.bundle) {
    const kb = (n) => `${(n / 1024).toFixed(2)} KB`;
    console.log(
      `Bundle (gzipped): entry=${kb(metrics.bundle.entryJsGzBytes)} (${metrics.bundle.entryJsFile}), largestLazy=${kb(metrics.bundle.largestLazyChunkGzBytes)} (${metrics.bundle.largestLazyChunkName}), initialCss=${kb(metrics.bundle.initialCssGzBytes)}`
    );
  } else {
    console.log('Bundle (gzipped): SKIP (dist/index.html not built yet)');
  }
}

runStaticGates();
const metrics = collectMetrics();
printMetricsSummary(metrics);

if (WRITE_BASELINE) {
  if (!metrics.bundle) {
    fail('Cannot write baseline without dist/ build — run `npm run build` first.');
  } else {
    let canWrite = true;
    if (fs.existsSync(BASELINE_PATH)) {
      const prevBaseline = JSON.parse(readText(BASELINE_PATH));
      console.log('\nComparing against previous baseline before --write-baseline:');
      canWrite = compareRatchet(metrics, prevBaseline);
    }
    if (!canWrite || (process.exitCode && process.exitCode !== 0)) {
      fail('Refusing --write-baseline because metrics regressed or baseline validation failed.');
    } else {
      const payload = {
        wave: 'UI-00',
        uiKitVersion: '3.4.2',
        lockfileSha256: EXPECTED_LOCKFILE_SHA256,
        ...metrics,
      };
      fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      console.log(`\nWrote baseline to ${rel(BASELINE_PATH)}`);
    }
  }
} else if (!fs.existsSync(BASELINE_PATH)) {
  fail('Missing scripts/ui-rollout-baseline.json — run with --write-baseline after npm run build.');
} else {
  const baseline = JSON.parse(readText(BASELINE_PATH));
  console.log('');
  compareRatchet(metrics, baseline);
}

if (process.exitCode && process.exitCode !== 0) {
  process.exit(process.exitCode);
}
