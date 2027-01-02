# CSV Import, Live Muster, Standby Callout & Shift-Close Edge-Case Matrix

> **IMPORTANT BRANCH CAVEAT:** You inspect **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices` (`1f3e5a9`)**. Every file path, symbol name, SQL constraint, error code, and `file:line` citation below was verified directly against `origin/main` (`5e29188`). Zero paths or symbols were extrapolated from other branches.

---

## Executive Summary of Real Behavior & Gaps Observed on `origin/main` (`5e29188`)

1. **Bulk CSV Roster Import splits cleanly into two paths (and carries 3 notable edge nuances):**
   - **Client WhatsApp/Excel Onboarding Parser** (`src/domain/agencyCsvImport.ts:1-392`, `src/components/AgencyCsvImportPanel.tsx:44-210`): Local-only previewer using `Papa.parse` (`MAX_CSV_BYTES = 2 * 1024 * 1024` at `L51`, `MAX_CSV_ROWS = 2000` at `L52`). Strips UTF-8 BOM `\uFEFF` (`L115, 176`), handles CRLF/LF/CR (`L179-185`), converts Telugu (`U+0C66..U+0C6F`) and Devanagari (`U+0966..U+096F`) digits (`L121-135`), preserves Telugu/Hindi/Tamil/Kannada Unicode names (`cleanText` at `L264-267`, min 2 chars at `L345`), flags intra-batch duplicate normalized E.164 phones (`DUPLICATE_PHONE`, `L355-366`), and neutralizes formulas (`=+-@\t\r`) on CSV export via `Papa.unparse(..., { escapeFormulae: true })` (`AgencyCsvImportPanel.tsx:146,168`) and `escapeCsvCell()` (`src/components/archetypes/DataTablePage.tsx:46-51`).
   - **Server Masked Roster Persistence** (`POST /api/v1/core-ops/roster-imports`, `server/wavePApi.ts:1259-1368`, UI `src/components/CoreOpsPanel.tsx:323-388`): Accepts **JSON** `{ rows: [{ alias, roleName, priorityRank }] }` (max `128 * 1024` bytes at `L41`, max `500` rows at `L42, 148`). Enforces strict masked alias regex `/^[A-Z]{2,4}-[0-9A-F]{4,6}$/` (`L46`), rejects PII/control chars in `roleName` (`containsWavePPii` at `L94-101, 1304`), and uses **staged partial acceptance** (`PARTIAL` status when `rejectedCount > 0`) for schema/alias failures while rolling back the entire `withTenantTx` transaction on PG errors (`L1324-1366`).
   - **Observed Real Gaps on `origin/main` (`5e29188`):**
     - `importAgencyRosterCsv()` (`src/domain/agencyCsvImport.ts:264-267, 373-380`) strips ASCII control chars (`\t`, `\r`) via `cleanText()` but leaves leading `=`, `+`, `-`, `@` in `validRows[].name/role/city`; safety depends on export escaping (`escapeFormulae: true` / `escapeCsvCell`). Similarly, `wavePApi.ts:1302-1304` does not block leading `=`, `+`, `-`, `@` in `roleName`.
     - `POST /api/v1/core-ops/roster-imports` has no raw phone column and therefore performs **zero DB-wide phone duplicate check** (`db/migrations/029_v4_08e_hardening.sql:3-6, 23-24` intentionally makes `workers (tenant_id, phone_hash)` non-unique across agencies), only deduplicating intra-batch masked `alias` (`seenAliases`, `wavePApi.ts:1286, 1301`).
     - If all submitted rows fail alias/row validation (`accepted.length === 0`), `POST /core-ops/roster-imports` still inserts a `PARTIAL` row into `roster_import_batches` with `accepted_rows = 0` (`wavePApi.ts:1318, 1343-1358`).

2. **Live Muster Sheet & Shortfall Reconciliation (`server/attendanceCoverageApi.ts`, `server/waveSApi.ts`):**
   - **Unmapped Zone vs `0`:** `deriveVenueCoverageBand()` (`server/attendanceCoverageApi.ts:271-289`) evaluates unmapped/missing zone/cancelled/zero-committed **before** coverage bands, returning `{ coverageBand: 'UNKNOWN', suppressed: false }` (never `'LOW'` or `0%`).
   - **M3 `k >= 5` Suppression Nuance:** `applyKAnonymityBucket(rawCount, 5)` (`server/waveSApi.ts:90-106`) masks every cohort `< 5` as `'<5'` (`suppressed: true`), and `GET /api/v1/venues/coverage` blanks `committedHeadcount: null` (`server/attendanceCoverageApi.ts:988`) when `suppressed === true`. Notably, when `venueMapped: true` and `arrivedCount < 5` (including `0`), `deriveVenueCoverageBand()` returns `{ coverageBand: 'SUPPRESSED', suppressed: true }` (`L290-293`), so `'LOW'` is only reachable when `arrivedCount >= 5` and `arrivedCount / committedHeadcount < 0.50` (e.g., `arrived = 5`, `committed = 11`).
   - **Conservation Invariant:** `computeRoleAggregateCounts()` (`server/attendanceCoverageApi.ts:306-361`) enforces exact partition `present + completed === arrived` (`L340-347`) and `arrived + shortfall === committed` whenever `0 <= arrived <= committed` and `bookingStatus !== 'CANCELLED'` (`L349-350`). Because `standbyReplacementApi.ts:1981` blocks swaps once attendance is recorded (`ATTENDANCE_RECORDED_LOCKED`), cleanly replaced seats carry 0 `CHECK_IN` events on the `'REPLACED'` assignment row, preserving `worked (arrived) + no_show (Math.max(0, activeAssigned - arrived)) + swapped === activeAssigned + replaced`.

3. **Standby Callout Capacity & Concurrency Locks (`server/standbyReplacementApi.ts`, `server/waveCApi.ts`):**
   - **Standby Claims Gap on `waveCApi.ts`:** `POST /api/v1/marketplace/standby-claims` (`server/waveCApi.ts:1547-1610`) relies on partial unique index `uq_standby_claims_active` (`db/migrations/007_v14_53_wave_c.sql:120-122`) returning PG `23505 -> 409 STANDBY_ALREADY_CLAIMED` (`waveCApi.ts:330-335`) for simultaneous claim races, **but does NOT lock `agency_standby_pool` (`FOR UPDATE`), does NOT check `availability_status === 'READY'`, does NOT verify booking headcount capacity, and does NOT call `hasValidIstComplianceDoc()`** (compliance expiry `409 COMPLIANCE_EXPIRED` is enforced on `POST /quotes/:id/accept` at `L824-832`, `POST /assignments` at `L1301-1309`, and `SHIFT_QUOTE` `APPROVE` at `unifiedApprovalsApi.ts:1755-1763`).
   - **Hardened Swap & Quote Paths:** `standbyReplacementApi.ts:59-69` enforces monotonic 9-step `SWAP_LOCK_ORDER`, optimistic CAS `row_version` (`409 STALE_VERSION`), two-party consent (`status = 'CONSENTED'` + non-null `consented_at` matching `chk_worker_swap_requests_consent_ts`, returning `409 WORKER_CONSENT_REQUIRED` instead of a boolean `workerConsentRecorded` field), GiST overlap exclusion (`23P01 -> 409 SCHEDULE_OVERLAP`), and `POST /quotes` booking capacity (`409 BOOKING_OVERSUBSCRIBED`) + duplicate active quote (`409 DUPLICATE_ACTIVE_QUOTE`).

4. **Shift-Close Immutability & Approval Chain (`server/waveBApi.ts`, `server/unifiedApprovalsApi.ts`, `server/adminMfa.ts`):**
   - `finance_shift_closes` is strictly immutable in PG16 (`trg_finance_shift_closes_immutable`, `trg_finance_shift_closes_no_truncate`, `REVOKE UPDATE, DELETE, TRUNCATE FROM app_runtime` in `db/migrations/006_v14_52_wave_b.sql:38-64` and `027_v4_08e2_attendance_coverage.sql:197-200`).
   - **Observed Nuance on Re-Close:** `POST /api/v1/pilot-ops/shift-closes` (`server/waveBApi.ts:676-1018`) is an **append-only audit log**, not single-row-per-booking: it enforces `403 FORBIDDEN_STATUS_FOR_ROLE` for non-`ADMIN` `FINANCE_APPROVED` (`L690-698`) and caps cumulative payout trackers via booking advisory lock + `ON CONFLICT DO NOTHING` (`L815-827, 963`), **but does not reject a second `POST` after an earlier `FINANCE_APPROVED` row, does not require MFA step-up, and does not check `Maker != Checker` against an earlier `SUBMITTED` row**. By contrast, `POST /api/v1/approvals/:kind/:id/decide` (`server/unifiedApprovalsApi.ts:1273-1317`, `L2367-2373`) strictly enforces both `Maker != Checker` (`403 SELF_APPROVAL_FORBIDDEN` + DB `chk_unified_approval_decisions_maker_checker`) and action-bound single-use MFA step-up grants with `STEP_UP_TTL_SEC = 300` (`server/adminMfa.ts:21, 628-631` -> `403 STEP_UP_EXPIRED` when `nowMs >= expiresMs`).

---

## Section 1: Bulk CSV Roster Import

| Case ID | File:Line | Input | Expected Status | Error Code | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CSV-01` | `src/domain/agencyCsvImport.ts:264-267,373-380`; `src/components/AgencyCsvImportPanel.tsx:166-169`; `src/components/archetypes/DataTablePage.tsx:46-51` | CSV row with formula payloads in cells: `name: "=CMD\|' /C calc'!A0"`, `role: "+SUM(1,2)"`, `city: "@A1"`, `phone: "9876543210"` and `-1+1` in export cell | Parse returns `validRows.length === 1` (`role`/`name` **not** rejected at ingestion — documented gap); Export yields `'=CMD...`, `'+SUM...`, `'-1+1`, `'@A1` | `none` on parse (neutralized at export) | Assert `escapeCsvCell('=CMD') === "\"'=CMD\""`, `escapeCsvCell('+1') === "\"'+1\""`, `escapeCsvCell('-1') === "\"'-1\""`, `escapeCsvCell('@A1') === "\"'@A1\""`; `Papa.unparse([{name:'=1+1',phone:'+919876543210',role:'@SUM',city:'-foo'}], { escapeFormulae: true })` prefixes leading `=`, `+`, `-`, `@` with `'` |
| `CSV-02` | `src/domain/agencyCsvImport.ts:264-267`; `server/wavePApi.ts:43,94-101,1299-1311`; `src/components/archetypes/DataTablePage.tsx:46-51` | Leading/embedded `\t` (`\u0009`) and `\r` (`\u000D`) formula prefixes: `\t=cmd`, `\r+1+1` in client CSV vs in `POST /api/v1/core-ops/roster-imports` `roleName` | Client `cleanText` replaces `[\u0000-\u001F\u007F]` -> space, exposing `=cmd`; `DataTablePage` escapes `^\t`/`^\r`; `wavePApi` rejects `roleName` row | Client: `validRows[0].name === '=cmd'` (gap if unescaped downstream); API: HTTP `201` batch `'PARTIAL'`, `rejectedRows === 1` | Client: `expect(clean('\t=cmd')).toBe('=cmd')` and `escapeCsvCell('\t=cmd') === "\"'\t=cmd\""` and `escapeCsvCell('\r+1') === "\"'\r+1\""`. API: `POST /api/v1/core-ops/roster-imports` with `roleName: "\tSteward"` returns `201` with `batch.acceptedRows === 0`, `batch.rejectedRows === 1`, `batch.status === 'PARTIAL'` (`containsWavePPii` matches `CONTROL_CHARS_REGEX`) |
| `CSV-03` | `server/wavePApi.ts:46,1299-1311` | Formula payload inside `POST /api/v1/core-ops/roster-imports` `alias: "=WKR-A101"` vs `roleName: "=HYPERLINK(\"http://evil\",\"click\")"` | HTTP `201` with alias row rejected (`rejectedRows: 1`), **but `roleName: "=HYPERLINK(...)"` accepted** (documented gap on `wavePApi.ts:1302-1304`) | `none` (batch `'PARTIAL'` for bad alias; `'COMPLETED'` for `roleName` formula) | Assert `isValidMaskedAlias('=WKR-A101') === false`; verify `roleName: "=HYPERLINK(...)"` passes `containsWavePPii()` unless formula-prefix check is added on `roleName` |
| `CSV-04` | `src/domain/agencyCsvImport.ts:179-219` | Mixed line endings (`\r\n` + `\n` + `\r`) and quoted multiline address/role: `"name,phone,role\r\nRavi Kumar,9876543210,\"Banquet\nCaptain\"\rSuresh Reddy,+91-9123456789,Steward\n"` | `error === undefined`, `totalDataRows === 2`, `validRows.length === 2` | `none` | Assert `res.validRows[0].role === 'BANQUET_CAPTAIN'` (`cleanText` collapses `\n` -> `' '` before `.toUpperCase().replace(/\s+/g,'_')`) and `res.validRows[1].phone === '+919123456789'` |
| `CSV-05` | `src/domain/agencyCsvImport.ts:113-119,176,311-328` | UTF-8 BOM `\uFEFF` prepended before header (`"\uFEFFWorker Full Name,WhatsApp Mobile\r\nRavi Kumar,9876543210"`) and BOM-only whitespace (`"\uFEFF   \r\n"`) | Valid CSV -> `validRows.length === 1`, `headerMap.name === 'Worker Full Name'`; BOM-only -> error | `none` vs `'CSV input is empty.'` | Assert `headerMap.name === 'Worker Full Name'` (`normalizeHeaderToken` strips `^\uFEFF` on `L115`, `parseCsvWithGuards` strips `^\uFEFF` on `L176`); BOM-only returns `res.error === 'CSV input is empty.'` |
| `CSV-06` | `src/domain/agencyCsvImport.ts:122-162,264-267,345-380` | Indic worker names & native digits across 4 locales: Telugu (`"రవి కుమార్,౯౮౭౬౫౪౩౨౧౦,బ్యాంక్వెట్"`), Hindi (`"सुनीता देवी,९१२३४५६७८९,स्टीवर्ड"`), Tamil (`"கார்த்திக் ராஜா,+91 98400 11223,சமையலர்"`), Kannada (`"ಮಹೇಶ್ ಗೌಡ,09845011223,ಸೇವಕ"`), plus 1-char Tamil glyph `"அ"` | First 4 rows -> `validRows.length === 4`, E.164 `+91...` preserved; 1-char `"அ"` -> `invalidRows` | `none` on 4 Indic rows; `'MISSING_NAME'` on `"அ"` | Assert Telugu digits `౯౮౭౬౫౪౩౨౧౦` -> `'+919876543210'`, Devanagari digits `९१२३४५६७८९` -> `'+919123456789'`, Indic Unicode `name` strings preserved verbatim; `"அ"` fails `rawName.length < 2` (`L345`) with `reasonCodes: ['MISSING_NAME']` |
| `CSV-07` | `server/wavePApi.ts:46,94-101,1299-1313` | `POST /api/v1/core-ops/roster-imports` with Indic `roleName`: `{ alias: "WKR-AA11", roleName: "బ్యాంక్వెట్ క్యాప్టెన్ / स्टीवर्ड / சமையலர் / ಸೇವಕ", priorityRank: 1 }` vs `{ alias: "రవి-AA11", roleName: "Steward", priorityRank: 1 }` | First succeeds (`201`, `'COMPLETED'`); Indic `alias` rejected (`201`, `'PARTIAL'`, `rejectedRows: 1`) | `none` (`batch.status === 'PARTIAL'` when alias fails regex) | Assert `containsWavePPii("బ్యాంక్వెట్...") === false` and `roleName.length <= 64`, inserting into `agency_standby_pool`; non-ASCII `alias` fails `MASKED_ALIAS_REGEX` (`L46`) |
| `CSV-08` | `src/domain/agencyCsvImport.ts:332,355-366` | Intra-batch duplicate phones formatted differently: Row 2 `"9876543210"`, Row 3 `"+91 98765-43210"`, Row 4 `"00919876543210"` | Row 2 in `validRows`; Rows 3 & 4 in `invalidRows`, `duplicateCount === 2` | `'DUPLICATE_PHONE'` | Assert `invalidRows[0].duplicateOfRow === 2`, `invalidRows[1].duplicateOfRow === 2`, `reasonCodes` includes `'DUPLICATE_PHONE'`, `seenPhones` size is `1` |
| `CSV-09` | `server/wavePApi.ts:1286-1314,1324-1361`; `db/migrations/029_v4_08e_hardening.sql:3-6,23-24`; `db/migrations/005_v14_51_pilot_ops.sql:117-157` | Duplicate handling in server import: (a) duplicate `alias: "WKR-A101"` twice in one `rows` array; (b) `"WKR-A101"` posted again in second `POST` batch; (c) same worker phone across two agencies in `workers` | (a) `201` `'PARTIAL'`, `acceptedRows: 1, rejectedRows: 1`; (b) `201` inserts duplicate `agency_standby_pool` row (documented gap: no unique index on `(tenant_id, owner_agency_id, worker_label_masked)`); (c) PG allows non-unique `(tenant_id, phone_hash)` | `none` (duplicate intra-batch alias silently skipped into `rejectedRows`) | Assert `seenAliases` filters intra-batch duplicate (`L1301`), `batch.acceptedAliases` has length `1`, `accepted_rows + rejected_rows === total_rows` (`chk_roster_import_row_sum` at `015:94-95`) |
| `CSV-10` | `src/domain/agencyCsvImport.ts:51-52,170-175,202-208`; `server/wavePApi.ts:41-42,148,1262-1271` | Row & byte caps: (a) Client CSV with `2000` rows vs `2001` rows vs `> 2 MB` string; (b) `POST /core-ops/roster-imports` with `500` rows vs `501` rows vs `> 128 KB` JSON body vs `rows: []` | (a) Client `2000` ok, `2001` -> error, `>2MB` -> error; (b) API `500` -> `201`, `501` -> `400`, `rows: []` -> `400`, `>128KB` -> `413` | API: `'VALIDATION_FAILED'` (`400`), `'PAYLOAD_TOO_LARGE'` (`413`) | Client: `res2001.error` includes `'2000'`, `res2MB.error` includes `'2 MB'`, `validRows.length === 0`. API: `501` rows and `[]` fail `rosterImportSchema` (`L148`) with `400 VALIDATION_FAILED`; `129 KB` triggers `PayloadTooLargeError` (`L1264`) -> `413 PAYLOAD_TOO_LARGE` |
| `CSV-11` | `src/domain/agencyCsvImport.ts:188-196`; `server/wavePApi.ts:1260-1270,1289-1366`; `db/migrations/015_v14_67_wave_p_core_loop.sql:83-101` | Partial invalid rows (staged vs atomic rollback): (a) Batch of 3 rows where 2 have valid alias and 1 has raw phone `"9876543210"` in `roleName`; (b) Batch where ALL 3 rows fail `alias`; (c) Batch of 2 valid rows where DB trigger/FK fails (e.g. non-existent `agencyUserId` via ADMIN `targetAgencyId`) | (a) `201` `'PARTIAL'`, `acceptedRows: 2, rejectedRows: 1` (staged partial accept); (b) `201` `'PARTIAL'`, `acceptedRows: 0, rejectedRows: 3`; (c) `400 FOREIGN_KEY_VIOLATION` / `withTenantTx` full rollback | DB error: `'FOREIGN_KEY_VIOLATION'` (`23503`) or `'CHECK_CONSTRAINT_FAILED'` (`23514`) | Assert in (a) DB contains 2 new `agency_standby_pool` rows + 1 `roster_import_batches` row (`PARTIAL`); in (c) `withTenantTx` aborts cleanly leaving `0` rows inserted in BOTH `agency_standby_pool` and `roster_import_batches` |

