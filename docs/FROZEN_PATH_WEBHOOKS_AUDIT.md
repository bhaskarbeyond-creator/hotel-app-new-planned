# FROZEN PATH AND WEBHOOKS FORENSIC AUDIT (read-only)

Scope: read-only forensic record. This change adds only this document and its
exact-blob pin in scripts/audit-inherited-exact-blobs.json. No file under server/,
src/, db/, ui-kit/ and no protected blob is edited.

Frozen base commit : 5e29188d7360c474ee6d28c586437440b611f923
Branch             : arena/3171e3d4-hotel-app-new-planned (HEAD at audit: 70acbf1)
Base actually fetched for origin/audit/v4-isolated-slices: 917e5f88a4d38ed2e05fe5924b7d7eb25beb5c1f
(the requested 242049e was not the fetched tip)

## 1. How the frozen-path gate decides

- FROZEN_PATHS (scripts/check-ui-rollout-gates.mjs:378-387) = ui-kit/, server/, db/,
  package.json, package-lock.json, .env.example, docs/, metadata.json (8 entries).
- isDisallowedFrozenPath (443-458) returns allowed only when the path is in
  V4_08A1_ALLOWED_PATHS, or when it has an exact-blob pin (audit-inherited-exact-blobs.json,
  else R1_R5_EXACT_BLOBS) equal to git hash-object of the current file. Line 445: no pin
  at all -> disallowed; pin present but different -> disallowed.
- Working-tree check (489-508) fails with "Frozen paths have disallowed working-tree
  modifications".
- HEAD check (511-527) fails at line 530 with "Frozen paths modified relative to
  <resolvedBaseCommit>".
- Base resolution (459-488): merge-base with GITHUB_BASE_REF, else merge-base with
  origin/main, else HEAD~1. Resolved base for this audit: 5e29188.

## 2. Exact server/ files frozen relative to 5e29188

| file | blob @5e29188 | blob @HEAD | exact-blob pin | frozen status |
|---|---|---|---|---|
| server/webhooks.ts | c25d886e1ec2cdc2375f83b2ebe5846fc5eaac6c | c25d886e1ec2cdc2375f83b2ebe5846fc5eaac6c | none | frozen, unpinned: must stay byte-identical to base |
| server/pg.integration.test.ts | df94b6a5683696cc3b4f77bae2c99629cb1b8b09 | 2271602ece79bdb68ff5fd52c54db33e0b21f25a | 2271602e, matches | frozen, pinned |
| server/waveCCanonicalEffectsA.pg16.test.ts | absent at base | deaf0c09cf12b36aa1c7c9ad10504dc17e48b457 | deaf0c09, matches | frozen, pinned |
| server/waveCCanonicalEffectsA.test.ts | absent at base | d48fbb40f8722207c101437d1e0d89111137499f | d48fbb40, matches | frozen, pinned |
| server/waveX.test.ts | 829f13edbb98d5536f85bea60fd869a5c241bfea | 531835e56d0a30d9f7b8cbdc17d657952b4d2277 | 531835e5, matches | frozen, pinned |

Census at HEAD: 595 files under server/, 586 of them differ from
5e29188; 586 of those are pinned and match HEAD, 0 are on the
allowed list, 0 are flagged disallowed (server/ is clean for the gate).
9 server/ files carry no exact-blob pin, so for those any drift from
5e29188 is automatically disallowed; server/webhooks.ts is one of them.

Reproduce the complete frozen server/ list:
  git diff --name-only 5e29188 HEAD -- server/
  node -e "const m=require('./scripts/audit-inherited-exact-blobs.json');console.log(Object.keys(m.blobs).filter(k=>k.startsWith('server/')).join('\n'))"

## 3. Why CI run #674 failed in the verify step

- The failing run diffed HEAD against the resolved base 5e29188 and found
  server/webhooks.ts changed: at that time it carried the exactLegacyPaise money
  contract edit (extra import plus try/catch parse), so it appeared in
  git diff 5e29188 HEAD -- server/.
