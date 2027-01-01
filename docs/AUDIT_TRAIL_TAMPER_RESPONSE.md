# AtithiOps V4 — Audit Trail Tamper Response & Forensic Runbook

Offline forensic integrity verification procedure and incident response protocol for exported `audit_events` logs (`server/v4AuditTrailIntegrityChecker.ts`).

---

## 1. Forensic Verification Procedure

1. Export the immutable tenant `audit_events` segment + genesis anchor hash from read-only PostgreSQL 16 replica or archived WORM object storage (`s3://` / `gs://`).
2. Run `verifyAuditTrailIntegrity(records, { genesisAnchorHash, expectedStartSeq, clockSkewToleranceMs })`:
   - Recomputes every entry's SHA-256 digest (`prevHash|seq|eventId|tenantId|occurredAtIso|actorId|actorRole|action|canonicalPayload`).
   - Enforces contiguous monotonic `seq`, unique `eventId`, monotonic UTC timestamps, strict 4-role actors (`ADMIN|BUYER|AGENCY|WORKER` only — flags `SYSTEM`/`OPERATOR`), and unbroken `prevHash` links.
3. Persist the deterministic `reportDigestSha256` alongside the incident ticket without exposing raw tenant PII.

---

## 2. Anomaly Severity & Escalation Matrix

| Integrity Status / Code | Severity | Immediate Containment Action |
|---|---|---|
| `TAMPERED` (`HASH_MISMATCH`, `CHAIN_BREAK`, `DUPLICATE_EVENT_ID`, `FORBIDDEN_ACTOR_ROLE`, `TIMESTAMP_REGRESSION`) | **`P0` Page (< 5 min)** | Activate `MAINTENANCE_MODE=true` or global feature kill-switch; revoke DB admin & service credentials (`v4KeyRingManager`); snapshot WAL + PG16 logs read-only for forensic chain-of-custody; notify Security Lead & DPO |
| `GAP_DETECTED` (`SEQUENCE_GAP` only) | **`P1` High (< 15 min)** | Halt automated partition drops (`v4PgRetentionArchivalGuard`); verify PG16 replication lag, export cursor bounds, and WORM hourly checkpoints |
| `INTACT` (`checkedCount >= 0`) | Normal | Archive forensic receipt (`reportDigestSha256`, `headHash`) |

---

## 3. External WORM Anchor Backup Gates

- Hourly `headHash` checkpoints MUST be signed and replicated to an **immutable WORM anchor store** (S3 Object Lock Compliance Mode / Cloud Storage Bucket Lock with separate KMS permissions from application DB owners) so database compromises cannot rewrite historical genesis anchors.
- Live external WORM bucket provisioning and DPO forensic chain-of-custody sign-off remain external operational pre-launch gates.