---

## Section 2: Live Muster Sheet & Shortfall Reconciliation

| Case ID | File:Line | Input | Expected Status | Error Code | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `MUSTER-01` | `server/attendanceCoverageApi.ts:271-289,961-970` | `deriveVenueCoverageBand({ venueMapped: false, zoneCode: null, bookingStatus: 'ALLOCATED', committedHeadcount: 10, arrivedCount: 0 })` and `{ venueMapped: true, zoneCode: '   ', ... }` | Returns `{ coverageBand: 'UNKNOWN', suppressed: false }` (NEVER `'LOW'` or `0%`) | `none` | Assert `coverageBand === 'UNKNOWN'`, `suppressed === false`; on `GET /api/v1/venues/coverage`, row has `venueMapped: false`, `zoneCode: null`, `coverageBand: 'UNKNOWN'` |
| `MUSTER-02` | `server/attendanceCoverageApi.ts:271-304`; `server/waveSApi.ts:90-106` | `deriveVenueCoverageBand({ venueMapped: true, zoneCode: 'HALL-A', bookingStatus: 'IN_PROGRESS', committedHeadcount: 10, arrivedCount: 0 })` vs `committedHeadcount: 12, arrivedCount: 5` vs `committedHeadcount: 10, arrivedCount: 5` | `arrived=0` -> `{ coverageBand: 'SUPPRESSED', suppressed: true }`; `arrived=5, committed=12` -> `{ coverageBand: 'LOW', suppressed: false }`; `arrived=5, committed=10` -> `{ coverageBand: 'PARTIAL', suppressed: false }` | `none` | Proves `0` arrived on mapped zone yields `'SUPPRESSED'` (under M3 `k>=5`), distinct from unmapped `'UNKNOWN'`, and `'LOW'` triggers strictly when `arrived >= 5` and `arrived * 100 < committed * 50` |
| `MUSTER-03` | `server/attendanceCoverageApi.ts:282-288,349-350,958-959` | Cancelled booking (`bookingStatus: 'CANCELLED'`, `committed: 8`, `arrived: 0`, `venueMapped: true, zoneCode: 'HALL-A'`) | `deriveVenueCoverageBand` -> `'UNKNOWN'` (`suppressed: false`); `shortfall === 0` | `none` | Assert `computeRoleAggregateCounts` sets `shortfall === 0` when `bookingStatus === 'CANCELLED'` even when `arrived < committed` |
| `MUSTER-04` | `server/waveSApi.ts:90-106`; `server/attendanceCoverageApi.ts:290-293,988-998` | `GET /api/v1/venues/coverage` for a booking with `committedHeadcount = 6`, `assigned = 4`, `arrived = 4`, `present = 3`, `completed = 1`, `shortfall = 2` | HTTP `200` with M3 cohort suppression applied across ALL 5 buckets | `none` | Assert `item.suppressed === true`, `item.coverageBand === 'SUPPRESSED'`, **`item.committedHeadcount === null`** (`L988`), and all 5 `workerCounts` (`assigned`, `arrived`, `present`, `completed`, `shortfall`) equal `{ band: '<5', suppressed: true }` (no exact `<5` integer leaked) |
| `MUSTER-05` | `server/waveSApi.ts:90-106`; `server/attendanceCoverageApi.ts:988-995` | `applyKAnonymityBucket` boundary sweep: `-3`, `NaN`, `0`, `4`, `5`, `9`, `10`, `14`, `15` | `< 5` -> `{ band: '<5', suppressed: true }`; `5..9` -> `'5-9'`; `10..14` -> `'10-14'`; `>=15` -> `'15+'` (`suppressed: false`) | `none` | Assert exact bucket boundary transitions at `4->5`, `9->10`, `14->15`, and negative/`NaN` clamped safely to `0 -> '<5', suppressed: true` |
| `MUSTER-06` | `server/attendanceCoverageApi.ts:306-361,580-605` | Conservation invariant check on `computeRoleAggregateCounts`: `committed: 10`, `assignments`: 5 `ACCEPTED`, 2 `OFFERED`, 2 `REPLACED`, 1 `CANCELLED`; `events`: 4 `CHECK_IN` (3 also have `CHECK_OUT`), plus 1 orphan `CHECK_IN` on `CANCELLED` assignment | `offered === 7`, `accepted === 5`, `arrived === 4`, `present === 1`, `completed === 3`, `shortfall === 6` | `none` | Assert `present + completed === arrived` (`1 + 3 === 4`), `arrived + shortfall === committed` (`4 + 6 === 10`), and event on `CANCELLED` assignment is excluded by `eligibleAttendanceSet` (`L323-327`) |
| `MUSTER-07` | `server/attendanceCoverageApi.ts:320-361,916-934`; `server/standbyReplacementApi.ts:1981-1983` | Conservation under replacement swap (`worked + no_show + swapped === scheduled`): Booking has `scheduled = 5` seats; Seat 1 (`a1`) swapped pre-check-in -> `a1.status = 'REPLACED'`, `a1_rep.status = 'ACCEPTED'`; Seat 2..5 stay `ACCEPTED`; Workers 1_rep, 2, 3 `CHECK_IN`; Workers 4, 5 `no_show` | `offered (active) === 5`, `arrived (worked) === 3`, `shortfall (no_show) === 2`, `swapped === 1` | `none` | Assert `worked + no_show === activeAssigned` (`3 + 2 === 5`), `worked + no_show + swapped === activeAssigned + replaced` (`3 + 2 + 1 === 6` total historical rows), and `present + completed === arrived` |
| `MUSTER-08` | `server/attendanceCoverageApi.ts:323-348,933`; `db/migrations/027_v4_08e2_attendance_coverage.sql:35-45` | Edge anomaly / cross-booking spoofing: (a) Worker records `CHECK_OUT` without prior `CHECK_IN`; (b) Historical `CHECK_IN` seeded via SQL on a `REPLACED` row when active `accepted = 5`; (c) Attempt inserting `attendance_events` referencing `assignment_id` from Booking B under `booking_id` of Booking A | (a) Unpaired `CHECK_OUT` ignored (`arrived === 0, completed === 0`); (b) `arrived` counts `REPLACED` row (`L325`); (c) PG rejects cross-booking insert (`23503`) | DB error `'FOREIGN_KEY_VIOLATION'` (`fk_attendance_assignment_booking`) | Assert `checkedIn` governs `present + completed` (`L343-347`), so unpaired `CHECK_OUT` never inflates `completed`; and composite FK `(tenant_id, booking_id, assignment_id)` blocks cross-booking attendance spoofing |
| `MUSTER-09` | `server/attendanceCoverageApi.ts:400-410,567-598,629-684,749-752` | RBAC & tenant isolation on muster endpoints: `WORKER` calls `GET /bookings/:id/attendance-summary?scope=all` vs `?scope=own`; `WORKER` calls `GET /venues/coverage`; `AGENCY` views summary where booking also has rival agency's workers | `?scope=all` -> `403`; `?scope=own` -> `200` with `financeClose: null` & `replacementEta: null`; `/venues/coverage` -> `403`; `AGENCY` sees ONLY own agency `scopedAssignments` (`L570-571`) | `'FORBIDDEN'` (`403`) | Assert `WORKER` never sees co-worker counts or `financeClose`; rival agency `NOT_FOUND` (`404` at `L498`) to prevent cross-agency existence leaks |

