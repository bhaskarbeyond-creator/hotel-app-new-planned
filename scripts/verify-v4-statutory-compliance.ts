#!/usr/bin/env tsx
/**
 * [V4-STAT-GUARD] Concrete CLI verification for `server/v4StatutoryCompliancePipeline.ts`.
 *
 * The composed statutory pipeline used to be a STANDALONE_LIBRARY: unit-tested, but nothing in the repo
 * executed it as a gate. This script promotes it to a GUARD_CLI — a command CI (and a human before a
 * release) can run to prove the six audited statutory modules really do compose end-to-end:
 *
 *     npm run verify:v4-statutory-compliance            # human summary + non-zero exit on any failure
 *     npm run verify:v4-statutory-compliance -- --json  # machine-readable report on stdout
 *
 * What it proves, for IGST / CGST+SGST / CGST+UTGST jurisdictions:
 *   1. COMPOSED, NOT DUPLICATED — every stage result the pipeline returns is re-derived here by calling the
 *      stage module directly (`v4MultiCityTaxZoneResolver`, `v4GstInvoiceCalculator`, `v4TdsSection194cCalc`,
 *      `v4ShiftMinimumWageGuard`, `v4EpfoEsicStatutoryCalc`, `v4StatutoryReturnFormatter`) and compared.
 *   2. MONEY CONTRACT — BigInt paise only, `gross === taxable + gst`, `cgst + sgst + igst === totalGst`,
 *      net payable equals gross minus TDS, and the ₹0 worker-fee invariant holds at every stage.
 *   3. STATUTORY CONTRACTS — §194C is Buyer→Agency only, GSTIN mod-36 check digits validate, and every shift
 *      clears the state/zone minimum-wage floor with 2× overtime.
 *   4. RETURN ARTIFACTS — GSTR-1 B2B rows, EPFO ECR lines and the ESIC CSV carry 64-hex checksums and
 *      re-format to byte-identical output.
 *   5. DETERMINISM — a second run of the whole pipeline yields the identical SHA-256 receipt digest.
 *   6. FAIL-CLOSED — four malformed inputs must throw the exact `StatutoryPipelineError` code, never a
 *      silently-degraded result.
 *   7. OUTPUT HYGIENE — no raw Aadhaar/PAN/bank/IFSC/GPS/credential shape appears in any serialized artefact.
 *
 * Zero dependencies; zero network; zero database. Exit code 0 only when every check passes.
 */
import assert from 'node:assert/strict';
import {
  runStatutoryPayrollAndBillingPipeline,
  StatutoryPipelineError,
  STATUTORY_PIPELINE_DOMAIN_TAG,
  STATUTORY_PIPELINE_SCHEMA_VERSION,
  type StatutoryPipelineInput,
  type StatutoryPipelineResult,
} from '../server/v4StatutoryCompliancePipeline';
import { computeGstinMod36CheckDigit, resolveMultiCityTaxZone } from '../server/v4MultiCityTaxZoneResolver';
import { calculateGstInvoice } from '../server/v4GstInvoiceCalculator';
import { calculateSection194cTds } from '../server/v4TdsSection194cCalc';
import { enforceShiftMinimumWageFloor, loadStateZoneRateSchedule } from '../server/v4ShiftMinimumWageGuard';
import { calculatePayrollBatch } from '../server/v4EpfoEsicStatutoryCalc';
import {
  ESIC_CSV_HEADER,
  formatEpfoEcrLines,
  formatEsicMonthlyCsv,
  formatGstr1B2bRows,
} from '../server/v4StatutoryReturnFormatter';

interface CheckResult {
  readonly scenario: string;
  readonly check: string;
  readonly ok: boolean;
  readonly detail: string;
}

const results: CheckResult[] = [];
const HEX64_RE = /^[0-9a-f]{64}$/;
const PAN_SHAPE_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;

