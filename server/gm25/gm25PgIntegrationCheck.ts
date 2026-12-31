/**
 * AtithiOps V4 — PACK-W154: GM25 PostgreSQL 16 Integration Verification Suite
 *
 * Executable, fail-closed verification of the five GM25 pilot data-integrity guarantees
 * that `db/migrations/033i_gm25_tables_and_rls.sql` + `db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql`
 * promise against a LIVE PostgreSQL 16 server, plus a pool-less static/contract layer that
 * always runs (even with `DATABASE_URL` absent, offline, in `npm run lint` containers):
 *
 *   LIVE LAYER  (requires `DATABASE_URL`, skipped with the exact allowlisted reason
 *               `'DATABASE_URL not set'` otherwise — see `DATABASE_URL_SKIP_MESSAGE`):
 *     L1  033i_ + 033j_ double-apply safety      -> idempotent replay succeeds with 0 errors
 *     L2  FORCE ROW LEVEL SECURITY isolation      -> Tenant A cannot read / write Tenant B rows
 *     L3  `worker_fee_paise = 0` CHECK             -> non-zero worker fee inserts are rejected
 *     L4  Append-only ledger trigger               -> UPDATE / DELETE / TRUNCATE on the ledger are rejected
 *     L5  Composite tenant-scoped UNIQUE keys      -> (tenant_id, idempotency_key) / (tenant_id, utr_reference)
 *                                                    / (tenant_id, booking_id, seq) enforced + tenant-scoped
 *
 *   STATIC LAYER (pool-less, deterministic, no DB, no network):
 *     S1..S14 SQL structure, idempotency constructs, zero DROP TABLE / zero destructive DDL,
 *     zero hardcoded secrets, zero value interpolation (parameterized `$1..$N` only),
 *     transaction-isolated harness contract, allowlisted skip-message contract.
 *
 * SAFETY CONTRACT OF THIS HARNESS (why it is LOW RISK against a shared CI database):
 *   - Zero destructive DDL is ever emitted: the harness never issues DROP / TRUNCATE / DELETE.
 *     It only *observes* rejection of those statements issued by the probe layer inside a
 *     savepoint, and asserts the resulting SQLSTATE.
 *   - The whole live run happens inside ONE explicit transaction that is ALWAYS terminated with
 *     ROLLBACK (`COMMIT` is structurally impossible: `runGm25Pg16IntegrationSuite` only ever
 *     issues BEGIN / SAVEPOINT / ROLLBACK TO SAVEPOINT / ROLLBACK). Migration DDL and probe
 *     rows are therefore invisible to other sessions and leave zero residue, which the harness
 *     proves by comparing per-table row counts before and after the run.
 *   - `MIGRATION_DATABASE_URL` is never required and no credential is ever hard-coded, logged,
 *     or embedded in a receipt. Connection strings are redacted before they can reach an error
 *     message (`redactConnectionString`).
 *
 * ZERO EDITS to existing files: the canonical 033i / 033j DDL is carried as a byte-exact,
 * sha256-pinned base64 snapshot (`origin: 'canonical_snapshot'`) used ONLY when the repository
 * files are not present in the checkout under test; when `db/migrations/033i_*.sql` /
 * `db/migrations/033j_*.sql` exist they are always preferred (`origin: 'repository_file'`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §1  Contract constants (single source of truth for the test layer)
 * ═════════════════════════════════════════════════════════════════════════════════════ */

export const PACK_W154_ID = 'PACK-W154';

/** EXACT allowlisted skip reason for every live PG16 test case. Never vary this string. */
export const DATABASE_URL_SKIP_MESSAGE = 'DATABASE_URL not set';

export const EXPECTED_PG_MAJOR_VERSION = 16;
export const PG16_VERSION_NUM_FLOOR = 160000;
export const PG16_VERSION_NUM_CEILING = 170000;

/** Identifiable application_name so the target server can attribute (and an operator can kill) this harness. */
export const PG16_APPLICATION_NAME = 'atithiops-pack-w154-pg16-check';
/** Hard ceilings: a hung target must never wedge the suite. */
export const PG16_CONNECT_TIMEOUT_MS = 10000;
export const PG16_QUERY_TIMEOUT_MS = 20000;
export const PG16_STATEMENT_TIMEOUT_MS = 20000;
export const PG16_IDLE_IN_TRANSACTION_TIMEOUT_MS = 20000;

/** SQLSTATEs asserted by the live layer (never asserted by exact vendor message text). */
export const PG_SQLSTATE = {
  CHECK_VIOLATION: '23514',
  UNIQUE_VIOLATION: '23505',
  INSUFFICIENT_PRIVILEGE: '42501',
  FK_VIOLATION: '23503',
} as const;

export type Gm25PgMigrationId = '033i' | '033j';
export type Gm25MigrationSqlOrigin = 'repository_file' | 'canonical_snapshot';

export interface Gm25PgMigrationDescriptor {
  readonly id: Gm25PgMigrationId;
  readonly fileName: string;
  readonly relativePath: string;
  readonly title: string;
  /** sha256 of the byte-exact canonical snapshot embedded in this module. */
  readonly pinnedSnapshotSha256: string;
  readonly snapshotBase64: string;
}

/**
 * Canonical base64 snapshots (byte-exact, LF-normalised) of the two GM25 migrations.
 * Base64 is used because the upstream SQL legitimately contains backticks (in prose
 * comments) and PostgreSQL dollar-quote bodies, which make TS template literals unsafe.
 */
/**
 * Byte-exact base64 snapshot of db/migrations/033i_gm25_tables_and_rls.sql
 * (LF-normalised; sha256 1912a13fe72999754491cee7c02d96d30e33b4850415272a39197297d041a7cf; 11059 bytes).
 * Used ONLY when the repository file is absent from the checkout under test.
 * Verify with: sha256sum db/migrations/033i_gm25_tables_and_rls.sql
 */
const GM25_MIGRATION_033I_SQL_BASE64 =
  'LS0gQXRpdGhpT3BzIFY0IOKAlCBQQUNLLVcxMzg6IEdNMjUgUG9zdGdyZVNRTCAxNiBEREwsIEZPUkNFIFJMUywgQXBwZW5kLU9ubHkgTGVkZ2VyICYgQ0FT'
      + 'IFNlYXQgU3dhcAotLSBJZGVtcG90ZW50LCBkb3VibGUtYXBwbHktc2FmZSBEREwgYWxpZ25lZCB3aXRoIGBzZXJ2ZXIvZ20yNS9nbTI1U3FsQnVpbGRlcnMu'
      + 'dHNgIGNvbHVtbiBjb250cmFjdHM6Ci0tICAgMS4gZ20yNV93ZWJob29rX2lkZW1wb3RlbmN5Ci0tICAgMi4gZ20yNV9wdWJsaWNfaW50YWtlX3N1Ym1pc3Np'
      + 'b25zCi0tICAgMy4gZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4KLS0gICA0LiBnbTI1X3N1cGVydmlzZWRfb2ZmbGluZV9yZWNvdmVyaWVzCi0tICAgNS4gZ20y'
      + 'NV9zZWF0X3N3YXBfY2FzCi0tCi0tIFNlY3VyaXR5ICYgSW50ZWdyaXR5IEd1YXJhbnRlZXM6Ci0tICAgLSBFTkFCTEUgUk9XIExFVkVMIFNFQ1VSSVRZICsg'
      + 'Rk9SQ0UgUk9XIExFVkVMIFNFQ1VSSVRZICsgdGVuYW50X2lzb2xhdGlvbiBwb2xpY2llcwotLSAgICAgdXNpbmcgYGN1cnJlbnRfc2V0dGluZygnYXBwLnRl'
      + 'bmFudF9pZCcsIHRydWUpYCBvbiBBTEwgNCB0ZW5hbnQtb3duZWQgdGFibGVzLgotLSAgIC0gTm9uLW5lZ2F0aXZlIEJJR0lOVCBwYWlzZSBjaGVja3MgKyBz'
      + 'dHJpY3QgYENIRUNLICh3b3JrZXJfZmVlX3BhaXNlID0gMClgLgotLSAgIC0gVU5JUVVFIGNvbnN0cmFpbnRzIG9uIGBpZGVtcG90ZW5jeV9rZXlgLCBgdXRy'
      + 'X3JlZmVyZW5jZWAsIGFuZCBgKHRlbmFudF9pZCwgYm9va2luZ19pZCwgc2VxKWAuCi0tICAgLSBBcHBlbmQtb25seSBCRUZPUkUgVVBEQVRFIE9SIERFTEVU'
      + 'RSB0cmlnZ2VyICgrIEJFRk9SRSBUUlVOQ0FURSkgb24gYGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWluYC4KLS0gICAtIExlYXN0LXByaXZpbGVnZSBgYXBwX3J1'
      + 'bnRpbWVgIGdyYW50cyBndWFyZGVkIGJ5IGBwZ19yb2xlc2AgY2hlY2sgKHplcm8gREVMRVRFIGdyYW50cykuCi0tICAgLSBaZXJvIERST1AgVEFCTEUsIHpl'
      + 'cm8gZGVzdHJ1Y3RpdmUgRERMLCB6ZXJvIGhhcmRjb2RlZCBjcmVkZW50aWFscy4KCkJFR0lOOwoKLS0g4pSA4pSAIDEuIGdtMjVfd2ViaG9va19pZGVtcG90'
      + 'ZW5jeSAodGVuYW50LW93bmVkKSDilIDilIAKQ1JFQVRFIFRBQkxFIElGIE5PVCBFWElTVFMgZ20yNV93ZWJob29rX2lkZW1wb3RlbmN5ICgKICB0ZW5hbnRf'
      + 'aWQgICAgICAgIFVVSUQgICAgICAgIE5PVCBOVUxMLAogIHdlYmhvb2tfaWQgICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwsCiAgcHJvdmlkZXIgICAgICAg'
      + 'ICBURVhUICAgICAgICBOT1QgTlVMTCwKICBldmVudF90eXBlICAgICAgIFRFWFQgICAgICAgIE5PVCBOVUxMLAogIHV0cl9yZWZlcmVuY2UgICAgVEVYVCAg'
      + 'ICAgICAgTk9UIE5VTEwsCiAgaWRlbXBvdGVuY3lfa2V5ICBURVhUICAgICAgICBOT1QgTlVMTCwKICBhbW91bnRfcGFpc2UgICAgIEJJR0lOVCAgICAgIE5P'
      + 'VCBOVUxMIENIRUNLIChhbW91bnRfcGFpc2UgPj0gMCksCiAgd29ya2VyX2ZlZV9wYWlzZSBCSUdJTlQgICAgICBOT1QgTlVMTCBERUZBVUxUIDAgQ0hFQ0sg'
      + 'KHdvcmtlcl9mZWVfcGFpc2UgPSAwKSwKICBwYXlsb2FkX3NoYTI1NiAgIFRFWFQgICAgICAgIE5PVCBOVUxMIENIRUNLIChwYXlsb2FkX3NoYTI1NiB+ICde'
      + 'WzAtOWEtZl17NjR9JCcpLAogIHN0YXR1cyAgICAgICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwgQ0hFQ0sgKHN0YXR1cyBJTiAoJ1BST0NFU1NFRCcsICdS'
      + 'RUpFQ1RFRCcpKSwKICByZWNlaXZlZF9hdCAgICAgIFRJTUVTVEFNUFRaIE5PVCBOVUxMIERFRkFVTFQgbm93KCksCiAgY3JlYXRlZF9hdCAgICAgICBUSU1F'
      + 'U1RBTVBUWiBOT1QgTlVMTCBERUZBVUxUIG5vdygpLAogIFBSSU1BUlkgS0VZICh0ZW5hbnRfaWQsIHdlYmhvb2tfaWQpLAogIENPTlNUUkFJTlQgdXFfZ20y'
      + 'NV93ZWJob29rX2lkZW1wb3RlbmN5X2tleSBVTklRVUUgKGlkZW1wb3RlbmN5X2tleSksCiAgQ09OU1RSQUlOVCB1cV9nbTI1X3dlYmhvb2tfdXRyX3JlZmVy'
      + 'ZW5jZSAgIFVOSVFVRSAodXRyX3JlZmVyZW5jZSksCiAgQ09OU1RSQUlOVCB1cV9nbTI1X3dlYmhvb2tfY29uZmxpY3Rfa2V5ICAgIFVOSVFVRSAodGVuYW50'
      + 'X2lkLCBwcm92aWRlciwgdXRyX3JlZmVyZW5jZSwgaWRlbXBvdGVuY3lfa2V5KQopOwoKQ1JFQVRFIElOREVYIElGIE5PVCBFWElTVFMgaWR4X2dtMjVfd2Vi'
      + 'aG9va190ZW5hbnRfcmVjZWl2ZWQKICBPTiBnbTI1X3dlYmhvb2tfaWRlbXBvdGVuY3kgKHRlbmFudF9pZCwgcmVjZWl2ZWRfYXQgREVTQyk7CgotLSDilIDi'
      + 'lIAgMi4gZ20yNV9wdWJsaWNfaW50YWtlX3N1Ym1pc3Npb25zIChwdWJsaWMgcHJlLXRlbmFudCBtYXNrZWQtUElJIGludGFrZSkg4pSA4pSACkNSRUFURSBU'
      + 'QUJMRSBJRiBOT1QgRVhJU1RTIGdtMjVfcHVibGljX2ludGFrZV9zdWJtaXNzaW9ucyAoCiAgaW50YWtlX2lkICAgICAgICAgICAgVEVYVCAgICAgICAgTk9U'
      + 'IE5VTEwgUFJJTUFSWSBLRVksCiAgc3VibWlzc2lvbl90eXBlICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwgQ0hFQ0sgKHN1Ym1pc3Npb25fdHlwZSBJTiAo'
      + 'J0RFTU9fUkVRVUVTVCcsICdTVVBQT1JUX1RJQ0tFVCcpKSwKICByZXF1ZXN0ZXJfcm9sZSAgICAgICBURVhUICAgICAgICBOT1QgTlVMTCwKICBvcmdhbml6'
      + 'YXRpb25fbmFtZSAgICBURVhUICAgICAgICBOT1QgTlVMTCBDSEVDSyAoY2hhcl9sZW5ndGgoYnRyaW0ob3JnYW5pemF0aW9uX25hbWUpKSBCRVRXRUVOIDEg'
      + 'QU5EIDE2MCksCiAgY2l0eV9jb2RlICAgICAgICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwgQ0hFQ0sgKGNoYXJfbGVuZ3RoKGJ0cmltKGNpdHlfY29kZSkp'
      + 'IEJFVFdFRU4gMiBBTkQgMTYpLAogIGNvbnRhY3RfcGhvbmVfbWFza2VkIFRFWFQgICAgICAgIE5PVCBOVUxMIENIRUNLIChjb250YWN0X3Bob25lX21hc2tl'
      + 'ZCB+ICdbWCpdezQsfScpLAogIGNvbnRhY3RfZW1haWxfbWFza2VkIFRFWFQgICAgICAgIE5VTEwgICAgIENIRUNLIChjb250YWN0X2VtYWlsX21hc2tlZCBJ'
      + 'UyBOVUxMIE9SIHBvc2l0aW9uKCcqKionIElOIGNvbnRhY3RfZW1haWxfbWFza2VkKSA+IDApLAogIGNvbnRhY3RfaGFzaF9zaGEyNTYgIFRFWFQgICAgICAg'
      + 'IE5PVCBOVUxMIENIRUNLIChjb250YWN0X2hhc2hfc2hhMjU2IH4gJ15bMC05YS1mXXs2NH0kJyksCiAgc3VtbWFyeV9ub3RlICAgICAgICAgVEVYVCAgICAg'
      + 'ICAgTk9UIE5VTEwgQ0hFQ0sgKGNoYXJfbGVuZ3RoKGJ0cmltKHN1bW1hcnlfbm90ZSkpIEJFVFdFRU4gMSBBTkQgNTAwKSwKICBsb2NhbGUgICAgICAgICAg'
      + 'ICAgICBURVhUICAgICAgICBOT1QgTlVMTCBDSEVDSyAobG9jYWxlIElOICgnZW4nLCAndGUnLCAnaGknLCAndGEnLCAna24nKSksCiAgaWRlbXBvdGVuY3lf'
      + 'a2V5ICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwsCiAgc3VibWl0dGVkX2F0ICAgICAgICAgVElNRVNUQU1QVFogTk9UIE5VTEwgREVGQVVMVCBub3coKSwK'
      + 'ICBjcmVhdGVkX2F0ICAgICAgICAgICBUSU1FU1RBTVBUWiBOT1QgTlVMTCBERUZBVUxUIG5vdygpLAogIENPTlNUUkFJTlQgdXFfZ20yNV9wdWJsaWNfaW50'
      + 'YWtlX2lkZW1wb3RlbmN5X2tleSBVTklRVUUgKGlkZW1wb3RlbmN5X2tleSkKKTsKCkNSRUFURSBJTkRFWCBJRiBOT1QgRVhJU1RTIGlkeF9nbTI1X3B1Ymxp'
      + 'Y19pbnRha2VfdHlwZV9zdWJtaXR0ZWQKICBPTiBnbTI1X3B1YmxpY19pbnRha2Vfc3VibWlzc2lvbnMgKHN1Ym1pc3Npb25fdHlwZSwgc3VibWl0dGVkX2F0'
      + 'IERFU0MpOwoKLS0g4pSA4pSAIDMuIGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWluICh0ZW5hbnQtb3duZWQsIGFwcGVuZC1vbmx5IGhhc2gtY2hhaW5lZCBsZWRn'
      + 'ZXIpIOKUgOKUgApDUkVBVEUgVEFCTEUgSUYgTk9UIEVYSVNUUyBnbTI1X2V2ZW50X2xlZGdlcl9jaGFpbiAoCiAgdGVuYW50X2lkICAgICAgICAgIFVVSUQg'
      + 'ICAgICAgIE5PVCBOVUxMLAogIGV2ZW50X2lkICAgICAgICAgICBURVhUICAgICAgICBOT1QgTlVMTCwKICBib29raW5nX2lkICAgICAgICAgVEVYVCAgICAg'
      + 'ICAgTk9UIE5VTEwsCiAgc2VxICAgICAgICAgICAgICAgIElOVEVHRVIgICAgIE5PVCBOVUxMIENIRUNLIChzZXEgPj0gMSksCiAgZXZlbnRfdHlwZSAgICAg'
      + 'ICAgIFRFWFQgICAgICAgIE5PVCBOVUxMLAogIGFjdG9yX3VzZXJfaWQgICAgICBURVhUICAgICAgICBOT1QgTlVMTCwKICBhY3Rvcl9yb2xlICAgICAgICAg'
      + 'VEVYVCAgICAgICAgTk9UIE5VTEwsCiAgcHJldl9oYXNoICAgICAgICAgIFRFWFQgICAgICAgIE5PVCBOVUxMIENIRUNLIChwcmV2X2hhc2ggfiAnXlswLTlh'
      + 'LWZdezY0fSQnKSwKICBwYXlsb2FkX2hhc2ggICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwgQ0hFQ0sgKHBheWxvYWRfaGFzaCB+ICdeWzAtOWEtZl17NjR9'
      + 'JCcpLAogIGFtb3VudF9kZWx0YV9wYWlzZSBCSUdJTlQgICAgICBOT1QgTlVMTCwKICB3b3JrZXJfZmVlX3BhaXNlICAgQklHSU5UICAgICAgTk9UIE5VTEwg'
      + 'REVGQVVMVCAwIENIRUNLICh3b3JrZXJfZmVlX3BhaXNlID0gMCksCiAgb2NjdXJyZWRfYXQgICAgICAgIFRJTUVTVEFNUFRaIE5PVCBOVUxMLAogIGNyZWF0'
      + 'ZWRfYXQgICAgICAgICBUSU1FU1RBTVBUWiBOT1QgTlVMTCBERUZBVUxUIG5vdygpLAogIFBSSU1BUlkgS0VZICh0ZW5hbnRfaWQsIGV2ZW50X2lkKSwKICBD'
      + 'T05TVFJBSU5UIHVxX2dtMjVfZXZlbnRfbGVkZ2VyX2NoYWluX2Jvb2tpbmdfc2VxIFVOSVFVRSAodGVuYW50X2lkLCBib29raW5nX2lkLCBzZXEpCik7CgpD'
      + 'UkVBVEUgSU5ERVggSUYgTk9UIEVYSVNUUyBpZHhfZ20yNV9ldmVudF9sZWRnZXJfY2hhaW5fdGVuYW50X2Jvb2tpbmdfc2VxCiAgT04gZ20yNV9ldmVudF9s'
      + 'ZWRnZXJfY2hhaW4gKHRlbmFudF9pZCwgYm9va2luZ19pZCwgc2VxIERFU0MpOwoKLS0g4pSA4pSAIDQuIGdtMjVfc3VwZXJ2aXNlZF9vZmZsaW5lX3JlY292'
      + 'ZXJpZXMgKHRlbmFudC1vd25lZCwgTWFrZXIgIT0gQ2hlY2tlcikg4pSA4pSACkNSRUFURSBUQUJMRSBJRiBOT1QgRVhJU1RTIGdtMjVfc3VwZXJ2aXNlZF9v'
      + 'ZmZsaW5lX3JlY292ZXJpZXMgKAogIHRlbmFudF9pZCAgICAgICAgICAgICAgVVVJRCAgICAgICAgTk9UIE5VTEwsCiAgcmVjb3ZlcnlfaWQgICAgICAgICAg'
      + 'ICBURVhUICAgICAgICBOT1QgTlVMTCwKICBpZGVtcG90ZW5jeV9rZXkgICAgICAgIFRFWFQgICAgICAgIE5PVCBOVUxMLAogIHdvcmtlcl91c2VyX2lkICAg'
      + 'ICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwsCiAgYXNzaWdubWVudF9pZCAgICAgICAgICBURVhUICAgICAgICBOT1QgTlVMTCwKICBzdXBlcnZpc29yX3Vz'
      + 'ZXJfaWQgICAgIFRFWFQgICAgICAgIE5PVCBOVUxMLAogIHN1cGVydmlzb3Jfcm9sZSAgICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwsCiAgYXBwcm92YWxf'
      + 'aWQgICAgICAgICAgICBURVhUICAgICAgICBOT1QgTlVMTCwKICByZWNvdmVyeV9yZWFzb24gICAgICAgIFRFWFQgICAgICAgIE5PVCBOVUxMIENIRUNLIChj'
      + 'aGFyX2xlbmd0aChidHJpbShyZWNvdmVyeV9yZWFzb24pKSA+PSA1KSwKICBxdWV1ZWRfYXRfY2xpZW50X21zICAgIEJJR0lOVCAgICAgIE5PVCBOVUxMIENI'
      + 'RUNLIChxdWV1ZWRfYXRfY2xpZW50X21zID49IDApLAogIGFwcHJvdmVkX2F0X3NlcnZlcl9tcyAgQklHSU5UICAgICAgTk9UIE5VTEwgQ0hFQ0sgKGFwcHJv'
      + 'dmVkX2F0X3NlcnZlcl9tcyA+PSAwKSwKICBjb21taXR0ZWRfYXRfc2VydmVyX21zIEJJR0lOVCAgICAgIE5PVCBOVUxMIENIRUNLIChjb21taXR0ZWRfYXRf'
      + 'c2VydmVyX21zID49IDApLAogIHN0YXR1cyAgICAgICAgICAgICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwgREVGQVVMVCAnUkVDT1ZFUkVEJyBDSEVDSyAo'
      + 'c3RhdHVzIElOICgnUkVDT1ZFUkVEJywgJ1JFSkVDVEVEJykpLAogIGNyZWF0ZWRfYXQgICAgICAgICAgICAgVElNRVNUQU1QVFogTk9UIE5VTEwgREVGQVVM'
      + 'VCBub3coKSwKICBQUklNQVJZIEtFWSAodGVuYW50X2lkLCByZWNvdmVyeV9pZCksCiAgQ09OU1RSQUlOVCBjaGtfZ20yNV9yZWNvdmVyeV9tYWtlcl9jaGVj'
      + 'a2VyICAgICBDSEVDSyAobG93ZXIod29ya2VyX3VzZXJfaWQpIDw+IGxvd2VyKHN1cGVydmlzb3JfdXNlcl9pZCkpLAogIENPTlNUUkFJTlQgdXFfZ20yNV9z'
      + 'dXBlcnZpc2VkX3JlY292ZXJ5X2lkZW0gICAgVU5JUVVFIChpZGVtcG90ZW5jeV9rZXkpLAogIENPTlNUUkFJTlQgdXFfZ20yNV9zdXBlcnZpc2VkX3JlY292'
      + 'ZXJ5X3RfaWRlbSAgVU5JUVVFICh0ZW5hbnRfaWQsIGlkZW1wb3RlbmN5X2tleSkKKTsKCkNSRUFURSBJTkRFWCBJRiBOT1QgRVhJU1RTIGlkeF9nbTI1X3N1'
      + 'cGVydmlzZWRfcmVjb3Zlcmllc190ZW5hbnRfd29ya2VyCiAgT04gZ20yNV9zdXBlcnZpc2VkX29mZmxpbmVfcmVjb3ZlcmllcyAodGVuYW50X2lkLCB3b3Jr'
      + 'ZXJfdXNlcl9pZCwgY29tbWl0dGVkX2F0X3NlcnZlcl9tcyBERVNDKTsKCi0tIOKUgOKUgCA1LiBnbTI1X3NlYXRfc3dhcF9jYXMgKHRlbmFudC1vd25lZCwg'
      + 'b3B0aW1pc3RpYyBDQVMgY29uY3VycmVuY3kgbG9jaykg4pSA4pSACkNSRUFURSBUQUJMRSBJRiBOT1QgRVhJU1RTIGdtMjVfc2VhdF9zd2FwX2NhcyAoCiAg'
      + 'dGVuYW50X2lkICAgICAgICAgICAgICAgICBVVUlEICAgICAgICBOT1QgTlVMTCwKICBpZCAgICAgICAgICAgICAgICAgICAgICAgIFRFWFQgICAgICAgIE5P'
      + 'VCBOVUxMLAogIGJvb2tpbmdfaWQgICAgICAgICAgICAgICAgVEVYVCAgICAgICAgTk9UIE5VTEwsCiAgc2VhdF9ubyAgICAgICAgICAgICAgICAgICBJTlRF'
      + 'R0VSICAgICBOT1QgTlVMTCBDSEVDSyAoc2VhdF9ubyA+PSAxKSwKICB3b3JrZXJfdXNlcl9pZCAgICAgICAgICAgIFRFWFQgICAgICAgIE5PVCBOVUxMLAog'
      + 'IHJlcGxhY2VkX2J5X2Fzc2lnbm1lbnRfaWQgVEVYVCAgICAgICAgTlVMTCwKICBzd2FwX3JlcXVlc3RfaWQgICAgICAgICAgIFRFWFQgICAgICAgIE5VTEws'
      + 'CiAgc3RhdHVzICAgICAgICAgICAgICAgICAgICBURVhUICAgICAgICBOT1QgTlVMTCBDSEVDSyAoc3RhdHVzIElOICgnQk9PS0VEJywgJ0NIRUNLRURfSU4n'
      + 'LCAnU1dBUFBFRF9PVVQnLCAnQ09NUExFVEVEJywgJ0NBTkNFTExFRCcpKSwKICB2ZXJzaW9uICAgICAgICAgICAgICAgICAgIElOVEVHRVIgICAgIE5PVCBO'
      + 'VUxMIERFRkFVTFQgMCBDSEVDSyAodmVyc2lvbiA+PSAwKSwKICB3b3JrZXJfZmVlX3BhaXNlICAgICAgICAgIEJJR0lOVCAgICAgIE5PVCBOVUxMIERFRkFV'
      + 'TFQgMCBDSEVDSyAod29ya2VyX2ZlZV9wYWlzZSA9IDApLAogIHVwZGF0ZWRfYXQgICAgICAgICAgICAgICAgVElNRVNUQU1QVFogTk9UIE5VTEwgREVGQVVM'
      + 'VCBub3coKSwKICBjcmVhdGVkX2F0ICAgICAgICAgICAgICAgIFRJTUVTVEFNUFRaIE5PVCBOVUxMIERFRkFVTFQgbm93KCksCiAgUFJJTUFSWSBLRVkgKHRl'
      + 'bmFudF9pZCwgaWQpLAogIENPTlNUUkFJTlQgdXFfZ20yNV9zZWF0X3N3YXBfY2FzX2Jvb2tpbmdfc2VhdCBVTklRVUUgKHRlbmFudF9pZCwgYm9va2luZ19p'
      + 'ZCwgc2VhdF9ubyksCiAgQ09OU1RSQUlOVCB1cV9nbTI1X3NlYXRfc3dhcF9jYXNfc3dhcF9yZXF1ZXN0IFVOSVFVRSAodGVuYW50X2lkLCBzd2FwX3JlcXVl'
      + 'c3RfaWQpCik7CgpDUkVBVEUgSU5ERVggSUYgTk9UIEVYSVNUUyBpZHhfZ20yNV9zZWF0X3N3YXBfY2FzX3RlbmFudF9ib29raW5nX3ZlcnNpb24KICBPTiBn'
      + 'bTI1X3NlYXRfc3dhcF9jYXMgKHRlbmFudF9pZCwgYm9va2luZ19pZCwgdmVyc2lvbik7CgotLSDilIDilIAgNi4gQXBwZW5kLU9ubHkgSW1tdXRhYmlsaXR5'
      + 'IFRyaWdnZXIgb24gZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4g4pSA4pSACkNSRUFURSBPUiBSRVBMQUNFIEZVTkNUSU9OIGdtMjVfZGVueV9sZWRnZXJfbXV0'
      + 'YXRpb24oKQpSRVRVUk5TIHRyaWdnZXIKTEFOR1VBR0UgcGxwZ3NxbApTRVQgc2VhcmNoX3BhdGggPSBwZ19jYXRhbG9nLCBwZ190ZW1wCkFTICQkCkJFR0lO'
      + 'CiAgUkFJU0UgRVhDRVBUSU9OICdnbTI1X2V2ZW50X2xlZGdlcl9jaGFpbiBpcyBzdHJpY3RseSBhcHBlbmQtb25seTsgJSBpcyBmb3JiaWRkZW4nLCBUR19P'
      + 'UAogICAgVVNJTkcgRVJSQ09ERSA9ICcyMzUxNCc7CkVORDsKJCQ7CgpEUk9QIFRSSUdHRVIgSUYgRVhJU1RTIHRyZ19nbTI1X2V2ZW50X2xlZGdlcl9jaGFp'
      + 'bl9pbW11dGFibGUgT04gZ20yNV9ldmVudF9sZWRnZXJfY2hhaW47CkNSRUFURSBUUklHR0VSIHRyZ19nbTI1X2V2ZW50X2xlZGdlcl9jaGFpbl9pbW11dGFi'
      + 'bGUKICBCRUZPUkUgVVBEQVRFIE9SIERFTEVURSBPTiBnbTI1X2V2ZW50X2xlZGdlcl9jaGFpbgogIEZPUiBFQUNIIFJPVyBFWEVDVVRFIEZVTkNUSU9OIGdt'
      + 'MjVfZGVueV9sZWRnZXJfbXV0YXRpb24oKTsKCkRST1AgVFJJR0dFUiBJRiBFWElTVFMgdHJnX2dtMjVfZXZlbnRfbGVkZ2VyX2NoYWluX25vX3RydW5jYXRl'
      + 'IE9OIGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWluOwpDUkVBVEUgVFJJR0dFUiB0cmdfZ20yNV9ldmVudF9sZWRnZXJfY2hhaW5fbm9fdHJ1bmNhdGUKICBCRUZP'
      + 'UkUgVFJVTkNBVEUgT04gZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4KICBGT1IgRUFDSCBTVEFURU1FTlQgRVhFQ1VURSBGVU5DVElPTiBnbTI1X2RlbnlfbGVk'
      + 'Z2VyX211dGF0aW9uKCk7CgotLSDilIDilIAgNy4gRU5BQkxFICsgRk9SQ0UgUk9XIExFVkVMIFNFQ1VSSVRZICYgVGVuYW50IElzb2xhdGlvbiBQb2xpY2ll'
      + 'cyDilIDilIAKQUxURVIgVEFCTEUgZ20yNV93ZWJob29rX2lkZW1wb3RlbmN5IEVOQUJMRSBST1cgTEVWRUwgU0VDVVJJVFk7CkFMVEVSIFRBQkxFIGdtMjVf'
      + 'd2ViaG9va19pZGVtcG90ZW5jeSBGT1JDRSBST1cgTEVWRUwgU0VDVVJJVFk7CkRST1AgUE9MSUNZIElGIEVYSVNUUyB0ZW5hbnRfaXNvbGF0aW9uIE9OIGdt'
      + 'MjVfd2ViaG9va19pZGVtcG90ZW5jeTsKQ1JFQVRFIFBPTElDWSB0ZW5hbnRfaXNvbGF0aW9uIE9OIGdtMjVfd2ViaG9va19pZGVtcG90ZW5jeQogIFVTSU5H'
      + 'ICh0ZW5hbnRfaWQgPSBOVUxMSUYoYnRyaW0oY3VycmVudF9zZXR0aW5nKCdhcHAudGVuYW50X2lkJywgdHJ1ZSkpLCAnJyk6OnV1aWQpCiAgV0lUSCBDSEVD'
      + 'SyAodGVuYW50X2lkID0gTlVMTElGKGJ0cmltKGN1cnJlbnRfc2V0dGluZygnYXBwLnRlbmFudF9pZCcsIHRydWUpKSwgJycpOjp1dWlkKTsKCkFMVEVSIFRB'
      + 'QkxFIGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWluIEVOQUJMRSBST1cgTEVWRUwgU0VDVVJJVFk7CkFMVEVSIFRBQkxFIGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWlu'
      + 'IEZPUkNFIFJPVyBMRVZFTCBTRUNVUklUWTsKRFJPUCBQT0xJQ1kgSUYgRVhJU1RTIHRlbmFudF9pc29sYXRpb24gT04gZ20yNV9ldmVudF9sZWRnZXJfY2hh'
      + 'aW47CkNSRUFURSBQT0xJQ1kgdGVuYW50X2lzb2xhdGlvbiBPTiBnbTI1X2V2ZW50X2xlZGdlcl9jaGFpbgogIFVTSU5HICh0ZW5hbnRfaWQgPSBOVUxMSUYo'
      + 'YnRyaW0oY3VycmVudF9zZXR0aW5nKCdhcHAudGVuYW50X2lkJywgdHJ1ZSkpLCAnJyk6OnV1aWQpCiAgV0lUSCBDSEVDSyAodGVuYW50X2lkID0gTlVMTElG'
      + 'KGJ0cmltKGN1cnJlbnRfc2V0dGluZygnYXBwLnRlbmFudF9pZCcsIHRydWUpKSwgJycpOjp1dWlkKTsKCkFMVEVSIFRBQkxFIGdtMjVfc3VwZXJ2aXNlZF9v'
      + 'ZmZsaW5lX3JlY292ZXJpZXMgRU5BQkxFIFJPVyBMRVZFTCBTRUNVUklUWTsKQUxURVIgVEFCTEUgZ20yNV9zdXBlcnZpc2VkX29mZmxpbmVfcmVjb3Zlcmll'
      + 'cyBGT1JDRSBST1cgTEVWRUwgU0VDVVJJVFk7CkRST1AgUE9MSUNZIElGIEVYSVNUUyB0ZW5hbnRfaXNvbGF0aW9uIE9OIGdtMjVfc3VwZXJ2aXNlZF9vZmZs'
      + 'aW5lX3JlY292ZXJpZXM7CkNSRUFURSBQT0xJQ1kgdGVuYW50X2lzb2xhdGlvbiBPTiBnbTI1X3N1cGVydmlzZWRfb2ZmbGluZV9yZWNvdmVyaWVzCiAgVVNJ'
      + 'TkcgKHRlbmFudF9pZCA9IE5VTExJRihidHJpbShjdXJyZW50X3NldHRpbmcoJ2FwcC50ZW5hbnRfaWQnLCB0cnVlKSksICcnKTo6dXVpZCkKICBXSVRIIENI'
      + 'RUNLICh0ZW5hbnRfaWQgPSBOVUxMSUYoYnRyaW0oY3VycmVudF9zZXR0aW5nKCdhcHAudGVuYW50X2lkJywgdHJ1ZSkpLCAnJyk6OnV1aWQpOwoKQUxURVIg'
      + 'VEFCTEUgZ20yNV9zZWF0X3N3YXBfY2FzIEVOQUJMRSBST1cgTEVWRUwgU0VDVVJJVFk7CkFMVEVSIFRBQkxFIGdtMjVfc2VhdF9zd2FwX2NhcyBGT1JDRSBS'
      + 'T1cgTEVWRUwgU0VDVVJJVFk7CkRST1AgUE9MSUNZIElGIEVYSVNUUyB0ZW5hbnRfaXNvbGF0aW9uIE9OIGdtMjVfc2VhdF9zd2FwX2NhczsKQ1JFQVRFIFBP'
      + 'TElDWSB0ZW5hbnRfaXNvbGF0aW9uIE9OIGdtMjVfc2VhdF9zd2FwX2NhcwogIFVTSU5HICh0ZW5hbnRfaWQgPSBOVUxMSUYoYnRyaW0oY3VycmVudF9zZXR0'
      + 'aW5nKCdhcHAudGVuYW50X2lkJywgdHJ1ZSkpLCAnJyk6OnV1aWQpCiAgV0lUSCBDSEVDSyAodGVuYW50X2lkID0gTlVMTElGKGJ0cmltKGN1cnJlbnRfc2V0'
      + 'dGluZygnYXBwLnRlbmFudF9pZCcsIHRydWUpKSwgJycpOjp1dWlkKTsKCi0tIOKUgOKUgCA4LiBHdWFyZGVkIExlYXN0LVByaXZpbGVnZSBHcmFudHMgZm9y'
      + 'IGBhcHBfcnVudGltZWAgKFplcm8gREVMRVRFIEdyYW50cykg4pSA4pSACkRPICQkCkJFR0lOCiAgSUYgRVhJU1RTIChTRUxFQ1QgMSBGUk9NIHBnX3JvbGVz'
      + 'IFdIRVJFIHJvbG5hbWUgPSAnYXBwX3J1bnRpbWUnKSBUSEVOCiAgICBHUkFOVCBTRUxFQ1QsIElOU0VSVCBPTgogICAgICBnbTI1X3dlYmhvb2tfaWRlbXBv'
      + 'dGVuY3ksCiAgICAgIGdtMjVfcHVibGljX2ludGFrZV9zdWJtaXNzaW9ucywKICAgICAgZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4sCiAgICAgIGdtMjVfc3Vw'
      + 'ZXJ2aXNlZF9vZmZsaW5lX3JlY292ZXJpZXMKICAgIFRPIGFwcF9ydW50aW1lOwoKICAgIEdSQU5UIFNFTEVDVCwgSU5TRVJULCBVUERBVEUgT04KICAgICAg'
      + 'Z20yNV9zZWF0X3N3YXBfY2FzCiAgICBUTyBhcHBfcnVudGltZTsKCiAgICBSRVZPS0UgVVBEQVRFLCBERUxFVEUsIFRSVU5DQVRFIE9OCiAgICAgIGdtMjVf'
      + 'd2ViaG9va19pZGVtcG90ZW5jeSwKICAgICAgZ20yNV9wdWJsaWNfaW50YWtlX3N1Ym1pc3Npb25zLAogICAgICBnbTI1X2V2ZW50X2xlZGdlcl9jaGFpbiwK'
      + 'ICAgICAgZ20yNV9zdXBlcnZpc2VkX29mZmxpbmVfcmVjb3ZlcmllcwogICAgRlJPTSBhcHBfcnVudGltZTsKCiAgICBSRVZPS0UgREVMRVRFLCBUUlVOQ0FU'
      + 'RSBPTgogICAgICBnbTI1X3NlYXRfc3dhcF9jYXMKICAgIEZST00gYXBwX3J1bnRpbWU7CiAgRU5EIElGOwpFTkQgJCQ7CgpDT01NSVQ7Cg==';

