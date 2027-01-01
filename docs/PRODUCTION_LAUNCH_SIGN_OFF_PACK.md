# AtithiOps V4 — Production Launch Go / No-Go Sign-Off Pack

Strict fail-closed release governance for Pan-India hospitality staffing (`ADMIN`, `BUYER`, `AGENCY`, `WORKER` roles only). Any `false`, `unknown`, or `unverified` gate results in an automatic **`NO_GO`** certification from `server/v4LaunchGateEvaluator.ts`.

---

## 1. Verified Technical Gates (Repo-Local / Automated)

These gates are verifiable directly from repository artifacts and CI runners once triggered:

| Gate Key | Required Passing Condition | Category | Verification Source |
| :--- | :--- | :--- | :--- |
| `remoteCi3of3Green` | `true` (`verify`, `postgres16`, `e2e` 3/3 green) | `TECHNICAL` | GitHub Actions remote workflow run on release commit |
| `pg16LiveGreen` | `true` (42 app + 12 owner PG16 suites green) | `TECHNICAL` | Live PostgreSQL 16 integration suite |
| `prodP0Count` | `0` | `TECHNICAL` | Static + dynamic security & functional triage |
| `prodP1Count` | `0` | `TECHNICAL` | Security & contract audit report |
| `openApiFindingsCount` | `0` | `TECHNICAL` | OpenAPI 3.1 schema vs handler parity check |
| `wcagViolationsCount` | `0` | `TECHNICAL` | WCAG 2.1 AA static/DOM accessibility audit |
| `protectedBlobsIntact` | `true` | `TECHNICAL` | Immutable audit/WORM blob integrity check |
| `rlsEvidenceAttested` | `true` | `TECHNICAL` | `FORCE ROW LEVEL SECURITY` cross-tenant isolation proof |
| `pilotDrRestoreVerified` | `true` | `TECHNICAL` | Pilot PG16 backup/restore drill (`RPO <= 15m`, `RTO <= 60m`) |

---

## 2. Unprovisioned External, Legal & Native-Locale Gates (Require Real-World Sign-Off)

Code-only tests **cannot** certify these gates. They MUST remain `false` or `'unverified'` until real-world artifacts are filed:

| Gate Key | Required Passing Condition | Category | Required Sign-Off Evidence |
| :--- | :--- | :--- | :--- |
| `externalVendorsProvisioned` | `true` | `EXTERNAL_VENDOR` | Live KYC/PAN/Aadhaar eSign, GSTIN/IRP e-Invoice, Banking/UTR payout rail, and DLT SMS templates provisioned & tested in staging/prod |
| `legalDpdpSignedOff` | `true` | `LEGAL_COMPLIANCE` | Signed DPDP Act 2023 privacy notice, DSAR retention/purge schedule, EPFO/ESIC/CLRA & §194C/GST counsel review |
| `nativeLocale5of5SignedOff` | `true` | `LEGAL_COMPLIANCE` | Native human linguistic QA sign-off across all 5 supported Indian locales (`en-IN`, `hi-IN`, `ta-IN`, `te-IN`, `kn-IN` / regional set) |

---

## 3. Dual-Control Release Governance (`ADMIN` Only)

1. **Allowed Roles**: Only `ADMIN`, `BUYER`, `AGENCY`, and `WORKER` exist in AtithiOps V4.
2. **Release Maker**: Submits the release evaluation candidate (`makerId`, `makerRole`).
3. **Two Distinct `ADMIN` Checkers**:
   - Minimum `2` approvals with `role === 'ADMIN'`.
   - Strict separation of duties: `checker.actorId !== makerId`.
   - No duplicate checker approvals.
   - Fresh MFA step-up grant (`mfaGrantId` present, `mfaStepUpAtUtc` <= `15 minutes` before `approvedAtUtc` and `evaluatedAtUtc`).
4. **Tamper-Evident Receipt**: `evaluateProductionLaunchGate()` emits a deterministic `certificateSha256` over the canonical gate states, decision (`GO` | `NO_GO`), categorized blockers, and masked approver summaries. Verify receipts with `verifyLaunchGateCertificate()`.