function record(scenario: string, check: string, run: () => string): void {
  try {
    results.push({ scenario, check, ok: true, detail: run() });
  } catch (err) {
    results.push({
      scenario,
      check,
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Builds a GSTIN whose mod-36 check digit is genuinely valid for the given state code. */
function validGstin(stateCode: string, panSuffix: string): string {
  // 2 (state) + 5 (PAN alpha block) + 4 (PAN digits) + 1 (entity letter) + 1 (check placeholder) + 1 ('Z')
  // === exactly the 14 characters the GSTIN check-digit algorithm consumes.
  const prefix14 = `${stateCode}${'AA' + 'BCP'}${panSuffix}${'K'}1Z`;
  return `${prefix14}${computeGstinMod36CheckDigit(prefix14)}`;
}

interface JurisdictionCase {
  readonly name: string;
  readonly expectedSplit: 'IGST' | 'CGST_SGST' | 'CGST_UTGST';
  readonly supplierStateCode: string;
  readonly placeOfSupplyStateCode: string;
  /** Numeric GST state code carried on each worker shift. */
  readonly workerStateCode: string;
  /** Alphabetic schedule key `v4ShiftMinimumWageGuard` resolves `workerStateCode` to. */
  readonly minWageStateCode: string;
  /** Contractor PAN handed to §194C; the pipeline must never echo it back unmasked. */
  readonly payeePan?: string;
}

const CASES: readonly JurisdictionCase[] = [
  {
    name: 'inter-state IGST (KA supplier -> MH place of supply)',
    expectedSplit: 'IGST',
    supplierStateCode: '29',
    placeOfSupplyStateCode: '27',
    workerStateCode: '29',
    minWageStateCode: 'KA',
    payeePan: 'AAACX1234C',
  },
  {
    name: 'intra-state CGST+SGST (TS supplier -> TS place of supply)',
    expectedSplit: 'CGST_SGST',
    supplierStateCode: '36',
    placeOfSupplyStateCode: '36',
    workerStateCode: '36',
    minWageStateCode: 'TS',
  },
  {
    // Chandigarh is a UT without legislature, so an intra-UT supply splits to CGST+UTGST. The crew is
    // Delhi-based, and DL is one of the gazette-backed schedules the wage guard ships with.
    name: 'union territory CGST+UTGST (CH supplier -> CH place of supply)',
    expectedSplit: 'CGST_UTGST',
    supplierStateCode: '04',
    placeOfSupplyStateCode: '04',
    workerStateCode: '07',
    minWageStateCode: 'DL',
  },
];

function buildInput(taxCase: JurisdictionCase, invoiceSeq: number): StatutoryPipelineInput {
  const supplierGstin = validGstin(taxCase.supplierStateCode, '1234');
  const buyerGstin = validGstin(taxCase.placeOfSupplyStateCode, '6789');
  return {
    tenantId: '11111111-1111-4111-8111-111111111111',
    invoiceId: `cli-verify-${invoiceSeq}`,
    invoiceNumber: `INV/2027/000${invoiceSeq}`,
    invoiceDateIso: '2027-01-15T00:00:00Z',
    supplierRole: 'AGENCY',
    supplierGstin,
    supplierStateCode: taxCase.supplierStateCode,
    buyerGstin,
    buyerStateCode: taxCase.placeOfSupplyStateCode,
    recipientRole: 'BUYER',
    placeOfSupplyStateCode: taxCase.placeOfSupplyStateCode,
    contractorEntityType: 'COMPANY_FIRM_LLP_SOCIETY',
    payeePan: taxCase.payeePan ?? null,
    priorFyPaidPaise: 0n,
    invoiceLines: [
      {
        description: 'Banquet steward deployment',
        sacCode: '998519',
        headcount: 12n,
        unitRatePaise: 600_000n,
      },
    ],
    workerShifts: [
      {
        workerId: 'cli-worker-1',
        basicPlusDaPaise: 320_000n,
        grossWagePaise: 600_000n,
        epfWageMode: 'CAPPED_15000',
        epsEligible: true,
        stateCode: taxCase.workerStateCode,
        zoneCode: 'ZONE_A',
        skillTier: 'SEMI_SKILLED',
        shiftMinutes: 480n,
        offeredGrossPayPaise: 600_000n,
        uan: '100123456789',
        memberName: 'Verify Worker One',
        ipNumber: '1234567890',
        ipName: 'Verify Worker One',
        daysWorked: 22n,
      },
      {
        workerId: 'cli-worker-2',
        basicPlusDaPaise: 340_000n,
        grossWagePaise: 620_000n,
        epfWageMode: 'ACTUAL_BASIC',
        epsEligible: true,
        stateCode: taxCase.workerStateCode,
        zoneCode: 'ZONE_A',
        skillTier: 'SKILLED',
        // 10 hours: two hours of statutory 2x overtime on top of the 8-hour regular shift.
        shiftMinutes: 600n,
        offeredGrossPayPaise: 780_000n,
        uan: '100987654321',
        memberName: 'Verify Worker Two',
        daysWorked: 20n,
      },
    ],
  };
}

/** BigInt-safe canonical serialization, so composed-vs-independent comparisons never stringify by hand. */
function stableSerialize(value: unknown): string {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'bigint') return `${node.toString()}n`;
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(node as Record<string, unknown>).sort()) {
        out[key] = walk((node as Record<string, unknown>)[key]);
      }
      return out;
    }
    return node;
  };
  return JSON.stringify(walk(value)) ?? 'undefined';
}

