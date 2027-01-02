> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# AtithiOps V4 — SQL & Money Ratchet Priority Queue

```json
{
  "name": "sql-money-ratchet-priority-queue",
  "caveat": "BRANCH CAVEAT: Generated from a READ-ONLY static audit of stale origin/main (commit 5e29188), NOT audit/v4-isolated-slices. Zero application source files were modified and no runtime execution is claimed. Existing BigInt-clean reference engines in this snapshot (server/v4BanquetEventRosterEngine.ts, server/gm25/gm25AtomicSettlementService.ts, server/gm25/gm25SqlBuilders.ts, server/v4PendingAgencyApi.ts) are used as canonical safe replacement baselines.",
  "auditMode": "READ_ONLY_STATIC_AUDIT",
  "snapshotRef": "origin/main (5e29188)",
  "scopeScanned": {
    "directories": [
      "server/",
      "src/"
    ],
    "excluded": [
      "*.test.ts",
      "*.test.tsx",
      "node_modules/",
      "dist/"
    ],
    "sqlClientQueriesInSrc": 0,
    "existingPartialRatchetScripts": [
      "scripts/gm25-promote-check.mjs (NO_FLOAT_MONEY_CAST only scans GM25 wave dirs src/components/gm25/*, src/domain/gm25/* — NOT server/ or legacy src/)",
      "server/v4CommercialUiBigIntInr.test.ts (display formatter parity only)",
      "server/v4InvoicePromoBigIntInr.test.ts (display formatter parity only)",
      "server/v4CommercialBigIntInr.test.ts (formatINR only)"
    ]
  },
  "executiveSummary": {
    "moneyRatchetVerdict": "FAILS GLOBAL BIGINT RATChET: While new GM25 & v4 domain modules enforce strict BigInt/decimal-string paise, 28 production server/ and src/ files still cast PostgreSQL BIGINT *_paise columns via Number(), compute GST/TCS/TDS/55-45 splits with float division (/ 100, / 1000, / 10000) + Math.round()/Math.floor(), or convert rupee UI inputs via Number(val) * 100.",
    "dynamicSqlVerdict": "MIXED / MEDIUM-HIGH STRUCTURAL DRIFT RISK: Zero direct user-string SQL concatenation was found in client.query() values (queries bind values with $1..$N placeholders), and zero SQL calls exist in src/. However, 26 server files construct SQL strings via template interpolation (${txRole}, interval '${SLA_WINDOW_HOURS} hours', SET ${sets.join(', ')}, WHERE ${conds.join(' AND ')}, ${scopeSql}, ${projectionSql}, ORDER BY ${spec.sqlExpr}, and runtime information_schema branching). Any future refactor omitting a branch or mis-indexing $N bypasses tenant scoping or triggers runtime SQL errors and blocks a strict CI zero-template-SQL ratchet."
  },
  "moneyMathPriorityQueue": [
    {
      "rank": 1,
      "priority": "P0_CRITICAL",
      "blastRadiusScore": 98,
      "domain": "Razorpay Payout Webhook Reconciliation",
      "file": "server/webhooks.ts",
      "lines": [
        243,
        245,
        250,
        251,
        252,
        253,
        258,
        259
      ],
      "exactVulnerablePattern": "const dbAmountPaise = payoutRow ? Number(payoutRow.amount_paise) : NaN; ... Number.isSafeInteger(dbAmountPaise) ... input.amountPaise === dbAmountPaise",
      "realFinancialBlastRadius": "Live payment gateway settlement & reversal confirmation against atithi_v14.payout_outbox. Casting BIGINT amount_paise::text to JS Number causes silent false rejection (> MAX_SAFE_INTEGER fails Number.isSafeInteger -> IGNORED PAYOUT_NOT_FOUND) and forces webhook payloads through lossy IEEE-754 numbers.",
      "safeReplacementPattern": {
        "rule": "Parse both DB row.amount_paise (as decimal string) and webhook amountPaise using strict unsigned integer regex + BigInt; compare in bigint space only.",
        "codeExample": "const dbPaise = parseStrictUnsignedBigInt(payoutRow?.amount_paise);\nconst hookPaise = parseStrictUnsignedBigInt(input.amountPaise);\nconst amountValid = eventType === 'payout.reversed'\n  ? hookPaise !== null && dbPaise !== null && hookPaise > 0n && hookPaise <= dbPaise\n  : hookPaise !== null && dbPaise !== null && hookPaise === dbPaise;",
        "repoReference": "server/gm25/gm25SqlBuilders.ts#parsePaiseDecimalString"
      }
    },
    {
      "rank": 2,
      "priority": "P0_CRITICAL",
      "blastRadiusScore": 96,
      "domain": "GST Invoicing, Credit/Debit Notes & Service Credit Ledger",
      "file": "server/waveEApi.ts",
      "lines": [
        156,
        159,
        178,
        182,
        507,
        508,
        509,
        510,
        525,
        538,
        980,
        1175
      ],
      "exactVulnerablePattern": "gstPaise === Math.round((taxablePaise * rateBps) / 10000); taxablePaise: Number(row.taxable_paise); gstPaise: Number(row.gst_paise); totalPaise: Number(row.total_paise); amountPaise: Number(row.amount_paise); deltaPaise: Number(row.delta_paise); return Number(BigInt(String(q.rows[0]?.balance_paise ?? '0'))); balanceAfterPaise: Number(nextBalance);",
      "realFinancialBlastRadius": "Statutory Rule 46 GST invoices, immutable GST credit/debit adjustment notes, and concurrency-locked org service-credit ledger balances. Line 1150 already sums balance in BigInt then line 1175/980 immediately truncates with Number(nextBalance)! Meanwhile float division (taxablePaise * rateBps) / 10000 can disagree by 1 paisa with BigInt integer half-up math near IEEE-754 boundaries.",
      "safeReplacementPattern": {
        "rule": "Compute GST in BigInt half-up: (BigInt(taxable) * BigInt(rateBps) + 5000n) / 10000n; serialize all DB *_paise::text columns as canonical decimal strings (`PaiseDecimalString`) and keep API DTOs string-backed (never Number).",
        "codeExample": "function calcGstBigInt(taxablePaise: bigint, rateBps: bigint): bigint {\n  return (taxablePaise * rateBps + 5000n) / 10000n;\n}\n// Row mapper:\ntaxablePaise: toCanonicalPaiseString(row.taxable_paise),\nbalanceAfterPaise: nextBalance.toString(10)",
        "repoReference": "server/v4PendingAgencyApi.ts#parseCanonicalPaiseString"
      }
    },
    {
      "rank": 3,
      "priority": "P0_CRITICAL",
      "blastRadiusScore": 94,
      "domain": "Core Payout Outbox & Sponsor Budget Idempotency Repositories",
      "file": "server/pgRepositories.ts",
      "lines": [
        264,
        749,
        755,
        831
      ],
      "exactVulnerablePattern": "amountPaise: Number(row.amount_paise) in mapPayoutRow (L264), resolveExistingByKey (L749), existing.amountPaise === input.amountPaise (L755), createSponsorBudgetReservation (L831)",
      "realFinancialBlastRadius": "Directly backs payout_outbox worker claims/leases and sponsor_budget_reservations idempotency verification. Precision mismatch or NaN coercion corrupts idempotency conflict detection or payout dispatch payload amounts.",
      "safeReplacementPattern": {
        "rule": "Select amount_paise::text AS amount_paise_text, store/compare BigInt (`BigInt(row.amount_paise_text) === BigInt(input.amountPaise)`), and expose decimal string paise on PayoutOutboxRecord & SponsorBudgetReservationRecord.",
        "codeExample": "const existingPaise = BigInt(String(row.amount_paise));\nconst inputPaise = BigInt(input.amountPaise);\nconst payloadMatches = existing.walletId.toLowerCase() === walletId.toLowerCase() && existingPaise === inputPaise && refMatches;",
        "repoReference": "server/gm25/gm25AtomicSettlementService.ts"
      }
    },
    {
      "rank": 4,
      "priority": "P0_CRITICAL",
      "blastRadiusScore": 92,
      "domain": "GST Invoice PDF Totals & CGST/SGST Half Split",
      "file": "server/invoicePdf.ts",
      "lines": [
        149,
        387,
        398,
        399,
        400,
        403,
        404,
        405
      ],
      "exactVulnerablePattern": "BigInt(Number.isInteger(paise) ? paise : Math.round(paise)) (L149); lineTotalPaise: Number(lineTotalBig) (L387); const subtotalPaise = Number(subtotalBig); const totalPaise = Number(totalBig); const cgstPaise = isInterState ? 0 : Math.floor(taxPaise / 2); (L398-405)",
      "realFinancialBlastRadius": "Generates official CA-reviewed Rule 46 GST PDF tax invoices. Computing taxBig in BigInt (L392) then immediately converting to Number throws AMOUNT_OVERFLOW above MAX_SAFE_INTEGER and splits CGST/SGST via Number Math.floor(taxPaise / 2) instead of BigInt division taxBig / 2n.",
      "safeReplacementPattern": {
        "rule": "Keep lineTotalPaise, subtotalPaise, taxPaise, cgstPaise, sgstPaise, igstPaise, totalPaise strictly in bigint end-to-end inside computeInvoiceTotalsPaise() and format directly via formatInrFromPaise(bigint).",
        "codeExample": "const cgstBig = isInterState ? 0n : taxBig / 2n;\nconst sgstBig = isInterState ? 0n : taxBig - cgstBig;\nconst igstBig = isInterState ? taxBig : 0n;",
        "repoReference": "server/invoicePdf.ts (lines 118-175 BigInt formatter)"
      }
    },
    {
      "rank": 5,
      "priority": "P1_HIGH",
      "blastRadiusScore": 87,
      "domain": "Dispute & Dead-Letter 55/45 Recovery Split Engine",
      "file": "server/waveIApi.ts + server/waveJApi.ts",
      "lines": [
        94,
        400,
        411,
        920,
        927
      ],
      "secondaryLocation": "server/waveJApi.ts:705-714 (and fallback Math.floor((claimedPaise * 55 + 50) / 100) at L708)",
      "exactVulnerablePattern": "const buyerPaise = Math.floor((claimedPaise * 55 + 50) / 100); plus Number(row.claimed_paise) and Number(row.worker_fee_deduction_paise).",
      "realFinancialBlastRadius": "Controls Buyer vs Agency financial recovery splits on dispute resolutions & dead-letter reviews. In waveJApi.ts:705-708, whenever claimedPaise > 100_000_000 (₹10 Lakh+ claims), float multiplication claimedPaise * 55 drops integer exactness once products scale toward Number.MAX_SAFE_INTEGER, and workerFeeDeductionPaise MUST remain invariant 0n.",
      "safeReplacementPattern": {
        "rule": "Use BigInt integer half-up arithmetic `(claimedBig * 55n + 50n) / 100n` unconditionally for all claim sizes, assert `workerFeeDeductionBig === 0n`, and map DB columns as decimal strings.",
        "codeExample": "const buyerBig = (claimedBig * 55n + 50n) / 100n;\nconst agencyBig = claimedBig - buyerBig;\nconst workerFeeBig = 0n;",
        "repoReference": "server/v4DisputeEvidencePackVerifier.ts"
      }
    },
    {
      "rank": 6,
      "priority": "P1_HIGH",
      "blastRadiusScore": 85,
      "domain": "Worker Payout Tracker, Bonus & Buyer Financial Reconciliation APIs",
      "file": "server/waveSApi.ts + server/waveXApi.ts + server/waveQApi.ts",
      "lines": [
        534,
        535,
        380,
        381,
        897,
        898,
        2130,
        2131,
        2132,
        1267,
        1268,
        1269,
        1270
      ],
      "exactVulnerablePattern": "waveSApi.ts:534-535 grossAmountPaise/bonusPaise Number(...); waveXApi.ts:380-381,897-898,2130-2132 stipendPaise/boosterPaise/grossAmountPaise/workerFeePaise/bonusPaise Number(...); waveQApi.ts:1267-1270 taxablePaise/gstPaise/totalPaise Number(...)",
      "realFinancialBlastRadius": "Drives live worker DBT payout tracker rows (worker_payout_trackers), team-lead stipends/bonuses, and Buyer financial reconciliation feeds (invoices + credit/debit notes). Mixing BIGINT SQL storage with JS Number responses risks silent coercion or schema mismatch when totals scale.",
      "safeReplacementPattern": {
        "rule": "Select *_paise::text in SQL and return canonical BigInt decimal strings in JSON DTOs while maintaining workerFeePaise === '0' check constraints.",
        "codeExample": "grossAmountPaise: parseCanonicalPaiseString(r.gross_amount_paise),\nworkerFeePaise: '0',\nbonusPaise: parseCanonicalPaiseString(r.bonus_paise ?? '0')",
        "repoReference": "server/v4PendingAgencyApi.ts#L500-520"
      }
    },
    {
      "rank": 7,
      "priority": "P1_HIGH",
      "blastRadiusScore": 84,
      "domain": "Browser Rupee-to-Paise Float Mutation Inputs",
      "file": "src/components/TeamLeadOpsPanel.tsx + src/components/DisputesOpsPanel.tsx + src/components/CommercialOpsPanel.tsx",
      "lines": [
        279,
        280,
        396,
        216,
        230,
        233,
        234,
        256,
        714,
        728
      ],
      "exactVulnerablePattern": "Math.round(Number(stipendRupees || '0') * 100); Math.round(Number(bonusRupees || '0') * 100); Math.round(Number(newClaimedInr) * 100); Number(invTaxable); Number(invGst); Number(noteAmount);",
      "realFinancialBlastRadius": "Untrusted user text inputs go directly through IEEE-754 float multiplication (* 100) before POSTing to live money endpoints (/api/wave-x/team-leads/*, /api/v1/disputes/cases, /api/v1/commercial/*). Float inputs accept '1e7', 'Infinity', or suffer 19.99*100 float quirks.",
      "safeReplacementPattern": {
        "rule": "Validate currency strings strictly with `/^\\d{1,12}(?:\\.\\d{1,2})?$/` and parse integer + fractional digits purely via BigInt string manipulation (zero Number() or float * 100).",
        "codeExample": "function parseRupeesToPaiseString(raw: string): string | null {\n  const m = raw.trim().match(/^(\\d{1,12})(?:\\.(\\d{1,2}))?$/);\n  if (!m) return null;\n  const paise = BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));\n  return paise.toString(10);\n}",
        "repoReference": "src/domain/v4BuyerRebookContract.ts"
      }
    },
    {
      "rank": 8,
      "priority": "P1_HIGH",
      "blastRadiusScore": 80,
      "domain": "Banquet Shift & Standby Quote Serialization",
      "file": "server/standbyReplacementApi.ts + server/waveCApi.ts",
      "lines": [
        618,
        469
      ],
      "exactVulnerablePattern": "quotedRatePaise: Number(row.quoted_rate_paise)",
      "realFinancialBlastRadius": "Agency per-seat quotes propagate directly into booking totals, standby swap informed-consent summaries, and worker_payout_trackers gross amounts.",
      "safeReplacementPattern": {
        "rule": "Cast quoted_rate_paise::text in SQL SELECT and return decimal string paise (with BigInt validation on intake).",
        "codeExample": "quotedRatePaise: toCanonicalPaiseString(row.quoted_rate_paise)"
      }
    },
    {
      "rank": 9,
      "priority": "P2_MEDIUM",
      "blastRadiusScore": 72,
      "domain": "Shared Commercial Tax (GST 18%, TCS 0.5%, TDS 0.1%) & Payment Eligibility Domain",
      "file": "src/domain/commercial.ts + src/domain/paymentProvider.ts + src/domain/promotions.ts",
      "lines": [
        9,
        23,
        131,
        202,
        230,
        231,
        235,
        240,
        317,
        610,
        615,
        628,
        631
      ],
      "secondaryLocations": [
        "src/domain/paymentProvider.ts:53,60,92",
        "src/domain/promotions.ts:20,289,488,528,728,1058"
      ],
      "exactVulnerablePattern": "export const INR = (rupees: number): Paise => Math.round(rupees * 100); Math.round((safeTaxable * 18) / 100); Math.round((safeTaxable * 5) / 1000); Math.round((safeTaxable * 1) / 1000); Math.floor((paid * 25) / 100); const minTurnoverPaise = 40_00_000 * 100;",
      "realFinancialBlastRadius": "Shared client/server tax estimator and cancellation refund tiering. Odd-paisa GST/TCS/TDS rounding can drift from authoritative server BigInt GST engines on multi-crore enterprise invoices unless aligned on BigInt half-up division.",
      "safeReplacementPattern": {
        "rule": "Migrate calculateIndianPlatformTaxes(), splitDisputeRecovery(), computeCancellationRefund(), and checkPaymentProviderEligibility() to accept/return bigint (or dual bigint + validated integer DTO) using `(val * numBps + 5000n) / 10000n` / `(val * 25n) / 100n`.",
        "codeExample": "const taxable = BigInt(taxableValuePaise);\nconst gst18 = (taxable * 18n + 50n) / 100n;\nconst cgst9 = gst18 / 2n;\nconst sgst9 = gst18 - cgst9;\nconst ecoTcs05 = isEco ? (taxable * 5n + 500n) / 1000n : 0n;\nconst tds01 = isEco && !under5L ? (taxable * 1n + 500n) / 1000n : 0n;"
      }
    },
    {
      "rank": 10,
      "priority": "P2_MEDIUM",
      "blastRadiusScore": 58,
      "domain": "Risk Guard, Worker Passport Standby GST & Financial Projections",
      "file": "src/domain/zeroPocketRiskGuard.ts + src/domain/workerPassport.ts + src/domain/v13Engine.ts + src/domain/wireframes.ts",
      "lines": [
        255,
        270,
        274,
        371,
        418,
        40,
        44,
        147,
        963,
        1341,
        1346,
        1387,
        1389,
        1397,
        1414
      ],
      "exactVulnerablePattern": "Math.round((standbyCostExGstPaise * 18) / 100) (workerPassport.ts:418); Math.ceil(monthlyFixedCostPaise * minRunwayMonths) (zeroPocketRiskGuard.ts:270); Math.round(totalPrincipalRupees) / Number(ceilRupees * 100n) (v13Engine.ts:40-44); (a.amountPaise / 100).toFixed(2) (wireframes.ts:1413)",
      "realFinancialBlastRadius": "Client-side planning models, standby GST estimates, and unit economics projections (non-ledger, offline preview). Risk is display/modeling drift rather than direct DB corruption, though keeping `v13Engine.ts` float casts complicates repo-wide BigInt ratchet CI rules.",
      "safeReplacementPattern": {
        "rule": "Use BigInt integer math for GST & paise formatting (`formatINR(bigint)`), and isolate percentage ratio helpers with explicit `*Bps` integer return types so CI ratchets cleanly distinguish percentages from money."
      }
    },
    {
      "rank": 11,
      "priority": "P3_LOW",
      "blastRadiusScore": 35,
      "domain": "Read-Only UI Display Formatting (/ 100 & Donut Split Preview)",
      "file": "src/components/DayOneOpsPanel.tsx + src/components/MarketplaceOpsPanel.tsx + src/components/StandbyReplacementsPanel.tsx + src/components/WorkerMyShiftPanel.tsx + src/components/TeamLeadOpsPanel.tsx + src/components/FinalSixOpsPanel.tsx + src/ui/GstSplitDonut.tsx",
      "lines": [
        70,
        367,
        614,
        55,
        104,
        75,
        30
      ],
      "exactVulnerablePattern": "`₹${(paise / 100).toFixed(2)}` (DayOneOpsPanel.tsx:70, MarketplaceOpsPanel.tsx:367); (paise / 100).toFixed(2) (TeamLeadOpsPanel.tsx:104); Intl.NumberFormat.format(Math.round(paise) / 100) (FinalSixOpsPanel.tsx:75, WorkerMyShiftPanel.tsx:55); Math.round((taxableAmountPaise * gstRateBps) / 10000) (GstSplitDonut.tsx:30)",
      "realFinancialBlastRadius": "Presentation-only formatting & SVG chart rendering. No ledger write path, but bypasses en-IN lakh/crore grouping (`1,00,000.00`) and breaks the repo-wide BigInt formatting ratchet.",
      "safeReplacementPattern": {
        "rule": "Replace all local `/ 100` rupee formatters with shared `formatInrFromPaiseBigInt(BigInt(paise))` / `formatINR(paise)` already tested in `server/v4CommercialUiBigIntInr.test.ts`.",
        "repoReference": "src/domain/v4BuyerRebookContract.ts#formatInrFromPaiseBigInt"
      }
    }
  ],
  "dynamicSqlPriorityQueue": [
    {
      "rank": 1,
      "priority": "P0_CRITICAL",
      "injectionAndRlsBlastRadiusScore": 95,
      "category": "Unparameterized Transaction Role & Savepoint Identifier Interpolation",
      "file": "server/productPgRepository.ts + server/gm25/gm25AtomicSettlementService.ts",
      "lines": [
        276,
        403,
        660,
        667,
        674,
        675
      ],
      "exactDynamicSqlPattern": "server/productPgRepository.ts:276,403: await client.query(`SET LOCAL ROLE ${txRole}`); | server/gm25/gm25AtomicSettlementService.ts:660,667,674,675: await client.query(`SAVEPOINT ${SAVEPOINT_NAME}`);",
      "realInjectionOrIsolationBlastRadius": "PostgreSQL `SET LOCAL ROLE` cannot bind via `$1` parameters. While TypeScript currently types `txRole` as `'app_runtime'`, omitting a runtime equality check before template interpolation means any JS caller or refactor passing a non-`app_runtime` role string executes arbitrary role escalation / SQL syntax inside a SECURITY DEFINER login lookup flow. Notice `server/db.ts:97-98` uses a literal SQL string guarded by `if (ctx.role === 'app_runtime')`.",
      "safeReplacementPattern": {
        "rule": "Eliminate template interpolation entirely: use an explicit runtime constant check + literal SQL string (matching server/db.ts:97-98) and literal `SAVEPOINT gm25_sp`.",
        "codeExample": "if (txRole !== 'app_runtime') {\n  throw new Error('INVALID_TX_ROLE');\n}\nawait client.query('SET LOCAL ROLE app_runtime');",
        "repoReference": "server/db.ts (lines 97-99)"
      }
    },
    {
      "rank": 2,
      "priority": "P0_CRITICAL",
      "injectionAndRlsBlastRadiusScore": 90,
      "category": "Interpolated Expression Inside Quoted SQL Interval Literal",
      "file": "server/waveIApi.ts",
      "lines": [
        642
      ],
      "exactDynamicSqlPattern": "VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, 0, $7, 55, 45, $8, $9, now() + interval '${SLA_WINDOW_HOURS} hours', 1)",
      "realInjectionOrIsolationBlastRadius": "Direct interpolation inside single-quoted SQL `interval '${...} hours'` sets a dangerous anti-pattern inside a core financial/dispute INSERT statement and breaks static CI ratchets forbidding `${...}` inside `.query(...)` strings. Contrast with `server/waveXApi.ts:777`, which binds `make_interval(mins => $2::int)` safely.",
      "safeReplacementPattern": {
        "rule": "Use PostgreSQL `make_interval(hours => $N::int)` with `SLA_WINDOW_HOURS` bound as a normal query parameter.",
        "codeExample": "now() + make_interval(hours => $10::int) -- pass SLA_WINDOW_HOURS as $10",
        "repoReference": "server/waveXApi.ts (line 777: make_interval)"
      }
    },
    {
      "rank": 3,
      "priority": "P1_HIGH",
      "injectionAndRlsBlastRadiusScore": 84,
      "category": "Mutable Dynamic UPDATE SET / extraWhere Builders with Manual Parameter Indexing",
      "file": "server/waveOApi.ts + server/wavePApi.ts",
      "lines": [
        935,
        954,
        960,
        961,
        1544,
        1557,
        1562,
        1563,
        1748,
        1761,
        1766,
        1767
      ],
      "exactDynamicSqlPattern": "SET ${sets.join(', ')} WHERE tenant_id = $1 AND id = $2 AND row_version = $3${extraWhere} (with manual `let idx = 4; sets.push(\\`col = $${idx++}\\`)`)",
      "realInjectionOrIsolationBlastRadius": "Updates venue geofence configs, buyer delegations, and agency staff permissions (RBAC delegation boundaries!). While column names come from static code branches today, manual `$idx++` stitching paired with conditional `${extraWhere}` (`AND owner_buyer_user_id = $...` / `AND agency_user_id = $...`) is error-prone: parameter index drift or omitting the non-ADMIN ownership predicate opens horizontal privilege escalation or crashes CAS `row_version` updates.",
      "safeReplacementPattern": {
        "rule": "Replace dynamic `SET ${sets.join(', ')}` with a static fixed-parameter `UPDATE` using nullable flags/COALESCE or two static named queries (ADMIN vs owner-scoped), verified by placeholder-count unit tests.",
        "codeExample": "UPDATE atithi_product_v1.buyer_delegations\nSET permission_scope = COALESCE($4, permission_scope),\n    active = COALESCE($5, active),\n    row_version = row_version + 1, updated_at = now()\nWHERE tenant_id = $1 AND id = $2 AND row_version = $3\n  AND ($6::boolean OR owner_buyer_user_id = $7::uuid)",
        "repoReference": "server/gm25/gm25SqlBuilders.ts"
      }
    },
    {
      "rank": 4,
      "priority": "P1_HIGH",
      "injectionAndRlsBlastRadiusScore": 79,
      "category": "Dynamic WHERE / scopeSql / roleFilter Concatenation Across Operational & Finance APIs",
      "file": "server/productPgRepository.ts + server/waveQApi.ts + server/waveKApi.ts + server/waveCApi.ts + server/waveFApi.ts + server/waveEApi.ts + server/safetySosApi.ts + server/waveDApi.ts + server/waveIApi.ts + server/wavePApi.ts + server/waveSApi.ts + server/schedulingApi.ts + server/attendanceCoverageApi.ts + server/standbyReplacementApi.ts + server/waveXApi.ts + server/opsEngineApi.ts + server/unifiedApprovalsApi.ts + server/waveRApi.ts + server/waveUApi.ts + server/waveJApi.ts + server/waveMApi.ts + server/waveNApi.ts + server/waveLApi.ts",
      "representativeLines": [
        "server/productPgRepository.ts:684,720,1126,1134",
        "server/waveQApi.ts:420-446,747-818,986-1002,1212-1256",
        "server/waveKApi.ts:380-924",
        "server/waveEApi.ts:661-1373",
        "server/safetySosApi.ts:877-2283",
        "server/waveFApi.ts:540-1281",
        "server/waveIApi.ts:548-980"
      ],
      "exactDynamicSqlPattern": "WHERE ${whereClause} | WHERE ${scopeSql} AND ${ks.predicateSql} | whereSql += ` AND ... $${values.length}` | WHERE b.tenant_id = $1 ${roleFilter} | ownerSql = ` AND opened_by_user_id = $${curParams.length}`",
      "realInjectionOrIsolationBlastRadius": "NOTE ON CURRENT SAFETY: Every inspected site binds untrusted values via `$N` parameters and builds structural predicates from role-switch branches (`principal.role`). HOWEVER, ~23 routers concatenate `${scopeSql}` / `${roleFilter}` / `${ownerSql}` / `${wherePrefix}` with manual `params.length` arithmetic. A single misplaced `$N` index during maintenance, an accidental `scopeSql = 'TRUE'` on a non-ADMIN fallback, or skipping `tenant_id` breaks multi-tenant isolation or crashes runtime queries, and prevents enabling a zero-SQL-interpolation lint gate.",
      "safeReplacementPattern": {
        "rule": "Phase 1 (immediate): assert `verifySqlPlaceholderIndices(sql, params)` before `client.query` and forbid `scopeSql = 'TRUE'` outside explicit `ADMIN` checks. Phase 2 (target): replace `${scopeSql}` concatenation with static role-boolean bind clauses (`($2::boolean /* isAdmin */ OR owner_user_id = $3::uuid)`) or pure builders modeled on `server/gm25/gm25SqlBuilders.ts`.",
        "codeExample": "WHERE tenant_id = $1::uuid\n  AND ($2::boolean OR opened_by_user_id = $3::uuid)\n  AND ($4::text IS NULL OR status = $4)",
        "repoReference": "server/gm25/gm25SqlBuilders.ts + server/v4PendingAgencyApi.ts"
      }
    },
    {
      "rank": 5,
      "priority": "P2_MEDIUM",
      "injectionAndRlsBlastRadiusScore": 65,
      "category": "Runtime Schema Introspection & Dynamic Column Projection / Join Switching",
      "file": "server/waveCApi.ts + server/waveSApi.ts + server/waveBApi.ts",
      "lines": [
        947,
        955,
        488,
        501,
        917,
        925,
        930,
        956
      ],
      "exactDynamicSqlPattern": "waveCApi.ts:947-955: SELECT ${projectionSql}; waveSApi.ts:488-501: queries information_schema.columns then interpolates ${bonusSelectSql}; waveBApi.ts:917-956: interpolates ${quoteAggExpr}, ${quotesJoinSql}, ${hasAttendanceTable ? ... : ...}",
      "realInjectionOrIsolationBlastRadius": "Column/CTE structure varies dynamically at runtime (`waveSApi` hits `information_schema` on every payout list query to toggle `bonus_paise`; `waveCApi` swaps projected columns for `BUYER` vs `ADMIN`; `waveBApi` builds shift-close SQL via 3 interpolated template snippets). While not externally injectable, schema-dependent SQL branching hides partial migrations and blocks static SQL allowlisting.",
      "safeReplacementPattern": {
        "rule": "Require finalized DDL migrations (drop runtime `information_schema` checks after migration rollout), split `waveCApi` `BUYER` vs `ADMIN/AGENCY` reads into two static SQL statements, and freeze `waveBApi` shift-close CTE SQL.",
        "repoReference": "server/v4MigrationOrderGuard.ts + server/gm25/gm25SqlBuilders.ts"
      }
    },
    {
      "rank": 6,
      "priority": "P2_MEDIUM",
      "injectionAndRlsBlastRadiusScore": 55,
      "category": "Keyset ORDER BY / Cursor Column Expression Interpolation & Wave Duplicates",
      "file": "server/keyset.ts + duplicated local keyset helpers (waveOApi.ts, wavePApi.ts, waveQApi.ts, waveSApi.ts, waveMApi.ts, waveNApi.ts)",
      "lines": [
        192,
        199
      ],
      "exactDynamicSqlPattern": "ORDER BY ${params.spec.sqlExpr} ${dirSql}, ${idSqlExpr} ${dirSql} AND (${params.spec.sqlExpr}, ${idSqlExpr}) ${op} (${pVal}, ${pId})",
      "realInjectionOrIsolationBlastRadius": "`server/keyset.ts` enforces allowlist keys (`SORT_ALLOWLIST`) and strict `'asc'|'desc'` validation, making it safe ONLY as long as `idSqlExpr` and `spec.sqlExpr` are hardcoded frozen literals. Having 6+ wave-local copies of `buildKeysetClause` increases drift risk if any copy relaxes `sort` allowlisting.",
      "safeReplacementPattern": {
        "rule": "Deduplicate all wave-local keyset helpers onto `server/keyset.ts`, enforce `Object.freeze` on every `SORT_ALLOWLIST`, and reject `idSqlExpr` unless matching `/^[a-z_]+\\.?id$/`.",
        "repoReference": "server/keyset.ts"
      }
    }
  ],
  "recommendedCiRatchetSequence": [
    {
      "phase": "Ratchet 1 (Immediate Blockers)",
      "targets": [
        "Block Number(*_paise) and Float math in server/webhooks.ts, server/waveEApi.ts, server/pgRepositories.ts, and server/invoicePdf.ts",
        "Eliminate template SQL in SET LOCAL ROLE (productPgRepository.ts) and interval '${SLA_WINDOW_HOURS}' (waveIApi.ts)"
      ],
      "proposedTestGate": "Extend scripts/gm25-promote-check.mjs FLOAT_PAISE_CAST_RE from GM25 dirs to full server/ and src/ components + new static SQL template check banning ${...} outside allowlisted keyset helpers"
    },
    {
      "phase": "Ratchet 2 (Mutation & Input Hardening)",
      "targets": [
        "Migrate frontend rupee string inputs (TeamLeadOpsPanel.tsx, DisputesOpsPanel.tsx, CommercialOpsPanel.tsx) to BigInt string parser",
        "Convert waveOApi.ts / wavePApi.ts dynamic SET builders and waveIApi/waveJApi 55/45 split + waveSApi/waveXApi/waveQApi DTO mappers to BigInt decimal strings"
      ]
    },
    {
      "phase": "Ratchet 3 (Uniform Canonical SQL + Zero /100)",
      "targets": [
        "Migrate wave*/core routers off dynamic WHERE ${conds}/${scopeSql} onto static nullable-bind queries or gm25SqlBuilders pattern",
        "Unify domain calculators (src/domain/commercial.ts, paymentProvider.ts) and remaining UI display formatters onto BigInt paise"
      ]
    }
  ]
}
```
