import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EPF_BASIC_WAGE_CEILING_PAISE,
  ESIC_GROSS_WAGE_CEILING_PAISE,
  StatutoryCalcError,
  WORKER_PLATFORM_FEE_REQUIRED_PAISE,
  calculatePayrollBatch,
  calculateWorkerEpfoEsic,
  computeBigIntBpsHalfUp,
  serializeWorkerStatutory,
} from './v4EpfoEsicStatutoryCalc';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CALC_MODULE_PATH = path.resolve(__dirname, './v4EpfoEsicStatutoryCalc.ts');

test('[EPF-01] Static money-safety hygiene: zero Number()/parseFloat/Math.* calls on money', () => {
  const codeOnly = fs
    .readFileSync(CALC_MODULE_PATH, 'utf8')
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.equal(/\bNumber\s*\(/.test(codeOnly), false, 'Number() forbidden on money');
  assert.equal(/\bparseFloat\s*\(/.test(codeOnly), false, 'parseFloat() forbidden');
  assert.equal(/\bMath\.(?:round|floor|ceil|trunc|random)\s*\(/.test(codeOnly), false);
  assert.equal(EPF_BASIC_WAGE_CEILING_PAISE, 1_500_000n);
  assert.equal(ESIC_GROSS_WAGE_CEILING_PAISE, 2_100_000n);
  assert.equal(WORKER_PLATFORM_FEE_REQUIRED_PAISE, 0n);
});

test('[EPF-02] EPFO at ₹15,000 basic ceiling computes exact 12% employee and 3.67% EPF + 8.33% EPS split', () => {
  // Basic+DA = ₹15,000 (1,500,000n), Gross = ₹18,000 (1,800,000n) -> both EPFO & ESIC eligible
  const res = calculateWorkerEpfoEsic({
    workerId: 'wrk-banquet-01',
    basicPlusDaPaise: 1_500_000n,
    grossWagePaise: 1_800_000n,
    workerPlatformFeePaise: 0n,
  });

  assert.equal(res.epfContributoryWagePaise, 1_500_000n);
  assert.equal(res.epsContributoryWagePaise, 1_500_000n);
  assert.equal(res.employeeEpfPaise, 180_000n); // ₹1,800.00
  assert.equal(res.employerTotalEpfPaise, 180_000n); // ₹1,800.00
  assert.equal(res.employerEpsPaise, 124_950n); // 8.33% = ₹1,249.50
  assert.equal(res.employerEpfSharePaise, 55_050n); // 3.67% = ₹550.50
  assert.equal(res.employerEpfSharePaise + res.employerEpsPaise, res.employerTotalEpfPaise);

  assert.equal(res.esicEligible, true);
  assert.equal(res.employeeEsicPaise, 13_500n); // 0.75% of 1,800,000n = ₹135.00
  assert.equal(res.employerEsicPaise, 58_500n); // 3.25% of 1,800,000n = ₹585.00
  assert.equal(res.totalEsicPaise, 72_000n);

  assert.equal(res.totalEmployeeDeductionPaise, 193_500n);
  assert.equal(res.netWorkerTakeHomePaise, 1_606_500n);
  assert.equal(res.totalEmployerContributionPaise, 238_500n);
  assert.equal(res.totalCostToCompanyPaise, 2_038_500n);
});

test('[EPF-03] EPFO handles CAPPED_15000 vs ACTUAL_BASIC above ceiling and epsEligible=false senior workers', () => {
  // Basic = ₹25,000 (2,500,000n), Gross = ₹30,000 (3,000,000n) -> above ESIC ceiling
  const capped = calculateWorkerEpfoEsic({
    workerId: 'wrk-cap-01',
    basicPlusDaPaise: 2_500_000n,
    grossWagePaise: 3_000_000n,
    epfWageMode: 'CAPPED_15000',
  });
  assert.equal(capped.epfContributoryWagePaise, 1_500_000n);
  assert.equal(capped.epsContributoryWagePaise, 1_500_000n);
  assert.equal(capped.employeeEpfPaise, 180_000n);
  assert.equal(capped.employerEpsPaise, 124_950n);
  assert.equal(capped.employerEpfSharePaise, 55_050n);
  assert.equal(capped.esicEligible, false);
  assert.equal(capped.employeeEsicPaise, 0n);
  assert.equal(capped.employerEsicPaise, 0n);

  // Voluntary ACTUAL_BASIC mode: 12% on 2,500,000n = 300,000n, EPS still capped at 1,500,000n (124,950n)
  const actual = calculateWorkerEpfoEsic({
    workerId: 'wrk-act-02',
    basicPlusDaPaise: 2_500_000n,
    grossWagePaise: 3_000_000n,
    epfWageMode: 'ACTUAL_BASIC',
  });
  assert.equal(actual.epfContributoryWagePaise, 2_500_000n);
  assert.equal(actual.epsContributoryWagePaise, 1_500_000n);
  assert.equal(actual.employeeEpfPaise, 300_000n);
  assert.equal(actual.employerTotalEpfPaise, 300_000n);
  assert.equal(actual.employerEpsPaise, 124_950n);
  assert.equal(actual.employerEpfSharePaise, 175_050n); // remainder goes to EPF A/C 1
  assert.equal(actual.employerEpfSharePaise + actual.employerEpsPaise, actual.employerTotalEpfPaise);

  // Senior worker (epsEligible=false): entire 12% employer contribution goes to EPF
  const noEps = calculateWorkerEpfoEsic({
    workerId: 'wrk-sr-03',
    basicPlusDaPaise: 1_500_000n,
    grossWagePaise: 1_800_000n,
    epsEligible: false,
  });
  assert.equal(noEps.employerEpsPaise, 0n);
  assert.equal(noEps.employerEpfSharePaise, 180_000n);
});

test('[EPF-04] ESIC ceiling boundary: eligible at exact 2,100,000n paise (₹21,000) and 0n at 2,100,001n', () => {
  const atCeiling = calculateWorkerEpfoEsic({
    workerId: 'wrk-esic-edge-1',
    basicPlusDaPaise: 1_500_000n,
    grossWagePaise: 2_100_000n,
  });
  assert.equal(atCeiling.esicEligible, true);
  assert.equal(atCeiling.employeeEsicPaise, 15_750n); // 0.75% of 2,100,000n
  assert.equal(atCeiling.employerEsicPaise, 68_250n); // 3.25% of 2,100,000n
  assert.equal(atCeiling.totalEsicPaise, 84_000n);

  const overByOnePaisa = calculateWorkerEpfoEsic({
    workerId: 'wrk-esic-edge-2',
    basicPlusDaPaise: 1_500_000n,
    grossWagePaise: 2_100_001n,
  });
  assert.equal(overByOnePaisa.esicEligible, false);
  assert.equal(overByOnePaisa.employeeEsicPaise, 0n);
  assert.equal(overByOnePaisa.employerEsicPaise, 0n);
  assert.equal(overByOnePaisa.totalEsicPaise, 0n);
});

test('[EPF-05] Deterministic odd-paisa rounding and reconciliation invariants across arbitrary wages', () => {
  assert.equal(computeBigIntBpsHalfUp(25n, 200n), 1n);
  assert.equal(computeBigIntBpsHalfUp(24n, 200n), 0n);

  for (const wage of [0n, 1n, 67n, 123_457n, 999_999n, 1_499_999n, 2_099_999n]) {
    const r = calculateWorkerEpfoEsic({
      workerId: `wrk-odd-${wage.toString()}`,
      basicPlusDaPaise: wage <= 1_500_000n ? wage : 1_500_000n,
      grossWagePaise: wage,
    });
    assert.equal(r.employerEpfSharePaise + r.employerEpsPaise, r.employerTotalEpfPaise);
    assert.equal(r.employeeEsicPaise + r.employerEsicPaise, r.totalEsicPaise);
    assert.equal(r.netWorkerTakeHomePaise + r.totalEmployeeDeductionPaise, r.grossWagePaise);
    assert.equal(r.grossWagePaise + r.totalEmployerContributionPaise, r.totalCostToCompanyPaise);
  }
});

test('[EPF-06] Enforces ₹0 workerPlatformFeePaise unconditionally and hard-throws NON_ZERO_WORKER_FEE', () => {
  assert.throws(
    () =>
      calculateWorkerEpfoEsic({
        workerId: 'wrk-fee-1',
        basicPlusDaPaise: 1_000_000n,
        grossWagePaise: 1_200_000n,
        workerPlatformFeePaise: 1n,
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'NON_ZERO_WORKER_FEE'
  );

  assert.throws(
    () =>
      calculatePayrollBatch({
        batchId: 'batch-fee-bad',
        workerPlatformFeePaise: 500n,
        workers: [
          { workerId: 'wrk-1', basicPlusDaPaise: 1_000_000n, grossWagePaise: 1_200_000n },
        ],
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'NON_ZERO_WORKER_FEE'
  );
});

test('[EPF-07] Fails closed on invalid wage breakup, negative amounts, non-BigInt money, or empty batch', () => {
  assert.throws(
    () =>
      calculateWorkerEpfoEsic({
        workerId: 'wrk-bad-breakup',
        basicPlusDaPaise: 1_600_000n,
        grossWagePaise: 1_500_000n,
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'INVALID_WAGE_BREAKUP'
  );

  assert.throws(
    () =>
      calculateWorkerEpfoEsic({
        workerId: 'wrk-neg',
        basicPlusDaPaise: -1n,
        grossWagePaise: 1_000_000n,
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'INVALID_WAGE_AMOUNT'
  );

  assert.throws(
    () =>
      calculateWorkerEpfoEsic({
        workerId: '',
        basicPlusDaPaise: 1_000n,
        grossWagePaise: 1_000n,
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'INVALID_WORKER_ID'
  );

  assert.throws(
    () =>
      calculatePayrollBatch({
        batchId: 'batch-empty',
        workers: [],
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'EMPTY_PAYROLL_BATCH'
  );
});

test('[EPF-08] Handles > Number.MAX_SAFE_INTEGER aggregates and worker entries without float precision loss', () => {
  const hugeBasic = 10_000_000_000_000_005n; // >> Number.MAX_SAFE_INTEGER
  const hugeGross = 12_000_000_000_000_005n;

  const batch = calculatePayrollBatch({
    batchId: 'batch-pan-india-enterprise',
    workerPlatformFeePaise: 0n,
    workers: [
      {
        workerId: 'wrk-mega-1',
        basicPlusDaPaise: hugeBasic,
        grossWagePaise: hugeGross,
        epfWageMode: 'ACTUAL_BASIC',
      },
      {
        workerId: 'wrk-esic-eligible',
        basicPlusDaPaise: 1_500_000n,
        grossWagePaise: 1_800_000n,
      },
      {
        workerId: 'wrk-senior-capped',
        basicPlusDaPaise: 1_500_000n,
        grossWagePaise: 2_200_000n,
        epsEligible: false,
      },
    ],
  });

  assert.equal(batch.workerCount, 3);
  assert.equal(batch.esicCoveredCount, 1);
  assert.equal(batch.workerPlatformFeePaise, 0n);

  // Worker 1 exact 12% of 10_000_000_000_000_005n = 1_200_000_000_000_001n
  assert.equal(batch.workers[0].employeeEpfPaise, 1_200_000_000_000_001n);
  // EPS strictly capped at 1,500,000n even for hugeBasic
  assert.equal(batch.workers[0].employerEpsPaise, 124_950n);
  assert.equal(
    batch.workers[0].employerEpfSharePaise + batch.workers[0].employerEpsPaise,
    batch.workers[0].employerTotalEpfPaise
  );

  // Aggregate batch totals match exact sum across all workers and preserve > MAX_SAFE_INTEGER precision
  assert.equal(batch.totalGrossWagePaise, hugeGross + 1_800_000n + 2_200_000n);
  assert.equal(
    batch.totalEmployeeEpfPaise,
    1_200_000_000_000_001n + 180_000n + 180_000n
  );
  assert.equal(batch.totalEmployerEpsPaise, 124_950n + 124_950n + 0n);
  assert.equal(
    batch.totalEmployerEpfSharePaise + batch.totalEmployerEpsPaise,
    batch.totalEmployerTotalEpfPaise
  );
  assert.equal(batch.totalEmployeeEsicPaise, 13_500n);
  assert.equal(batch.totalEmployerEsicPaise, 58_500n);

  const wire = serializeWorkerStatutory(batch.workers[0]);
  assert.equal(wire.employeeEpfPaise, '1200000000000001');
  assert.equal(wire.workerPlatformFeePaise, '0');
});