- server/webhooks.ts has NO exact-blob pin in audit-inherited-exact-blobs.json and
  none in R1_R5_EXACT_BLOBS, so isDisallowedFrozenPath returns true at line 445 for
  any content change and the gate printed "Frozen paths modified relative to
  5e29188: server/webhooks.ts" (scripts/check-ui-rollout-gates.mjs:530).
- Upstream commit 917e5f8 fixed the same defect by restoring server/webhooks.ts
  byte-identical to 5e29188 (blob c25d886e). HEAD now carries that exact blob, the
  path no longer appears in the diff and the gate passes.
- Side effect: that restore reinstates the raw Number() paise cast at
  server/webhooks.ts:243, so the server violation count moved 176 -> 177 (limit 179).

## 4. RAW_NUMBER_PAISE_CAST census and candidate reductions outside server/webhooks.ts

Current money guard (scripts/verify-v4-money-payout-contracts.ts): 16/16 PASS,
server/ 177 <= 179. server/ code counts: RAW_NUMBER_PAISE_CAST 9,
FORBIDDEN_BALANCE_FIELD 2, NONZERO_WORKER_FEE_PAISE 142, UNSAFE_ZOD_PAISE_NUMBER 24.

Inside the frozen trigger, must not be edited:
  server/webhooks.ts:243  const dbAmountPaise = payoutRow ? Number(payoutRow.amount_paise) : NaN;

Outside server/webhooks.ts, 8 sites, one violation each, each -1 when replaced by an
exact integer parse. All are in server/ test files that are pinned and matching, so a
future change to them also requires updating that file pin in
scripts/audit-inherited-exact-blobs.json. server/webhooks.ts, being unpinned, would
additionally break the frozen gate and must stay byte-identical to 5e29188.

 1. server/pg.integration.test.ts:211               return Number(res.rows[0].reserved_paise);
 2. server/pg.integration.test.ts:1014              return Number(r.rows[0].reserved_paise);
 3. server/waveCCanonicalEffectsA.pg16.test.ts:472   assert.equal(Number(effects.rows[0].amount_paise), 125000);
 4. server/waveCCanonicalEffectsA.pg16.test.ts:496   amountPaise: row.amount_paise === null ? null : Number(row.amount_paise),
 5. server/waveCCanonicalEffectsA.test.ts:213         amountPaise: row.amount_paise === null ? null : Number(row.amount_paise),
 6. server/waveX.test.ts:703                         assert.equal(Number(w2Check.bonus_paise), 0);
 7. server/waveX.test.ts:704                         assert.equal(Number(w2Check.worker_fee_paise), 0);
 8. server/waveX.test.ts:729                         assert.equal(Number(w2PaidCheck.bonus_paise), 0);

Minimum needed for the revert to fit the limit: 1 site.

Arithmetic (all numbers measured on this tree):
  webhooks.ts byte-identical to 5e29188 (HEAD now): 1 violation in file, server total
  177 <= 179, headroom 2. Non-webhooks part of server/: 176.
  webhooks.ts with the exactLegacyPaise parse (917e5f8^): 0 violations in file, so
  server total 176 <= 179.
  Reverting that file back to the 5e29188 bytes costs +1 (176 -> 177) and still
  fits the limit; fixing any one of the 8 sites above gives 176 (from 177) or 175
  (from 176), both <= 179, i.e. a 3-violation buffer with one site fixed.

## 5. Scope statement and reproduction

- This change touches exactly two paths: docs/FROZEN_PATH_WEBHOOKS_AUDIT.md and
  scripts/audit-inherited-exact-blobs.json (one added pin entry; count 1047 -> 1048).
- Zero edits under server/, src/, db/, ui-kit/; zero protected blob changes.
- node scripts/check-secrets.mjs passes.
- node scripts/check-ui-rollout-gates.mjs passes, frozen paths clean.
- node_modules/.bin/tsx scripts/verify-v4-money-payout-contracts.ts --json passes 16/16.