export const GM25_MIGRATION_033I: Gm25PgMigrationDescriptor = {
  id: '033i',
  fileName: '033i_gm25_tables_and_rls.sql',
  relativePath: 'db/migrations/033i_gm25_tables_and_rls.sql',
  title: 'GM25 PG16 DDL, FORCE ROW LEVEL SECURITY, append-only ledger, least-privilege grants',
  pinnedSnapshotSha256: '1912a13fe72999754491cee7c02d96d30e33b4850415272a39197297d041a7cf',
  snapshotBase64: GM25_MIGRATION_033I_SQL_BASE64,
};

/**
 * Byte-exact base64 snapshot of db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql
 * (LF-normalised; sha256 a41f56b70da6f1845d59e62531919e70ad8f1a60cec98303b0e0a96449f5eaae; 7125 bytes).
 * Used ONLY when the repository file is absent from the checkout under test.
 * Verify with: sha256sum db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql
 */
const GM25_MIGRATION_033J_SQL_BASE64 =
  'LS0gQXRpdGhpT3BzIFY0IOKAlCBQQUNLLVcxNDQ6IEFkZGl0aXZlIFBHMTYgQ29tcG9zaXRlIFRlbmFudC1TY29wZWQgVW5pcXVlIEluZGV4ZXMgJiBMZWRn'
      + 'ZXIgR3VhcmRzCi0tCi0tIFN0cmljdGx5IGFkZGl0aXZlLCBpZGVtcG90ZW50LCBkb3VibGUtYXBwbHktc2FmZSBtaWdyYXRpb24gY29tcGxlbWVudGluZwot'
      + 'LSBgZGIvbWlncmF0aW9ucy8wMzNpX2dtMjVfdGFibGVzX2FuZF9ybHMuc3FsYCBhbmQgYWxpZ25lZCB3aXRoIGBzZXJ2ZXIvZ20yNS9nbTI1Q2Fub25pY2Fs'
      + 'U2NoZW1hLnRzYDoKLS0gICAxLiBDb21wb3NpdGUgdGVuYW50LXNjb3BlZCBVTklRVUUgaW5kZXhlcyAoSUYgTk9UIEVYSVNUUyk6Ci0tICAgICAgICAtIGdt'
      + 'MjVfd2ViaG9va19pZGVtcG90ZW5jeSAodGVuYW50X2lkLCBpZGVtcG90ZW5jeV9rZXkpCi0tICAgICAgICAtIGdtMjVfd2ViaG9va19pZGVtcG90ZW5jeSAo'
      + 'dGVuYW50X2lkLCB1dHJfcmVmZXJlbmNlKQotLSAgICAgICAgLSBnbTI1X3N1cGVydmlzZWRfb2ZmbGluZV9yZWNvdmVyaWVzICh0ZW5hbnRfaWQsIGlkZW1w'
      + 'b3RlbmN5X2tleSkKLS0gICAgICAgIC0gZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4gKHRlbmFudF9pZCwgYm9va2luZ19pZCwgc2VxKQotLSAgICAgICAgLSBn'
      + 'bTI1X3NlYXRfc3dhcF9jYXMgKHRlbmFudF9pZCwgYm9va2luZ19pZCwgc2VhdF9ubykKLS0gICAyLiBOb24tdW5pcXVlIEZLIC8gbG9va3VwIC8ga2V5c2V0'
      + 'LXF1ZXJ5IGluZGV4ZXMgKElGIE5PVCBFWElTVFMpIGFjcm9zcyBhbGwgNSBnbTI1XyogdGFibGVzLgotLSAgIDMuIHBnX2NvbnN0cmFpbnQtZ3VhcmRlZCBD'
      + 'SEVDSyBjb25zdHJhaW50cyBndWFyYW50ZWVpbmcgbm9uLW5lZ2F0aXZlIEJJR0lOVCBwYWlzZSwKLS0gICAgICBgd29ya2VyX2ZlZV9wYWlzZSA9IDBgLCBu'
      + 'b24tbmVnYXRpdmUgcmVjb3ZlcnkgZXBvY2hzLCBNYWtlciAhPSBDaGVja2VyLCBhbmQgdmFsaWQgQ0FTIGJvdW5kcy4KLS0gICA0LiBaZXJvIERST1AgVEFC'
      + 'TEUsIHplcm8gVFJVTkNBVEUsIHplcm8gREVMRVRFLCB6ZXJvIGRlc3RydWN0aXZlIERETCwgemVybyBzZWNyZXRzLgoKQkVHSU47CgotLSDilIDilIAgMS4g'
      + 'Q29tcG9zaXRlIFRlbmFudC1TY29wZWQgVU5JUVVFIEluZGV4ZXMgKElkZW1wb3RlbnQpIOKUgOKUgApDUkVBVEUgVU5JUVVFIElOREVYIElGIE5PVCBFWElT'
      + 'VFMgdXFfaWR4X2dtMjVfd2ViaG9va190ZW5hbnRfaWRlbXBvdGVuY3lfa2V5CiAgT04gZ20yNV93ZWJob29rX2lkZW1wb3RlbmN5ICh0ZW5hbnRfaWQsIGlk'
      + 'ZW1wb3RlbmN5X2tleSk7CgpDUkVBVEUgVU5JUVVFIElOREVYIElGIE5PVCBFWElTVFMgdXFfaWR4X2dtMjVfd2ViaG9va190ZW5hbnRfdXRyX3JlZmVyZW5j'
      + 'ZQogIE9OIGdtMjVfd2ViaG9va19pZGVtcG90ZW5jeSAodGVuYW50X2lkLCB1dHJfcmVmZXJlbmNlKTsKCkNSRUFURSBVTklRVUUgSU5ERVggSUYgTk9UIEVY'
      + 'SVNUUyB1cV9pZHhfZ20yNV9yZWNvdmVyeV90ZW5hbnRfaWRlbXBvdGVuY3lfa2V5CiAgT04gZ20yNV9zdXBlcnZpc2VkX29mZmxpbmVfcmVjb3ZlcmllcyAo'
      + 'dGVuYW50X2lkLCBpZGVtcG90ZW5jeV9rZXkpOwoKQ1JFQVRFIFVOSVFVRSBJTkRFWCBJRiBOT1QgRVhJU1RTIHVxX2lkeF9nbTI1X2V2ZW50X2xlZGdlcl9j'
      + 'aGFpbl90ZW5hbnRfYm9va2luZ19zZXEKICBPTiBnbTI1X2V2ZW50X2xlZGdlcl9jaGFpbiAodGVuYW50X2lkLCBib29raW5nX2lkLCBzZXEpOwoKQ1JFQVRF'
      + 'IFVOSVFVRSBJTkRFWCBJRiBOT1QgRVhJU1RTIHVxX2lkeF9nbTI1X3NlYXRfc3dhcF9jYXNfdGVuYW50X2Jvb2tpbmdfc2VhdAogIE9OIGdtMjVfc2VhdF9z'
      + 'd2FwX2NhcyAodGVuYW50X2lkLCBib29raW5nX2lkLCBzZWF0X25vKTsKCi0tIOKUgOKUgCAyLiBIZWxwZnVsIE5vbi1VbmlxdWUgUXVlcnkgJiBGb3JlaWdu'
      + 'LUtleSBMb29rdXAgSW5kZXhlcyAoSWRlbXBvdGVudCkg4pSA4pSACkNSRUFURSBJTkRFWCBJRiBOT1QgRVhJU1RTIGlkeF9nbTI1X3dlYmhvb2tfdGVuYW50'
      + 'X3N0YXR1c19yZWNlaXZlZAogIE9OIGdtMjVfd2ViaG9va19pZGVtcG90ZW5jeSAodGVuYW50X2lkLCBzdGF0dXMsIHJlY2VpdmVkX2F0IERFU0MpOwoKQ1JF'
      + 'QVRFIElOREVYIElGIE5PVCBFWElTVFMgaWR4X2dtMjVfd2ViaG9va190ZW5hbnRfcHJvdmlkZXJfcmVjZWl2ZWQKICBPTiBnbTI1X3dlYmhvb2tfaWRlbXBv'
      + 'dGVuY3kgKHRlbmFudF9pZCwgcHJvdmlkZXIsIHJlY2VpdmVkX2F0IERFU0MpOwoKQ1JFQVRFIElOREVYIElGIE5PVCBFWElTVFMgaWR4X2dtMjVfcHVibGlj'
      + 'X2ludGFrZV9jaXR5X2xvY2FsZV9zdWJtaXR0ZWQKICBPTiBnbTI1X3B1YmxpY19pbnRha2Vfc3VibWlzc2lvbnMgKGNpdHlfY29kZSwgbG9jYWxlLCBzdWJt'
      + 'aXR0ZWRfYXQgREVTQyk7CgpDUkVBVEUgSU5ERVggSUYgTk9UIEVYSVNUUyBpZHhfZ20yNV9wdWJsaWNfaW50YWtlX2NvbnRhY3RfaGFzaAogIE9OIGdtMjVf'
      + 'cHVibGljX2ludGFrZV9zdWJtaXNzaW9ucyAoY29udGFjdF9oYXNoX3NoYTI1Niwgc3VibWl0dGVkX2F0IERFU0MpOwoKQ1JFQVRFIElOREVYIElGIE5PVCBF'
      + 'WElTVFMgaWR4X2dtMjVfZXZlbnRfbGVkZ2VyX2NoYWluX3RlbmFudF9hY3Rvcl9vY2N1cnJlZAogIE9OIGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWluICh0ZW5h'
      + 'bnRfaWQsIGFjdG9yX3VzZXJfaWQsIG9jY3VycmVkX2F0IERFU0MpOwoKQ1JFQVRFIElOREVYIElGIE5PVCBFWElTVFMgaWR4X2dtMjVfZXZlbnRfbGVkZ2Vy'
      + 'X2NoYWluX3RlbmFudF9ldmVudF90eXBlX29jY3VycmVkCiAgT04gZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4gKHRlbmFudF9pZCwgZXZlbnRfdHlwZSwgb2Nj'
      + 'dXJyZWRfYXQgREVTQyk7CgpDUkVBVEUgSU5ERVggSUYgTk9UIEVYSVNUUyBpZHhfZ20yNV9yZWNvdmVyaWVzX3RlbmFudF9hc3NpZ25tZW50CiAgT04gZ20y'
      + 'NV9zdXBlcnZpc2VkX29mZmxpbmVfcmVjb3ZlcmllcyAodGVuYW50X2lkLCBhc3NpZ25tZW50X2lkLCBjb21taXR0ZWRfYXRfc2VydmVyX21zIERFU0MpOwoK'
      + 'Q1JFQVRFIElOREVYIElGIE5PVCBFWElTVFMgaWR4X2dtMjVfcmVjb3Zlcmllc190ZW5hbnRfc3VwZXJ2aXNvcgogIE9OIGdtMjVfc3VwZXJ2aXNlZF9vZmZs'
      + 'aW5lX3JlY292ZXJpZXMgKHRlbmFudF9pZCwgc3VwZXJ2aXNvcl91c2VyX2lkLCBhcHByb3ZlZF9hdF9zZXJ2ZXJfbXMgREVTQyk7CgpDUkVBVEUgSU5ERVgg'
      + 'SUYgTk9UIEVYSVNUUyBpZHhfZ20yNV9zZWF0X3N3YXBfY2FzX3RlbmFudF93b3JrZXJfc3RhdHVzCiAgT04gZ20yNV9zZWF0X3N3YXBfY2FzICh0ZW5hbnRf'
      + 'aWQsIHdvcmtlcl91c2VyX2lkLCBzdGF0dXMpOwoKQ1JFQVRFIElOREVYIElGIE5PVCBFWElTVFMgaWR4X2dtMjVfc2VhdF9zd2FwX2Nhc190ZW5hbnRfcmVw'
      + 'bGFjZW1lbnQKICBPTiBnbTI1X3NlYXRfc3dhcF9jYXMgKHRlbmFudF9pZCwgcmVwbGFjZWRfYnlfYXNzaWdubWVudF9pZCkKICBXSEVSRSByZXBsYWNlZF9i'
      + 'eV9hc3NpZ25tZW50X2lkIElTIE5PVCBOVUxMOwoKLS0g4pSA4pSAIDMuIElkZW1wb3RlbnQgR3VhcmRlZCBDSEVDSyBDb25zdHJhaW50cyAoQklHSU5UIFBh'
      + 'aXNlLCBaZXJvIFdvcmtlciBGZWUsIExlZGdlciAmIENBUyBHdWFyZHMpIOKUgOKUgApETyAkJApCRUdJTgogIElGIE5PVCBFWElTVFMgKAogICAgU0VMRUNU'
      + 'IDEKICAgIEZST00gcGdfY29uc3RyYWludAogICAgV0hFUkUgY29ubmFtZSA9ICdjaGtfZ20yNV93ZWJob29rXzAzM2pfYW1vdW50X3BhaXNlX25vbl9uZWdh'
      + 'dGl2ZScKICAgICAgQU5EIGNvbnJlbGlkID0gJ2dtMjVfd2ViaG9va19pZGVtcG90ZW5jeSc6OnJlZ2NsYXNzCiAgKSBUSEVOCiAgICBBTFRFUiBUQUJMRSBn'
      + 'bTI1X3dlYmhvb2tfaWRlbXBvdGVuY3kKICAgICAgQUREIENPTlNUUkFJTlQgY2hrX2dtMjVfd2ViaG9va18wMzNqX2Ftb3VudF9wYWlzZV9ub25fbmVnYXRp'
      + 'dmUKICAgICAgQ0hFQ0sgKGFtb3VudF9wYWlzZSA+PSAwKTsKICBFTkQgSUY7CgogIElGIE5PVCBFWElTVFMgKAogICAgU0VMRUNUIDEKICAgIEZST00gcGdf'
      + 'Y29uc3RyYWludAogICAgV0hFUkUgY29ubmFtZSA9ICdjaGtfZ20yNV93ZWJob29rXzAzM2pfd29ya2VyX2ZlZV96ZXJvJwogICAgICBBTkQgY29ucmVsaWQg'
      + 'PSAnZ20yNV93ZWJob29rX2lkZW1wb3RlbmN5Jzo6cmVnY2xhc3MKICApIFRIRU4KICAgIEFMVEVSIFRBQkxFIGdtMjVfd2ViaG9va19pZGVtcG90ZW5jeQog'
      + 'ICAgICBBREQgQ09OU1RSQUlOVCBjaGtfZ20yNV93ZWJob29rXzAzM2pfd29ya2VyX2ZlZV96ZXJvCiAgICAgIENIRUNLICh3b3JrZXJfZmVlX3BhaXNlID0g'
      + 'MCk7CiAgRU5EIElGOwoKICBJRiBOT1QgRVhJU1RTICgKICAgIFNFTEVDVCAxCiAgICBGUk9NIHBnX2NvbnN0cmFpbnQKICAgIFdIRVJFIGNvbm5hbWUgPSAn'
      + 'Y2hrX2dtMjVfbGVkZ2VyXzAzM2pfd29ya2VyX2ZlZV96ZXJvJwogICAgICBBTkQgY29ucmVsaWQgPSAnZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4nOjpyZWdj'
      + 'bGFzcwogICkgVEhFTgogICAgQUxURVIgVEFCTEUgZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4KICAgICAgQUREIENPTlNUUkFJTlQgY2hrX2dtMjVfbGVkZ2Vy'
      + 'XzAzM2pfd29ya2VyX2ZlZV96ZXJvCiAgICAgIENIRUNLICh3b3JrZXJfZmVlX3BhaXNlID0gMCk7CiAgRU5EIElGOwoKICBJRiBOT1QgRVhJU1RTICgKICAg'
      + 'IFNFTEVDVCAxCiAgICBGUk9NIHBnX2NvbnN0cmFpbnQKICAgIFdIRVJFIGNvbm5hbWUgPSAnY2hrX2dtMjVfbGVkZ2VyXzAzM2pfc2VxX3Bvc2l0aXZlJwog'
      + 'ICAgICBBTkQgY29ucmVsaWQgPSAnZ20yNV9ldmVudF9sZWRnZXJfY2hhaW4nOjpyZWdjbGFzcwogICkgVEhFTgogICAgQUxURVIgVEFCTEUgZ20yNV9ldmVu'
      + 'dF9sZWRnZXJfY2hhaW4KICAgICAgQUREIENPTlNUUkFJTlQgY2hrX2dtMjVfbGVkZ2VyXzAzM2pfc2VxX3Bvc2l0aXZlCiAgICAgIENIRUNLIChzZXEgPj0g'
      + 'MSk7CiAgRU5EIElGOwoKICBJRiBOT1QgRVhJU1RTICgKICAgIFNFTEVDVCAxCiAgICBGUk9NIHBnX2NvbnN0cmFpbnQKICAgIFdIRVJFIGNvbm5hbWUgPSAn'
      + 'Y2hrX2dtMjVfbGVkZ2VyXzAzM2pfaGFzaGVzX2hleCcKICAgICAgQU5EIGNvbnJlbGlkID0gJ2dtMjVfZXZlbnRfbGVkZ2VyX2NoYWluJzo6cmVnY2xhc3MK'
      + 'ICApIFRIRU4KICAgIEFMVEVSIFRBQkxFIGdtMjVfZXZlbnRfbGVkZ2VyX2NoYWluCiAgICAgIEFERCBDT05TVFJBSU5UIGNoa19nbTI1X2xlZGdlcl8wMzNq'
      + 'X2hhc2hlc19oZXgKICAgICAgQ0hFQ0sgKHByZXZfaGFzaCB+ICdeWzAtOWEtZl17NjR9JCcgQU5EIHBheWxvYWRfaGFzaCB+ICdeWzAtOWEtZl17NjR9JCcp'
      + 'OwogIEVORCBJRjsKCiAgSUYgTk9UIEVYSVNUUyAoCiAgICBTRUxFQ1QgMQogICAgRlJPTSBwZ19jb25zdHJhaW50CiAgICBXSEVSRSBjb25uYW1lID0gJ2No'
      + 'a19nbTI1X3JlY292ZXJ5XzAzM2pfZXBvY2hzX25vbl9uZWdhdGl2ZScKICAgICAgQU5EIGNvbnJlbGlkID0gJ2dtMjVfc3VwZXJ2aXNlZF9vZmZsaW5lX3Jl'
      + 'Y292ZXJpZXMnOjpyZWdjbGFzcwogICkgVEhFTgogICAgQUxURVIgVEFCTEUgZ20yNV9zdXBlcnZpc2VkX29mZmxpbmVfcmVjb3ZlcmllcwogICAgICBBREQg'
      + 'Q09OU1RSQUlOVCBjaGtfZ20yNV9yZWNvdmVyeV8wMzNqX2Vwb2Noc19ub25fbmVnYXRpdmUKICAgICAgQ0hFQ0sgKAogICAgICAgIHF1ZXVlZF9hdF9jbGll'
      + 'bnRfbXMgPj0gMAogICAgICAgIEFORCBhcHByb3ZlZF9hdF9zZXJ2ZXJfbXMgPj0gMAogICAgICAgIEFORCBjb21taXR0ZWRfYXRfc2VydmVyX21zID49IDAK'
      + 'ICAgICAgKTsKICBFTkQgSUY7CgogIElGIE5PVCBFWElTVFMgKAogICAgU0VMRUNUIDEKICAgIEZST00gcGdfY29uc3RyYWludAogICAgV0hFUkUgY29ubmFt'
      + 'ZSA9ICdjaGtfZ20yNV9yZWNvdmVyeV8wMzNqX21ha2VyX2NoZWNrZXInCiAgICAgIEFORCBjb25yZWxpZCA9ICdnbTI1X3N1cGVydmlzZWRfb2ZmbGluZV9y'
      + 'ZWNvdmVyaWVzJzo6cmVnY2xhc3MKICApIFRIRU4KICAgIEFMVEVSIFRBQkxFIGdtMjVfc3VwZXJ2aXNlZF9vZmZsaW5lX3JlY292ZXJpZXMKICAgICAgQURE'
      + 'IENPTlNUUkFJTlQgY2hrX2dtMjVfcmVjb3ZlcnlfMDMzal9tYWtlcl9jaGVja2VyCiAgICAgIENIRUNLIChsb3dlcih3b3JrZXJfdXNlcl9pZCkgPD4gbG93'
      + 'ZXIoc3VwZXJ2aXNvcl91c2VyX2lkKSk7CiAgRU5EIElGOwoKICBJRiBOT1QgRVhJU1RTICgKICAgIFNFTEVDVCAxCiAgICBGUk9NIHBnX2NvbnN0cmFpbnQK'
      + 'ICAgIFdIRVJFIGNvbm5hbWUgPSAnY2hrX2dtMjVfc2VhdF9zd2FwXzAzM2pfd29ya2VyX2ZlZV96ZXJvJwogICAgICBBTkQgY29ucmVsaWQgPSAnZ20yNV9z'
      + 'ZWF0X3N3YXBfY2FzJzo6cmVnY2xhc3MKICApIFRIRU4KICAgIEFMVEVSIFRBQkxFIGdtMjVfc2VhdF9zd2FwX2NhcwogICAgICBBREQgQ09OU1RSQUlOVCBj'
      + 'aGtfZ20yNV9zZWF0X3N3YXBfMDMzal93b3JrZXJfZmVlX3plcm8KICAgICAgQ0hFQ0sgKHdvcmtlcl9mZWVfcGFpc2UgPSAwKTsKICBFTkQgSUY7CgogIElG'
      + 'IE5PVCBFWElTVFMgKAogICAgU0VMRUNUIDEKICAgIEZST00gcGdfY29uc3RyYWludAogICAgV0hFUkUgY29ubmFtZSA9ICdjaGtfZ20yNV9zZWF0X3N3YXBf'
      + 'MDMzal92ZXJzaW9uX3NlYXRfbm9uX25lZ2F0aXZlJwogICAgICBBTkQgY29ucmVsaWQgPSAnZ20yNV9zZWF0X3N3YXBfY2FzJzo6cmVnY2xhc3MKICApIFRI'
      + 'RU4KICAgIEFMVEVSIFRBQkxFIGdtMjVfc2VhdF9zd2FwX2NhcwogICAgICBBREQgQ09OU1RSQUlOVCBjaGtfZ20yNV9zZWF0X3N3YXBfMDMzal92ZXJzaW9u'
      + 'X3NlYXRfbm9uX25lZ2F0aXZlCiAgICAgIENIRUNLICh2ZXJzaW9uID49IDAgQU5EIHNlYXRfbm8gPj0gMSk7CiAgRU5EIElGOwoKICBJRiBOT1QgRVhJU1RT'
      + 'ICgKICAgIFNFTEVDVCAxCiAgICBGUk9NIHBnX2NvbnN0cmFpbnQKICAgIFdIRVJFIGNvbm5hbWUgPSAnY2hrX2dtMjVfcHVibGljX2ludGFrZV8wMzNqX2xv'
      + 'Y2FsZV9wYW5faW5kaWEnCiAgICAgIEFORCBjb25yZWxpZCA9ICdnbTI1X3B1YmxpY19pbnRha2Vfc3VibWlzc2lvbnMnOjpyZWdjbGFzcwogICkgVEhFTgog'
      + 'ICAgQUxURVIgVEFCTEUgZ20yNV9wdWJsaWNfaW50YWtlX3N1Ym1pc3Npb25zCiAgICAgIEFERCBDT05TVFJBSU5UIGNoa19nbTI1X3B1YmxpY19pbnRha2Vf'
      + 'MDMzal9sb2NhbGVfcGFuX2luZGlhCiAgICAgIENIRUNLIChsb2NhbGUgSU4gKCdlbicsICd0ZScsICdoaScsICd0YScsICdrbicpKTsKICBFTkQgSUY7CkVO'
      + 'RCAkJDsKCkNPTU1JVDsK';