---

## Section 3: Standby Callout Capacity & Concurrency Locks

| Case ID | File:Line | Input | Expected Status | Error Code | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `STANDBY-01` | `server/waveCApi.ts:330-335,1547-1609`; `db/migrations/007_v14_53_wave_c.sql:120-122` | Simultaneous `Promise.all` race: Two concurrent `POST /api/v1/marketplace/standby-claims` calls by owning agency for identical `standbyPoolId` (same or different `bookingId`) | Exactly 1 returns `201` (`status: 'CLAIMED'`), loser returns `409` | `'STANDBY_ALREADY_CLAIMED'` | Assert `uq_standby_claims_active` (`WHERE status = 'CLAIMED'`) guarantees max 1 active claim per `(tenant_id, standby_pool_id)`; loser receives `409 STANDBY_ALREADY_CLAIMED` |
| `STANDBY-02` | `server/waveCApi.ts:1566-1602`; `db/migrations/005_v14_51_pilot_ops.sql:117-125` | **Documented Capacity/Readiness Gap on `waveCApi.ts`:** Owning agency calls `POST /standby-claims` for (a) pool member with `availability_status = 'UNAVAILABLE'`, (b) expired agency compliance doc, or (c) booking already at full headcount | Currently returns `201` unless downstream swap checks run (`standbyReplacementApi.ts:1331-1333` later blocks `'UNAVAILABLE'` with `409 STANDBY_NOT_READY`) | Gap on `POST /standby-claims`; `'STANDBY_NOT_READY'` (`409`) on `POST /swap-requests` | Verify test documents this gap on `POST /marketplace/standby-claims` (`L1569-1589` omits `availability_status = 'READY' FOR UPDATE` & `hasValidIstComplianceDoc`), whereas `POST /swap-requests` enforces `STANDBY_NOT_READY` at `L1331-1333` |
| `STANDBY-03` | `server/standbyReplacementApi.ts:59-69,117-131,700-910,1438-1464`; `db/migrations/028_v4_08e3_standby_replacements.sql:159-165` | Simultaneous `POST /api/v1/swap-requests` race targeting same `originalAssignmentId` with two distinct standby workers (or opposite booking/worker lock order AB-BA) | Lock order follows monotonic `SWAP_LOCK_ORDER`; 1st succeeds (`201`), 2nd fails (`409`) with zero PG deadlocks (`40P01`) | `'SWAP_ALREADY_IN_PROGRESS'` | Assert `buildSortedWorkerIdentityLockKeys` sorts `USER:`/`PHONE:` keys lexicographically (`L130`), zero `40P01` deadlocks under concurrent opposite-direction calls, and `uq_worker_swap_requests_active_original` backs `409 SWAP_ALREADY_IN_PROGRESS` |
| `STANDBY-04` | `server/standbyReplacementApi.ts:1292-1297,1778-1801,1962-1991,2038-2052,2108-2128` | CAS `row_version` conflicts across lifecycle: (a) `POST /swap-requests` with stale `expectedBookingVersion` or `expectedAssignmentVersion`; (b) Two concurrent `POST /swap-requests/:id/consent` calls with `expectedRowVersion: 1`; (c) `POST /swap-requests/:id/apply` with stale `expectedRowVersion`, `expectedBookingVersion`, or `expectedAssignmentVersion` | Stale caller receives `409`; concurrent winner increments `row_version` (`1 -> 2`) cleanly | `'STALE_VERSION'` (`409`) | Assert exact `UPDATE ... WHERE row_version = $expected` returns `0` rows -> `409 STALE_VERSION`, and swap/booking/assignment state remains untouched by loser |
| `STANDBY-05` | `server/standbyReplacementApi.ts:2488-2658`; `db/migrations/028_v4_08e3_standby_replacements.sql:97-99` | Quote capacity & idempotency concurrency on `POST /api/v1/quotes`: (a) Missing `Idempotency-Key`; (b) Reused `Idempotency-Key` with altered `quotedRatePaise`; (c) `headcount + acceptedHeadcount > booking.headcount`; (d) Second `SENT` quote by same agency on same booking | (a) `400`; (b) `409`; (c) `409`; (d) `409` (note: identical key + identical payload replays `200` with `idempotentReplay: true`) | `'IDEMPOTENCY_KEY_REQUIRED'`, `'IDEMPOTENCY_CONFLICT'`, `'BOOKING_OVERSUBSCRIBED'`, `'DUPLICATE_ACTIVE_QUOTE'` | Assert advisory lock (`L2490`) + `bookings FOR UPDATE` + `shift_quotes FOR UPDATE` serialize concurrent quotes; check `uq_shift_quotes_active_booking_agency` rejects duplicate active quotes |
| `STANDBY-06` | `server/waveCApi.ts:433-461,824-832,868-875,1300-1309,1388-1395`; `server/unifiedApprovalsApi.ts:1755-1763,2386-2387` | Expired or rejected agency compliance doc (`expiry_date < todayIst` in `Asia/Kolkata`, or latest `agency_compliance_doc_reviews.decision = 'REJECTED'`) on: (a) `POST /marketplace/quotes/:id/accept`; (b) `POST /approvals/SHIFT_QUOTE/:id/decide`; (c) `POST /marketplace/assignments` | All 3 return `409` BEFORE creating assignments or accepting quotes | `'COMPLIANCE_EXPIRED'` | Verify boundary at `23:59:59 IST` vs `00:00:01 IST` (`todayIst` computed in `Asia/Kolkata`); expired `expiry_date` fails `exp >= todayIst` (`waveCApi.ts:459`) -> `409 COMPLIANCE_EXPIRED` |
| `STANDBY-07` | `server/standbyReplacementApi.ts:1761-1777,1950-1961,2199-2203`; `server/unifiedApprovalsApi.ts:2174-2184`; `db/migrations/028_v4_08e3_standby_replacements.sql:126-127` | Mandatory incoming worker consent (`workerConsentRecorded` equivalent = `status === 'CONSENTED' && consented_at IS NOT NULL`): (a) `POST /swap-requests/:id/apply` while `status = 'OFFERED'`; (b) `POST /approvals/WORKER_SWAP/:id/decide` (`APPROVE`) while `status = 'OFFERED'`; (c) `POST /consent` called by wrong `WORKER` or by `requested_by_user_id`; (d) `POST /consent` or `/apply` after `nowMs > expires_at`; (e) Direct SQL forcing `status = 'APPLIED', consented_at = NULL` | (a),(b) `409`; (c) wrong worker `403`, requester self-consent `403`; (d) `409`; (e) PG `23514` rejected | (a),(b) `'WORKER_CONSENT_REQUIRED'`; (c) `'FORBIDDEN'` / `'MAKER_CHECKER_REQUIRED'`; (d) `'CONSENT_EXPIRED'`; (e) `chk_worker_swap_requests_consent_ts` | Assert swap CANNOT bypass worker consent: `/apply` requires `CONSENTED` + `consented_at`, updates original assignment to `'REPLACED'` (`schedule_blocks = false`), inserts new assignment on exact `seat_no` with `replaces_id`, `workerFeePaise: 0`, and expires unconsumed `qr_grants` (`L2026-2035`) |
| `STANDBY-08` | `server/standbyReplacementApi.ts:435-441,1981-1983,2012-2023`; `db/migrations/029_v4_08e_hardening.sql:27-112` | Attendance lock & cross-agency overlap: (a) `/apply` when original assignment already has `attendance_events` row; (b) `/apply` when unlinked replacement worker (`user_id IS NULL`) holds active overlapping shift in another agency matching `PHONE:<phone_hash>` | (a) `409`; (b) `409` (both app precheck and PG GiST `23P01`) | (a) `'ATTENDANCE_RECORDED_LOCKED'`; (b) `'SCHEDULE_OVERLAP'` | Assert `attendance_events` locks assignment against swap (`L1981`), and `schedule_worker_key = 'PHONE:' || phone_hash` (`029:65`) prevents cross-agency double-booking even before worker links user account |

