# Minimum-Wage Zone Matrix & Legal Cutover Gate

Specification for `server/v4ShiftMinimumWageGuard.ts`.

## 1. Hospitality Skill Tiers

| Skill Tier | Typical Hospitality Roles | Base Shift Basis | Overtime Multiplier (`>9h/day` or `>48h/wk`) | Worker Fee |
| --- | --- | --- | --- | --- |
| `UNSKILLED` | Banquet runners, utility/kitchen helpers, loaders | `480n` min (8h) | `2x` pro-rata (`BigInt` ceiling paise) | `0n` (₹0 forever) |
| `SEMI_SKILLED` | Stewards, housekeeping attendants, pantry prep | `480n` min (8h) | `2x` pro-rata (`BigInt` ceiling paise) | `0n` (₹0 forever) |
| `SKILLED` | Buffet/tandoor cooks, bartenders, front-desk hosts | `480n` min (8h) | `2x` pro-rata (`BigInt` ceiling paise) | `0n` (₹0 forever) |
| `HIGHLY_SKILLED` | Sous chefs, banquet captains, lead event coordinators | `480n` min (8h) | `2x` pro-rata (`BigInt` ceiling paise) | `0n` (₹0 forever) |

## 2. Deterministic Floor & Overtime Rules
- **INR `BigInt` Paise Only**: All wages, fees, shortfalls, and shift durations (`shiftMinutes`, `priorWeeklyMinutes`) are strict `bigint` integers; floats, `NaN`, zero, and negative values fail closed.
- **Worker-Favorable Ceiling Rounding**: Pro-rata minimums use integer ceiling division (`ceilDivBigInt(dailyBase * minutes, 480n)`) so a shift floor never rounds down by even `1n` paisa.
- **Non-Overlapping Daily + Weekly 2x Overtime**: Any minute above `540n` min/day (`9h`) or pushing weekly cumulative hours above `2880n` min/week (`48h`) is priced at `2x` without double-counting overlapping boundaries.
- **₹0 Worker Fee Invariant**: `platformFeePaise !== 0n` fails immediately with `WORKER_FEE_FORBIDDEN`.

## 3. Honest Legal-Review Gate (Pre-Production Requirement)
- Built-in baseline schedules (`AP`, `TS`, `MH`, `KA`, `DL`) carry **`gazetteVerified: false`** and emit `GAZETTE_RATE_UNVERIFIED_REQUIRES_LEGAL_REVIEW` on every evaluation.
- `loadStateZoneRateSchedule` refuses to mark an override `gazetteVerified: true` unless an explicit `gazetteNotificationRef` (`>= 6` chars) is supplied.
- **Production Cutover Gate**: Set `requireVerifiedGazette: true` in production scheduling/payout guards after legal/compliance loads current State Labour Department Minimum Wages notifications (including VDA updates and zone classifications) per operating state.