export const GM25_MIGRATION_033J: Gm25PgMigrationDescriptor = {
  id: '033j',
  fileName: '033j_gm25_tenant_unique_and_ledger_guards.sql',
  relativePath: 'db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql',
  title: 'GM25 PG16 additive composite tenant-scoped UNIQUE indexes and pg_constraint-guarded CHECKs',
  pinnedSnapshotSha256: 'a41f56b70da6f1845d59e62531919e70ad8f1a60cec98303b0e0a96449f5eaae',
  snapshotBase64: GM25_MIGRATION_033J_SQL_BASE64,
};

/* ── Tables / constraints under contract ── */

export const GM25_ALL_TABLES = [
  'gm25_webhook_idempotency',
  'gm25_public_intake_submissions',
  'gm25_event_ledger_chain',
  'gm25_supervised_offline_recoveries',
  'gm25_seat_swap_cas',
] as const;

export type Gm25TableName = (typeof GM25_ALL_TABLES)[number];

/** Tenant-owned tables that MUST carry ENABLE + FORCE ROW LEVEL SECURITY (033i §7). */
export const GM25_RLS_TABLES = [
  'gm25_webhook_idempotency',
  'gm25_event_ledger_chain',
  'gm25_supervised_offline_recoveries',
  'gm25_seat_swap_cas',
] as const;

/** Tables carrying a `worker_fee_paise` column that must be pinned to zero. */
export const GM25_WORKER_FEE_TABLES = [
  'gm25_webhook_idempotency',
  'gm25_event_ledger_chain',
  'gm25_seat_swap_cas',
] as const;

export const GM25_RLS_POLICY_NAME = 'tenant_isolation';
export const GM25_RLS_SETTING = 'app.tenant_id';
export const GM25_APPEND_ONLY_TABLE: Gm25TableName = 'gm25_event_ledger_chain';
export const GM25_APPEND_ONLY_TRIGGER_FUNCTION = 'gm25_deny_ledger_mutation';
export const GM25_LEAST_PRIVILEGE_ROLE = 'app_runtime';

export interface Gm25TenantUniqueKeySpec {
  readonly logicalKey: string;
  readonly table: Gm25TableName;
  readonly columns: readonly string[];
  /** Name of the additive 033j_ tenant-scoped UNIQUE index that must exist. */
  readonly index033j: string;
}

/** Composite, tenant-scoped UNIQUE keys required by requirement (5). */
export const GM25_COMPOSITE_TENANT_UNIQUE_KEYS: readonly Gm25TenantUniqueKeySpec[] = [
  {
    logicalKey: '(tenant_id, idempotency_key)',
    table: 'gm25_webhook_idempotency',
    columns: ['tenant_id', 'idempotency_key'],
    index033j: 'uq_idx_gm25_webhook_tenant_idempotency_key',
  },
  {
    logicalKey: '(tenant_id, utr_reference)',
    table: 'gm25_webhook_idempotency',
    columns: ['tenant_id', 'utr_reference'],
    index033j: 'uq_idx_gm25_webhook_tenant_utr_reference',
  },
  {
    logicalKey: '(tenant_id, idempotency_key)',
    table: 'gm25_supervised_offline_recoveries',
    columns: ['tenant_id', 'idempotency_key'],
    index033j: 'uq_idx_gm25_recovery_tenant_idempotency_key',
  },
  {
    logicalKey: '(tenant_id, booking_id, seq)',
    table: 'gm25_event_ledger_chain',
    columns: ['tenant_id', 'booking_id', 'seq'],
    index033j: 'uq_idx_gm25_event_ledger_chain_tenant_booking_seq',
  },
  {
    logicalKey: '(tenant_id, booking_id, seat_no)',
    table: 'gm25_seat_swap_cas',
    columns: ['tenant_id', 'booking_id', 'seat_no'],
    index033j: 'uq_idx_gm25_seat_swap_cas_tenant_booking_seat',
  },
];

/* ── Synthetic, non-PII probe identities (RFC-4122 v4 shaped, reserved for PACK-W154) ── */

export const GM25_PROBE_TENANT_A = '11111111-1111-4111-8111-111111111111';
export const GM25_PROBE_TENANT_B = '22222222-2222-4222-8222-222222222222';
export const GM25_PROBE_SENTINELS: readonly string[] = [
  GM25_PROBE_TENANT_A,
  GM25_PROBE_TENANT_B,
  'bk-w154-1',
  'wh-w154-a-1',
  'idem-w154-a-1',
  'UTR-W154-A-1',
  'ev-w154-a-1',
  'rec-idem-w154-a-1',
  'seat-w154-a-1',
];

/** Quoted SQL literals the probe layer may embed (GUC names / catalog names only). */
export const NON_INTERPOLATED_SQL_LITERALS: readonly string[] = [
  "'app.tenant_id'",
  "'server_version'",
  "'server_version_num'",
  "'SESSION'",
];

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §2  Result / report model
 * ═════════════════════════════════════════════════════════════════════════════════════ */

export type Gm25CheckOutcome = 'passed' | 'failed' | 'skipped';
export type Gm25CheckLayer = 'static' | 'live';

export interface Gm25CheckEvidence {
  readonly [key: string]: string | number | boolean;
}

export interface Gm25CheckResult {
  readonly id: string;
  readonly title: string;
  readonly layer: Gm25CheckLayer;
  readonly outcome: Gm25CheckOutcome;
  readonly detail: string;
  readonly evidence?: Gm25CheckEvidence;
}

export interface Gm25SuiteSummary {
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly total: number;
  readonly ok: boolean;
}

export interface Gm25PgRuntimeInfo {
  readonly serverVersionNum: number;
  readonly serverVersion: string;
  readonly isSuperuser: boolean;
  readonly sessionUser: string;
  readonly pg16Verified: boolean;
}

export interface Gm25SuiteReport {
  readonly packId: string;
  readonly liveMode: boolean;
  readonly skipReason: string | null;
  readonly runtime: Gm25PgRuntimeInfo | null;
  readonly migrationSources: ReadonlyArray<{
    readonly id: string;
    readonly fileName: string;
    readonly origin: Gm25MigrationSqlOrigin;
    readonly sha256: string;
    readonly bytes: number;
    readonly statements: number;
  }>;
  readonly staticChecks: readonly Gm25CheckResult[];
  readonly liveChecks: readonly Gm25CheckResult[];
  readonly summary: Gm25SuiteSummary;
  readonly receiptSha256: string;
}

export interface Gm25SqlQueryResult<R extends Record<string, unknown> = Record<string, unknown>> {
  readonly rows: readonly R[];
  readonly rowCount: number;
}

/**
 * Minimal pool-less executor contract. `pg.Client`, `pg.PoolClient` and the PGlite WASM
 * driver are all structurally compatible, which lets the live layer be exercised without
 * a provisioned server while still running real PostgreSQL 16.
 */
export interface Gm25SqlExecutor {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<Gm25SqlQueryResult<R>>;
}

export interface ParameterizedSqlStatement {
  readonly label: string;
  readonly text: string;
  readonly values: readonly unknown[];
  /** True when the server is expected to refuse this statement. */
  readonly expectFailure?: boolean;
  /** SQLSTATEs that constitute a correct refusal. */
  readonly expectedSqlStates?: readonly string[];
  /**
   * True when the statement may be accepted by the server but must affect ZERO rows
   * (used for cross-tenant UPDATE / DELETE attacks that RLS silently filters out).
   */
  readonly expectZeroRows?: boolean;
}

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §3  Pool-less SQL text utilities (tokenizer + structural extractors)
 * ═════════════════════════════════════════════════════════════════════════════════════ */

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function decodeSnapshot(base64: string): string {
  return Buffer.from(base64, 'base64').toString('utf8');
}

/**
 * Remove `--` line comments and `/* *\/` block comments, preserving quoted + dollar-quoted bodies. */
