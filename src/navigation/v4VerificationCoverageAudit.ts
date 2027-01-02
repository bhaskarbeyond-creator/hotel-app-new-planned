/**
 * AtithiOps V4 — VERIFIED destination coverage audit (pure, fail-closed).
 *
 * For every destination whose `verificationStatus === 'VERIFIED'`, this audit requires:
 *   C1  a structured `evidence.testFile` (repo-relative path) is declared,
 *   C2  that file exists on disk (no path traversal, must stay inside the repo root),
 *   C3  the file mentions the destination id verbatim (proves it exercises that destination),
 *   C4  the file contains at least one real assertion (`assert`/`expect` call), i.e. it is not empty.
 *
 * It does NOT decide whether a test passes; CI and `npx tsx --test` do that. It decides whether a
 * VERIFIED claim is backed by a concrete, on-disk test that names the destination.
 *
 * The audit is pure: file I/O is injected so the fixtures in the test can prove fail-before/pass-after.
 */

export interface VerifiedCoverageDestination {
  readonly id: string;
  readonly verificationStatus?: string;
  readonly evidence?: unknown;
}

export interface VerifiedCoverageIo {
  /** Returns true when the repo-relative path exists as a regular file. */
  readonly fileExists: (relPath: string) => boolean;
  /** Returns the UTF-8 text of an existing repo-relative file. */
  readonly readText: (relPath: string) => string;
}

export type VerifiedCoverageFindingCode =
  | 'MISSING_TEST_FILE'
  | 'UNSAFE_TEST_PATH'
  | 'TEST_FILE_NOT_ON_DISK'
  | 'TEST_FILE_DOES_NOT_NAME_DESTINATION'
  | 'TEST_FILE_HAS_NO_ASSERTIONS';

export interface VerifiedCoverageFinding {
  readonly code: VerifiedCoverageFindingCode;
  readonly destinationId: string;
  readonly detail: string;
}

export interface VerifiedCoverageResult {
  readonly verifiedCount: number;
  readonly checkedCount: number;
  readonly findings: readonly VerifiedCoverageFinding[];
}

const ASSERTION_RE = /\b(?:assert(?:\.[A-Za-z]+)?|expect)\s*\(/;

function isUnsafeRelPath(relPath: string): boolean {
  if (relPath.length === 0) return true;
  if (relPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(relPath)) return true;
  if (relPath.includes('\\') || relPath.includes('\0')) return true;
  return relPath.split('/').some((seg) => seg === '..' || seg === '');
}

export function auditVerifiedCoverage(
  destinations: readonly VerifiedCoverageDestination[],
  io: VerifiedCoverageIo
): VerifiedCoverageResult {
  const findings: VerifiedCoverageFinding[] = [];
  let verifiedCount = 0;

  for (const dest of destinations) {
    if (dest.verificationStatus !== 'VERIFIED') continue;
    verifiedCount += 1;
    const id = dest.id;
    const evidence = dest.evidence as { testFile?: unknown } | undefined;
    const testFile = evidence && typeof evidence === 'object' ? evidence.testFile : undefined;

    if (typeof testFile !== 'string' || testFile.length === 0) {
      findings.push({ code: 'MISSING_TEST_FILE', destinationId: id, detail: 'VERIFIED destination declares no evidence.testFile' });
      continue;
    }
    if (isUnsafeRelPath(testFile)) {
      findings.push({ code: 'UNSAFE_TEST_PATH', destinationId: id, detail: `testFile '${testFile}' is not a safe repo-relative path` });
      continue;
    }
    if (!io.fileExists(testFile)) {
      findings.push({ code: 'TEST_FILE_NOT_ON_DISK', destinationId: id, detail: `testFile '${testFile}' does not exist` });
      continue;
    }
    const text = io.readText(testFile);
    if (!text.includes(id)) {
      findings.push({ code: 'TEST_FILE_DOES_NOT_NAME_DESTINATION', destinationId: id, detail: `'${testFile}' never mentions '${id}'` });
      continue;
    }
    if (!ASSERTION_RE.test(text)) {
      findings.push({ code: 'TEST_FILE_HAS_NO_ASSERTIONS', destinationId: id, detail: `'${testFile}' contains no assert/expect call` });
    }
  }

  return { verifiedCount, checkedCount: verifiedCount, findings };
}