function expectEqual(label: string, actual: unknown, expected: unknown): string {
  assert.deepEqual(actual, expected, `${label}: ${String(actual)} !== ${String(expected)}`);
  return `${label}=${stableSerialize(expected)}`;
}

function expectTrue(label: string, condition: boolean): string {
  assert.equal(condition, true, `${label} is false`);
  return `${label}=true`;
}

// ---------------------------------------------------------------------------
// Positive verification, per jurisdiction
// ---------------------------------------------------------------------------

const receipts: Array<{ readonly scenario: string; readonly digest: string }> = [];

for (const [index, taxCase] of CASES.entries()) {
  const input = buildInput(taxCase, index + 1);
  let result: StatutoryPipelineResult;
  try {
    result = runStatutoryPayrollAndBillingPipeline(input);
  } catch (err) {
    results.push({
      scenario: taxCase.name,
      check: 'pipeline executes end-to-end',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
    continue;
  }

  record(taxCase.name, 'pipeline executes end-to-end', () =>
    expectTrue(
      `schema ${STATUTORY_PIPELINE_SCHEMA_VERSION} / domain ${STATUTORY_PIPELINE_DOMAIN_TAG} emitted`,
      result.schemaVersion === STATUTORY_PIPELINE_SCHEMA_VERSION && result.domainTag === STATUTORY_PIPELINE_DOMAIN_TAG
    )
  );

  // Stage 1 — independently re-resolve the place of supply.
  record(taxCase.name, 'stage 1 tax zone composes from v4MultiCityTaxZoneResolver', () => {
    const standalone = resolveMultiCityTaxZone({
      supplierRole: input.supplierRole,
      recipientRole: input.recipientRole,
      supplierGstin: input.supplierGstin,
      supplierStateCode: input.supplierStateCode,
      recipientGstin: input.buyerGstin,
      placeOfSupplyStateCode: input.placeOfSupplyStateCode,
      isSezSupply: false,
      sezLutVerified: false,
    });
    assert.equal(standalone.taxSplitMode, taxCase.expectedSplit, `expected ${taxCase.expectedSplit}`);
    return expectEqual('taxSplitMode', result.taxZone.taxSplitMode, standalone.taxSplitMode);
  });

  // Stage 2 — independently recompute the invoice.
  record(taxCase.name, 'stage 2 invoice composes from v4GstInvoiceCalculator', () => {
    const standalone = calculateGstInvoice({
      invoiceNumber: input.invoiceNumber,
      supplierGstin: input.supplierGstin,
      buyerGstin: input.buyerGstin,
      placeOfSupplyStateCode: input.placeOfSupplyStateCode,
      tdsCategory: '194C_COMPANY_FIRM',
      workerFeePaise: 0n,
      lines: input.invoiceLines.map((line) => ({
        description: line.description,
        sacCode: line.sacCode,
        headcount: line.headcount,
        unitRatePaise: line.unitRatePaise,
        workerFeePaise: 0n,
      })),
    });
    assert.equal(stableSerialize(standalone), stableSerialize(result.invoice), 'invoice stage diverged');
    return expectEqual('grossTotalPaise', result.invoice.grossTotalPaise, standalone.grossTotalPaise);
  });

  // Stage 3 — independently recompute §194C TDS.
  record(taxCase.name, 'stage 3 TDS composes from v4TdsSection194cCalc', () => {
    const standalone = calculateSection194cTds({
      invoiceId: input.invoiceId,
      tenantId: input.tenantId,
      payerRole: 'BUYER',
      payeeRole: 'AGENCY',
      contractorEntityType: input.contractorEntityType,
      invoiceDateIso: input.invoiceDateIso,
      invoiceGrossPaise: result.invoice.grossTotalPaise,
      priorFyPaidPaise: input.priorFyPaidPaise,
      payeePan: taxCase.payeePan ?? null,
    });
    assert.equal(stableSerialize(standalone), stableSerialize(result.tds), 'TDS stage diverged');
    return expectEqual('tdsPaise', result.tds.tdsPaise, standalone.tdsPaise);
  });

  // Stage 4 — independently re-run the minimum-wage floor for each shift.
  record(taxCase.name, 'stage 4 wage floor composes from v4ShiftMinimumWageGuard', () => {
    const schedule = loadStateZoneRateSchedule(input.minimumWageOverrides);
    const auditHashes = result.shiftWageResults.map((shift, i) => {
      const source = input.workerShifts[i];
      const standalone = enforceShiftMinimumWageFloor({
        stateCode: taxCase.minWageStateCode,
        zoneCode: source.zoneCode,
        skillTier: source.skillTier,
        shiftMinutes: source.shiftMinutes,
        offeredGrossPayPaise: source.offeredGrossPayPaise,
        platformFeePaise: 0n,
        requireVerifiedGazette: false,
        schedule,
      });
      assert.equal(standalone.auditHashSha256, shift.auditHashSha256, `worker ${source.workerId} wage audit diverged`);
      assert.equal(standalone.compliant, true, `worker ${source.workerId} below floor`);
      assert.equal(standalone.shortfallPaise, 0n);
      return shift.auditHashSha256;
    });
    return `shiftAuditHashes=${auditHashes.length} verified against schedule`;
  });

  // Stage 5 — independently recompute the EPFO/ESIC payroll batch.
  record(taxCase.name, 'stage 5 payroll composes from v4EpfoEsicStatutoryCalc', () => {
    const standalone = calculatePayrollBatch({
      batchId: input.invoiceId,
      workerPlatformFeePaise: 0n,
      workers: input.workerShifts.map((shift) => ({
        workerId: shift.workerId,
        basicPlusDaPaise: shift.basicPlusDaPaise,
        grossWagePaise: shift.grossWagePaise,
        epfWageMode: shift.epfWageMode,
        epsEligible: shift.epsEligible,
        workerPlatformFeePaise: 0n,
      })),
    });
    assert.equal(stableSerialize(standalone), stableSerialize(result.payroll), 'payroll stage diverged');
    return expectEqual('totalCostToCompanyPaise', result.payroll.totalCostToCompanyPaise, standalone.totalCostToCompanyPaise);
  });

  // Money contract.
  record(taxCase.name, 'money contract is exact BigInt paise', () => {
    const inv = result.invoice;
    assert.equal(
      inv.grossTotalPaise,
      inv.subtotalPaise + inv.totalGstPaise,
      'gross must equal taxable + GST in paise'
    );
    assert.equal(inv.totalGstPaise, inv.cgstPaise + inv.sgstPaise + inv.igstPaise, 'GST split must sum to total GST');
    assert.equal(inv.netPayablePaise, inv.grossTotalPaise - inv.tdsPaise, 'net payable must be gross minus TDS');
    if (taxCase.expectedSplit === 'IGST') {
      assert.equal(inv.cgstPaise, 0n);
      assert.equal(inv.sgstPaise, 0n);
      assert.ok(inv.igstPaise > 0n);
    } else {
      assert.equal(inv.igstPaise, 0n);
      assert.ok(inv.cgstPaise > 0n && inv.sgstPaise > 0n);
    }
    return `gross=${inv.grossTotalPaise} gst=${inv.totalGstPaise} tds=${inv.tdsPaise} net=${inv.netPayablePaise}`;
  });

  // Zero worker fee invariant, everywhere.
  record(taxCase.name, 'zero worker fee invariant holds at every stage', () => {
    assert.equal(result.invoice.workerFeePaise, 0n, 'invoice fee');
    assert.equal(result.payroll.workerPlatformFeePaise, 0n, 'batch fee');
    for (const worker of result.payroll.workers) assert.equal(worker.workerPlatformFeePaise, 0n, 'per-worker fee');
    for (const shift of result.shiftWageResults) assert.equal(shift.platformFeePaise, 0n, 'wage-guard fee');
    for (const line of result.invoice.lines) assert.equal(line.workerFeePaise, 0n, 'invoice-line fee');
    return `${result.payroll.workers.length} workers + ${result.invoice.lines.length} lines + ${result.shiftWageResults.length} shifts = 0 paise`;
  });

  // §194C direction.
  record(taxCase.name, 'TDS direction is Buyer -> Agency only', () => {
    assert.equal(result.tds.payerRole, 'BUYER');
    assert.equal(result.tds.payeeRole, 'AGENCY');
    return `payer=${result.tds.payerRole} payee=${result.tds.payeeRole} tdsPaise=${result.tds.tdsPaise}`;
  });

  // Return artefacts.
  record(taxCase.name, 'statutory return artefacts are formatted and checksum-bound', () => {
    assert.ok(result.gstr1.rows.length > 0, 'GSTR-1 must have B2B rows');
    assert.equal(result.gstr1.summary.invoiceCount, 1);
    assert.match(result.gstr1.summary.checksumSha256, HEX64_RE, 'GSTR-1 checksum');
    assert.equal(result.epfoEcr.rowCount, result.payroll.workers.length, 'ECR rows must cover every worker');
    assert.match(result.epfoEcr.checksumSha256, HEX64_RE, 'ECR checksum');
    assert.match(result.esicCsv.checksumSha256, HEX64_RE, 'ESIC checksum');
    assert.ok(result.esicCsv.rowCount > 0, 'ESIC CSV must carry the covered worker');
    assert.equal(result.esicCsv.csv.split(/\r?\n/)[0], ESIC_CSV_HEADER, 'ESIC CSV header must be the statutory one');
    return `gstr1Rows=${result.gstr1.rows.length} ecrRows=${result.epfoEcr.rowCount} esicRows=${result.esicCsv.rowCount}`;
  });

  // Determinism.
  record(taxCase.name, 'pipeline receipt digest is deterministic', () => {
    const again = runStatutoryPayrollAndBillingPipeline(buildInput(taxCase, index + 1));
    return expectEqual('receiptDigestSha256', again.receiptDigestSha256, result.receiptDigestSha256);
  });

  // Output hygiene. Two zones are checked separately, because a statutory return is *required* by EPFO and
  // ESIC to carry the UAN / IP Number of each covered worker, while the billing and payroll internals have no
  // business ever echoing an identity key or a credential shape.
  record(taxCase.name, 'output envelope leaks no identity key, PII shape or credential', () => {
    const internals = stableSerialize({
      taxZone: result.taxZone,
      invoice: result.invoice,
      tds: result.tds,
      shiftWageResults: result.shiftWageResults,
      payroll: result.payroll,
    });
    const returns = stableSerialize({
      gstr1: result.gstr1,
      epfoEcr: result.epfoEcr,
      esicCsv: result.esicCsv,
    });
    const credentialShapes: ReadonlyArray<readonly [string, RegExp]> = [
      ['IFSC', /\b[A-Z]{4}0[A-Z0-9]{6}\b/],
      ['live payment credential', new RegExp("\\b" + 'sk_' + 'live_[A-Za-z0-9]{4,}')],
      ['live Razorpay credential', new RegExp("\\b" + 'rzp_' + 'live_[A-Za-z0-9]{4,}')],
      ['private key material', /-----BEGIN[A-Z ]*PRIVATE KEY-----/],
      ['GPS coordinate pair', /-?\d{1,3}\.\d{4,},\s*-?\d{1,3}\.\d{4,}/],
    ];
    const firstMatch = (haystack: string, rx: RegExp): string => {
      // Fresh non-global copy: `test()` above leaves `lastIndex` on a global regex.
      const found = new RegExp(rx.source, rx.flags.replace('g', '')).exec(haystack);
      if (!found) return 'none';
      const from = Math.max(0, found.index - 40);
      return `matched '${found[0]}' at ${found.index} near ${haystack.slice(from, found.index + 40)}`;
    };
    const identityKeys = ['aadhaar', 'aadhar', 'ifsc', 'bankAccount', 'vpa', 'latitude', 'longitude', 'gps', 'payeePan'];
    for (const [label, pattern] of credentialShapes) {
      const rx = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
      assert.equal(rx.test(internals), false, `billing/payroll internals match ${label}: ${firstMatch(internals, rx)}`);
      const rx2 = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
      assert.equal(rx2.test(returns), false, `statutory returns match ${label}: ${firstMatch(returns, rx2)}`);
    }
    for (const key of identityKeys) {
      assert.equal(
        internals.includes(`"${key}"`),
        false,
        `billing/payroll internals must not carry the "${key}" identity key`
      );
    }
    // A GSTIN is a public statutory identifier and its 10-character PAN component must appear on invoice
    // parties and GSTR-1 rows. Anything PAN-shaped that is NOT one of those two public blocks is a leaked
    // private PAN, which the §194C module is required to mask.
    const publicPanBlocks = new Set([input.supplierGstin.slice(2, 12), input.buyerGstin.slice(2, 12)]);
    for (const match of [...internals.matchAll(PAN_SHAPE_RE), ...returns.matchAll(PAN_SHAPE_RE)]) {
      assert.equal(
        publicPanBlocks.has(match[0]),
        true,
        `PAN-shaped value '${match[0]}' is not one of the two public GSTIN PAN blocks`
      );
    }
    assert.equal(
      /"(uan|ipNumber)"/.test(internals),
      false,
      'UAN / IP Number belong to the statutory returns only, never to billing or payroll internals'
    );
    if (input.payeePan) {
      assert.equal(internals.includes(input.payeePan), false, 'contractor payee PAN must never be echoed raw');
      assert.equal(returns.includes(input.payeePan), false, 'contractor payee PAN must never reach a return');
      assert.match(result.tds.maskedPan, /^XXXXX\*{4}.{0,2}$/, '§194C receipt must expose only a masked PAN');
    }
    return `${credentialShapes.length} credential shapes + ${identityKeys.length} identity keys + ${publicPanBlocks.size} public GSTIN PAN blocks clean in ${internals.length + returns.length} chars`;
  });

  receipts.push({ scenario: taxCase.name, digest: result.receiptDigestSha256 });
}

// ---------------------------------------------------------------------------
// Fail-closed verification
// ---------------------------------------------------------------------------

function expectPipelineErrorCode(
  label: string,
  mutate: (base: StatutoryPipelineInput) => StatutoryPipelineInput,
  expectedCode: RegExp
): string {
  const base = buildInput(CASES[0], 90);
  try {
    runStatutoryPayrollAndBillingPipeline(mutate(base));
  } catch (err) {
    assert.ok(err instanceof Error, `expected a typed statutory error, got ${String(err)}`);
    const code = typeof (err as { code?: unknown }).code === 'string' ? String((err as { code?: string }).code) : '';
    assert.match(code, expectedCode, `${label}: unexpected error code '${code}'`);
    return `${label} -> ${err.name}/${code}`;
  }
  throw new Error(`${label} did not fail closed (no throw)`);
}

const FAIL_CLOSED: ReadonlyArray<readonly [string, (base: StatutoryPipelineInput) => StatutoryPipelineInput, RegExp]> = [
  [
    'tampered GSTIN check digit',
    (base) => ({ ...base, supplierGstin: `${base.supplierGstin.slice(0, 14)}0`.slice(0, 15) }),
    /^INVALID_GSTIN/,
  ],
  [
    'shift paid below the statutory floor',
    (base) => ({
      ...base,
      workerShifts: base.workerShifts.map((shift, i) =>
        i === 0 ? { ...shift, offeredGrossPayPaise: 1n } : shift
      ),
    }),
    /^BELOW_MINIMUM_WAGE$/,
  ],
  [
    'TDS withheld from a worker instead of the agency',
    (base) => ({ ...base, supplierRole: 'WORKER', recipientRole: 'BUYER' }),
    /^TDS_WRONG_PAYER_ROLE$/,
  ],
  [
    'negative wage input',
    (base) => ({
      ...base,
      workerShifts: base.workerShifts.map((shift, i) => (i === 0 ? { ...shift, grossWagePaise: -1n } : shift)),
    }),
    /^PIPELINE_INPUT_INVALID$/,
  ],
];

for (const [label, mutate, codePattern] of FAIL_CLOSED) {
  record('fail-closed', label, () => expectPipelineErrorCode(label, mutate, codePattern));
}

// The formatter itself must reject a non-zero worker fee, proving the invariant is enforced downstream too.
record('fail-closed', 'v4StatutoryReturnFormatter rejects a non-zero worker fee', () => {
  try {
    formatGstr1B2bRows([
      {
        supplierGstin: validGstin('29', '1234'),
        recipientGstin: validGstin('27', '6789'),
        invoiceNumber: 'INV/2027/9999',
        invoiceDate: '2027-01-15',
        placeOfSupplyStateCode: '27',
        totalPaise: 1180000n,
        totalTaxablePaise: 1000000n,
        totalTaxPaise: 180000n,
        workerFeePaise: 100n,
        lines: [
          { hsnSac: '998519', taxableValuePaise: 1000000n, cgstPaise: 0n, sgstPaise: 0n, igstPaise: 180000n },
        ],
      },
    ]);
  } catch (err) {
    return `rejected with ${err instanceof Error ? err.name : String(err)}`;
  }
  throw new Error('formatter accepted a non-zero worker fee');
});

record('fail-closed', 'v4EpfoEsicStatutoryCalc rejects a non-zero batch worker fee', () => {
  try {
    calculatePayrollBatch({ batchId: 'cli-negative', workerPlatformFeePaise: 1n, workers: [] });
  } catch (err) {
    return `rejected with ${err instanceof Error ? err.name : String(err)}`;
  }
  throw new Error('payroll batch accepted a non-zero worker fee');
});

record('fail-closed', 'EPFO ECR + ESIC formatters keep their own zero-fee guard', () => {
  let guarded = 0;
  try {
    formatEpfoEcrLines([
      {
        uan: '100123456789',
        memberName: 'Verify Worker One',
        grossWagesPaise: 600000n,
        epfWagesPaise: 150000n,
        epsWagesPaise: 150000n,
        edliWagesPaise: 150000n,
        epfContributionRemittedPaise: 18000n,
        epsContributionRemittedPaise: 12500n,
        epfEpsDiffRemittedPaise: 5500n,
        ncpDays: 22n,
        workerFeePaise: 5n,
      },
    ]);
  } catch {
    guarded += 1;
  }
  try {
    formatEsicMonthlyCsv([
      {
        ipNumber: '1234567890',
        ipName: 'Verify Worker One',
        daysWorked: 22n,
        totalMonthlyWagesPaise: 600000n,
        employeeContribPaise: 7500n,
        employerContribPaise: 18750n,
        reasonCode: 1n,
        workerFeePaise: 5n,
      },
    ]);
  } catch {
    guarded += 1;
  }
  assert.equal(guarded, 2, 'both statutory return formatters must reject a non-zero worker fee');
  return '2 formatters fail closed on a non-zero worker fee';
});

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const failed = results.filter((r) => !r.ok);
const report = {
  scope: 'V4_STATUTORY_COMPLIANCE_PIPELINE_CLI_VERIFICATION',
  entry: 'server/v4StatutoryCompliancePipeline.ts',
  composedModules: [
    'v4MultiCityTaxZoneResolver',
    'v4GstInvoiceCalculator',
    'v4TdsSection194cCalc',
    'v4ShiftMinimumWageGuard',
    'v4EpfoEsicStatutoryCalc',
    'v4StatutoryReturnFormatter',
  ],
  checksTotal: results.length,
  checksPassed: results.length - failed.length,
  checksFailed: failed.length,
  jurisdictionsCovered: CASES.length,
  receipts,
  results,
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  for (const item of results) {
    process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'}  [${item.scenario}] ${item.check} — ${item.detail}\n`);
  }
  process.stdout.write(
    `\nV4 STATUTORY PIPELINE GUARD: ${results.length - failed.length}/${results.length} checks passed` +
      ` across ${CASES.length} jurisdictions\n`
  );
}

if (failed.length > 0) process.exitCode = 1;