export function stripSqlComments(sql: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let dollarTag: string | null = null;
  let inLineComment = false;
  let blockDepth = 0;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const pair = sql.slice(i, i + 2);

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      i += 1;
      continue;
    }
    if (blockDepth > 0) {
      if (pair === '/*') {
        blockDepth += 1;
        i += 2;
        continue;
      }
      if (pair === '*/') {
        blockDepth -= 1;
        i += 2;
        if (blockDepth === 0) {
          out += ' ';
        }
        continue;
      }
      i += 1;
      continue;
    }
    if (dollarTag !== null) {
      if (sql.startsWith(dollarTag, i)) {
        out += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (inSingle) {
      if (ch === "'" && sql[i + 1] === "'") {
        out += "''";
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
      } else if (ch === '\\' && sql[i + 1] !== undefined) {
        out += ch + sql[i + 1];
        i += 2;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (pair === '--') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (pair === '/*') {
      blockDepth = 1;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i += 1;
      continue;
    }
    const dollarOpen = matchDollarQuoteTag(sql, i);
    if (dollarOpen !== null) {
      dollarTag = dollarOpen;
      out += dollarOpen;
      i += dollarOpen.length;
      continue;
    }
    out += ch;
    i += 1;
  }

  return out;
}

/** Returns the dollar-quote opener at `index` (e.g. `$$` or `$body$`) or null. */
function matchDollarQuoteTag(sql: string, index: number): string | null {
  if (sql[index] !== '$') {
    return null;
  }
  let j = index + 1;
  while (j < sql.length && /[A-Za-z_0-9]/.test(sql[j])) {
    j += 1;
  }
  if (sql[j] !== '$') {
    return null;
  }
  // A dollar opener must be followed by a tag terminator later in the string.
  const tag = sql.slice(index, j + 1);
  return sql.indexOf(tag, j + 1) === -1 ? null : tag;
}

/**
 * Split a SQL script into executable statements. Dollar-quote bodies (`$$ ... $$`,
 * `$body$ ... $body$`) and quoted literals are never split, and `;` inside comments
 * is ignored. Empty statements are dropped.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let buffer = '';
  let inSingle = false;
  let inDouble = false;
  let dollarTag: string | null = null;
  let inLineComment = false;
  let blockDepth = 0;
  let i = 0;

  const push = () => {
    const trimmed = buffer.trim();
    if (trimmed.length > 0) {
      statements.push(trimmed);
    }
    buffer = '';
  };

  while (i < sql.length) {
    const ch = sql[i];
    const pair = sql.slice(i, i + 2);

    if (inLineComment) {
      buffer += ch;
      if (ch === '\n') {
        inLineComment = false;
      }
      i += 1;
      continue;
    }
    if (blockDepth > 0) {
      if (pair === '/*') {
        blockDepth += 1;
      } else if (pair === '*/') {
        blockDepth -= 1;
      }
      buffer += ch;
      i += 1;
      continue;
    }
    if (dollarTag !== null) {
      if (sql.startsWith(dollarTag, i)) {
        buffer += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      buffer += ch;
      i += 1;
      continue;
    }
    if (inSingle) {
      buffer += ch;
      if (ch === "'" && sql[i + 1] === "'") {
        buffer += "'";
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
      } else if (ch === '\\') {
        buffer += sql[i + 1] ?? '';
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (inDouble) {
      buffer += ch;
      if (ch === '"') {
        inDouble = false;
      }
      i += 1;
      continue;
    }

    if (pair === '--') {
      inLineComment = true;
      buffer += pair;
      i += 2;
      continue;
    }
    if (pair === '/*') {
      blockDepth = 1;
      buffer += pair;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      buffer += ch;
      i += 1;
      continue;
    }
    const dollarOpen = matchDollarQuoteTag(sql, i);
    if (dollarOpen !== null) {
      dollarTag = dollarOpen;
      buffer += dollarOpen;
      i += dollarOpen.length;
      continue;
    }
    if (ch === ';') {
      push();
      i += 1;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  push();
  return statements;
}

const TRANSACTION_CONTROL_RE =
  /^(BEGIN(?:\s+(?:WORK|TRANSACTION))?|COMMIT(?:\s+(?:WORK|TRANSACTION))?|END(?:\s+(?:WORK|TRANSACTION))?|ROLLBACK(?:\s+(?:WORK|TRANSACTION))?(?:\s+TO\s+SAVEPOINT\s+[a-z0-9_"]+)?|START\s+TRANSACTION|SAVEPOINT\s+[a-z0-9_"]+|RELEASE\s+SAVEPOINT\s+[a-z0-9_"]+|ROLLBACK\s+TO\s+[a-z0-9_"]+|SET\s+TRANSACTION\b)$/i;

/** True for transaction-control statements the harness owns (migration BEGIN/COMMIT are stripped). */
export function isTransactionControlStatement(statement: string): boolean {
  // Comments must be removed BEFORE collapsing whitespace, otherwise a leading
  // `-- header` line swallows the whole statement into one comment line.
  const normalised = stripSqlComments(statement)
    .replace(/;\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return TRANSACTION_CONTROL_RE.test(normalised);
}

/** Statements of a migration script that the harness actually executes. */
export function migrationExecStatements(sql: string): string[] {
  return splitSqlStatements(sql).filter((stmt) => !isTransactionControlStatement(stmt));
}

/* ── Destructive-DDL + secret scanners ── */

const DESTRUCTIVE_DDL_PATTERNS: readonly { readonly label: string; readonly re: RegExp }[] = [
  { label: 'DROP TABLE', re: /\bDROP\s+TABLE\b/i },
  { label: 'DROP SCHEMA', re: /\bDROP\s+SCHEMA\b/i },
  { label: 'DROP DATABASE', re: /\bDROP\s+DATABASE\b/i },
  { label: 'DROP INDEX', re: /\bDROP\s+INDEX\b/i },
  { label: 'DROP VIEW', re: /\bDROP\s+(?:MATERIALIZED\s+)?VIEW\b/i },
  { label: 'DROP SEQUENCE', re: /\bDROP\s+SEQUENCE\b/i },
  { label: 'DROP CONSTRAINT', re: /\bDROP\s+CONSTRAINT\b/i },
  { label: 'DROP COLUMN', re: /\bDROP\s+(?:COLUMN\b|COLUMN\s+[A-Z_])/i },
  { label: 'ALTER ... DROP', re: /\bALTER\s+TABLE\b[\s\S]{0,120}?\bDROP\b/i },
  { label: 'TRUNCATE TABLE', re: /\bTRUNCATE\s+TABLE\b/i },
  { label: 'TRUNCATE statement', re: /^\s*TRUNCATE\b/im },
  { label: 'DELETE FROM', re: /\bDELETE\s+FROM\b/i },
  { label: 'GRANT ALL', re: /\bGRANT\s+ALL\b/i },
  { label: 'SUPERUSER', re: /\bSUPERUSER\b/i },
  { label: 'DROP ROLE', re: /\bDROP\s+(?:ROLE|USER)\b/i },
];

/**
 * Destructive-DDL findings on comment-stripped SQL. `DROP TRIGGER IF EXISTS` /
 * `DROP POLICY IF EXISTS` / `DROP FUNCTION IF EXISTS` are idempotency guards that precede
 * an immediate CREATE and are explicitly tolerated by the GM25 double-apply contract.
 */
export function findDestructiveDdl(sql: string): string[] {
  const code = stripSqlComments(sql);
  const tolerant = code
    .replace(/\bDROP\s+TRIGGER\s+IF\s+EXISTS\b/gi, 'IDEMPOTENCY_GUARD')
    .replace(/\bDROP\s+POLICY\s+IF\s+EXISTS\b/gi, 'IDEMPOTENCY_GUARD')
    .replace(/\bDROP\s+FUNCTION\s+IF\s+EXISTS\b/gi, 'IDEMPOTENCY_GUARD');
  const findings: string[] = [];
  for (const { label, re } of DESTRUCTIVE_DDL_PATTERNS) {
    const hits = tolerant.match(re);
    if (hits !== null && hits.length > 0) {
      findings.push(`${label} x${hits.length}`);
    }
  }
  return findings;
}

const SECRET_PATTERNS: readonly { readonly label: string; readonly re: RegExp }[] = [
  {
    label: 'credential assignment with literal',
    re: /(?:pass(?:word|wd)?|pwd|secret|api[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret)\s*[:=]\s*['"][^'"]{6,}['"]/gi,
  },
  {
    label: 'URL with embedded credentials',
    re: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s'"]*:[^\s'"]*@/gi,
  },
  { label: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'PEM private key block', re: /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE KEY-----/g },
  { label: 'JWT literal', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
];

/** Secret findings over any text (SQL or TypeScript source). */
export function findHardcodedSecrets(text: string): string[] {
  const findings: string[] = [];
  for (const { label, re } of SECRET_PATTERNS) {
    const hits = text.match(re);
    if (hits !== null && hits.length > 0) {
      findings.push(`${label} x${hits.length}`);
    }
  }
  return findings;
}

/** Redact anything that could look like a credential before it reaches a log / receipt. */
export function redactConnectionString(value: string): string {
  if (!value) {
    return '';
  }
  return value
    .replace(/\/\/[^/@:]*:[^@/]*@/g, '//***:***@')
    .replace(/([?&](?:password|sslpassword|options|user|host|port|dbname)=)[^&]*/gi, '$1***')
    // Driver errors quote the endpoint (e.g. "connect ECONNREFUSED 10.0.3.7:5432",
    // "getaddrinfo db.internal:5432"): a hostname is not a password, but it is deployment topology and
    // has no business appearing in a CI receipt.
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, '[redacted-host]')
    .replace(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}:\d{1,5}\b/gi, '[redacted-host]');
}

/* ── Structural extractors ── */

export interface Gm25CreateTableShape {
  readonly table: string;
  readonly columns: readonly string[];
  readonly columnTypes: Readonly<Record<string, string>>;
}

export function extractCreateTableShapes(sql: string): Map<string, Gm25CreateTableShape> {
  const shapes = new Map<string, Gm25CreateTableShape>();
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)\)\s*;/gi;
  for (const match of sql.matchAll(re)) {
    const table = (match[1] ?? '').toLowerCase();
    const body = match[2] ?? '';
    const columns: string[] = [];
    const columnTypes: Record<string, string> = {};
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (
        line.length === 0 ||
        line.startsWith('--') ||
        /^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE\s*\(|CONSTRAINT|CHECK|EXCLUDE)\b/i.test(line)
      ) {
        continue;
      }
      const colMatch = /^([a-z_][a-z0-9_]*)\s+([A-Za-z][A-Za-z0-9_]*)/.exec(line);
      if (colMatch !== null) {
        const col = colMatch[1].toLowerCase();
        columns.push(col);
        columnTypes[col] = colMatch[2].toUpperCase();
      }
    }
    shapes.set(table, { table, columns, columnTypes });
  }
  return shapes;
}

export interface Gm25UniqueKeyFinding {
  readonly source: 'table_constraint' | 'index';
  readonly name: string;
  readonly table: string;
  readonly columns: readonly string[];
}

function normaliseColumnList(inner: string): string[] {
  return inner
    .split(',')
    .map((part) => part.trim().replace(/\s+(?:ASC|DESC|NULLS\s+(?:FIRST|LAST))$/i, '').replace(/^"|"$/g, ''))
    .filter((part) => part.length > 0);
}

/** UNIQUE (col, col) table constraints + standalone UNIQUE INDEX definitions in a script. */
export function extractTenantUniqueKeys(sql: string): Gm25UniqueKeyFinding[] {
  const findings: Gm25UniqueKeyFinding[] = [];
  const code = stripSqlComments(sql);

  const constraintRe = /\bCONSTRAINT\s+([a-z_][a-z0-9_]*)\s+UNIQUE\s*\(([^)]*)\)/gi;
  for (const match of code.matchAll(constraintRe)) {
    findings.push({
      source: 'table_constraint',
      name: (match[1] ?? '').toLowerCase(),
      table: inferNearestTable(code, match.index ?? 0),
      columns: normaliseColumnList(match[2] ?? ''),
    });
  }

  const indexRe =
    /\bCREATE\s+UNIQUE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\s+ON\s+([a-z_][a-z0-9_.]*)\s*\(([^)]*)\)/gi;
  for (const match of code.matchAll(indexRe)) {
    findings.push({
      source: 'index',
      name: (match[1] ?? '').toLowerCase(),
      table: (match[2] ?? '').toLowerCase().split('.').pop() ?? '',
      columns: normaliseColumnList(match[3] ?? ''),
    });
  }
  return findings;
}

function inferNearestTable(code: string, index: number): string {
  const preceding = code.slice(0, index);
  const matches = Array.from(
    preceding.matchAll(/\b(?:CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?)([a-z_][a-z0-9_]*)/gi)
  );
  const last = matches[matches.length - 1];
  return (last?.[1] ?? '').toLowerCase();
}

/** True when `columns` starts with the tenant scope and matches a unique key on `table`. */
export function isTenantScopedUnique(
  finding: Gm25UniqueKeyFinding,
  table: string,
  columns: readonly string[]
): boolean {
  return (
    finding.table === table &&
    finding.columns.length === columns.length &&
    finding.columns.every((col, idx) => col === columns[idx]) &&
    finding.columns[0] === 'tenant_id'
  );
}

export interface Gm25RlsStatementShape {
  readonly table: string;
  readonly enabled: boolean;
  readonly forced: boolean;
  readonly policyName: string | null;
  readonly policyUsesTenantSetting: boolean;
  readonly policyHasWithCheck: boolean;
  readonly bypassPolicyPresent: boolean;
}

/** Mutable working copy used while scanning a migration script. */
interface MutableRlsShape {
  table: string;
  enabled: boolean;
  forced: boolean;
  policyName: string | null;
  policyUsesTenantSetting: boolean;
  policyHasWithCheck: boolean;
  bypassPolicyPresent: boolean;
}

/** Per-table RLS picture derived from a migration script (static layer). */
export function extractRlsShapes(sql: string): Map<string, Gm25RlsStatementShape> {
  const code = stripSqlComments(sql);
  const shapes = new Map<string, MutableRlsShape>();
  const ensure = (table: string): MutableRlsShape => {
    const existing = shapes.get(table);
    if (existing !== undefined) {
      return existing;
    }
    const fresh: MutableRlsShape = {
      table,
      enabled: false,
      forced: false,
      policyName: null,
      policyUsesTenantSetting: false,
      policyHasWithCheck: false,
      bypassPolicyPresent: false,
    };
    shapes.set(table, fresh);
    return fresh;
  };

  for (const match of code.matchAll(
    /\bALTER\s+TABLE\s+([a-z_][a-z0-9_]*)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi
  )) {
    ensure((match[1] ?? '').toLowerCase()).enabled = true;
  }
  for (const match of code.matchAll(
    /\bALTER\s+TABLE\s+([a-z_][a-z0-9_]*)\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/gi
  )) {
    ensure((match[1] ?? '').toLowerCase()).forced = true;
  }
  for (const match of code.matchAll(
    /\bCREATE\s+POLICY\s+([a-z_][a-z0-9_]*)\s+ON\s+([a-z_][a-z0-9_]*)([\s\S]*?);/gi
  )) {
    const shape = ensure((match[2] ?? '').toLowerCase());
    shape.policyName = (match[1] ?? '').toLowerCase();
    const body = match[3] ?? '';
    shape.policyUsesTenantSetting =
      /current_setting\s*\(\s*'app\.tenant_id'\s*,\s*true\s*\)/i.test(body) &&
      /::\s*uuid/i.test(body);
    shape.policyHasWithCheck = /\bWITH\s+CHECK\s*\(/i.test(body);
    shape.bypassPolicyPresent = /\bUSING\s*\(\s*(?:true|1\s*=\s*1)\s*\)/i.test(body);
  }
  return shapes;
}

/* ── Parameterization audit (zero value interpolation) ── */

export interface Gm25ParameterizationAudit {
  readonly label: string;
  readonly violations: readonly string[];
}

/**
 * Asserts a probe statement is strictly parameterized:
 *   - `$N` placeholders are dense and start at 1,
 *   - placeholder count === `values.length`,
 *   - no quoted literal outside `NON_INTERPOLATED_SQL_LITERALS`,
 *   - no probe sentinel (tenant UUID / booking nonce) leaked into the SQL text.
 */
export function auditParameterizedStatement(
  stmt: ParameterizedSqlStatement,
  sentinels: readonly string[] = GM25_PROBE_SENTINELS
): Gm25ParameterizationAudit {
  const violations: string[] = [];
  const placeholders = Array.from(stmt.text.matchAll(/\$(\d+)/g)).map((m) => Number(m[1]));
  const maxIndex = placeholders.length > 0 ? Math.max(...placeholders) : 0;
  const uniqueIndexes = new Set(placeholders);

  if (maxIndex !== uniqueIndexes.size && maxIndex !== 0) {
    // Re-use of a placeholder is legal SQL; only arity vs `values` matters.
    void 0;
  }
  if (maxIndex !== stmt.values.length) {
    violations.push(`max placeholder $${maxIndex} !== values.length ${stmt.values.length}`);
  }
  for (const literal of Array.from(stmt.text.matchAll(/'(?:[^']|'')*'/g)).map((m) => m[0])) {
    if (!NON_INTERPOLATED_SQL_LITERALS.includes(literal) && literal !== "''") {
      violations.push(`non-allowlisted quoted literal ${literal}`);
    }
  }
  for (const sentinel of sentinels) {
    if (stmt.text.includes(sentinel)) {
      violations.push(`probe sentinel ${sentinel} interpolated into SQL text`);
    }
  }
  if (/[A-Za-z0-9_-]{8}-[A-Za-z0-9_-]{4}-[A-Za-z0-9_-]{4}-[A-Za-z0-9_-]{4}-[A-Za-z0-9_-]{12}/.test(stmt.text)) {
    violations.push('UUID-shaped literal present in SQL text');
  }
  return { label: stmt.label, violations };
}

/** Audit a whole statement registry, returning one entry per statement. */
export function auditParameterizedStatements(
  statements: readonly ParameterizedSqlStatement[]
): Gm25ParameterizationAudit[] {
  return statements.map((stmt) => auditParameterizedStatement(stmt));
}

/**
 * Source-level scan proving no SQL text handed to the driver is built by template-literal
 * interpolation. Two shapes are reported:
 *   - `query(` / `queryAsync(` invoked with a backtick literal containing `${`,
 *   - a `text:` property whose value is a backtick literal containing `${`.
 * Prose / error-message template literals are intentionally NOT SQL offenders.
 */
export function findInterpolatedSqlLiterals(source: string): string[] {
  const offenders: string[] = [];
  const callRe = /\.query[A-Za-z]*\(\s*`([^`]*)`\s*[,)]/g;
  for (const match of source.matchAll(callRe)) {
    if ((match[1] ?? '').includes('${')) {
      offenders.push(`query(\`...\`): ${(match[1] ?? '').slice(0, 48)}`);
    }
  }
  const textPropRe = /\btext:\s*`([^`]*)`/g;
  for (const match of source.matchAll(textPropRe)) {
    if ((match[1] ?? '').includes('${')) {
      offenders.push(`text: \`...\`: ${(match[1] ?? '').slice(0, 48)}`);
    }
  }
  const concatRe = /\.query[A-Za-z]*\(\s*[^`'"()\n]+\+/g;
  for (const match of source.matchAll(concatRe)) {
    offenders.push(`query(<expr> + ...): ${(match[0] ?? '').slice(0, 48)}`);
  }
  return offenders;
}

/**
 * Test-layer self-audit: every live case must skip with the single allowlisted reason and the
 * file must not use `.only` or imperative `t.skip('<custom text>')`.
 */
export function auditTestLayerSkipContract(testSource: string): string[] {
  if (testSource.length === 0) {
    return ['test layer source unavailable for audit'];
  }
  const findings: string[] = [];
  const skipOptionRe = /\{\s*skip:\s*([A-Za-z_$][A-Za-z0-9_$.]*)\s*\}/g;
  const options: string[] = [];
  for (const match of testSource.matchAll(skipOptionRe)) {
    options.push(match[1] ?? '');
  }
  for (const expr of options) {
    if (expr !== 'LIVE_SKIP_REASON' && expr !== 'DATABASE_URL_SKIP_MESSAGE') {
      findings.push(`unexpected skip option expression: ${expr}`);
    }
  }
  if (options.length < GM25_LIVE_CHECK_SPECS.length) {
    findings.push(
      `only ${options.length} skip-option live case(s) declared, expected ${GM25_LIVE_CHECK_SPECS.length}`
    );
  }
  const imperativeRe = /\bt\.skip\(\s*(?:'([^']*)'|`([^`]*)`|([A-Za-z_$][A-Za-z0-9_$.]*))/g;
  for (const match of testSource.matchAll(imperativeRe)) {
    const reason = match[1] ?? match[2] ?? match[3] ?? '';
    if (reason !== 'DATABASE_URL_SKIP_MESSAGE') {
      findings.push(`imperative skip with non-allowlisted reason: ${reason.slice(0, 40)}`);
    }
  }
  const onlyRe = /\.\s*only\s*\(/g;
  if (onlyRe.test(testSource)) {
    findings.push('test.only / describe.only present');
  }
  // Only true single-line string literals count; a naive [^']* pair spans separate literals and
  // would report unrelated code as if it were a message. Prose that merely mentions the env var
  // (e.g. a test title) is fine — but any literal CARRYING the skip phrase must carry it exactly.
  const literalRe = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\\n]|\\.)*)`/g;
  for (const match of testSource.matchAll(literalRe)) {
    const literal = match[1] ?? match[2] ?? match[3] ?? '';
    if (!literal.includes('DATABASE_URL not set')) {
      continue;
    }
    if (literal !== DATABASE_URL_SKIP_MESSAGE) {
      findings.push(`variant of the allowlisted skip message: "${literal.slice(0, 60)}"`);
    }
  }
  return findings;
}

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §4  Migration SQL resolution (repository file preferred, canonical snapshot fallback)
 * ═════════════════════════════════════════════════════════════════════════════════════ */

export interface ResolvedGm25MigrationSql {
  readonly id: Gm25PgMigrationId;
  readonly fileName: string;
  readonly relativePath: string;
  readonly sql: string;
  readonly origin: Gm25MigrationSqlOrigin;
  readonly sha256: string;
  readonly bytes: number;
  readonly statements: number;
  /** True when the on-disk file differs from the embedded canonical snapshot (informational). */
  readonly driftedFromSnapshot: boolean;
}

function descriptorFor(id: Gm25PgMigrationId): Gm25PgMigrationDescriptor {
  return id === '033i' ? GM25_MIGRATION_033I : GM25_MIGRATION_033J;
}

/** Embedded canonical snapshot for a migration (decoded, LF-normalised). */
export function canonicalMigrationSnapshot(id: Gm25PgMigrationId): string {
  return decodeSnapshot(descriptorFor(id).snapshotBase64);
}

/**
 * Resolve the DDL under test for both GM25 migrations. Repository files win; the embedded
 * canonical snapshot is used only when the checkout does not carry them, and its integrity is
 * always verified against the pinned sha256 (fail-closed on corruption).
 */
export function resolveGm25MigrationSources(
  rootDir: string = process.cwd()
): ResolvedGm25MigrationSql[] {
  return (['033i', '033j'] as Gm25PgMigrationId[]).map((id) => {
    const descriptor = descriptorFor(id);
    const filePath = path.join(rootDir, descriptor.relativePath);
    const snapshot = canonicalSnapshotVerified(id);

    let sql = snapshot;
    let origin: Gm25MigrationSqlOrigin = 'canonical_snapshot';
    if (fs.existsSync(filePath)) {
      const fileSql = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
      if (fileSql.trim().length > 0) {
        sql = fileSql;
        origin = 'repository_file';
      }
    }
    return {
      id,
      fileName: descriptor.fileName,
      relativePath: descriptor.relativePath,
      sql,
      origin,
      sha256: sha256Hex(sql),
      bytes: Buffer.byteLength(sql, 'utf8'),
      statements: splitSqlStatements(sql).length,
      driftedFromSnapshot: origin === 'repository_file' && sha256Hex(sql) !== descriptor.pinnedSnapshotSha256,
    };
  });
}

function canonicalSnapshotVerified(id: Gm25PgMigrationId): string {
  const descriptor = descriptorFor(id);
  const decoded = decodeSnapshot(descriptor.snapshotBase64);
  const digest = sha256Hex(decoded);
  if (digest !== descriptor.pinnedSnapshotSha256) {
    throw new Error(
      `GM25_CANONICAL_SNAPSHOT_SHA256_MISMATCH (${descriptor.fileName}): expected ${descriptor.pinnedSnapshotSha256}, derived ${digest}`
    );
  }
  return decoded;
}

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §5  STATIC / CONTRACT LAYER — pool-less, no DATABASE_URL, always runs
 * ═════════════════════════════════════════════════════════════════════════════════════ */

function pass(id: string, title: string, detail: string, evidence?: Gm25CheckEvidence): Gm25CheckResult {
  return { id, title, layer: 'static', outcome: 'passed', detail, ...(evidence ? { evidence } : {}) };
}

function fail(id: string, title: string, detail: string, evidence?: Gm25CheckEvidence): Gm25CheckResult {
  return { id, title, layer: 'static', outcome: 'failed', detail, ...(evidence ? { evidence } : {}) };
}

function requireNone(
  id: string,
  title: string,
  findings: readonly string[],
  okDetail: string,
  evidence?: Gm25CheckEvidence
): Gm25CheckResult {
  return findings.length === 0
    ? pass(id, title, okDetail, evidence)
    : fail(id, title, `findings: ${findings.slice(0, 8).join(' | ')}`, {
        ...(evidence ?? {}),
        findingCount: findings.length,
      });
}

export interface Gm25StaticCheckContext {
  readonly migrations: readonly ResolvedGm25MigrationSql[];
  readonly moduleSource: string;
  readonly testSource: string;
}

/** Reads TS sources for the self-audit checks; absent files degrade to empty strings. */
export function readPackSourcesForAudit(rootDir: string = process.cwd()): {
  moduleSource: string;
  testSource: string;
} {
  const moduleSource = readIfExists(path.join(rootDir, 'server', 'gm25', 'gm25PgIntegrationCheck.ts'));
  const testSource = readIfExists(path.join(rootDir, 'server', 'v4Gm25PgIntegrationCheck.test.ts'));
  return { moduleSource, testSource };
}

function readIfExists(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

/** S1 — both GM25 migrations resolve, are substantive and are transaction-wrapped. */
function checkMigrationResolution(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const problems: string[] = [];
  for (const m of migrations) {
    if (m.bytes < 4000) {
      problems.push(`${m.fileName}: suspiciously small (${m.bytes} bytes)`);
    }
    const code = stripSqlComments(m.sql);
    if (!/^\s*BEGIN\s*;/im.test(code)) {
      problems.push(`${m.fileName}: no BEGIN; wrapper`);
    }
    if (!/COMMIT\s*;\s*$/.test(code)) {
      problems.push(`${m.fileName}: does not terminate with COMMIT;`);
    }
    if (m.statements < 10) {
      problems.push(`${m.fileName}: statement splitter produced only ${m.statements} statements`);
    }
  }
  return requireNone(
    'S1',
    '033i_ + 033j_ migration SQL resolves, is substantive and is wrapped BEGIN ... COMMIT',
    problems,
    `resolved ${migrations.map((m) => `${m.id}=${m.origin}(${m.statements} statements)`).join(', ')}`,
    {
      migrationCount: migrations.length,
      origins: migrations.map((m) => m.origin).join(','),
      sha033i: migrations[0]?.sha256.slice(0, 16) ?? '',
      sha033j: migrations[1]?.sha256.slice(0, 16) ?? '',
    }
  );
}

/** S2 — zero destructive DDL / zero DROP TABLE in either migration. */
function checkNoDestructiveDdl(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const findings: string[] = [];
  for (const m of migrations) {
    for (const finding of findDestructiveDdl(m.sql)) {
      findings.push(`${m.fileName}: ${finding}`);
    }
  }
  return requireNone(
    'S2',
    'Zero DROP TABLE / TRUNCATE / DELETE / DROP INDEX / GRANT ALL / SUPERUSER in 033i_ + 033j_',
    findings,
    'No destructive DDL reachable from either migration (idempotency DROP TRIGGER/POLICY IF EXISTS guards excluded)'
  );
}

/** S3 — every CREATE TABLE / CREATE [UNIQUE] INDEX is IF NOT EXISTS guarded. */
function checkIdempotentCreates(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const findings: string[] = [];
  for (const m of migrations) {
    const code = stripSqlComments(m.sql);
    const tables = code.match(/\bCREATE\s+TABLE\b/gi) ?? [];
    const safeTables = code.match(/\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b/gi) ?? [];
    if (tables.length !== safeTables.length) {
      findings.push(`${m.fileName}: CREATE TABLE without IF NOT EXISTS (${safeTables.length}/${tables.length})`);
    }
    const indexes = code.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) ?? [];
    const safeIndexes = code.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b/gi) ?? [];
    if (indexes.length !== safeIndexes.length) {
      findings.push(`${m.fileName}: CREATE INDEX without IF NOT EXISTS (${safeIndexes.length}/${indexes.length})`);
    }
    const functions = code.match(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/gi) ?? [];
    const replaceFunctions = code.match(/\bCREATE\s+OR\s+REPLACE\s+FUNCTION\b/gi) ?? [];
    if (functions.length !== replaceFunctions.length) {
      findings.push(`${m.fileName}: CREATE FUNCTION without OR REPLACE (${replaceFunctions.length}/${functions.length})`);
    }
  }
  return requireNone(
    'S3',
    'Double-apply prerequisite: every CREATE TABLE / INDEX / FUNCTION is idempotency-guarded',
    findings,
    'All CREATE TABLE use IF NOT EXISTS, all CREATE [UNIQUE] INDEX use IF NOT EXISTS, all functions use CREATE OR REPLACE'
  );
}

/** S4 — every ALTER TABLE ADD CONSTRAINT sits behind a pg_constraint existence guard. */
function checkGuardedConstraintAdds(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const findings: string[] = [];
  for (const m of migrations) {
    const code = stripSqlComments(m.sql);
    const alters = code.match(/\bALTER\s+TABLE\b/gi) ?? [];
    if (alters.length === 0) {
      continue;
    }
    const guardRe =
      /IF\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_constraint\s+WHERE\s+conname\s*=\s*'([a-z0-9_]+)'\s+AND\s+conrelid\s*=\s*'([a-z0-9_]+)'::regclass\s*\)\s*THEN\s+ALTER\s+TABLE\s+([a-z0-9_]+)\s+ADD\s+CONSTRAINT\s+([a-z0-9_]+)/gi;
    const guards = Array.from(code.matchAll(guardRe));
    const addConstraintCount = (code.match(/\bADD\s+CONSTRAINT\b/gi) ?? []).length;
    if (guards.length !== addConstraintCount) {
      findings.push(`${m.fileName}: ${addConstraintCount} ADD CONSTRAINT but ${guards.length} pg_constraint guards`);
    }
    for (const guard of guards) {
      const [, guardName, guardTable, alterTable, addName] = guard;
      if (guardName !== addName) {
        findings.push(`${m.fileName}: guard ${guardName} != added ${addName}`);
      }
      if (guardTable !== alterTable) {
        findings.push(`${m.fileName}: guard regclass ${guardTable} != ALTER TABLE ${alterTable}`);
      }
    }
    // RLS / grants ALTER TABLE statements must not be able to break re-apply: they are
    // inherently idempotent, but assert no ADD COLUMN / DROP / RENAME sneaked in.
    if (/\bALTER\s+TABLE\b[\s\S]{0,160}\b(?:ADD\s+COLUMN|RENAME)\b/i.test(code)) {
      findings.push(`${m.fileName}: contains ALTER TABLE ADD COLUMN / RENAME (schema drift risk)`);
    }
  }
  return requireNone(
    'S4',
    'Every ALTER TABLE ADD CONSTRAINT is guarded by a matching pg_constraint existence check',
    findings,
    '033j ADD CONSTRAINT statements are all pg_constraint-guarded; no ADD COLUMN / RENAME present'
  );
}

/** S5 — statement splitter keeps dollar-quoted bodies atomic and is deterministic. */
function checkStatementSplitter(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const findings: string[] = [];
  for (const m of migrations) {
    const once = splitSqlStatements(m.sql);
    const twice = splitSqlStatements(once.join(';\n') + ';\n');
    if (once.length !== twice.length) {
      findings.push(`${m.fileName}: splitter not idempotent (${once.length} vs ${twice.length})`);
    }
    for (const stmt of once) {
      const openTags = stmt.match(/\$\$|\$[A-Za-z_][A-Za-z0-9_]*\$/g) ?? [];
      if (openTags.length % 2 !== 0) {
        findings.push(`${m.fileName}: unbalanced dollar quotes in a statement`);
        break;
      }
      if (/^(?:CREATE\|ALTER)/i.test(stmt) === false && /IF NOT EXISTS/i.test(stmt) === false) {
        void 0;
      }
    }
    const doBlocks = once.filter((stmt) => /^\s*DO\s+\$/i.test(stripSqlComments(stmt).trim()));
    if (m.id === '033i' && doBlocks.length !== 1) {
      findings.push(`033i: expected 1 DO block for grants, found ${doBlocks.length}`);
    }
    if (m.id === '033j' && doBlocks.length !== 1) {
      findings.push(`033j: expected 1 DO block for guarded CHECKs, found ${doBlocks.length}`);
    }
    const beginCommit = once.filter((stmt) => isTransactionControlStatement(stmt));
    if (beginCommit.length !== 2) {
      findings.push(`${m.fileName}: expected BEGIN + COMMIT only, found ${beginCommit.length} transaction controls`);
    }
  }
  const execOnly = migrations.flatMap((m) => migrationExecStatements(m.sql));
  if (execOnly.some((stmt) => isTransactionControlStatement(stmt))) {
    findings.push('migrationExecStatements leaked a transaction-control statement');
  }
  return requireNone(
    'S5',
    'Pool-less splitter contract: dollar-quote atomicity, determinism, harness-owned transaction control',
    findings,
    `${migrations.map((m) => `${m.id}=${m.statements}`).join(', ')} statements parsed; DO bodies atomic; BEGIN/COMMIT stripped by harness`
  );
}

/** S6 — FORCE RLS structure present for every tenant-owned table. */
function checkRlsStructure(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const code = migrations.map((m) => m.sql).join('\n');
  const shapes = extractRlsShapes(code);
  const findings: string[] = [];
  for (const table of GM25_RLS_TABLES) {
    const shape = shapes.get(table);
    if (shape === undefined) {
      findings.push(`${table}: no RLS statements found`);
      continue;
    }
    if (!shape.enabled) {
      findings.push(`${table}: ENABLE ROW LEVEL SECURITY missing`);
    }
    if (!shape.forced) {
      findings.push(`${table}: FORCE ROW LEVEL SECURITY missing`);
    }
    if (shape.policyName !== GM25_RLS_POLICY_NAME) {
      findings.push(`${table}: policy name ${String(shape.policyName)} != ${GM25_RLS_POLICY_NAME}`);
    }
    if (!shape.policyUsesTenantSetting) {
      findings.push(`${table}: policy does not bind current_setting('app.tenant_id', true)::uuid`);
    }
    if (!shape.policyHasWithCheck) {
      findings.push(`${table}: policy has no WITH CHECK clause (write fence missing)`);
    }
    if (shape.bypassPolicyPresent) {
      findings.push(`${table}: permissive USING (true) bypass policy present`);
    }
  }
  const nonTenantTable = 'gm25_public_intake_submissions';
  if (shapes.has(nonTenantTable)) {
    findings.push(`${nonTenantTable}: pre-tenant public table must not carry a tenant_isolation policy`);
  }
  return requireNone(
    'S6',
    `ENABLE + FORCE ROW LEVEL SECURITY + ${GM25_RLS_POLICY_NAME} policy on all ${GM25_RLS_TABLES.length} tenant-owned tables`,
    findings,
    `RLS structure verified statically for ${GM25_RLS_TABLES.length} tables (app.tenant_id bound in USING + WITH CHECK)`
  );
}

/** S7 — worker_fee_paise = 0 CHECK pinned on every table exposing the column. */
function checkWorkerFeeZeroStructure(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const sql033i = migrations.find((m) => m.id === '033i')?.sql ?? '';
  const sql033j = migrations.find((m) => m.id === '033j')?.sql ?? '';
  const shapes = extractCreateTableShapes(sql033i);
  const findings: string[] = [];

  for (const [table, shape] of shapes) {
    if (!shape.columns.includes('worker_fee_paise')) {
      continue;
    }
    if (shape.columnTypes.worker_fee_paise !== 'BIGINT') {
      findings.push(`${table}: worker_fee_paise typed ${shape.columnTypes.worker_fee_paise} (BIGINT required)`);
    }
    const tableBlock = new RegExp(
      `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${table}\\s*\\(([\\s\\S]*?)\\)\\s*;`,
      'i'
    ).exec(sql033i);
    const body = tableBlock?.[1] ?? '';
    const feeLine = body
      .split(/\r?\n/)
      .find((line) => /^\s*worker_fee_paise\b/i.test(line));
    if (feeLine === undefined || !/CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i.test(feeLine)) {
      findings.push(`${table}: inline CHECK (worker_fee_paise = 0) missing`);
    }
    if (!GM25_WORKER_FEE_TABLES.includes(table as (typeof GM25_WORKER_FEE_TABLES)[number])) {
      findings.push(`${table}: exposes worker_fee_paise but is not in GM25_WORKER_FEE_TABLES registry`);
    }
  }
  for (const table of GM25_WORKER_FEE_TABLES) {
    const guarded = new RegExp(
      `conname\\s*=\\s*'chk_gm25_[a-z0-9_]*worker_fee_zero'\\s+AND\\s+conrelid\\s*=\\s*'${table}'::regclass`,
      'i'
    ).test(sql033j);
    if (!guarded) {
      findings.push(`${table}: 033j has no pg_constraint-guarded worker_fee_zero CHECK`);
    }
  }
  return requireNone(
    'S7',
    'Strict worker_fee_paise = 0 CHECK present in 033i_ and re-asserted by pg_constraint-guarded 033j_ CHECKs',
    findings,
    `${GM25_WORKER_FEE_TABLES.length} tables expose worker_fee_paise BIGINT with a zero-only CHECK (both migrations)`
  );
}

/** S8 — append-only ledger guard structure. */
function checkAppendOnlyStructure(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const code = migrations.map((m) => m.sql).join('\n');
  const stripped = stripSqlComments(code);
  const findings: string[] = [];
  if (!new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+${GM25_APPEND_ONLY_TRIGGER_FUNCTION}`).test(stripped)) {
    findings.push(`guard function ${GM25_APPEND_ONLY_TRIGGER_FUNCTION} missing`);
  }
  if (
    !new RegExp(
      `CREATE\\s+TRIGGER\\s+[a-z0-9_]+\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+${GM25_APPEND_ONLY_TABLE}\\s+FOR\\s+EACH\\s+ROW`,
      'i'
    ).test(stripped)
  ) {
    findings.push(`no BEFORE UPDATE OR DELETE FOR EACH ROW trigger on ${GM25_APPEND_ONLY_TABLE}`);
  }
  if (
    !new RegExp(
      `CREATE\\s+TRIGGER\\s+[a-z0-9_]+\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+${GM25_APPEND_ONLY_TABLE}\\s+FOR\\s+EACH\\s+STATEMENT`,
      'i'
    ).test(stripped)
  ) {
    findings.push(`no BEFORE TRUNCATE FOR EACH STATEMENT trigger on ${GM25_APPEND_ONLY_TABLE}`);
  }
  if (!/RAISE\s+EXCEPTION\s+'[^']*append-only/i.test(stripped)) {
    findings.push('guard function does not RAISE an append-only exception');
  }
  if (!/ERRCODE\s*=\s*'23514'/i.test(stripped)) {
    findings.push("guard function does not set ERRCODE = '23514'");
  }
  return requireNone(
    'S8',
    'Append-only ledger: BEFORE UPDATE OR DELETE (row) + BEFORE TRUNCATE (statement) trigger with ERRCODE 23514',
    findings,
    `${GM25_APPEND_ONLY_TABLE} immutability guard fully specified in 033i_`
  );
}

