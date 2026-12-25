> **V12.2.1 Final** · Supporting field guide. Use chapters 58–63 for current decisions and controls. [Current decision](58-Decision.md)

# Technical audit · The pilot register is a single-device control

## Baseline reproduction

I used a fresh temporary directory, fictional data and the supplied V12 Python modules. I set OP-001 to two remedies, ₹215 saved, eleven accepted events, one manual fallback and the same local results. With ₹40,000 exit cash, ₹19,200 acquisition cash, a declared **one paisa** reserve requirement and the literal text NA for every evidence field, both plan and actual returned PASS. Tier 1 showed ₹1,552.98. Reopening the database revealed only plans and events. The plan stored counts and modeled results. There was no closeout record or record of the approval evidence.

The baseline formula under 64 active, 80 signed, ₹15,000 fixed, ₹85 per team, ₹7 per attempt, half adoption at ₹30, 14 deliveries and 11 successes requires ₹45,301.40. The declared floor hid a ₹5,301.40 shortfall. The old command could not accept those inputs. The model and enrollment checks were disconnected.

## Acceptance tests for the replacement

|ID|Priority|Test|Required result|
|---|---|---|---|
|T1|Critical|Recreate that elevated exposure with ₹40,000, then fund it exactly. Repeat with more concurrent uncovered claims.|Reject shortfalls even by one paisa. The ₹40,000 floor still applies. Never substitute acquisition or worker cash.|
|T2|Critical|Try absent, expired, changed, unapproved or mismatched evidence. Change the proposed amounts after approval.|Reject before committing a plan. An independent reviewer must still check authenticity, chronology and completeness.|
|T3|Critical|Two concurrent submissions for one shared pilot. Attempt duplicated IDs, more than twelve bookings or canceled-slot reuse.|Serialize checks and writes. At most twelve reservations persist. No partial plan survives a failure.|
|T4|High|Restart with a saved plan. Supply missing, duplicated or substituted event IDs at closeout.|Require exactly the original event set. A canceled event cannot be an accepted report.|
|T5|High|Record actuals and reopen. Repeat unchanged. Submit a correction and a stale competing correction.|Preserve the plan, actuals, reviewer and revision history. Prevent duplicate charges, silent replacement and stale writes.|
|T6|Critical|Reconcile actuals where local completes all twelve and the operator completes eleven.|Retain the adverse observation. The default comparison loses ₹157 versus local and must block expansion.|
|T7|High|Attempt an unfunded or blank deployment and an incomplete proposal.|Provide a clear HOLD. A passing synthetic example cannot authorize a live booking.|

## Boundary of this review

The tests concern a private offline register and fictional evidence. A local file cannot enforce a global cap across independently copied devices, establish the identity of a signer or guarantee funds are available. Keep one controlled writable register and original source documents, restrict file access, test encrypted backups and require witnessed review. A hosted product needs separate authenticated authorization, monitoring, isolated restore and operational acceptance.