---

## Section 4: Shift-Close Immutability & Approval Chain

| Case ID | File:Line | Input | Expected Status | Error Code | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CLOSE-01` | `db/migrations/006_v14_52_wave_b.sql:38-46,62-63`; `db/migrations/027_v4_08e2_attendance_coverage.sql:197-200` | Post-close mutation attempts against `atithi_product_v1.finance_shift_closes`: (a) `UPDATE finance_shift_closes SET approved_headcount = 99` as `app_runtime`; (b) `DELETE FROM finance_shift_closes` as `app_runtime`; (c) Same `UPDATE`/`DELETE`/`TRUNCATE` as table owner bypassing `app_runtime` grant check | (a),(b) PG `42501` permission denied; (c) Trigger raises exception via `deny_row_mutation()` | `'42501'` (`app_runtime`) / `deny_row_mutation` exception (owner) | Assert row remains 100% unchanged after `UPDATE`, `DELETE`, and `TRUNCATE` attempts (`REVOKE UPDATE, DELETE, TRUNCATE` + `BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE` triggers) |
| `CLOSE-02` | `server/waveBApi.ts:676-710,766-999`; `db/migrations/027_v4_08e2_attendance_coverage.sql:124-153` | Post-close re-submission & schema evidence constraints: (a) Non-ADMIN (`BUYER`/`AGENCY`) sends `POST /api/v1/pilot-ops/shift-closes` with `status: 'FINANCE_APPROVED'`; (b) ADMIN submits second `FINANCE_APPROVED` `POST` for already-closed booking (`approvedHeadcount: 5`, all 5 already queued in `worker_payout_trackers`); (c) Direct SQL `INSERT` with `status: 'FINANCE_APPROVED'`, `approved_headcount: 6`, `verified_completed_count: 5`, or partial non-null evidence columns | (a) `403`; (b) **`201` (append-only re-log, `payoutTrackersQueued: 0` — documented post-close re-POST gap)**; (c) PG `23514` check violation | (a) `'FORBIDDEN_STATUS_FOR_ROLE'`; (c) `chk_finance_shift_closes_approved_le_verified` / `chk_finance_shift_closes_evidence_bundle` | Assert (a) returns `403 FORBIDDEN_STATUS_FOR_ROLE`; (b) advisory lock `pg_advisory_xact_lock` (`L815`) prevents duplicate payout trackers (`payoutTrackersQueued === 0`, `alreadyQueuedCount === 5`), though a guard rejecting repeat `FINANCE_APPROVED` closes (`409 ALREADY_CLOSED`) should be considered if single-close finality is required; (c) DB blocks `approved_headcount > verified_completed_count` and partial evidence bundles |
| `CLOSE-03` | `server/unifiedApprovalsApi.ts:248-265,1360-1363,1456-1459,1737-1740,1832-1835,2105-2107,2367-2373`; `db/migrations/030_v4_08f1_unified_approvals.sql:69-70` | `Maker != Checker` enforcement across all unified approval kinds (`BOOKING_CORRECTION`, `FEATURE_FLAG`, `POLICY_APPROVAL`, `COMPLIANCE_DOC`, `DISPUTE_CASE`, `WORKER_SWAP`, `SHIFT_QUOTE`): Maker (`userId === A`) calls `POST /api/v1/approvals/:kind/:id/decide` (or `REJECT`) on their own item; also direct SQL `INSERT` into `unified_approval_decisions` with `checker_user_id = maker_user_id` | API returns `403`; DB direct insert raises PG `23514` | `'SELF_APPROVAL_FORBIDDEN'` (`403`); DB `chk_unified_approval_decisions_maker_checker` | Assert `canActorDecideApprovalItem(..., makerUserId: A, userId: A) === false`, `POST /decide` returns `403 SELF_APPROVAL_FORBIDDEN`, domain row `row_version` stays `1`, and `0` rows inserted into `unified_approval_decisions` |
| `CLOSE-04` | `server/adminMfa.ts:21,566-633,894-909`; `server/unifiedApprovalsApi.ts:199-213,1273-1317` | MFA step-up age `> 300s` (`STEP_UP_TTL_SEC = 300`): Admin issues step-up token at `t0` (`expiresAt = t0 + 300_000 ms`), then calls `POST /api/v1/approvals/POLICY_APPROVAL/:id/decide`: (a) missing `x-mfa-step-up` header; (b) at `t0 + 299_999 ms`; (c) at exact boundary `t0 + 300_000 ms`; (d) at `t0 + 301_000 ms`; (e) replay same token 1 second later at `t0 + 10_000 ms` | (a) `403`; (b) `200`; (c) `403`; (d) `403`; (e) `403` | (a) `'MFA_STEP_UP_REQUIRED'`; (c),(d) `'STEP_UP_EXPIRED'`; (e) `'STEP_UP_ALREADY_CONSUMED'` | Assert `verifyStepUpGrantRecord` uses strict `nowMs >= expiresMs` (`adminMfa.ts:629`), so age `>= 300s` fails closed with `403 STEP_UP_EXPIRED` BEFORE any DB mutation runs (`unifiedApprovalsApi.ts:1271-1317`); also test intent mismatch (`STEP_UP_INTENT_MISMATCH`) when targetId or body `decision` differs from step-up binding |
| `CLOSE-05` | `db/migrations/030_v4_08f1_unified_approvals.sql:46-116`; `db/migrations/015_v14_67_wave_p_core_loop.sql:109-117,200-205`; `db/migrations/007_v14_53_wave_c.sql:145-153,194-201`; `db/migrations/028_v4_08e3_standby_replacements.sql:176-184,224-233` | Append-only audit trail protection across `unified_approval_decisions`, `marketplace_audit_log`, `roster_import_batches`, `finance_shift_closes`, and no-delete `worker_swap_requests`: Attempt `UPDATE`, `DELETE`, `TRUNCATE`, plus `DROP` / cross-tenant `SELECT` under `app_runtime` | `UPDATE`/`DELETE`/`TRUNCATE` blocked (`42501` or `deny_row_mutation()`); cross-tenant `SELECT` returns `0` rows (`FORCE ROW LEVEL SECURITY`) | `'42501'` (`REVOKE UPDATE, DELETE, TRUNCATE`) / `deny_row_mutation` | Assert audit rows recorded on approval (`mfa_grant_id` SHA-256 stored, never raw token), `UPDATE`/`DELETE`/`TRUNCATE` fail at both grant & trigger layers, and `FORCE ROW LEVEL SECURITY` isolates `app.tenant_id` |

---

## Copy-Paste `node:test` Verification Snippets (`origin/main` `5e29188`)

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { importAgencyRosterCsv } from '../src/domain/agencyCsvImport';
import { deriveVenueCoverageBand, computeRoleAggregateCounts } from './attendanceCoverageApi';
import { applyKAnonymityBucket } from './waveSApi';
import {
  STEP_UP_TTL_SEC,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  generateTotpCode,
  resolveAdminMfaKeyMaterial,
  verifyStepUpGrantRecord,
} from './adminMfa';
import { buildSortedWorkerIdentityLockKeys } from './standbyReplacementApi';

test('CSV-04/05/06/08: BOM + CRLF/CR + Indic Telugu/Hindi/Tamil/Kannada + duplicate phones', () => {
  const bomCrlfCsv = [
    '\uFEFFWorker Full Name,WhatsApp Mobile,Trade Role,City Hub',
    'రవి కుమార్,౯౮౭౬౫౪౩౨౧౦,బ్యాంక్వెట్,హైదరాబాద్',
    'सुनीता देवी,९१२३४५६७८९,स्टीवर्ड,दिल्ली',
    'கார்த்திக் ராஜா,+91 98400 11223,சமையலர்,சென்னை',
    'ಮಹೇಶ್ ಗೌಡ,09845011223,ಸೇವಕ,ಬೆಂಗಳೂರು',
    'Duplicate Ravi,+91-98765-43210,Steward,Hyd',
  ].join('\r\n');

  const res = importAgencyRosterCsv(bomCrlfCsv);
  assert.equal(res.error, undefined);
  assert.equal(res.validRows.length, 4);
  assert.equal(res.invalidRows.length, 1);
  assert.equal(res.duplicateCount, 1);
  assert.equal(res.validRows[0].phone, '+919876543210');
  assert.equal(res.validRows[1].phone, '+919123456789');
  assert.deepEqual(res.invalidRows[0].reasonCodes, ['DUPLICATE_PHONE']);
  assert.equal(res.invalidRows[0].duplicateOfRow, 2);
});

test('MUSTER-01/02/04/06: Unmapped UNKNOWN vs SUPPRESSED vs LOW + conservation invariant', () => {
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: false,
      zoneCode: null,
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 10,
      arrivedCount: 0,
    }),
    { coverageBand: 'UNKNOWN', suppressed: false }
  );

  // Mapped zone with <5 arrived -> SUPPRESSED (never LOW or exact count)
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'HALL-A',
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 10,
      arrivedCount: 0,
    }),
    { coverageBand: 'SUPPRESSED', suppressed: true }
  );

  assert.deepEqual(applyKAnonymityBucket(4, 5), { band: '<5', suppressed: true });
  assert.deepEqual(applyKAnonymityBucket(5, 5), { band: '5-9', suppressed: false });

  const counts = computeRoleAggregateCounts({
    committed: 6,
    bookingStatus: 'IN_PROGRESS',
    assignments: [
      { id: 'a1', status: 'ACCEPTED' },
      { id: 'a2', status: 'ACCEPTED' },
      { id: 'a3', status: 'REPLACED' },
    ],
    events: [
      { assignmentId: 'a1', eventType: 'CHECK_IN' },
      { assignmentId: 'a2', eventType: 'CHECK_IN' },
      { assignmentId: 'a2', eventType: 'CHECK_OUT' },
    ],
  });
  assert.equal(counts.present + counts.completed, counts.arrived);
  assert.equal(counts.arrived + counts.shortfall, counts.committed);
});

test('STANDBY-03 & CLOSE-04: Deterministic lock ordering + MFA step-up >300s fail-closed', async () => {
  const keys = buildSortedWorkerIdentityLockKeys([
    { tenantId: 'T1', workerId: 'W2', userId: 'U2', phoneHash: 'p2' },
    { tenantId: 'T1', workerId: 'W1', userId: null, phoneHash: 'p1' },
  ]);
  assert.deepEqual(keys, ['t1|PHONE:p1', 't1|USER:u2']);

  const km = resolveAdminMfaKeyMaterial({
    nodeEnv: 'test',
    encKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  });
  const svc = createInMemoryAdminMfaService({ keyMaterial: km });
  const t0 = Date.UTC(2027, 0, 1, 10, 0, 0);
  const sessionDigest = 'a'.repeat(64);
  const enrolled = await svc.beginEnrollment({
    tenantId: 't1',
    userId: 'admin-1',
    issuer: 'AtithiOps',
    accountLabel: 'admin-1',
    nowMs: t0,
  });
  // Confirm with real seed via base32 decode or verifyStepUpGrantRecord boundary at STEP_UP_TTL_SEC (300s)
  const intentDigest = buildStepUpIntentDigest({
    tenantId: 't1',
    userId: 'admin-1',
    action: 'APPROVAL_DECIDE',
    method: 'POST',
    path: '/api/v1/approvals/POLICY_APPROVAL/00000000-0000-4000-8000-000000000001/decide',
    targetId: '00000000-0000-4000-8000-000000000001',
    body: { decision: 'APPROVE', expectedRowVersion: 1, reason: 'Dual sign-off approved' },
  });
  assert.equal(STEP_UP_TTL_SEC, 300);
  assert.ok(enrolled.enrollmentToken.length > 0);
  assert.equal(intentDigest.length, 64);

  // Boundary verification on verifyStepUpGrantRecord
  const { rawToken, record } = (await import('./adminMfa')).issueStepUpGrant({
    tenantId: 't1',
    userId: 'admin-1',
    sessionDigest,
    epoch: 1,
    intentDigest,
    nowMs: t0,
  });
  assert.deepEqual(
    verifyStepUpGrantRecord(record, {
      tenantId: 't1',
      userId: 'admin-1',
      sessionDigest,
      epoch: 1,
      intentDigest,
      rawToken,
      nowMs: t0 + 299_999,
    }),
    { ok: true }
  );
  assert.deepEqual(
    verifyStepUpGrantRecord(record, {
      tenantId: 't1',
      userId: 'admin-1',
      sessionDigest,
      epoch: 1,
      intentDigest,
      rawToken,
      nowMs: t0 + 300_000,
    }),
    { ok: false, code: 'STEP_UP_EXPIRED' }
  );
});
```