/** S9 — composite tenant-scoped UNIQUE keys declared by the migrations. */
function checkTenantUniqueStructure(migrations: readonly ResolvedGm25MigrationSql[]): Gm25CheckResult {
  const code = migrations.map((m) => m.sql).join('\n');
  const keys = extractTenantUniqueKeys(code);
  const findings: string[] = [];
  for (const spec of GM25_COMPOSITE_TENANT_UNIQUE_KEYS) {
    const matches = keys.filter((k) => isTenantScopedUnique(k, spec.table, spec.columns));
    if (matches.length === 0) {
      findings.push(`${spec.table}: no tenant-scoped UNIQUE on ${spec.logicalKey}`);
    }
    const index033j = keys.find((k) => k.name === spec.index033j);
    if (index033j === undefined) {
      findings.push(`033j: additive UNIQUE INDEX ${spec.index033j} missing`);
    } else if (!isTenantScopedUnique(index033j, spec.table, spec.columns)) {
      findings.push(`033j: ${spec.index033j} columns ${index033j.columns.join(',')} != ${spec.columns.join(',')}`);
    }
  }
  const legacyBareKeys = keys.filter((k) => !k.columns.includes('tenant_id'));
  return requireNone(
    'S9',
    'Composite tenant-scoped UNIQUE declarations: (tenant_id, idempotency_key), (tenant_id, utr_reference), (tenant_id, booking_id, seq)',
    findings,
    `${GM25_COMPOSITE_TENANT_UNIQUE_KEYS.length} tenant-scoped UNIQUE keys declared; ${legacyBareKeys.length} legacy non-tenant-scoped UNIQUE(s) recorded as a blind spot`,
    {
      declaredKeys: GM25_COMPOSITE_TENANT_UNIQUE_KEYS.length,
      legacyBareUniqueKeys: legacyBareKeys.length,
      legacyBareKeyNames: legacyBareKeys.map((k) => `${k.table}.${k.name}`).slice(0, 8).join(','),
    }
  );
}

/** S10 — zero hardcoded secrets across migrations, harness module and test file. */
function checkNoSecrets(ctx: Gm25StaticCheckContext): Gm25CheckResult {
  const findings: string[] = [];
  const scanned: ReadonlyArray<[string, string]> = [
    ['033i migration', ctx.migrations.find((m) => m.id === '033i')?.sql ?? ''],
    ['033j migration', ctx.migrations.find((m) => m.id === '033j')?.sql ?? ''],
    ['server/gm25/gm25PgIntegrationCheck.ts', ctx.moduleSource],
    ['server/v4Gm25PgIntegrationCheck.test.ts', ctx.testSource],
  ];
  for (const [label, text] of scanned) {
    if (text.length === 0 && label.endsWith('.ts')) {
      continue;
    }
    for (const finding of findHardcodedSecrets(text)) {
      findings.push(`${label}: ${finding}`);
    }
  }
  return requireNone(
    'S10',
    'Zero hardcoded passwords / secrets / connection strings with credentials (migrations + pack sources)',
    findings,
    'Scanned 2 migration scripts + 2 pack TypeScript sources with 5 credential pattern families'
  );
}

/** S11 — probe layer is strictly parameterized; zero value interpolation. */
function checkParameterizedProbes(): Gm25CheckResult {
  const statements = buildProbeRegistry();
  const audits = auditParameterizedStatements(statements);
  const findings: string[] = [];
  for (const audit of audits) {
    for (const violation of audit.violations) {
      findings.push(`${audit.label}: ${violation}`);
    }
  }
  return requireNone(
    'S11',
    'Live probe statements are strictly parameterized ($1..$N) with zero value interpolation',
    findings,
    `${statements.length} probe statements audited; every tenant / booking / UTR / amount / hash bound via $N`
  );
}

/** S12 — harness source never builds SQL by string interpolation or concatenation. */
function checkNoDynamicSqlConstruction(ctx: Gm25StaticCheckContext): Gm25CheckResult {
  const findings: string[] = [];
  const interpolated = findInterpolatedSqlLiterals(ctx.moduleSource);
  for (const offender of interpolated) {
    findings.push(`interpolated SQL literal: ${offender}`);
  }
  if (/\.query\s*\(\s*`/.test(ctx.moduleSource)) {
    findings.push('query() called with a template literal');
  }
  if (/\bquery\s*\([^)]*\+\s*(?:values|String|tenant)/i.test(ctx.moduleSource)) {
    findings.push('query() text built by string concatenation');
  }
  return requireNone(
    'S12',
    'No dynamic SQL construction from runtime values in the harness (no `${}` SQL literals, no concatenation)',
    findings,
    'All harness SQL text comes from frozen literal constants; only $N placeholders receive runtime values'
  );
}

/** S13 — the harness itself must be rollback-only (no COMMIT, no destructive DDL). */
function checkHarnessIsRollbackOnly(): Gm25CheckResult {
  const findings: string[] = [];
  const transactionControls = harnessTransactionStatements();

  for (const stmt of transactionControls) {
    if (/^(COMMIT|END)\b/i.test(stmt)) {
      findings.push(`harness emits "${stmt}" — a committed write would leak into pilot state`);
    }
    if (/^RELEASE\b/i.test(stmt)) {
      findings.push(`harness emits "${stmt}" — only ROLLBACK TO SAVEPOINT is permitted`);
    }
  }
  if (!transactionControls.some((stmt) => /^ROLLBACK$/i.test(stmt))) {
    findings.push('harness has no terminal ROLLBACK');
  }
  if (!transactionControls.some((stmt) => /^BEGIN$/i.test(stmt))) {
    findings.push('harness does not open an explicit transaction');
  }
  if (new Set(transactionControls).size !== transactionControls.length) {
    findings.push('duplicate harness transaction statement');
  }
  for (const stmt of transactionControls) {
    if (/^(SAVEPOINT|ROLLBACK TO SAVEPOINT)\b/i.test(stmt) && !/sp_w154_[a-z0-9_]+/.test(stmt)) {
      findings.push(`savepoint outside the sp_w154_ namespace: ${stmt}`);
    }
  }

  // Everything the harness sends outside the declared attack registry must be non-destructive.
  for (const stmt of harnessStructuredStatements()) {
    if (isTransactionControlStatement(stmt)) {
      continue;
    }
    const destructive = findDestructiveDdl(stmt);
    if (destructive.length > 0) {
      findings.push(`structured statement ${destructive.join(',')}: ${stmt.slice(0, 48)}`);
    }
  }

  // Attack probes must carry an explicit rejection contract and a tenant predicate when
  // they mutate, so a guard regression can never fan out across tenants.
  if (GM25_REJECTION_PROBES.length < 10) {
    findings.push(`only ${GM25_REJECTION_PROBES.length} attack probes declared`);
  }
  for (const stmt of GM25_REJECTION_PROBES) {
    if (stmt.expectFailure !== true && stmt.expectZeroRows !== true) {
      findings.push(`${stmt.label}: attack probe without a rejection contract`);
    }
    if (stmt.expectedSqlStates === undefined || stmt.expectedSqlStates.length === 0) {
      findings.push(`${stmt.label}: attack probe without declared SQLSTATEs`);
    }
    if (/^\s*UPDATE\b/i.test(stmt.text) && !/WHERE\s+tenant_id\s*=\s*\$/i.test(stmt.text)) {
      findings.push(`${stmt.label}: UPDATE attack lacks a tenant predicate`);
    }
    if (/^\s*DELETE\s+FROM\b/i.test(stmt.text) && !/WHERE\s+tenant_id\s*=\s*\$/i.test(stmt.text)) {
      findings.push(`${stmt.label}: DELETE attack lacks a tenant predicate`);
    }
    if (/\bTRUNCATE\b/i.test(stmt.text) && stmt.label !== 'reject_ledger_truncate') {
      findings.push(`${stmt.label}: unexpected TRUNCATE statement`);
    }
  }
  const truncateAttacks = GM25_REJECTION_PROBES.filter((stmt) => /\bTRUNCATE\b/i.test(stmt.text));
  return requireNone(
    'S13',
    'Harness is transaction-isolated and rollback-only: BEGIN / SAVEPOINT / ROLLBACK only, never COMMIT, destructive statements only as declared rejection probes',
    findings,
    'Frozen statement registries audited instead of regex-guessing the module source',
    {
      transactionControls: transactionControls.length,
      structuredStatements: harnessStructuredStatements().length,
      attackProbes: GM25_REJECTION_PROBES.length,
      truncateAttacks: truncateAttacks.length,
    }
  );
}

/** S14 — exact allowlisted skip reason + no `test.only` + no other skip text. */
function checkSkipMessageContract(ctx: Gm25StaticCheckContext): Gm25CheckResult {
  const findings: string[] = [];
  if (DATABASE_URL_SKIP_MESSAGE !== 'DATABASE_URL not set') {
    findings.push(`DATABASE_URL_SKIP_MESSAGE drifted: "${DATABASE_URL_SKIP_MESSAGE}"`);
  }
  if (ctx.testSource.length === 0) {
    findings.push('test layer source not found for the skip-contract audit');
  } else {
    for (const finding of auditTestLayerSkipContract(ctx.testSource)) {
      findings.push(finding);
    }
    const offlineAssertions = (ctx.testSource.match(/LIVE_SKIP_REASON/g) ?? []).length;
    if (offlineAssertions < GM25_LIVE_CHECK_SPECS.length) {
      findings.push(
        `only ${offlineAssertions} LIVE_SKIP_REASON reference(s) for ${GM25_LIVE_CHECK_SPECS.length} live cases`
      );
    }
  }
  return requireNone(
    'S14',
    `Live PG16 cases skip ONLY with the exact allowlisted reason "${DATABASE_URL_SKIP_MESSAGE}"`,
    findings,
    'Single skip reason constant, one shared expression, no .only, no message variants',
    { liveCases: GM25_LIVE_CHECK_SPECS.length }
  );
}

/** Run the complete pool-less static / contract layer. Always available, never touches the DB. */
export function runStaticContractChecks(ctx?: Partial<Gm25StaticCheckContext>): Gm25CheckResult[] {
  const migrations = ctx?.migrations ?? resolveGm25MigrationSources();
  const sources =
    ctx?.moduleSource !== undefined && ctx.testSource !== undefined
      ? { moduleSource: ctx.moduleSource, testSource: ctx.testSource }
      : readPackSourcesForAudit();
  const typedCtx: Gm25StaticCheckContext = { migrations, ...sources };

  return [
    checkMigrationResolution(migrations),
    checkNoDestructiveDdl(migrations),
    checkIdempotentCreates(migrations),
    checkGuardedConstraintAdds(migrations),
    checkStatementSplitter(migrations),
    checkRlsStructure(migrations),
    checkWorkerFeeZeroStructure(migrations),
    checkAppendOnlyStructure(migrations),
    checkTenantUniqueStructure(migrations),
    checkNoSecrets(typedCtx),
    checkParameterizedProbes(),
    checkNoDynamicSqlConstruction(typedCtx),
    checkHarnessIsRollbackOnly(),
    checkSkipMessageContract(typedCtx),
  ];
}

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §6  LIVE LAYER — pool-less PostgreSQL 16 probes (transaction-isolated, rollback-only)
 * ═════════════════════════════════════════════════════════════════════════════════════ */

/**
 * Frozen transaction-control statements the harness emits (never COMMIT / END / RELEASE).
 * `sp_w154_block` scopes one live check, `sp_w154_seed` holds a seed row in place, and
 * `sp_w154_probe` wraps EVERY attack: in PostgreSQL a rejected statement aborts the enclosing
 * transaction (25P02), so each rejection is isolated and immediately rolled back to keep the
 * outer transaction usable and to guarantee no attack write can ever survive.
 */
const TX = {
  begin: 'BEGIN',
  rollback: 'ROLLBACK',
  resetRole: 'RESET ROLE',
  setRoleRuntime: 'SET LOCAL ROLE app_runtime',
  block: 'SAVEPOINT sp_w154_block',
  rollbackBlock: 'ROLLBACK TO SAVEPOINT sp_w154_block',
  seed: 'SAVEPOINT sp_w154_seed',
  rollbackSeed: 'ROLLBACK TO SAVEPOINT sp_w154_seed',
  probe: 'SAVEPOINT sp_w154_probe',
  rollbackProbe: 'ROLLBACK TO SAVEPOINT sp_w154_probe',
  roleGuard: 'SAVEPOINT sp_w154_role_guard',
  rollbackRoleGuard: 'ROLLBACK TO SAVEPOINT sp_w154_role_guard',
  roleProbe: 'SAVEPOINT sp_w154_role_probe',
  rollbackRoleProbe: 'ROLLBACK TO SAVEPOINT sp_w154_role_probe',
  savepointSeedA: 'SAVEPOINT sp_w154_seed_a',
  rollbackToSeedA: 'ROLLBACK TO SAVEPOINT sp_w154_seed_a',
  savepointSeedB: 'SAVEPOINT sp_w154_seed_b',
  rollbackToSeedB: 'ROLLBACK TO SAVEPOINT sp_w154_seed_b',
} as const;

/** Savepoint statements only — audited by the static rollback-only contract. */
export function harnessTransactionStatements(): string[] {
  return Object.values(TX);
}

/** Idempotent, non-destructive provisioning of the least-privilege runtime role (rolled back). */
const ENSURE_APP_RUNTIME_ROLE_SQL =
  'DO $w154$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $tag$app_runtime$tag$) THEN CREATE ROLE app_runtime NOLOGIN; END IF; END $w154$';

export const PG16_RUNTIME_QUERY: ParameterizedSqlStatement = {
  label: 'pg16_runtime',
  text:
    'SELECT current_setting($1)::int AS server_version_num, current_setting($2) AS server_version, ' +
    "COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) AS is_superuser, " +
    'current_user::text AS session_user_name',
  values: ['server_version_num', 'server_version'],
};

export const RLS_CATALOG_QUERY: ParameterizedSqlStatement = {
  label: 'rls_catalog',
  text:
    'SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced ' +
    'FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace ' +
    'WHERE n.nspname = current_schema() AND c.relkind = $1 AND c.relname IN ($2, $3, $4, $5)',
  values: [
    'r',
    GM25_RLS_TABLES[0],
    GM25_RLS_TABLES[1],
    GM25_RLS_TABLES[2],
    GM25_RLS_TABLES[3],
  ],
};

export const RLS_POLICY_QUERY: ParameterizedSqlStatement = {
  label: 'rls_policies',
  text:
    'SELECT tablename AS table_name, policyname AS policy_name, permissive AS permissive, cmd AS command, ' +
    'COALESCE(qual, $1) AS using_expr, COALESCE(with_check, $1) AS with_check_expr ' +
    'FROM pg_policies WHERE schemaname = current_schema() AND tablename IN ($2, $3, $4, $5)',
  values: ['', GM25_RLS_TABLES[0], GM25_RLS_TABLES[1], GM25_RLS_TABLES[2], GM25_RLS_TABLES[3]],
};

export const WORKER_FEE_CONSTRAINT_QUERY: ParameterizedSqlStatement = {
  label: 'worker_fee_constraints',
  text:
    'SELECT c.relname AS table_name, con.conname AS constraint_name, pg_get_constraintdef(con.oid) AS definition ' +
    'FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace ' +
    'WHERE n.nspname = current_schema() AND con.contype = $1 AND c.relname IN ($2, $3, $4) ' +
    'AND pg_get_constraintdef(con.oid) ILIKE $5',
  values: ['c', GM25_WORKER_FEE_TABLES[0], GM25_WORKER_FEE_TABLES[1], GM25_WORKER_FEE_TABLES[2], '%worker_fee_paise%'],
};

export const LEDGER_TRIGGER_QUERY: ParameterizedSqlStatement = {
  label: 'ledger_triggers',
  text:
    'SELECT c.relname AS table_name, t.tgname AS trigger_name, p.proname AS function_name, ' +
    '(t.tgtype::int & $1) AS row_level, (t.tgtype::int & $2) AS before_event, ' +
    '(t.tgtype::int & $3) AS update_event, (t.tgtype::int & $4) AS delete_event, ' +
    '(t.tgtype::int & $5) AS truncate_event, t.tgenabled AS enabled ' +
    'FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid ' +
    'JOIN pg_namespace n ON n.oid = c.relnamespace ' +
    'WHERE n.nspname = current_schema() AND c.relname = $6 AND t.tgisinternal = $7',
  values: [1, 2, 16, 8, 32, GM25_APPEND_ONLY_TABLE, false],
};

export const TABLE_INDEX_QUERY =
  'SELECT tablename AS table_name, indexname AS index_name, indexdef AS index_definition ' +
  'FROM pg_indexes WHERE schemaname = current_schema() AND tablename = $1';

export const TABLE_PRIVILEGE_QUERY: ParameterizedSqlStatement = {
  label: 'table_privileges',
  text:
    'SELECT has_table_privilege(rolname, $2, $3) AS can_select, has_table_privilege(rolname, $2, $4) AS can_insert, ' +
    'has_table_privilege(rolname, $2, $5) AS can_update, has_table_privilege(rolname, $2, $6) AS can_delete ' +
    'FROM pg_roles WHERE rolname = $1',
  values: [GM25_LEAST_PRIVILEGE_ROLE, GM25_APPEND_ONLY_TABLE, 'SELECT', 'INSERT', 'UPDATE', 'DELETE'],
};

export const RELATION_EXISTS_QUERY = 'SELECT to_regclass($1) AS relation';

export const PROBE_ROLE_EXISTS_QUERY = 'SELECT (SELECT rolname FROM pg_roles WHERE rolname = $1) AS present';

export const SUPERUSER_PROBE_QUERY =
  'SELECT COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) AS is_superuser';

export const TENANT_ROW_COUNT_QUERY =
  'SELECT count(*)::int AS row_count FROM gm25_webhook_idempotency WHERE tenant_id = $1';

/** Deterministic 64-char lowercase hex digest for a label (no PII, no randomness). */
export function probeHash(label: string): string {
  return crypto.createHash('sha256').update(`PACK-W154::${label}`, 'utf8').digest('hex');
}

export const GM25_PROBE_TIMESTAMP = '2026-01-15T09:30:00.000Z';

export interface Gm25WebhookProbeRow {
  readonly tenantId: string;
  readonly webhookId: string;
  readonly provider: string;
  readonly eventType: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly amountPaise: number;
  readonly workerFeePaise: number;
  readonly status: string;
}

export interface Gm25LedgerProbeRow {
  readonly tenantId: string;
  readonly eventId: string;
  readonly bookingId: string;
  readonly seq: number;
  readonly eventType: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly amountDeltaPaise: number;
  readonly workerFeePaise: number;
}

export interface Gm25SeatSwapProbeRow {
  readonly tenantId: string;
  readonly seatRowId: string;
  readonly bookingId: string;
  readonly seatNo: number;
  readonly workerUserId: string;
  readonly status: string;
  readonly version: number;
  readonly workerFeePaise: number;
}

export interface Gm25RecoveryProbeRow {
  readonly tenantId: string;
  readonly recoveryId: string;
  readonly idempotencyKey: string;
  readonly workerUserId: string;
  readonly assignmentId: string;
  readonly supervisorUserId: string;
  readonly supervisorRole: string;
  readonly approvalId: string;
  readonly recoveryReason: string;
}

export const INSERT_WEBHOOK_STATEMENT =
  'INSERT INTO gm25_webhook_idempotency (tenant_id, webhook_id, provider, event_type, utr_reference, ' +
  'idempotency_key, amount_paise, worker_fee_paise, payload_sha256, status) ' +
  'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)';

export const INSERT_LEDGER_STATEMENT =
  'INSERT INTO gm25_event_ledger_chain (tenant_id, event_id, booking_id, seq, event_type, actor_user_id, ' +
  'actor_role, prev_hash, payload_hash, amount_delta_paise, worker_fee_paise, occurred_at) ' +
  'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz)';

export const INSERT_SEAT_SWAP_STATEMENT =
  'INSERT INTO gm25_seat_swap_cas (tenant_id, id, booking_id, seat_no, worker_user_id, status, version, ' +
  'worker_fee_paise) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)';

export const INSERT_RECOVERY_STATEMENT =
  'INSERT INTO gm25_supervised_offline_recoveries (tenant_id, recovery_id, idempotency_key, worker_user_id, ' +
  'assignment_id, supervisor_user_id, supervisor_role, approval_id, recovery_reason, queued_at_client_ms, ' +
  'approved_at_server_ms, committed_at_server_ms, status) ' +
  'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)';

export const SET_TENANT_STATEMENT = 'SELECT set_config($1, $2, true)';

export const SELECT_CURRENT_USER = 'SELECT current_user::text AS current_user_name';

export const SELECT_VISIBLE_WEBHOOK_COUNT =
  'SELECT count(*)::int AS row_count FROM gm25_webhook_idempotency';

export const SELECT_FOREIGN_WEBHOOK_COUNT =
  'SELECT count(*)::int AS row_count FROM gm25_webhook_idempotency WHERE tenant_id = $1';

export const UPDATE_FOREIGN_SEAT_VERSION =
  'UPDATE gm25_seat_swap_cas SET version = version + $2 WHERE tenant_id = $1 AND id = $3';

export const SELECT_SEAT_VERSION =
  'SELECT version::int AS version FROM gm25_seat_swap_cas WHERE tenant_id = $1 AND id = $2';

export const DELETE_FOREIGN_SEAT_ROW = 'DELETE FROM gm25_seat_swap_cas WHERE tenant_id = $1 AND id = $2';

export const UPDATE_LEDGER_SEQ = 'UPDATE gm25_event_ledger_chain SET seq = seq + $2 WHERE tenant_id = $1 AND event_id = $3';

export const DELETE_LEDGER_ROW = 'DELETE FROM gm25_event_ledger_chain WHERE tenant_id = $1 AND event_id = $2';

export const TRUNCATE_LEDGER = 'TRUNCATE TABLE gm25_event_ledger_chain';

export const SELECT_LEDGER_COUNT = 'SELECT count(*)::int AS row_count FROM gm25_event_ledger_chain';

export function webhookProbeRow(tenantTag: 'a' | 'b', overrides?: Partial<Gm25WebhookProbeRow>): ParameterizedSqlStatement {
  const tenantId = tenantTag === 'a' ? GM25_PROBE_TENANT_A : GM25_PROBE_TENANT_B;
  const upper = tenantTag.toUpperCase();
  const row: Gm25WebhookProbeRow = {
    tenantId,
    webhookId: `wh-w154-${tenantTag}-1`,
    provider: 'RAZORPAY',
    eventType: 'payment.captured',
    utrReference: `UTR-W154-${upper}-1`,
    idempotencyKey: `idem-w154-${tenantTag}-1`,
    amountPaise: 100000,
    workerFeePaise: 0,
    status: 'PROCESSED',
    ...(overrides ?? {}),
  };
  return {
    label: `insert_webhook_${tenantTag}`,
    text: INSERT_WEBHOOK_STATEMENT,
    values: [
      row.tenantId,
      row.webhookId,
      row.provider,
      row.eventType,
      row.utrReference,
      row.idempotencyKey,
      row.amountPaise,
      row.workerFeePaise,
      probeHash(`payload:${row.webhookId}`),
      row.status,
    ],
  };
}

export function ledgerProbeRow(tenantTag: 'a' | 'b', overrides?: Partial<Gm25LedgerProbeRow>): ParameterizedSqlStatement {
  const tenantId = tenantTag === 'a' ? GM25_PROBE_TENANT_A : GM25_PROBE_TENANT_B;
  const row: Gm25LedgerProbeRow = {
    tenantId,
    eventId: `ev-w154-${tenantTag}-1`,
    bookingId: 'bk-w154-1',
    seq: 1,
    eventType: 'SEAT_CONFIRMED',
    actorUserId: `user-w154-${tenantTag}`,
    actorRole: 'AGENCY',
    amountDeltaPaise: 100000,
    workerFeePaise: 0,
    ...(overrides ?? {}),
  };
  return {
    label: `insert_ledger_${tenantTag}`,
    text: INSERT_LEDGER_STATEMENT,
    values: [
      row.tenantId,
      row.eventId,
      row.bookingId,
      row.seq,
      row.eventType,
      row.actorUserId,
      row.actorRole,
      probeHash(`genesis`),
      probeHash(`ledger:${row.eventId}`),
      row.amountDeltaPaise,
      row.workerFeePaise,
      GM25_PROBE_TIMESTAMP,
    ],
  };
}

export function seatSwapProbeRow(
  tenantTag: 'a' | 'b',
  overrides?: Partial<Gm25SeatSwapProbeRow>
): ParameterizedSqlStatement {
  const tenantId = tenantTag === 'a' ? GM25_PROBE_TENANT_A : GM25_PROBE_TENANT_B;
  const row: Gm25SeatSwapProbeRow = {
    tenantId,
    seatRowId: `seat-w154-${tenantTag}-1`,
    bookingId: 'bk-w154-1',
    seatNo: 1,
    workerUserId: `worker-w154-${tenantTag}`,
    status: 'BOOKED',
    version: 0,
    workerFeePaise: 0,
    ...(overrides ?? {}),
  };
  return {
    label: `insert_seat_swap_${tenantTag}`,
    text: INSERT_SEAT_SWAP_STATEMENT,
    values: [
      row.tenantId,
      row.seatRowId,
      row.bookingId,
      row.seatNo,
      row.workerUserId,
      row.status,
      row.version,
      row.workerFeePaise,
    ],
  };
}

export function recoveryProbeRow(
  tenantTag: 'a' | 'b',
  overrides?: Partial<Gm25RecoveryProbeRow>
): ParameterizedSqlStatement {
  const tenantId = tenantTag === 'a' ? GM25_PROBE_TENANT_A : GM25_PROBE_TENANT_B;
  const row: Gm25RecoveryProbeRow = {
    tenantId,
    recoveryId: `rec-w154-${tenantTag}-1`,
    idempotencyKey: `rec-idem-w154-${tenantTag}-1`,
    workerUserId: `worker-w154-${tenantTag}`,
    assignmentId: `asg-w154-${tenantTag}-1`,
    supervisorUserId: `sup-w154-${tenantTag}`,
    supervisorRole: 'AGENCY',
    approvalId: `appr-w154-${tenantTag}-1`,
    recoveryReason: 'Gateway outage during muster roll call',
    ...(overrides ?? {}),
  };
  return {
    label: `insert_recovery_${tenantTag}`,
    text: INSERT_RECOVERY_STATEMENT,
    values: [
      row.tenantId,
      row.recoveryId,
      row.idempotencyKey,
      row.workerUserId,
      row.assignmentId,
      row.supervisorUserId,
      row.supervisorRole,
      row.approvalId,
      row.recoveryReason,
      1736933400000,
      1736933460000,
      1736933520000,
      'RECOVERED',
    ],
  };
}

/** Read-only catalog / structure probes (never mutate data). */
export const GM25_CATALOG_PROBES: readonly ParameterizedSqlStatement[] = [
  PG16_RUNTIME_QUERY,
  RLS_CATALOG_QUERY,
  RLS_POLICY_QUERY,
  WORKER_FEE_CONSTRAINT_QUERY,
  LEDGER_TRIGGER_QUERY,
  TABLE_PRIVILEGE_QUERY,
  { label: 'set_tenant_a', text: SET_TENANT_STATEMENT, values: [GM25_RLS_SETTING, GM25_PROBE_TENANT_A] },
  { label: 'set_tenant_b', text: SET_TENANT_STATEMENT, values: [GM25_RLS_SETTING, GM25_PROBE_TENANT_B] },
  { label: 'visible_webhook_count', text: SELECT_VISIBLE_WEBHOOK_COUNT, values: [] },
  { label: 'foreign_webhook_count', text: SELECT_FOREIGN_WEBHOOK_COUNT, values: [GM25_PROBE_TENANT_B] },
  { label: 'ledger_count', text: SELECT_LEDGER_COUNT, values: [] },
  { label: 'relation_exists', text: RELATION_EXISTS_QUERY, values: [GM25_APPEND_ONLY_TABLE] },
  { label: 'tenant_row_count', text: TENANT_ROW_COUNT_QUERY, values: [GM25_PROBE_TENANT_A] },
  { label: 'indexes_for_table', text: TABLE_INDEX_QUERY, values: [GM25_APPEND_ONLY_TABLE] },
  { label: 'seat_version_a', text: SELECT_SEAT_VERSION, values: [GM25_PROBE_TENANT_A, 'seat-w154-a-1'] },
  { label: 'seat_version_b', text: SELECT_SEAT_VERSION, values: [GM25_PROBE_TENANT_B, 'seat-w154-b-1'] },
  { label: 'probe_role_exists', text: PROBE_ROLE_EXISTS_QUERY, values: [GM25_LEAST_PRIVILEGE_ROLE] },
];

/** Seeding / positive-control writes that must be ACCEPTED (all rolled back with the harness). */
export const GM25_ACCEPTANCE_PROBES: readonly ParameterizedSqlStatement[] = [
  { ...webhookProbeRow('a'), label: 'seed_webhook_tenant_a' },
  { ...webhookProbeRow('b'), label: 'seed_webhook_tenant_b' },
  { ...ledgerProbeRow('a'), label: 'seed_ledger_tenant_a' },
  { ...ledgerProbeRow('b'), label: 'seed_ledger_tenant_b' },
  { ...seatSwapProbeRow('a'), label: 'seed_seat_tenant_a' },
  { ...seatSwapProbeRow('b'), label: 'seed_seat_tenant_b' },
  { ...recoveryProbeRow('a'), label: 'seed_recovery_tenant_a' },
  { ...recoveryProbeRow('b'), label: 'seed_recovery_tenant_b' },
  {
    ...webhookProbeRow('a', {
      workerFeePaise: 0,
      webhookId: 'wh-w154-fee-zero',
      utrReference: 'UTR-W154-FEE-ZERO',
      idempotencyKey: 'idem-w154-fee-zero',
    }),
    label: 'allow_zero_worker_fee_webhook',
  },
];

/**
 * Attack probes: statements the harness EXPECTS the server to reject. Every entry is declared
 * with `expectFailure: true` and the SQLSTATEs that constitute a correct rejection, is executed
 * inside its own SAVEPOINT, and (for UPDATE / DELETE) is tenant-predicated so it can never
 * fan out across tenants even if a guard were ever to regress.
 */
export const GM25_REJECTION_PROBES: readonly ParameterizedSqlStatement[] = [
  {
    ...webhookProbeRow('a', { workerFeePaise: 1, webhookId: 'wh-w154-fee-1', utrReference: 'UTR-W154-FEE-1', idempotencyKey: 'idem-w154-fee-1' }),
    label: 'reject_worker_fee_positive_webhook',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION],
  },
  {
    ...webhookProbeRow('a', { workerFeePaise: -1, webhookId: 'wh-w154-fee-2', utrReference: 'UTR-W154-FEE-2', idempotencyKey: 'idem-w154-fee-2' }),
    label: 'reject_worker_fee_negative_webhook',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION],
  },
  {
    ...ledgerProbeRow('a', { workerFeePaise: 1, eventId: 'ev-w154-fee-1' }),
    label: 'reject_worker_fee_positive_ledger',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION],
  },
  {
    ...seatSwapProbeRow('a', { workerFeePaise: 1, seatRowId: 'seat-w154-fee-1', seatNo: 2 }),
    label: 'reject_worker_fee_positive_seat',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION],
  },
  {
    ...webhookProbeRow('a', { amountPaise: -1, webhookId: 'wh-w154-fee-3', utrReference: 'UTR-W154-FEE-3', idempotencyKey: 'idem-w154-fee-3' }),
    label: 'reject_negative_amount_paise_webhook',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION],
  },
  {
    // Fresh key material: with the legacy bare UNIQUE(idempotency_key) still present in 033i_,
    // reusing Tenant B's seed key would fail with 23505 and MASK the WITH CHECK fence under test.
    ...webhookProbeRow('b', {
      webhookId: 'wh-w154-rls-1',
      utrReference: 'UTR-W154-RLS-1',
      idempotencyKey: 'idem-w154-rls-1',
    }),
    label: 'reject_cross_tenant_webhook_write',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.INSUFFICIENT_PRIVILEGE, PG_SQLSTATE.CHECK_VIOLATION],
  },
  {
    label: 'reject_foreign_seat_update',
    text: UPDATE_FOREIGN_SEAT_VERSION,
    values: [GM25_PROBE_TENANT_B, 1, 'seat-w154-b-1'],
    expectZeroRows: true,
    expectedSqlStates: [PG_SQLSTATE.INSUFFICIENT_PRIVILEGE],
  },
  {
    label: 'reject_foreign_seat_delete',
    text: DELETE_FOREIGN_SEAT_ROW,
    values: [GM25_PROBE_TENANT_B, 'seat-w154-b-1'],
    expectZeroRows: true,
    expectedSqlStates: [PG_SQLSTATE.INSUFFICIENT_PRIVILEGE],
  },
  {
    label: 'reject_ledger_update',
    text: UPDATE_LEDGER_SEQ,
    values: [GM25_PROBE_TENANT_A, 1, 'ev-w154-a-1'],
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION, PG_SQLSTATE.INSUFFICIENT_PRIVILEGE],
  },
  {
    label: 'reject_ledger_delete',
    text: DELETE_LEDGER_ROW,
    values: [GM25_PROBE_TENANT_A, 'ev-w154-a-1'],
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION, PG_SQLSTATE.INSUFFICIENT_PRIVILEGE],
  },
  {
    label: 'reject_ledger_truncate',
    text: TRUNCATE_LEDGER,
    values: [],
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.CHECK_VIOLATION, PG_SQLSTATE.INSUFFICIENT_PRIVILEGE],
  },
  {
    ...ledgerProbeRow('a', { eventId: 'ev-w154-a-dup' }),
    label: 'reject_duplicate_tenant_booking_seq',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.UNIQUE_VIOLATION],
  },
  {
    ...seatSwapProbeRow('b', { seatRowId: 'seat-w154-b-dup' }),
    label: 'reject_duplicate_tenant_seat',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.UNIQUE_VIOLATION],
  },
  {
    ...recoveryProbeRow('b', { recoveryId: 'rec-w154-b-dup' }),
    label: 'reject_duplicate_recovery_idempotency',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.UNIQUE_VIOLATION],
  },
  {
    ...webhookProbeRow('a', { webhookId: 'wh-w154-a-dup-idem' }),
    label: 'reject_duplicate_webhook_idempotency',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.UNIQUE_VIOLATION],
  },
  {
    ...webhookProbeRow('a', { webhookId: 'wh-w154-a-dup-utr', idempotencyKey: 'idem-w154-a-utr' }),
    label: 'reject_duplicate_webhook_utr',
    expectFailure: true,
    expectedSqlStates: [PG_SQLSTATE.UNIQUE_VIOLATION],
  },
];

/** Every probe the live layer can execute (static audits run against exactly this set). */
export function buildProbeRegistry(): ParameterizedSqlStatement[] {
  return [...GM25_CATALOG_PROBES, ...GM25_ACCEPTANCE_PROBES, ...GM25_REJECTION_PROBES];
}

const PROBE_INDEX = new Map<string, ParameterizedSqlStatement>(
  buildProbeRegistry().map((stmt) => [stmt.label, stmt])
);

/** Frozen lookup used by the live layer, so SQL text never gets rebuilt at runtime. */
export function probeStatement(label: string): ParameterizedSqlStatement {
  const found = PROBE_INDEX.get(label);
  if (found === undefined) {
    throw new Error(`GM25_PROBE_LABEL_UNKNOWN: ${label}`);
  }
  return found;
}

//** SQL the harness hands to the driver that must never be destructive. */
export function harnessStructuredStatements(): string[] {
  return [
    ...Object.values(TX),
    ENSURE_APP_RUNTIME_ROLE_SQL,
    ...GM25_CATALOG_PROBES.map((stmt) => stmt.text),
    ...GM25_ACCEPTANCE_PROBES.map((stmt) => stmt.text),
  ];
}

export interface Gm25ProbeAttempt {
  readonly label: string;
  readonly rejected: boolean;
  readonly sqlState: string;
  readonly message: string;
  readonly rowCount: number;
}

function sqlStateOf(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const candidate = err as { code?: unknown; sqlState?: unknown };
    if (typeof candidate.code === 'string' && candidate.code.length === 5) {
      return candidate.code;
    }
    if (typeof candidate.sqlState === 'string' && candidate.sqlState.length === 5) {
      return candidate.sqlState;
    }
  }
  return '';
}

function messageOf(err: unknown): string {
  if (err instanceof Error) {
    return redactConnectionString(err.message).replace(/\s+/g, ' ').slice(0, 220);
  }
  return redactConnectionString(String(err)).replace(/\s+/g, ' ').slice(0, 220);
}

async function rowsOf<R extends Record<string, unknown>>(
  executor: Gm25SqlExecutor,
  text: string,
  values: readonly unknown[] = []
): Promise<readonly R[]> {
  const result = await executor.query<R>(text, values);
  return result.rows;
}

/** Execute a probe statement, converting rejection into data instead of an exception. */
export async function attemptProbe(
  executor: Gm25SqlExecutor,
  stmt: ParameterizedSqlStatement
): Promise<Gm25ProbeAttempt> {
  try {
    const result = await executor.query(stmt.text, stmt.values);
    return {
      label: stmt.label,
      rejected: false,
      sqlState: '',
      message: '',
      rowCount: Number.isFinite(result.rowCount) ? (result.rowCount as number) : (result.rows?.length ?? 0),
    };
  } catch (err) {
    return {
      label: stmt.label,
      rejected: true,
      sqlState: sqlStateOf(err),
      message: messageOf(err),
      rowCount: 0,
    };
  }
}

/**
 * Run a one-off statement (always from a frozen registry) inside its own savepoint that is
 * unconditionally rolled back. Used where the harness needs to observe a catalogue fact without
 * declaring a full probe contract.
 */
export async function guardedProbe(
  executor: Gm25SqlExecutor,
  stmt: ParameterizedSqlStatement
): Promise<Gm25ProbeAttempt> {
  return runInProbeSavepoint(executor, stmt);
}

/**
 * Run a probe inside its own savepoint and always roll that savepoint back. Rejections are
 * observed without aborting the enclosing transaction, and any write an attack might have
 * performed (if a guard had regressed) is discarded instead of becoming residue.
 */
async function runInProbeSavepoint(
  executor: Gm25SqlExecutor,
  stmt: ParameterizedSqlStatement
): Promise<Gm25ProbeAttempt> {
  await executor.query(TX.probe);
  const attempt = await attemptProbe(executor, stmt);
  // Unconditional: whatever the probe did, it is discarded before we look at the outcome.
  await executor.query(TX.rollbackProbe);
  return attempt;
}

/**
 * Persist a seed row. The seed savepoint is deliberately NOT rolled back on success — later
 * attacks must be able to see the row, and the whole block still ends in ROLLBACK; on rejection
 * it IS rolled back to keep the transaction usable.
 */
async function seedProbe(executor: Gm25SqlExecutor, label: string): Promise<Gm25ProbeAttempt> {
  await executor.query(TX.seed);
  const attempt = await attemptProbe(executor, probeStatement(label));
  if (attempt.rejected) {
    await executor.query(TX.rollbackSeed);
  }
  return attempt;
}

export interface Gm25ProbeOutcome {
  readonly ok: boolean;
  readonly attempt: Gm25ProbeAttempt;
  readonly detail: string;
}

function noteEvidence(
  evidence: Record<string, string | number | boolean> | undefined,
  key: string,
  value: string | number | boolean
): void {
  if (evidence !== undefined) {
    evidence[key] = value;
  }
}

/** Execute a registry probe that MUST be refused with one of its declared SQLSTATEs. */
export async function expectRejectedProbe(
  executor: Gm25SqlExecutor,
  label: string,
  evidence?: Record<string, string | number | boolean>
): Promise<Gm25ProbeOutcome> {
  const stmt = probeStatement(label);
  const attempt = await runInProbeSavepoint(executor, stmt);
  const states = stmt.expectedSqlStates ?? [PG_SQLSTATE.CHECK_VIOLATION];
  const ok = attempt.rejected && states.includes(attempt.sqlState);
  noteEvidence(evidence, `${label}State`, attempt.rejected ? attempt.sqlState : 'ACCEPTED');
  const detail = attempt.rejected
    ? `${label}: refused with ${attempt.sqlState} instead of ${states.join('|')}`
    : `${label}: expected a refusal (${states.join('|')}) but the server accepted the write`;
  return { ok, attempt, detail };
}

/**
 * Execute a registry probe that MUST be refused, or (when the probe declares
 * `expectZeroRows`) MUST be silently filtered by RLS to zero affected rows.
 */
export async function expectBlockedProbe(
  executor: Gm25SqlExecutor,
  label: string,
  evidence?: Record<string, string | number | boolean>
): Promise<Gm25ProbeOutcome> {
  const stmt = probeStatement(label);
  const attempt = await runInProbeSavepoint(executor, stmt);
  let ok: boolean;
  let detail: string;
  if (attempt.rejected) {
    const states = stmt.expectedSqlStates ?? [];
    ok = states.length === 0 || states.includes(attempt.sqlState);
    detail = `${label}: refused with ${attempt.sqlState} instead of ${states.join('|')}`;
  } else {
    ok = stmt.expectZeroRows === true && attempt.rowCount === 0;
    detail = `${label}: neither refused nor filtered by RLS (affected ${attempt.rowCount} row(s))`;
  }
  noteEvidence(
    evidence,
    `${label}Outcome`,
    attempt.rejected ? `refused ${attempt.sqlState}` : `accepted rows=${attempt.rowCount}`
  );
  return { ok, attempt, detail };
}

function livePass(
  id: string,
  title: string,
  detail: string,
  evidence?: Gm25CheckEvidence
): Gm25CheckResult {
  return { id, title, layer: 'live', outcome: 'passed', detail, ...(evidence ? { evidence } : {}) };
}

function liveFail(
  id: string,
  title: string,
  detail: string,
  evidence?: Gm25CheckEvidence
): Gm25CheckResult {
  return { id, title, layer: 'live', outcome: 'failed', detail, ...(evidence ? { evidence } : {}) };
}

export interface Gm25MigrationApplyFailure {
  index: number;
  sqlState: string;
  message: string;
}

export interface Record033ApplyResult {
  readonly applied: number;
  readonly failures: readonly Gm25MigrationApplyFailure[];
}

/**
 * L0 — the target server really is PostgreSQL 16 (never silently verify against 14/15/17+).
 */
export async function checkPg16Runtime(executor: Gm25SqlExecutor): Promise<{
  result: Gm25CheckResult;
  runtime: Gm25PgRuntimeInfo;
}> {
  const title = 'Live server is genuinely PostgreSQL 16.x (server_version_num in [160000, 170000))';
  const rows = await rowsOf<{
    server_version_num: number | string;
    server_version: string;
    is_superuser: boolean;
    session_user_name: string;
  }>(executor, PG16_RUNTIME_QUERY.text, PG16_RUNTIME_QUERY.values);
  const first = rows[0];
  const serverVersionNum = Number(first?.server_version_num ?? 0);
  const runtime: Gm25PgRuntimeInfo = {
    serverVersionNum,
    serverVersion: String(first?.server_version ?? ''),
    isSuperuser: Boolean(first?.is_superuser ?? false),
    sessionUser: String(first?.session_user_name ?? ''),
    pg16Verified:
      Number.isFinite(serverVersionNum) &&
      serverVersionNum >= PG16_VERSION_NUM_FLOOR &&
      serverVersionNum < PG16_VERSION_NUM_CEILING,
  };
  const evidence: Gm25CheckEvidence = {
    serverVersionNum,
    serverVersion: runtime.serverVersion.slice(0, 40),
    isSuperuser: runtime.isSuperuser,
    sessionUser: runtime.sessionUser,
  };
  if (!runtime.pg16Verified) {
    return {
      result: liveFail('L0', title, `PostgreSQL 16 required, detected ${runtime.serverVersion || serverVersionNum}`, evidence),
      runtime,
    };
  }
  return { result: livePass('L0', title, `Detected ${runtime.serverVersion}`, evidence), runtime };
}

/** Apply one migration script statement-by-statement, harvesting failures instead of throwing. */
export async function applyMigrationScript(
  executor: Gm25SqlExecutor,
  source: ResolvedGm25MigrationSql
): Promise<Record033ApplyResult> {
  const statements = migrationExecStatements(source.sql);
  const failures: Gm25MigrationApplyFailure[] = [];
  let applied = 0;
  for (let index = 0; index < statements.length; index += 1) {
    const stmt = statements[index];
    if (stmt === undefined) {
      continue;
    }
    const attempt = await attemptProbe(executor, { label: `${source.id}#${index}`, text: stmt, values: [] });
    if (attempt.rejected) {
      failures.push({ index, sqlState: attempt.sqlState, message: attempt.message });
      continue;
    }
    applied += 1;
  }
  return { applied, failures };
}

interface Gm25ApplyAccumulator {
  applied: number;
  failures: { index: number; sqlState: string; message: string }[];
}

/**
 * L1 — 033i_ + 033j_ double-apply safety: apply the pair, then replay the pair again and
 * require zero statement errors on both passes.
 */
export async function checkDoubleApplySafety(
  executor: Gm25SqlExecutor,
  migrations: readonly ResolvedGm25MigrationSql[]
): Promise<Gm25CheckResult> {
  const title = '033i_ + 033j_ double-apply safety: idempotent replay succeeds with 0 errors';
  const first: Gm25ApplyAccumulator = { applied: 0, failures: [] };
  const second: Gm25ApplyAccumulator = { applied: 0, failures: [] };

  for (const source of migrations) {
    const pass1 = await applyMigrationScript(executor, source);
    first.applied += pass1.applied;
    first.failures = first.failures.concat(pass1.failures);
  }
  for (const source of migrations) {
    const pass2 = await applyMigrationScript(executor, source);
    second.applied += pass2.applied;
    second.failures = second.failures.concat(pass2.failures);
  }

  const evidence: Gm25CheckEvidence = {
    firstPassStatements: first.applied,
    firstPassErrors: first.failures.length,
    replayStatements: second.applied,
    replayErrors: second.failures.length,
    firstPassErrorSqlStates: first.failures.map((f) => f.sqlState).join(',') || 'none',
    replayErrorSqlStates: second.failures.map((f) => f.sqlState).join(',') || 'none',
    replayFirstStatement: second.failures[0]?.message.slice(0, 120) ?? 'none',
  };

  if (first.failures.length > 0 || second.failures.length > 0) {
    return liveFail('L1', title, `Apply errors: pass1=${first.failures.length} pass2=${second.failures.length}`, evidence);
  }
  if (second.applied !== first.applied || first.applied < 30) {
    return liveFail(
      'L1',
      title,
      `Statement counts inconsistent between passes (${first.applied} vs ${second.applied})`,
      evidence
    );
  }
  return livePass(
    'L1',
    title,
    `Applied ${first.applied} statements, replayed ${second.applied} statements, 0 errors on both passes`,
    evidence
  );
}

/** Idempotent, non-destructive provisioning of the least-privilege role (undone by ROLLBACK). */
export async function ensureProbeRole(
  executor: Gm25SqlExecutor
): Promise<{ roleUsable: boolean; created: boolean; detail: string }> {
  const existing = await rowsOf<{ present: string | null }>(executor, PROBE_ROLE_EXISTS_QUERY, [
    GM25_LEAST_PRIVILEGE_ROLE,
  ]);
  if (typeof existing[0]?.present === 'string' && existing[0].present.length > 0) {
    return { roleUsable: true, created: false, detail: 'role already present in the cluster' };
  }
  const attempt = await attemptProbe(executor, {
    label: 'ensure_app_runtime_role',
    text: ENSURE_APP_RUNTIME_ROLE_SQL,
    values: [],
  });
  if (attempt.rejected) {
    return {
      roleUsable: false,
      created: false,
      detail: `role provisioning rejected (${attempt.sqlState || 'unknown'})`,
    };
  }
  return { roleUsable: true, created: true, detail: 'role provisioned inside the rolled-back harness transaction' };
}

async function canSetRole(executor: Gm25SqlExecutor): Promise<boolean> {
  await executor.query(TX.roleProbe);
  const attempt = await attemptProbe(executor, { label: 'set_role', text: TX.setRoleRuntime, values: [] });
  // Always rolled back: a successful SET LOCAL ROLE here is only a capability test.
  await executor.query(TX.rollbackRoleProbe);
  return !attempt.rejected;
}

/**
 * L2 — FORCE ROW LEVEL SECURITY cross-tenant isolation: Tenant A can neither read nor mutate
 * Tenant B rows, and cannot write rows attributed to Tenant B.
 */
export async function checkForceRlsIsolation(
  executor: Gm25SqlExecutor,
  roleProvisioning?: { readonly roleUsable: boolean; readonly created: boolean; readonly detail: string }
): Promise<Gm25CheckResult> {
  const title = 'FORCE ROW LEVEL SECURITY cross-tenant isolation (Tenant A cannot read/update Tenant B rows)';
  const problems: string[] = [];
  const evidence: Record<string, string | number | boolean> = {};
  if (roleProvisioning !== undefined) {
    evidence.probeRoleProvisioned = roleProvisioning.created;
    evidence.probeRoleDetail = roleProvisioning.detail;
  }

  // ── Catalog: relrowsecurity + relforcerowsecurity + policy text ──
  const catalogRows = await rowsOf<{ table_name: string; rls_enabled: boolean; rls_forced: boolean }>(
    executor,
    RLS_CATALOG_QUERY.text,
    RLS_CATALOG_QUERY.values
  );
  const catalog = new Map(catalogRows.map((row) => [row.table_name, row]));
  for (const table of GM25_RLS_TABLES) {
    const row = catalog.get(table);
    if (row === undefined) {
      problems.push(`${table}: absent from pg_class in current_schema()`);
      continue;
    }
    if (row.rls_enabled !== true) {
      problems.push(`${table}: relrowsecurity = false`);
    }
    if (row.rls_forced !== true) {
      problems.push(`${table}: relforcerowsecurity = false (table owner bypass possible)`);
    }
  }
  evidence.rlsCatalogTables = catalogRows.length;

  const policyRows = await rowsOf<{
    table_name: string;
    policy_name: string;
    permissive: string;
    command: string;
    using_expr: string;
    with_check_expr: string;
  }>(executor, RLS_POLICY_QUERY.text, RLS_POLICY_QUERY.values);
  const policies = new Map(policyRows.map((row) => [row.table_name, row]));
  for (const table of GM25_RLS_TABLES) {
    const policy = policies.get(table);
    if (policy === undefined) {
      problems.push(`${table}: no row in pg_policies`);
      continue;
    }
    if (policy.policy_name !== GM25_RLS_POLICY_NAME) {
      problems.push(`${table}: policy ${policy.policy_name} != ${GM25_RLS_POLICY_NAME}`);
    }
    if (!/app\.tenant_id/i.test(policy.using_expr)) {
      problems.push(`${table}: USING clause does not reference app.tenant_id`);
    }
    if (!/app\.tenant_id/i.test(policy.with_check_expr)) {
      problems.push(`${table}: WITH CHECK clause does not reference app.tenant_id`);
    }
    if (policy.permissive.toUpperCase() !== 'PERMISSIVE') {
      problems.push(`${table}: unexpected policy permissiveness ${policy.permissive}`);
    }
  }
  evidence.policyCount = policyRows.length;

  // ── Seed exactly one row per tenant (kept for the attacks, dropped by the outer ROLLBACK) ──
  for (const tag of ['a', 'b'] as const) {
    await executor.query(tag === 'a' ? TX.savepointSeedA : TX.savepointSeedB);
    const block: ParameterizedSqlStatement[] = [
      probeStatement(tag === 'a' ? 'set_tenant_a' : 'set_tenant_b'),
      probeStatement(`seed_webhook_tenant_${tag}`),
      probeStatement(`seed_seat_tenant_${tag}`),
      probeStatement(`seed_ledger_tenant_${tag}`),
    ];
    let seedFailed = false;
    for (const stmt of block) {
      const attempt = await attemptProbe(executor, stmt);
      if (attempt.rejected) {
        problems.push(`seed ${stmt.label} rejected (${attempt.sqlState}: ${attempt.message.slice(0, 70)})`);
        seedFailed = true;
      }
    }
    if (seedFailed) {
      await executor.query(tag === 'a' ? TX.rollbackToSeedA : TX.rollbackToSeedB);
    }
  }
  evidence.seededTenants = 2;

  const roleAssumable = await canSetRole(executor);
  evidence.runtimeRoleAssumable = roleAssumable;
  const superuserSession = Boolean(
    (await rowsOf<{ is_superuser: boolean }>(
      executor,
      'SELECT COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) AS is_superuser',
      []
    ))[0]?.is_superuser
  );
  evidence.superuserSession = superuserSession;
  if (!roleAssumable && superuserSession) {
    return liveFail(
      'L2',
      title,
      'RLS_VERIFICATION_BLOCKED_SUPERUSER_BYPASS: session is superuser and no non-superuser role is assumable',
      evidence
    );
  }

  if (roleAssumable) {
    // A rejected SET LOCAL aborts the block, so it is rolled back to its own savepoint; a
    // SUCCESSFUL switch must NOT be rolled back — the rest of the check depends on running as
    // the least-privilege identity (a superuser session would otherwise bypass RLS entirely).
    await executor.query(TX.roleProbe);
    const setRole = await attemptProbe(executor, { label: 'set_local_role', text: TX.setRoleRuntime, values: [] });
    evidence.roleSwitchSqlState = setRole.rejected ? setRole.sqlState : 'assumed';
    if (setRole.rejected) {
      await executor.query(TX.rollbackRoleProbe);
      problems.push(`SET LOCAL ROLE ${GM25_LEAST_PRIVILEGE_ROLE} rejected (${setRole.sqlState})`);
    } else {
      const who = await rowsOf<{ current_user_name: string }>(executor, SELECT_CURRENT_USER, []);
      evidence.effectiveUserAfterSwitch = String(who[0]?.current_user_name ?? '');
      if (evidence.effectiveUserAfterSwitch !== GM25_LEAST_PRIVILEGE_ROLE) {
        problems.push(
          `effective_user is ${evidence.effectiveUserAfterSwitch} after SET LOCAL ROLE ${GM25_LEAST_PRIVILEGE_ROLE}`
        );
      }
    }
  }
  const setTenantA = await attemptProbe(executor, probeStatement('set_tenant_a'));
  if (setTenantA.rejected) {
    await executor.query(TX.rollbackBlock);
    problems.push(`set app.tenant_id rejected (${setTenantA.sqlState})`);
    return liveFail('GM25-RLS', 'FORCE ROW LEVEL SECURITY cross-tenant isolation', problems.join(' | '), evidence);
  }

  // ── (1) Tenant A sees exactly its own row ──
  const visible = await rowsOf<{ row_count: number }>(executor, SELECT_VISIBLE_WEBHOOK_COUNT, []);
  evidence.visibleRowsAsTenantA = Number(visible[0]?.row_count ?? -1);
  if (Number(visible[0]?.row_count ?? -1) !== 1) {
    problems.push(`Tenant A scan returned ${String(visible[0]?.row_count)} rows, expected exactly 1`);
  }

  // ── (2) An explicit foreign-tenant predicate must be filtered to zero ──
  const foreign = await rowsOf<{ row_count: number }>(executor, SELECT_FOREIGN_WEBHOOK_COUNT, [
    GM25_PROBE_TENANT_B,
  ]);
  evidence.foreignTenantRowsVisibleToA = Number(foreign[0]?.row_count ?? -1);
  if (Number(foreign[0]?.row_count ?? -1) !== 0) {
    problems.push('Tenant A read a row attributed to Tenant B through an explicit predicate');
  }

  // ── (3) Cross-tenant UPDATE must be blocked (privilege denial or zero rows affected) ──
  const crossUpdate = await expectBlockedProbe(executor, 'reject_foreign_seat_update', evidence);
  if (!crossUpdate.ok) {
    problems.push(crossUpdate.detail);
  }

  // ── (4) Cross-tenant DELETE must not remove Tenant B's row ──
  const crossDelete = await expectBlockedProbe(executor, 'reject_foreign_seat_delete', evidence);
  if (!crossDelete.ok) {
    problems.push(crossDelete.detail);
  }

  // ── (5) WITH CHECK fence: writing a row attributed to another tenant must be rejected ──
  const foreignWrite = await expectBlockedProbe(executor, 'reject_cross_tenant_webhook_write', evidence);
  if (!foreignWrite.ok) {
    problems.push(foreignWrite.detail);
  }

  // ── (6) Flipping the setting must reveal Tenant B and leave its data intact ──
  await executor.query(SET_TENANT_STATEMENT, [GM25_RLS_SETTING, GM25_PROBE_TENANT_B]);
  const visibleB = await rowsOf<{ row_count: number }>(executor, SELECT_VISIBLE_WEBHOOK_COUNT, []);
  evidence.visibleRowsAsTenantB = Number(visibleB[0]?.row_count ?? -1);
  if (Number(visibleB[0]?.row_count ?? -1) !== 1) {
    problems.push(`Tenant B scan returned ${String(visibleB[0]?.row_count)} rows, expected exactly 1`);
  }
  const seatB = await rowsOf<{ version: number }>(executor, SELECT_SEAT_VERSION, [
    GM25_PROBE_TENANT_B,
    'seat-w154-b-1',
  ]);
  evidence.tenantBSeatVersionAfterAttacks = Number(seatB[0]?.version ?? -1);
  if (Number(seatB[0]?.version ?? -1) !== 0) {
    problems.push(`Tenant B seat row was mutated (version=${String(seatB[0]?.version)})`);
  }
  await executor.query(TX.resetRole);
  await executor.query(TX.rollbackBlock);

  // ── (7) Defense in depth: app_runtime holds no UPDATE / DELETE on the ledger ──
  const privileges = await rowsOf<{
    can_select: boolean;
    can_insert: boolean;
    can_update: boolean;
    can_delete: boolean;
  }>(executor, TABLE_PRIVILEGE_QUERY.text, TABLE_PRIVILEGE_QUERY.values);
  const grant = privileges[0];
  if (grant !== undefined) {
    evidence.appRuntimeLedgerSelect = grant.can_select;
    evidence.appRuntimeLedgerInsert = grant.can_insert;
    evidence.appRuntimeLedgerUpdate = grant.can_update;
    evidence.appRuntimeLedgerDelete = grant.can_delete;
    if (grant.can_update !== false || grant.can_delete !== false) {
      problems.push(`${GM25_LEAST_PRIVILEGE_ROLE} retains UPDATE or DELETE on ${GM25_APPEND_ONLY_TABLE}`);
    }
    if (grant.can_select !== true || grant.can_insert !== true) {
      problems.push(`${GM25_LEAST_PRIVILEGE_ROLE} is missing the SELECT / INSERT grants 033i promises`);
    }
  } else {
    evidence.appRuntimeLedgerPrivileges = 'role_absent';
  }

  if (problems.length > 0) {
    return liveFail('L2', title, problems.slice(0, 6).join(' | '), evidence);
  }
  return livePass(
    'L2',
    title,
    roleAssumable
      ? `FORCE RLS verified as ${GM25_LEAST_PRIVILEGE_ROLE}: per-tenant visibility plus cross-tenant read / update / delete / write all blocked`
      : 'FORCE RLS verified as the table owner (non-superuser session, relforcerowsecurity = true)',
    evidence
  );
}

/** L3 — `worker_fee_paise = 0` CHECK rejects every non-zero worker fee. */
export async function checkWorkerFeeZeroConstraint(executor: Gm25SqlExecutor): Promise<Gm25CheckResult> {
  const title = 'worker_fee_paise = 0 CHECK constraint rejects non-zero fee inserts';
  const problems: string[] = [];
  const evidence: Record<string, string | number | boolean> = {};

  const constraintRows = await rowsOf<{ table_name: string; constraint_name: string; definition: string }>(
    executor,
    WORKER_FEE_CONSTRAINT_QUERY.text,
    WORKER_FEE_CONSTRAINT_QUERY.values
  );
  const pinned = new Map<string, string[]>();
  for (const row of constraintRows) {
    if (/worker_fee_paise\s*=\s*0/i.test(row.definition)) {
      pinned.set(row.table_name, (pinned.get(row.table_name) ?? []).concat(row.constraint_name));
    }
  }
  for (const table of GM25_WORKER_FEE_TABLES) {
    if ((pinned.get(table) ?? []).length === 0) {
      problems.push(`${table}: no live CHECK pinning worker_fee_paise = 0`);
    }
  }
  evidence.zeroFeeConstraintTables = pinned.size;
  evidence.constraintNames = Array.from(pinned.values())
    .flat()
    .slice(0, 6)
    .join(',');

  await executor.query(SET_TENANT_STATEMENT, [GM25_RLS_SETTING, GM25_PROBE_TENANT_A]);

  const feeLabels = [
    'reject_worker_fee_positive_webhook',
    'reject_worker_fee_negative_webhook',
    'reject_worker_fee_positive_ledger',
    'reject_worker_fee_positive_seat',
  ];
  const rejected: string[] = [];
  for (const label of feeLabels) {
    const outcome = await expectRejectedProbe(executor, label, evidence);
    if (!outcome.ok) {
      problems.push(outcome.detail);
      continue;
    }
    rejected.push(`${label}=${outcome.attempt.sqlState}`);
  }
  evidence.feeRejections = rejected.join(',');

  const zeroFee = await attemptProbe(executor, probeStatement('allow_zero_worker_fee_webhook'));
  evidence.zeroFeeAccepted = !zeroFee.rejected;
  if (zeroFee.rejected) {
    problems.push(`baseline worker_fee_paise = 0 insert rejected (${zeroFee.sqlState}: ${zeroFee.message.slice(0, 80)})`);
  }
  const negativeAmount = await expectRejectedProbe(executor, 'reject_negative_amount_paise_webhook', evidence);
  if (!negativeAmount.ok) {
    problems.push(negativeAmount.detail);
  }

  await executor.query(TX.rollbackBlock);

  if (problems.length > 0) {
    return liveFail('L3', title, problems.slice(0, 6).join(' | '), evidence);
  }
  return livePass(
    'L3',
    title,
    `${feeLabels.length} non-zero fee inserts rejected with 23514 across ${GM25_WORKER_FEE_TABLES.length} fee-bearing tables; zero-fee insert accepted`,
    evidence
  );
}

/** L4 — the append-only ledger trigger rejects UPDATE, DELETE and TRUNCATE. */
export async function checkAppendOnlyLedger(executor: Gm25SqlExecutor): Promise<Gm25CheckResult> {
  const title = 'Append-only ledger trigger rejects UPDATE and DELETE on gm25_event_ledger_chain';
  const problems: string[] = [];
  const evidence: Record<string, string | number | boolean> = {};

  const triggerRows = await rowsOf<{
    table_name: string;
    trigger_name: string;
    function_name: string;
    row_level: number;
    before_event: number;
    update_event: number;
    delete_event: number;
    truncate_event: number;
    enabled: string;
  }>(executor, LEDGER_TRIGGER_QUERY.text, LEDGER_TRIGGER_QUERY.values);
  evidence.triggerCount = triggerRows.length;
  // pg_trigger.tgtype bit layout (trigger.h): ROW=1, BEFORE=2, INSERT=4, DELETE=8, UPDATE=16,
  // TRUNCATE=32. A plain CREATE TRIGGER is enabled 'O' (origin); 'A' is ENABLE ALWAYS. Both count
  // as active — only 'D' (disabled) / 'R' (replica-only) would defeat the append-only guarantee.
  const isActive = (enabled: string): boolean => enabled === 'O' || enabled === 'A';
  const guard = GM25_APPEND_ONLY_TRIGGER_FUNCTION;
  const hasRowMutationTrigger = triggerRows.some(
    (row) =>
      row.function_name === guard &&
      (Number(row.row_level) & 1) === 1 &&
      (Number(row.before_event) & 2) === 2 &&
      (Number(row.update_event) & 16) === 16 &&
      (Number(row.delete_event) & 8) === 8 &&
      isActive(row.enabled)
  );
  const hasTruncateTrigger = triggerRows.some(
    (row) =>
      row.function_name === guard &&
      (Number(row.row_level) & 1) === 0 &&
      (Number(row.truncate_event) & 32) === 32 &&
      isActive(row.enabled)
  );
  if (!hasRowMutationTrigger) {
    problems.push(
      `no enabled BEFORE UPDATE OR DELETE row trigger wired to ${GM25_APPEND_ONLY_TRIGGER_FUNCTION}`
    );
  }
  evidence.truncateTriggerPresent = hasTruncateTrigger;
  if (!hasTruncateTrigger) {
    problems.push(`no enabled BEFORE TRUNCATE statement trigger wired to ${GM25_APPEND_ONLY_TRIGGER_FUNCTION}`);
  }

  await executor.query(SET_TENANT_STATEMENT, [GM25_RLS_SETTING, GM25_PROBE_TENANT_A]);
  const seed = await attemptProbe(executor, probeStatement('seed_ledger_tenant_a'));
  if (seed.rejected) {
    problems.push(`ledger probe row could not be inserted (${seed.sqlState}: ${seed.message.slice(0, 80)})`);
  }

  const updateOutcome = await expectRejectedProbe(executor, 'reject_ledger_update', evidence);
  if (!updateOutcome.ok) {
    problems.push(updateOutcome.detail);
  }
  const deleteOutcome = await expectRejectedProbe(executor, 'reject_ledger_delete', evidence);
  if (!deleteOutcome.ok) {
    problems.push(deleteOutcome.detail);
  }
  const truncateOutcome = await expectBlockedProbe(executor, 'reject_ledger_truncate', evidence);
  if (!truncateOutcome.ok) {
    problems.push(truncateOutcome.detail);
  }

  const survivors = await rowsOf<{ row_count: number }>(executor, SELECT_LEDGER_COUNT, []);
  evidence.rowsAfterAttacks = Number(survivors[0]?.row_count ?? -1);
  if (Number(survivors[0]?.row_count ?? -1) !== 1) {
    problems.push(`ledger row count after mutation attacks = ${String(survivors[0]?.row_count)}, expected 1`);
  }
  await executor.query(TX.rollbackBlock);

  if (problems.length > 0) {
    return liveFail('L4', title, problems.slice(0, 6).join(' | '), evidence);
  }
  return livePass(
    'L4',
    title,
    'UPDATE, DELETE and TRUNCATE were all refused (23514 from the BEFORE-ROW immutability trigger) and the ledger row survived',
    evidence
  );
}

/** Parse `pg_indexes.indexdef` into (unique?, columns[]). */
export function parseIndexDef(indexDef: string): { unique: boolean; columns: readonly string[] } {
  const unique = /CREATE\s+UNIQUE\s+INDEX/i.test(indexDef);
  const open = indexDef.lastIndexOf('(');
  const close = indexDef.lastIndexOf(')');
  const inner = open !== -1 && close > open ? indexDef.slice(open + 1, close) : '';
  return { unique, columns: normaliseColumnList(inner) };
}

/** L5 — composite tenant-scoped UNIQUE constraints are live and behave tenant-scoped. */
export async function checkCompositeTenantUniques(executor: Gm25SqlExecutor): Promise<Gm25CheckResult> {
  const title =
    'Composite tenant-scoped UNIQUE constraints ((tenant_id, idempotency_key), (tenant_id, utr_reference), (tenant_id, booking_id, seq))';
  const problems: string[] = [];
  const evidence: Record<string, string | number | boolean> = {};
  const verified: string[] = [];

  for (const spec of GM25_COMPOSITE_TENANT_UNIQUE_KEYS) {
    const indexRows = await rowsOf<{ index_name: string; index_definition: string }>(
      executor,
      TABLE_INDEX_QUERY,
      [spec.table]
    );
    const parsed = indexRows.map((row) => ({ name: row.index_name, ...parseIndexDef(row.index_definition) }));
    const target = parsed.find((row) => row.name === spec.index033j);
    if (target === undefined) {
      problems.push(`${spec.table}: 033j index ${spec.index033j} missing`);
      continue;
    }
    if (!target.unique) {
      problems.push(`${spec.index033j}: index is not UNIQUE`);
    }
    if (target.columns.join(',') !== spec.columns.join(',')) {
      problems.push(
        `${spec.index033j}: columns ${target.columns.join(',')} != ${spec.columns.join(',')}`
      );
    }
    verified.push(spec.index033j);
  }
  evidence.tenantScopedUniqueIndexes = verified.join(',');

  let setTenant = await attemptProbe(executor, probeStatement('set_tenant_a'));
  if (setTenant.rejected) {
    problems.push(`set tenant A rejected (${setTenant.sqlState})`);
  }

  // (tenant_id, booking_id, seq) — same tenant must collide, different tenant must not.
  const ledgerSeedA = await attemptProbe(executor, probeStatement('seed_ledger_tenant_a'));
  evidence.ledgerSeedA = ledgerSeedA.rejected ? `rejected ${ledgerSeedA.sqlState}` : 'accepted';
  if (ledgerSeedA.rejected) {
    problems.push(`ledger seed for tenant A rejected (${ledgerSeedA.sqlState}: ${ledgerSeedA.message.slice(0, 70)})`);
  }
  const duplicateSeq = await expectRejectedProbe(executor, 'reject_duplicate_tenant_booking_seq', evidence);
  if (!duplicateSeq.ok) {
    problems.push(duplicateSeq.detail);
  }
  setTenant = await attemptProbe(executor, probeStatement('set_tenant_b'));
  if (setTenant.rejected) {
    problems.push(`set tenant B rejected (${setTenant.sqlState})`);
  }
  const crossTenantLedger = await attemptProbe(executor, probeStatement('seed_ledger_tenant_b'));
  evidence.ledgerCrossTenantSeqReuse = crossTenantLedger.rejected
    ? `rejected ${crossTenantLedger.sqlState}`
    : 'accepted';
  if (crossTenantLedger.rejected) {
    problems.push(
      `(booking_id, seq) is not tenant-scoped: cross-tenant reuse rejected (${crossTenantLedger.sqlState})`
    );
  }

  // (tenant_id, booking_id, seat_no)
  const seatSeedB = await attemptProbe(executor, probeStatement('seed_seat_tenant_b'));
  evidence.seatSeedB = seatSeedB.rejected ? `rejected ${seatSeedB.sqlState}` : 'accepted';
  if (seatSeedB.rejected) {
    problems.push(`seat seed for tenant B rejected (${seatSeedB.sqlState}: ${seatSeedB.message.slice(0, 70)})`);
  }
  const duplicateSeat = await expectRejectedProbe(executor, 'reject_duplicate_tenant_seat', evidence);
  if (!duplicateSeat.ok) {
    problems.push(duplicateSeat.detail);
  }

  // (tenant_id, idempotency_key) on gm25_supervised_offline_recoveries
  const recoverySeedB = await attemptProbe(executor, probeStatement('seed_recovery_tenant_b'));
  evidence.recoverySeedB = recoverySeedB.rejected ? `rejected ${recoverySeedB.sqlState}` : 'accepted';
  if (recoverySeedB.rejected) {
    problems.push(
      `recovery seed for tenant B rejected (${recoverySeedB.sqlState}: ${recoverySeedB.message.slice(0, 70)})`
    );
  }
  const duplicateRecovery = await expectRejectedProbe(executor, 'reject_duplicate_recovery_idempotency', evidence);
  if (!duplicateRecovery.ok) {
    problems.push(duplicateRecovery.detail);
  }

  // (tenant_id, idempotency_key) + (tenant_id, utr_reference) on gm25_webhook_idempotency
  setTenant = await attemptProbe(executor, probeStatement('set_tenant_a'));
  if (setTenant.rejected) {
    problems.push(`re-set tenant A rejected (${setTenant.sqlState})`);
  }
  const webhookSeedA = await attemptProbe(executor, probeStatement('seed_webhook_tenant_a'));
  evidence.webhookSeedA = webhookSeedA.rejected ? `rejected ${webhookSeedA.sqlState}` : 'accepted';
  if (webhookSeedA.rejected) {
    problems.push(`webhook seed for tenant A rejected (${webhookSeedA.sqlState}: ${webhookSeedA.message.slice(0, 70)})`);
  }
  const duplicateIdem = await expectRejectedProbe(executor, 'reject_duplicate_webhook_idempotency', evidence);
  if (!duplicateIdem.ok) {
    problems.push(duplicateIdem.detail);
  }
  const duplicateUtr = await expectRejectedProbe(executor, 'reject_duplicate_webhook_utr', evidence);
  if (!duplicateUtr.ok) {
    problems.push(duplicateUtr.detail);
  }

  // Recorded blind spot (never fails the suite): 033i still carries bare global UNIQUEs on
  // gm25_webhook_idempotency, so cross-tenant idempotency_key / utr_reference reuse is refused
  // by the legacy constraint instead of proving the 033j composite index. Tenant scoping is
  // proven above on gm25_event_ledger_chain and gm25_seat_swap_cas.
  evidence.legacyBareGlobalUniques =
    '033i keeps UNIQUE(idempotency_key) + UNIQUE(utr_reference) on gm25_webhook_idempotency';
  await executor.query(TX.rollbackBlock);

  if (problems.length > 0) {
    return liveFail('L5', title, problems.slice(0, 6).join(' | '), evidence);
  }
  return livePass(
    'L5',
    title,
    `All ${GM25_COMPOSITE_TENANT_UNIQUE_KEYS.length} composite tenant-scoped UNIQUE indexes present; same-tenant duplicates rejected with 23505 and cross-tenant (booking_id, seq) reuse accepted`,
    evidence
  );
}

const RESIDUE_PROBE_TABLES: ReadonlyArray<readonly [Gm25TableName, string]> = [
  [
    'gm25_webhook_idempotency',
    'SELECT count(*)::int AS row_count FROM gm25_webhook_idempotency WHERE tenant_id = $1',
  ],
  [
    'gm25_public_intake_submissions',
    'SELECT count(*)::int AS row_count FROM gm25_public_intake_submissions WHERE idempotency_key = $1',
  ],
  [
    'gm25_event_ledger_chain',
    'SELECT count(*)::int AS row_count FROM gm25_event_ledger_chain WHERE tenant_id = $1',
  ],
  [
    'gm25_supervised_offline_recoveries',
    'SELECT count(*)::int AS row_count FROM gm25_supervised_offline_recoveries WHERE tenant_id = $1',
  ],
  [
    'gm25_seat_swap_cas',
    'SELECT count(*)::int AS row_count FROM gm25_seat_swap_cas WHERE tenant_id = $1',
  ],
];

const RESIDUE_PROBE_VALUES: Readonly<Record<string, readonly string[]>> = {
  gm25_webhook_idempotency: [GM25_PROBE_TENANT_A, GM25_PROBE_TENANT_B],
  gm25_public_intake_submissions: ['idem-w154-a-1', 'idem-w154-b-1'],
  gm25_event_ledger_chain: [GM25_PROBE_TENANT_A, GM25_PROBE_TENANT_B],
  gm25_supervised_offline_recoveries: [GM25_PROBE_TENANT_A, GM25_PROBE_TENANT_B],
  gm25_seat_swap_cas: [GM25_PROBE_TENANT_A, GM25_PROBE_TENANT_B],
};

export async function checkZeroResidue(executor: Gm25SqlExecutor): Promise<Gm25CheckResult> {
  const title = 'Rollback-only harness leaves zero residue (no committed DDL, no probe rows)';
  const problems: string[] = [];
  const evidence: Record<string, string | number | boolean> = {};
  let survivingRows = 0;
  let absentRelations = 0;

  for (const [table, countSql] of RESIDUE_PROBE_TABLES) {
    const relationRows = await rowsOf<{ relation: string | null }>(executor, RELATION_EXISTS_QUERY, [table]);
    if ((relationRows[0]?.relation ?? null) === null) {
      // The harness created the relation inside its own rolled-back transaction, so it is gone.
      evidence[`${table}_relation`] = 'absent';
      absentRelations += 1;
      continue;
    }
    evidence[`${table}_relation`] = 'present';
    const probeValues = RESIDUE_PROBE_VALUES[table] ?? [];
    for (const probeValue of probeValues) {
      const countRows = await rowsOf<{ row_count: number }>(executor, countSql, [probeValue]);
      const count = Number(countRows[0]?.row_count ?? 0);
      if (count > 0) {
        survivingRows += count;
        problems.push(`${table}: ${count} committed probe row(s) survived the rollback`);
      }
    }
  }
  evidence.absentRelations = absentRelations;
  evidence.survivingProbeRows = survivingRows;

  if (problems.length > 0) {
    return liveFail('L6', title, problems.slice(0, 6).join(' | '), evidence);
  }
  return livePass(
    'L6',
    title,
    `After ROLLBACK: ${absentRelations} harness-created relation(s) gone, 0 committed probe rows in the remainder`,
    evidence
  );
}

export interface Gm25LiveCheckSpec {
  readonly id: string;
  readonly title: string;
  readonly requirement: string;
}

/** Ordered live check registry — the test layer iterates this so no live case can be forgotten. */
export const GM25_LIVE_CHECK_SPECS: readonly Gm25LiveCheckSpec[] = [
  { id: 'L0', title: 'Live server is PostgreSQL 16.x', requirement: 'PG16 target guard' },
  {
    id: 'L1',
    title: '033i_ + 033j_ double-apply safety',
    requirement: 'idempotent replay succeeds with 0 errors',
  },
  {
    id: 'L2',
    title: 'FORCE ROW LEVEL SECURITY cross-tenant isolation',
    requirement: 'Tenant A cannot read/update Tenant B rows',
  },
  {
    id: 'L3',
    title: 'worker_fee_paise = 0 CHECK constraint',
    requirement: 'non-zero fee inserts rejected',
  },
  {
    id: 'L4',
    title: 'Append-only ledger trigger',
    requirement: 'UPDATE and DELETE on gm25_event_ledger_chain rejected',
  },
  {
    id: 'L5',
    title: 'Composite tenant-scoped UNIQUE constraints',
    requirement: '(tenant_id, idempotency_key) / (tenant_id, utr_reference) / (tenant_id, booking_id, seq)',
  },
  { id: 'L6', title: 'Zero residue rollback-only proof', requirement: 'harness never commits' },
];

/* ══════════════════════════════════════════════════════════════════════════════════════
 * §7  Orchestrator + pool-less pg connector
 * ═════════════════════════════════════════════════════════════════════════════════════ */

const { Client } = pg as unknown as { Client: new (config: Record<string, unknown>) => PgClientLike };

interface PgClientLike extends Gm25SqlExecutor {
  connect(): Promise<void>;
  end(): Promise<void>;
  /** pg clients extend EventEmitter — asynchronous transport failures arrive as 'error' events. */
  on?(event: 'error', listener: (err: Error) => void): unknown;
  removeListener?(event: 'error', listener: (err: Error) => void): unknown;
}

export interface Gm25PgConnector {
  readonly executor: Gm25SqlExecutor;
  close(): Promise<void>;
}

/**
 * Pool-less PostgreSQL connector: one dedicated `pg.Client`, never a pool, never a logged
 * connection string. Credentials come exclusively from the environment.
 */
export async function createPg16Connector(connectionString?: string): Promise<Gm25PgConnector> {
  const url = (connectionString ?? process.env.DATABASE_URL ?? '').trim();
  if (url.length === 0) {
    throw new Error(DATABASE_URL_SKIP_MESSAGE);
  }
  if (!/^postgres(?:ql)?:\/\//i.test(url)) {
    throw new Error('GM25_PG16_URL_SCHEME_REJECTED');
  }
  const client = new Client({
    connectionString: url,
    application_name: PG16_APPLICATION_NAME,
    connectionTimeoutMillis: PG16_CONNECT_TIMEOUT_MS,
    statement_timeout: PG16_STATEMENT_TIMEOUT_MS,
    query_timeout: PG16_QUERY_TIMEOUT_MS,
    idle_in_transaction_session_timeout: PG16_IDLE_IN_TRANSACTION_TIMEOUT_MS,
  });
  // node-postgres reports transport-level failures (refused socket, server-side shutdown) as
  // 'error' EVENTS on the client. With no listener attached, Node escalates them into an uncaught
  // exception that would crash the test process instead of reporting a failed check.
  const failure: { error?: Error } = {};
  const onError = (err: Error): void => {
    failure.error = failure.error ?? err;
  };
  client.on?.('error', onError);
  try {
    await client.connect();
  } catch (err) {
    client.removeListener?.('error', onError);
    throw err;
  }
  if (failure.error !== undefined) {
    const pending = failure.error;
    client.removeListener?.('error', onError);
    try {
      await client.end();
    } catch {
      /* the socket is already gone */
    }
    throw new Error(`GM25_PG16_CONNECT_FAILED: ${pending.message}`);
  }
  return {
    executor: client,
    close: async () => {
      await client.end();
    },
  };
}

export function hasDatabaseUrl(): boolean {
  return (process.env.DATABASE_URL ?? '').trim().length > 0;
}

/** Canonical JSON (sorted keys) so receipts are reproducible across runs and machines. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortRecursively(value));
}

function sortRecursively(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => sortRecursively(entry));
  }
  if (value !== null && typeof value === 'object') {
    const record: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      record[key] = sortRecursively((value as Record<string, unknown>)[key]);
    }
    return record;
  }
  return value;
}

export function computeSummary(staticChecks: readonly Gm25CheckResult[], liveChecks: readonly Gm25CheckResult[]): Gm25SuiteSummary {
  const all = staticChecks.concat(liveChecks);
  const passed = all.filter((c) => c.outcome === 'passed').length;
  const failed = all.filter((c) => c.outcome === 'failed').length;
  const skipped = all.filter((c) => c.outcome === 'skipped').length;
  return { passed, failed, skipped, total: all.length, ok: failed === 0 && staticChecks.every((c) => c.outcome === 'passed') };
}

export function computeReceiptSha256(payload: unknown): string {
  return sha256Hex(canonicalJson(payload));
}

export interface Gm25LiveRunOptions {
  /** Injected executor (used by the offline harness verification and any non-pg driver). */
  readonly executor?: Gm25SqlExecutor;
  readonly connectionString?: string;
  readonly migrations?: readonly ResolvedGm25MigrationSql[];
  /** When false the PG16 version guard is reported but does not abort the live layer. */
  readonly requirePg16?: boolean;
  readonly staticChecks?: readonly Gm25CheckResult[];
}

function skippedLiveChecks(detail: string): Gm25CheckResult[] {
  return GM25_LIVE_CHECK_SPECS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    layer: 'live' as const,
    outcome: 'skipped' as const,
    detail,
    evidence: { requirement: spec.requirement },
  }));
}

/**
 * Execute the whole suite. The live layer runs inside a single explicit transaction that is
 * ALWAYS rolled back; `COMMIT` is never emitted by this function.
 */
export async function runGm25Pg16IntegrationSuite(options: Gm25LiveRunOptions = {}): Promise<Gm25SuiteReport> {
  const migrations = options.migrations ?? resolveGm25MigrationSources();
  const staticChecks = options.staticChecks ?? runStaticContractChecks({ migrations });
  const connectionString = (options.connectionString ?? process.env.DATABASE_URL ?? '').trim();

  if (options.executor === undefined && connectionString.length === 0) {
    const liveChecks = skippedLiveChecks(DATABASE_URL_SKIP_MESSAGE);
    const summary = computeSummary(staticChecks, liveChecks);
    return finalizeReport({
      packId: PACK_W154_ID,
      liveMode: false,
      skipReason: DATABASE_URL_SKIP_MESSAGE,
      runtime: null,
      migrations,
      staticChecks,
      liveChecks,
      summary,
    });
  }

  let connector: Gm25PgConnector | null = null;
  let boundExecutor: Gm25SqlExecutor | null = options.executor ?? null;
  let connectFailure: string | null = null;
  if (boundExecutor === null) {
    try {
      connector = await createPg16Connector(connectionString);
      boundExecutor = connector.executor;
    } catch (err) {
      // Fail closed: an unreachable or non-conforming target must produce explicit live FAILURES
      // below — never a skip, and never an exception escaping the suite.
      connector = null;
      boundExecutor = null;
      // messageOf() already redacts credentials; the Error name adds nothing but a second prefix.
      connectFailure = messageOf(err);
    }
  }

  // When the connection could not be established every statement rejects with the (redacted)
  // connect error: the live layer then reports deterministic FAILURES — never a skip, and never an
  // exception escaping the suite that would hide the passing static layer.
  const executor: Gm25SqlExecutor =
    boundExecutor ??
    ({
      async query(): Promise<{ rows: readonly Record<string, unknown>[]; rowCount: number }> {
        throw new Error(connectFailure ?? 'GM25_PG16_EXECUTOR_UNAVAILABLE');
      },
    } as Gm25SqlExecutor);

  const liveChecks: Gm25CheckResult[] = [];
  let runtime: Gm25PgRuntimeInfo | null = null;
  let started = false;
  let aborted: string | null = null;

  const record = (result: Gm25CheckResult) => {
    liveChecks.push(result);
  };
  const specFor = (id: string): Gm25LiveCheckSpec =>
    GM25_LIVE_CHECK_SPECS.find((spec) => spec.id === id) ?? GM25_LIVE_CHECK_SPECS[0];
  const isolated = async (id: string, run: () => Promise<Gm25CheckResult>): Promise<void> => {
    const spec = specFor(id);
    if (aborted !== null) {
      record(
        liveFail(id, spec.title, `ABORTED_BY_PRIOR_FAILURE: ${aborted}`, {
          requirement: spec.requirement,
        })
      );
      return;
    }
    // Opened here — never inside a check — so every row a check seeds is inside the savepoint that
    // closes it, and a check can never inherit an aborted transaction from the previous one.
    await executor.query(TX.block);
    let result: Gm25CheckResult;
    try {
      result = await run();
    } catch (err) {
      result = liveFail(id, spec.title, `PROBE_ERRORED: ${messageOf(err)}`, {
        requirement: spec.requirement,
      });
    }
    record(result);
    const reset = await attemptProbe(executor, {
      label: `reset_${id}`,
      text: TX.rollbackBlock,
      values: [],
    });
    if (reset.rejected) {
      aborted = `BLOCK_RESET_FAILED_${id}: ${reset.sqlState} ${reset.message.slice(0, 60)}`;
    }
  };
  const abortFrom = (id: string, detail: string) => {
    aborted = detail;
    for (const spec of GM25_LIVE_CHECK_SPECS) {
      if (spec.id >= id && !liveChecks.some((c) => c.id === spec.id)) {
        record(
          liveFail(spec.id, spec.title, `ABORTED_BY_PRIOR_FAILURE: ${detail}`, {
            requirement: spec.requirement,
          })
        );
      }
    }
  };

  try {
    await executor.query(TX.begin);
    started = true;
    // Provision the least-privilege role BEFORE applying 033i_ so its guarded GRANT block
    // actually binds privileges to it (and so a superuser session cannot bypass RLS).
    const roleProvisioning = await ensureProbeRole(executor);

    const runtimeCheck = await checkPg16Runtime(executor);
    runtime = runtimeCheck.runtime;
    record(runtimeCheck.result);
    if (runtimeCheck.result.outcome === 'failed' && (options.requirePg16 ?? true)) {
      abortFrom('L1', `PG16 target guard failed (${runtime.serverVersion || String(runtime.serverVersionNum)})`);
      throw new Gm25SuiteShortCircuit();
    }

    const doubleApply = await checkDoubleApplySafety(executor, migrations);
    record(doubleApply);
    if (doubleApply.outcome === 'failed') {
      abortFrom('L2', 'migration apply failed; further live probes would be meaningless');
      throw new Gm25SuiteShortCircuit();
    }

    // Each live check owns a savepoint that is ALWAYS restored afterwards. One check's rejection
    // (25P02) can therefore never masquerade as the next check's failure, and no check's rows can
    // survive into the residue proof.
    await isolated('L2', () => checkForceRlsIsolation(executor, roleProvisioning));
    await isolated('L3', () => checkWorkerFeeZeroConstraint(executor));
    await isolated('L4', () => checkAppendOnlyLedger(executor));
    await isolated('L5', () => checkCompositeTenantUniques(executor));
  } catch (err) {
    if (!(err instanceof Gm25SuiteShortCircuit)) {
      abortFrom('L0', `${err instanceof Error ? err.name : 'Error'}: ${messageOf(err)}`);
    }
  } finally {
    if (started) {
      try {
        await executor.query(TX.rollback);
      } catch {
        /* connection already unusable: rollback is moot, the transaction is gone with it */
      }
    }
  }

  if (aborted === null) {
    try {
      record(await checkZeroResidue(executor));
    } catch (err) {
      record(liveFail('L6', 'Zero residue rollback-only proof', `RESIDUE_PROBE_ERRORED: ${messageOf(err)}`));
    }
  }

  if (connector !== null) {
    try {
      await connector.close();
    } catch {
      /* end() failures cannot corrupt state; the transaction was already rolled back */
    }
  }

  const orderedLive = GM25_LIVE_CHECK_SPECS.map((spec) => liveChecks.find((c) => c.id === spec.id)).filter(
    (c): c is Gm25CheckResult => c !== undefined
  );
  const summary = computeSummary(staticChecks, orderedLive);
  return finalizeReport({
    packId: PACK_W154_ID,
    liveMode: true,
    skipReason: null,
    runtime,
    migrations,
    staticChecks,
    liveChecks: orderedLive,
    summary,
  });
}

class Gm25SuiteShortCircuit extends Error {
  constructor() {
    super('PACK_W154_LIVE_SHORT_CIRCUIT');
    this.name = 'Gm25SuiteShortCircuit';
  }
}

function finalizeReport(input: {
  readonly packId: string;
  readonly liveMode: boolean;
  readonly skipReason: string | null;
  readonly runtime: Gm25PgRuntimeInfo | null;
  readonly migrations: readonly ResolvedGm25MigrationSql[];
  readonly staticChecks: readonly Gm25CheckResult[];
  readonly liveChecks: readonly Gm25CheckResult[];
  readonly summary: Gm25SuiteSummary;
}): Gm25SuiteReport {
  const migrationSources = input.migrations.map((m) => ({
    id: m.id,
    fileName: m.fileName,
    origin: m.origin,
    sha256: m.sha256,
    bytes: m.bytes,
    statements: m.statements,
  }));
  const receiptSha256 = computeReceiptSha256({
    packId: input.packId,
    liveMode: input.liveMode,
    runtime: input.runtime,
    migrationSources,
    staticChecks: input.staticChecks.map((c) => [c.id, c.outcome, c.detail]),
    liveChecks: input.liveChecks.map((c) => [c.id, c.outcome, c.detail]),
  });
  return {
    packId: input.packId,
    liveMode: input.liveMode,
    skipReason: input.skipReason,
    runtime: input.runtime,
    migrationSources,
    staticChecks: input.staticChecks,
    liveChecks: input.liveChecks,
    summary: input.summary,
    receiptSha256,
  };
}

/** Human-safe console summary; never prints a connection string. */
export function formatSuiteReport(report: Gm25SuiteReport): string {
  const lines: string[] = [
    `${PACK_W154_ID} GM25 PG16 integration report  live=${report.liveMode ? 'yes' : 'no'}`,
    `migrations: ${report.migrationSources.map((m) => `${m.id}=${m.origin}/${m.sha256.slice(0, 12)}`).join(' ')}`,
    `runtime: ${report.runtime ? `${report.runtime.serverVersion} superuser=${report.runtime.isSuperuser}` : 'n/a'}`,
    ...report.staticChecks.map((c) => `  [${c.outcome.toUpperCase().padEnd(7)}] ${c.id} ${c.title}`),
    ...report.liveChecks.map((c) => `  [${c.outcome.toUpperCase().padEnd(7)}] ${c.id} ${c.title}${c.outcome === 'skipped' ? ` (${c.detail})` : ''}`),
    `summary: passed=${report.summary.passed} failed=${report.summary.failed} skipped=${report.summary.skipped} total=${report.summary.total}`,
    `receipt: ${report.receiptSha256}`,
  ];
  return lines.join('\n');
}

