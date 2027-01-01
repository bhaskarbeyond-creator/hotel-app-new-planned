# CI #531 frozen-path inventory (read-only)

Generated 2027-01-01 10:23 UTC from HEAD `6e2b5478113754a6f847cc9125f5f1bf43a647ee` on `arena/3874826c-hotel-app-new-planned`, compared with base `5e29188d7360c474ee6d28c586437440b611f923` (the branch base from `main`).

Read-only. This file does not edit `scripts/check-ui-rollout-gates.mjs` or `scripts/ui-rollout-baseline.json`. Any allowlist change needs owner approval.

## Summary

- Tracked files changed under frozen prefixes vs `5e29188`: **605**
- Of these, **NOT ALLOWED** by the gate (gate would fail): **530**
- Allowlisted (V4-08A.1): 62; exact-blob match: 6; exact-blob mismatch: 7
- Untracked frozen-prefix files are listed below. None are committed.
- Caveat: the gate compares against `merge-base HEAD origin/main` (or `HEAD~1`), not `5e29188`. Its failure set can therefore differ from the list below.

## How the gate treats frozen paths

- Frozen prefixes: `ui-kit/`, `server/`, `db/`, `package.json`, `package-lock.json`, `.env.example`, `docs/`, `metadata.json`.
- A change under a frozen prefix passes only if it is in the V4-08A.1 allowlist, or it matches an exact blob in `R1_R5_EXACT_BLOBS` (checked with `git hash-object`).
- `docs/` is frozen. Any new doc under `docs/` (this file included) is a frozen addition and needs owner approval, or it will trip the gate.

## Frozen-prefix files changed vs `5e29188`

| Path | Git status | HEAD blob | Gate status |
|---|---|---|---|
| `.env.example` | M | `82b0089bd2de40e39a98c9e6c2a4104378e58b69` | NOT ALLOWED (gate fails) |
| `db/migration-slices/035_v4_09a_finance_gst_tally.sql` | A | `3d31cad566a14feb1d41904e05de1586fda2d6ef` | NOT ALLOWED (gate fails) |
| `db/migration-slices/035c_v4_09a_closing_guards.sql` | A | `1342d909fef3d58c481eb495e42a30df517da0ff` | NOT ALLOWED (gate fails) |
| `db/migration-slices/036_v4_09b_reports_exports.sql` | A | `c8de4f19bdd0d484d03c94593de68814fc9ec71f` | NOT ALLOWED (gate fails) |
| `db/migration-slices/037_batch1.sql` | A | `e789d325b391207a73fdf5d8a67c3150b27e33d8` | NOT ALLOWED (gate fails) |
| `db/migration-slices/037_batch2.sql` | A | `fb1c0fa0c5d31097494fcc6342ce53ea572508fd` | NOT ALLOWED (gate fails) |
| `db/migration-slices/037_batch3.sql` | A | `d1ec8de6a8fb06cea936cb7e2a39beb97651c09e` | NOT ALLOWED (gate fails) |
| `db/migration-slices/038_v4_09_ext_remaining.sql` | A | `47126c37c5e10a7e1fba3907c70e7f6296c45f3c` | NOT ALLOWED (gate fails) |
| `db/migrations/010b_v14_56_policy_proposals.sql` | A | `aab031e9b5d2e3b765c243b4511920cd6c479c2e` | NOT ALLOWED (gate fails) |
| `db/migrations/033aa_sgpb_cross_org_checker.sql` | A | `2cf164b1be5aaee5526927d808f55065788239dc` | NOT ALLOWED (gate fails) |
| `db/migrations/033ab_wave_c_agency_cross_org_checker.sql` | A | `c5823157ff8ad126fd4083f087e32b4bd573586d` | NOT ALLOWED (gate fails) |
| `db/migrations/033b_v4_08h2_standby_callouts_hardening.sql` | A | `50cb2f3dd26f6a7c6e42ccfcfb821c8ede5b96ba` | allowlisted |
| `db/migrations/033c_v4_08s5_s6_hardening.sql` | A | `27b0b227d7a39b5395f0371d789888a393bfe45a` | NOT ALLOWED (gate fails) |
| `db/migrations/033d_v4_08h2_and_cookie_hardening.sql` | A | `2b7bf9cd64c271615b8fb2ab44fb031433204bb3` | NOT ALLOWED (gate fails) |
| `db/migrations/033e_v4_fk_indexes.sql` | A | `70f32fe21de7424c1d024f12faac15becfb2a3c9` | NOT ALLOWED (gate fails) |
| `db/migrations/033f_v4_remaining_fk_indexes.sql` | A | `959d7d5a7f0af2d3677cbb1b966b6029b3aaf192` | NOT ALLOWED (gate fails) |
| `db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql` | A | `3e41ddd62402736d5a77a7bcb5c4dd2f5019eea8` | NOT ALLOWED (gate fails) |
| `db/migrations/033h_ext035_038_fk_indexes.sql` | A | `9acff96d34768334814a601803223cb2f40cc439` | NOT ALLOWED (gate fails) |
| `db/migrations/033i_gm25_tables_and_rls.sql` | A | `01020e6b7a460a2ef709868fcdf95636033151c7` | NOT ALLOWED (gate fails) |
| `db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql` | A | `2d7e46c32fa1ec3d59e03b2dc16a9cf54a426ac3` | NOT ALLOWED (gate fails) |
| `db/migrations/033k_gm25_historical_utrs.sql` | A | `53d181531954d364cf32be18abb1de55687540d0` | NOT ALLOWED (gate fails) |
| `db/migrations/033l_gm25_runtime_repository_tables.sql` | A | `c608ea8036d16ad2d3827f7fa34f8731397d2cf9` | NOT ALLOWED (gate fails) |
| `db/migrations/033m_wave_c_e2e_tables.sql` | A | `944d09223b9508e008e35e36f7c7eef9b184e6e0` | allowlisted |
| `db/migrations/033n_wave_c_batch2_tables.sql` | A | `c928fa9f7a30aefdd93e34bb024649fe87087a35` | allowlisted |
| `db/migrations/033o_wave_c_batch3_tables.sql` | A | `b894bd6952967c3a0149abc259d60bda6af2a9ea` | allowlisted |
| `db/migrations/033p_session_pair_revocation.sql` | A | `c34339b5980f822aefd5f05a12a10ad8d24053b5` | exact blob MATCH |
| `db/migrations/033q_booking_quota_and_mask.sql` | A | `03b1509f4ed68f16f8f4fed5a39de06bd2adaa2c` | exact blob MATCH |
| `db/migrations/033r_wave_c_fk_indexes_and_user_control.sql` | A | `ffa0263e658a55e3935a491f557be6909aaea4c6` | exact blob MATCH |
| `db/migrations/033s_symmetric_session_revocation.sql` | A | `c18f8bde73981b3eebc80de6c9d831c5035828da` | allowlisted |
| `db/migrations/033u_stub_gap_pack_a.sql` | A | `9e55e87c29c604276da184ad0f38f1b25c5eb89c` | allowlisted |
| `db/migrations/033v_stub_gap_pack_b.sql` | A | `d399f39480166f6552086bb188d66aca32ac108d` | allowlisted |
| `db/migrations/033w_canonical_effects_a.sql` | A | `6fc3e14f9b36d9408d8f2fa482ee614d14f7f6e8` | NOT ALLOWED (gate fails) |
| `db/migrations/033x_canonical_effects_b.sql` | A | `8fc77a8f2991e1c794e6e9898dd457899566319b` | allowlisted |
| `db/migrations/033y_canonical_effects_a_hardening.sql` | A | `74058a47d0084cbf406d3499cbf147b15c752838` | NOT ALLOWED (gate fails) |
| `db/migrations/033z_webhook_egress_guard.sql` | A | `a123a01216e370826f77464e50230a37a82a3ebb` | NOT ALLOWED (gate fails) |
| `db/migrations/034_v4_08h3_settings_governance.sql` | A | `dd6bf060351a179f32add882226ac12433f1e1a8` | NOT ALLOWED (gate fails) |
| `db/rollback.sql` | M | `20e404c50e9f99418f41e652ab8b5c7517646f11` | NOT ALLOWED (gate fails) |
| `docs/A11Y_STATIC_REMEDIATION_GUIDE.md` | A | `65d8c82a8fdd498edabe0b0d19c3979cf85b6654` | NOT ALLOWED (gate fails) |
| `docs/API_KEY_ROTATION_PLAYBOOK.md` | A | `f3187d2d993ab57a52af261cafde6323292f533f` | NOT ALLOWED (gate fails) |
| `docs/AUDIT_TRAIL_TAMPER_RESPONSE.md` | A | `65669ddccc4ebbf97a9fe26f8666aa31f39a1657` | NOT ALLOWED (gate fails) |
| `docs/BLUEPRINT_MIGRATION_ALIGNMENT.md` | A | `810c3b7b84f62cb7833bccc892badf5d148955dd` | NOT ALLOWED (gate fails) |
| `docs/BUYER_CREDIT_AND_PREFUND_POLICY.md` | A | `5d295de01175bab999196094b7dfc98e8337074a` | NOT ALLOWED (gate fails) |
| `docs/CANARY_AUTO_ROLLBACK_THRESHOLDS.md` | A | `4eba44dbe32bd719788db1e349663ddd3060f8c9` | NOT ALLOWED (gate fails) |
| `docs/CANARY_ROLLOUT_PLAYBOOK.md` | A | `4511357f4a1b92572dfed30d5a05e24abbf5af26` | NOT ALLOWED (gate fails) |
| `docs/CHATGPT2_PENDING_MOUNT_3AUDITOR_REPORT.md` | A | `0f2b99282ab6930a06336664170d90074757e17b` | NOT ALLOWED (gate fails) |
| `docs/CURSOR_PAGINATION_CONTRACT.md` | A | `6bb965ef7f11039cb622c1f00d92ddcadd81781d` | NOT ALLOWED (gate fails) |
| `docs/DATA_RETENTION_PURGE_RUNBOOK.md` | A | `9d0f60a838153f49f42675e25bf7663ff3741984` | NOT ALLOWED (gate fails) |
| `docs/DECISION_RECEIPT_CONTRACT.md` | A | `85a8038da226daf4bec757ce91483f40bfadf09d` | NOT ALLOWED (gate fails) |
| `docs/DISASTER_RECOVERY_DRILL_GUIDE.md` | A | `71a9c6574a0e5d2a649a3a7eb0d5787d9e6f1965` | NOT ALLOWED (gate fails) |
| `docs/DPDP_DSAR_RUNBOOK.md` | A | `3262bc20a30b0d1e91be254386bf4ba340b2c1e6` | NOT ALLOWED (gate fails) |
| `docs/E2E_CONTRACT_MATRIX.md` | A | `a20bef40cb128c2177136562a03a59b0cbe3dac2` | NOT ALLOWED (gate fails) |
| `docs/EXEC_PROGRESS_SUMMARY_1330IST.md` | A | `6b3d8623996860f53afee0eaea86370b81d47308` | NOT ALLOWED (gate fails) |
| `docs/EXTERNAL_VENDOR_ONBOARDING_MATRIX.md` | A | `6e68eeabc0093bff067cd73649a1e0e0da87caf8` | NOT ALLOWED (gate fails) |
| `docs/GM25_PILOT_RUNBOOK.md` | A | `4b94befe1b4b7f1760ef2784ad2ce3fc8eefe951` | NOT ALLOWED (gate fails) |
| `docs/GM25_SWOT_PITCH_BRIEF.md` | A | `a7bd215544a10c6f00ebd583cde3283dabee9aca` | NOT ALLOWED (gate fails) |
| `docs/GST_INVOICE_SERIES_SPEC.md` | A | `ad026909561c1d27b4fc805d6a9b4f5b6c57cddd` | NOT ALLOWED (gate fails) |
| `docs/GUARD_WIRING_INTEGRATION_GUIDE.md` | A | `bbbd85b74ea4819b24284b4d29a76a684128556f` | NOT ALLOWED (gate fails) |
| `docs/INBOUND_EVENT_IDEMPOTENCY_SPEC.md` | A | `af02abf27336209dc2c4a12d11dbffb24e610541` | NOT ALLOWED (gate fails) |
| `docs/INCIDENT_COMMS_TEMPLATES.md` | A | `c3b6902306523ad37122d1dd8c3d44cd337a6890` | NOT ALLOWED (gate fails) |
| `docs/INCIDENT_RESPONSE_AND_ROLLBACK_RUNBOOK.md` | A | `444dea08367719f797bb2b3545bba04750ddd3c3` | NOT ALLOWED (gate fails) |
| `docs/INTEGRATION_PENDING_ROUTE_AUDIT.md` | A | `81b0f332825e34e24bd9bb71d77957adcbb5909f` | NOT ALLOWED (gate fails) |
| `docs/L10N_TRANSLATION_SIGN_OFF_CHECKLIST.md` | A | `c5847ccfbb0a635caafd1575531a3175bcada7e9` | NOT ALLOWED (gate fails) |
| `docs/M3_DISTINCT_WORKER_AUDIT.md` | A | `4ddba276aa8672e96d1b4b06868acc3ffea71d06` | NOT ALLOWED (gate fails) |
| `docs/MANIFEST_PROMOTION_RUNBOOK.md` | A | `bdc4f4e4412ea9b5a133d9ea15c0954ab9f41233` | NOT ALLOWED (gate fails) |
| `docs/MINIMUM_WAGE_ZONE_MATRIX.md` | A | `4341ec09f926c4111f5d164fea11d3cbe6b9e654` | NOT ALLOWED (gate fails) |
| `docs/MULTI_CITY_TAX_ZONE_GUIDE.md` | A | `54da34530078043a47235c3badbf6f756a0235a1` | NOT ALLOWED (gate fails) |
| `docs/PAYOUT_RECONCILIATION_ALERTING.md` | A | `d9b74f133c83a7269fcfab6e0edfabab81426d65` | NOT ALLOWED (gate fails) |
| `docs/PG16_POOLING_AND_TIMEOUT_GUIDE.md` | A | `dda44e4cff09abeb39aaefcb0be2665e78be9d81` | NOT ALLOWED (gate fails) |
| `docs/PG16_RETENTION_ARCHIVAL_POLICY.md` | A | `33ffe6e3c56bd55f85666c1fe8c5f866ee1bdeba` | NOT ALLOWED (gate fails) |
| `docs/POLISHING_PREFLIGHT_CHECKLIST.md` | A | `9a465ae24644c7b8e598c4a415fc06d11b1b1b60` | NOT ALLOWED (gate fails) |
| `docs/POLISH_CONTRACT_ADMIN_BUYER.md` | A | `ad71ebc6659afeb857c29e217bff3390e99d4a06` | NOT ALLOWED (gate fails) |
| `docs/POLISH_CONTRACT_AGENCY_WORKER.md` | A | `7f14c5356503a04d59279b43be17b1f4d6d93675` | NOT ALLOWED (gate fails) |
| `docs/PRE_POLISH_SURFACE_INVENTORY.md` | A | `d7621833e94d30f7935f3e7cab444848a3cc554c` | NOT ALLOWED (gate fails) |
| `docs/PRODUCTION_CUTOVER_CHECKLIST.md` | A | `5e724c1f02be88618927dab77ca0a37652897931` | NOT ALLOWED (gate fails) |
| `docs/PRODUCTION_LAUNCH_SIGN_OFF_PACK.md` | A | `90809586fa883c1a2e9ed7a140f37bf57c6d1ab6` | NOT ALLOWED (gate fails) |
| `docs/PUBLIC_SUPPORT_CONTRACT.md` | A | `dd5aa13fc60a51fe634820a63200de8ba0c136c1` | NOT ALLOWED (gate fails) |
| `docs/RATE_LIMIT_PRODUCTION_TUNING.md` | A | `8469226c6b83166c05ce9b24a3cdb9be62357796` | NOT ALLOWED (gate fails) |
| `docs/RELEASE_GATE_AUDIT_SUMMARY.md` | A | `501dc213ef639ff687943219435d8e9cd3d0f09d` | NOT ALLOWED (gate fails) |
| `docs/REMEDIATION_R1_R5_3AUDITOR_REPORT.md` | A | `366e1cb64cf60695afc8b8fc4afc2b34acdaf6d3` | NOT ALLOWED (gate fails) |
| `docs/REMOTE_CI_3OF3_RUNBOOK.md` | A | `226a31800685b1c2b33b7c607f6e0b272072801b` | NOT ALLOWED (gate fails) |
| `docs/REMOTE_CI_FAILURE_PLAYBOOK.md` | A | `39f329f0a7209e7f0fad4bd3a975e71021a73f53` | NOT ALLOWED (gate fails) |
| `docs/REMOTE_GITHUB_CI_TRIGGER_CHECKLIST.md` | A | `551c540b15996a783d31cfa9f37c5be9dc0632d1` | NOT ALLOWED (gate fails) |
| `docs/SESSION_LIFECYCLE_POLICY.md` | A | `1d1d0f700cf8e82f0dbecef2d4743aafed5758c3` | NOT ALLOWED (gate fails) |
| `docs/SHIFT_FATIGUE_AND_BREAKS_POLICY.md` | A | `4c2abedc61313d62dd962ca88dc016c8ba205a57` | NOT ALLOWED (gate fails) |
| `docs/STAGING_READINESS_CHECKLIST.md` | A | `9cbeb6870f624b16bd5749236508095fa1737924` | NOT ALLOWED (gate fails) |
| `docs/STANDBY_REPLACEMENT_SLA.md` | A | `8c90b5dc43ffffc436ea21b7476a1b9fb88435f9` | NOT ALLOWED (gate fails) |
| `docs/STATIC_SECURITY_REMEDIATION_LIST.md` | A | `25f93ab56f6de821268f6afbcb308cced43f01fc` | NOT ALLOWED (gate fails) |
| `docs/STATUTORY_RETURN_FORMATS.md` | A | `7ca6bf77ab20d1293a2d3e052a539073ee56c5d0` | NOT ALLOWED (gate fails) |
| `docs/TDS_194C_COMPLIANCE_NOTES.md` | A | `d1cc9141857d1cafe3d155fdef0a22aa8715cc12` | NOT ALLOWED (gate fails) |
| `docs/TENANT_SUSPENSION_PLAYBOOK.md` | A | `793f6fdc8d17136f4083fe1a4cda59395c9a66db` | NOT ALLOWED (gate fails) |
| `docs/UI_LIGHT_MODE_AND_PERF_BASELINES.md` | A | `ece69f8d24338e59214cb449abd8554d8b8c46c7` | NOT ALLOWED (gate fails) |
| `docs/UI_UX_CSS_JS_MANDATE.md` | A | `c0e6fe10bc2ef48e256d9c4ad8716a0cc7e0e731` | exact blob MATCH |
| `docs/VENUE_ZONE_GEOMETRY_SPEC.md` | A | `e1922fbb2b98cc89490138d22ce7846390a0e1d8` | NOT ALLOWED (gate fails) |
| `docs/VIZAG_PILOT_EXTERNAL_KEYS_CHECKLIST.md` | A | `92ad3bb85037ad040daf74c55b8db2b9174d41a7` | NOT ALLOWED (gate fails) |
| `docs/WAVE_C_ALIGNMENT_BRIEF_TEMPLATE.md` | A | `a40712b02dfd5199fe98707318d3feea86f2ca3b` | NOT ALLOWED (gate fails) |
| `docs/WAVE_C_BRUTAL_3AUDITOR_COMPETITOR_REPORT.md` | A | `834a4cbffeb2477b04b36485dcffde671bd00c0f` | NOT ALLOWED (gate fails) |
| `docs/WAVE_C_E2E_BATCH3_AUDIT_REPORT.md` | A | `6a05917d5f16a431e5896d5ba324fceaec38ed5b` | NOT ALLOWED (gate fails) |
| `docs/WAVE_C_POLISH_3AUDITOR_REPORT.md` | A | `171c4c7ffa5f55e1086261586e6930ceb0664802` | NOT ALLOWED (gate fails) |
| `docs/WAVE_T7_CONTRACT_REVIEW.md` | A | `6428b1b2c34e1922a2285ef9bb5090483105237e` | NOT ALLOWED (gate fails) |
| `docs/WEBHOOK_OUTBOX_RUNBOOK.md` | A | `9b90153da62b16e49b37b7f985592eeadf3b513d` | NOT ALLOWED (gate fails) |
| `docs/WIRED_MATRIX_GAP_AUDIT.md` | A | `db73daac44142a9b0016859e5934922d53da8000` | NOT ALLOWED (gate fails) |
| `docs/WORKER_CREDENTIAL_EXPIRY_POLICY.md` | A | `432ab9bb693c285893032df2a3754d3fc40e7938` | NOT ALLOWED (gate fails) |
| `package.json` | M | `9e4c6caf4945b94e636d348ea66abc579ccb9b4f` | NOT ALLOWED (gate fails) |
| `server/adapters/config.ts` | A | `88526389ad4e522fd04b3becea6ee6988518b090` | allowlisted |
| `server/adapters/index.ts` | A | `a0ea772007e7ecec1dc9e2224bb7b06ad905c067` | allowlisted |
| `server/adapters/types.ts` | A | `f4ddc254c03ee8e96f7d77ec93588146a1ed8b12` | allowlisted |
| `server/adminMfa.test.ts` | M | `b31d5bb31d3d0fbf3f453dbb698f814848219c56` | allowlisted |
| `server/attendanceCoverageApi.test.ts` | M | `6afbc4869990e8b903d23126310cfcbfaeae2052` | allowlisted |
| `server/attendanceCoverageApi.ts` | M | `6d2e665c5027b0677f7ba075a7a335e4b3088c52` | allowlisted |
| `server/auth.ts` | M | `5cb5ebf5d7d627ab574b4d72851f026cec15261b` | allowlisted |
| `server/cookieSession.test.ts` | M | `192cef45b78f44be3acca25a2003885a92ae93db` | allowlisted |
| `server/cookieSession.ts` | M | `01472ea3cdce552d29b3e6f097f7426005385ed6` | allowlisted |
| `server/db.ts` | M | `2626ecb3e57dc529c87eef79e7906c9ef2ac4787` | NOT ALLOWED (gate fails) |
| `server/externalAdapters.test.ts` | A | `5b31bb74ba2c5534f4b962559f5f474ce9b57f15` | allowlisted |
| `server/financeControlsApi.test.ts` | A | `718b5e7a3bf9672295915ead5a4f14950299ec42` | NOT ALLOWED (gate fails) |
| `server/financeControlsApi.ts` | A | `fd6a954fddbf75d52cae453cdd4e26667fae1d48` | NOT ALLOWED (gate fails) |
| `server/fkIndexes033e.test.ts` | A | `957b21fd18c348eb7f6a9e384111c286fa49f134` | NOT ALLOWED (gate fails) |
| `server/fullChain033de.pg16.test.ts` | A | `2176068da8788f70dac8f2ccc7a06c2245128ffc` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25AcceptanceRunner.ts` | A | `c32c3d9f58a9d0d7d88c352f76baeb7cdadc86fd` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25AtomicSettlementService.ts` | A | `01f45e4eeb82201957ded880d1fa053a675cf158` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25AuditExportService.ts` | A | `5e9c1c4c9186776d072e1f15e18fecf53db501a4` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25Bootstrap.ts` | A | `0305f0185b23eabd72645dec0dc27913008b931f` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25CanonicalSchema.ts` | A | `22233c4bb775c272b0e5e4ad04ced6c5c139dc8f` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25EpfoEsicAdapter.ts` | A | `3dae15059a440ac62dc93804b5b1a251282c65a8` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25ExpressMount.ts` | A | `8ede9c8d50c193bec63d19c4baa5a4ec6302dc89` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25FixtureFactory.ts` | A | `6851bb93a4f5fb823a460439b1479a00e5bb24af` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25HealthAndMetricsGuard.ts` | A | `540b87d55fbedfb5c6267e0861ee15826ca69f91` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25Observability.ts` | A | `909ad4d278122ea325e81f7c2b744890b9b99696` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25PgHistoricalUtrAdapter.ts` | A | `b433413c7881a9d1327b1c0d245646742cdc11a4` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25PgIntegrationCheck.ts` | A | `b77f402018524bab09d28438453176211b2a0d3b` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25PgRepositories.ts` | A | `97d3252a22deae08bca3e3b079c004c2503ab403` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25PgStoreInterfaces.ts` | A | `db31dea804c5a78acfb9528a211763b29638ad41` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25PiiScrubberMiddleware.ts` | A | `ca955fb77ffefd53ca1230b73f8a20ac539c622b` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25PublicIntakeRoutes.ts` | A | `78014aaf09f087770463c485ee8e84ac0445794b` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25RateLimitGuard.ts` | A | `9adf900b81ffbea8aa315cf2279af66475ae7bc6` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25SettlementReconciler.ts` | A | `e44678339af77184ab68cf5877baa33ca93ee5ef` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25SignedReceiptAndUtrGuard.ts` | A | `0f7cea76ee676b1de0df160c223748ceff954c7d` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25SqlBuilders.ts` | A | `a9ef7df960b4a41cba2a2c28a4d404bba1b52006` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25StreamingExport.ts` | A | `d1922e4a8b1bb188d6f8b036a199337f5661282f` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25WebhookMiddleware.ts` | A | `705c5c436f74a63bb5a951043503189d0097de80` | NOT ALLOWED (gate fails) |
| `server/gm25/gm25WebhookRoutes.ts` | A | `3afe264e1638e5d2eb3b622c9c05104149c67e7b` | NOT ALLOWED (gate fails) |
| `server/governanceSettingsApi.test.ts` | A | `25891be24e77a67488113aff0fa6e484fc5cb908` | NOT ALLOWED (gate fails) |
| `server/governanceSettingsApi.ts` | A | `f0bb647a41c7590d02b271c0196786cef9949446` | allowlisted |
| `server/hospitalityDomainRules.test.ts` | A | `ff6b5cf2c649150825d938178a2454797ba12c48` | NOT ALLOWED (gate fails) |
| `server/hospitalityDomainRules.ts` | A | `f693a991bcc661630ff851c22598680cff2ee754` | NOT ALLOWED (gate fails) |
| `server/index.ts` | M | `1c27cf3147f975d43440ef2353a4860b6a0b7de2` | allowlisted |
| `server/integrations.test.ts` | M | `b01c07fd0e0a8fe7382b3419930d05106773c368` | allowlisted |
| `server/invoicePdf.ts` | M | `18f5a58e181f95b0ec03171996a49d938fb9ffa1` | NOT ALLOWED (gate fails) |
| `server/legacyMoney.test.ts` | A | `cb3f6b190224a2f9c1fbcbad16f844225ddb8e63` | exact blob MISMATCH (expected af971612) |
| `server/legacyMoney.ts` | A | `45dabc91f8c86da469265c61c218a2767e2e3d59` | exact blob MISMATCH (expected d71bfd67) |
| `server/logger.ts` | M | `c17ef039c9bbdd4151384a6f9ed8bf42bfb54720` | NOT ALLOWED (gate fails) |
| `server/m3DistinctWorkerGuard.test.ts` | A | `ee8199e29cf2edfaae0454592518023f806fe31f` | NOT ALLOWED (gate fails) |
| `server/m3DistinctWorkerGuard.ts` | A | `9c2db06f882b037f06d56113ec8eeec057258b97` | NOT ALLOWED (gate fails) |
| `server/maintenanceIdempotencyGuard.test.ts` | A | `0af56ba4ea0f37c369763f85d662afa756a0f589` | NOT ALLOWED (gate fails) |
| `server/maintenanceIdempotencyGuard.ts` | A | `fec3bef46a95f4fa176dce3267a4f8af08b847b3` | NOT ALLOWED (gate fails) |
| `server/masterP0Closure.test.ts` | A | `d392bf6eba3f4473dbb5ba6ad173d82493219925` | NOT ALLOWED (gate fails) |
| `server/opsEngineApi.ts` | M | `e38dbbf80bcfbe6399d9218308f4660ac428cb96` | NOT ALLOWED (gate fails) |
| `server/packB3Hardening.test.ts` | A | `62bd17acd6bb1079b94c6d37dbb1dcc6e16e61ab` | NOT ALLOWED (gate fails) |
| `server/payoutWorker.ts` | M | `09d17903db336e54b73020f3f82d2c7cdb93aa5f` | allowlisted |
| `server/pg.integration.test.ts` | M | `ffc2e308bf9e768dcefc2e7eb839dec5a6afd8e9` | NOT ALLOWED (gate fails) |
| `server/pgRepositories.ts` | M | `6f917b45a4806f2b400483b3c653ef1636ac3f1f` | NOT ALLOWED (gate fails) |
| `server/pilotGoldenPath.test.ts` | M | `7cbee183f48660746bf6c7fcab60b7a9f2ea22c3` | allowlisted |
| `server/pilotModules.test.ts` | M | `1343442477f86806e55f82766be476aea31a88e3` | NOT ALLOWED (gate fails) |
| `server/pilotOpsApi.ts` | M | `d4a610820ba0883b4a8598cff179c601cdfc0b14` | NOT ALLOWED (gate fails) |
| `server/productApi.ts` | M | `6622443c039fb870cac09fac42d2b66afb4306cc` | allowlisted |
| `server/productLegacyMethodNotAllowed.test.ts` | A | `64cfe427d579ff39ef642d399c44dd063b9932d8` | NOT ALLOWED (gate fails) |
| `server/productPgRepository.ts` | M | `3b65546d587f55e89e0b0433fc9717c5f96be6af` | allowlisted |
| `server/razorpayPayments.ts` | M | `5026f08f9183219d8ee8904f8db40c4e20ad4400` | NOT ALLOWED (gate fails) |
| `server/remainingOps038.pg16.test.ts` | A | `ba362d625a9c0841b3307a784274eb4a8d5f80ab` | NOT ALLOWED (gate fails) |
| `server/remainingOps038Api.test.ts` | A | `3a890de841b9952fa65a7d22bca404bd4c016efb` | NOT ALLOWED (gate fails) |
| `server/remainingOps038Api.ts` | A | `cc43f7869cd7c9d6e82f16da0b785e3e010b53a1` | NOT ALLOWED (gate fails) |
| `server/safetySosApi.test.ts` | M | `68225022997b8b49b46366030e052f89631d644b` | allowlisted |
| `server/safetySosApi.ts` | M | `2bab6e4e9c68fa001ef91d4e9e5aac7e10536903` | allowlisted |
| `server/schedulingApi.test.ts` | M | `8b3610813fac581058bb328a9b713d75e75dd082` | allowlisted |
| `server/schedulingApi.ts` | M | `0fa529e3a63be7405ccb541cb10fa38ebcb22a46` | allowlisted |
| `server/server.test.ts` | M | `bb5aeb0a661ffc1c30dcb8ed2fa6cd397c575cb6` | allowlisted |
| `server/standbyCalloutsApi.test.ts` | A | `f5f85989f01ebee60ce290a23fc1b60d06be1637` | allowlisted |
| `server/standbyCalloutsApi.ts` | A | `4779405cdddccbd59122015a7f09cf1eaef639bc` | allowlisted |
| `server/standbyReplacementApi.ts` | M | `19b3bd042058e0c761db138da35073979928ae5f` | allowlisted |
| `server/stubGapPackA.pg16.test.ts` | A | `a8be6ec5669a84df260658e1e2dd5ecd129cfb00` | allowlisted |
| `server/stubGapPackA.test.ts` | A | `a9ce7d1afd85fe8f1d6489b50949804d10e1ebc0` | allowlisted |
| `server/stubGapPackA.ts` | A | `e25a012cb0cad8daa43d6cb6b1571a4257a3e187` | allowlisted |
| `server/stubGapPackAApi.ts` | A | `e0a9721ec7c015cda0d7290afbbbedc1adc68eb1` | allowlisted |
| `server/stubGapPackB.pg16.test.ts` | A | `37f19c56a12fa6bebd759f468fe011ab4c973e4a` | allowlisted |
| `server/stubGapPackBApi.ts` | A | `92f4d5177d06ff343655ff5984c39a80cfd7c995` | allowlisted |
| `server/stubGapPackBVenueGeometry.test.ts` | A | `45fc345d920b20b6b1ceb6b2c9d4f74e2a62449b` | NOT ALLOWED (gate fails) |
| `server/symmetricSessionRevocation.pg16.test.ts` | A | `827bc814cde562b624280de6270ed114b76d9e4b` | allowlisted |
| `server/teamReliabilityApi.ts` | A | `eb3270274733fe77b9748b81b4d55c7ef14e8049` | allowlisted |
| `server/unifiedApprovalsApi.test.ts` | M | `1131ecfc49188207b9b69e571708426b7f64d779` | allowlisted |
| `server/unifiedApprovalsApi.ts` | M | `73893587671fd6625cb93d52d7adaa36193cc1eb` | allowlisted |
| `server/v4A11yL10nRegression.test.ts` | A | `39411985ba8236db58ce8ace52c01f808c4ad01c` | NOT ALLOWED (gate fails) |
| `server/v4A11yLandmarks.test.ts` | A | `b3ec6ad044e59e2d8656179a9ef46240c8654899` | NOT ALLOWED (gate fails) |
| `server/v4AdminBuyerPolishRules.test.ts` | A | `fa3e4b8ce299f7532eb10e279bcba5c5fc4b0647` | NOT ALLOWED (gate fails) |
| `server/v4AdminBuyerPolishRules.ts` | A | `1d15fd2ec335c465b369f15d2371de01ee965ab5` | NOT ALLOWED (gate fails) |
| `server/v4AdminGuards.test.ts` | A | `bbb09a016f02e1a61c41d068d524d8aae5ff92e3` | NOT ALLOWED (gate fails) |
| `server/v4AdminManifestDeepAudit.test.ts` | A | `e79793f97de552ad3891ac1d73fd64df3416cc4c` | NOT ALLOWED (gate fails) |
| `server/v4AgencyCompliance.test.ts` | A | `45d8af6f2d42bb00b23cb921ac5a2164805995d3` | NOT ALLOWED (gate fails) |
| `server/v4AgencyCompliance.ts` | A | `96da3ef666dd3f0a9fb7effe83ab8bb1451439b4` | NOT ALLOWED (gate fails) |
| `server/v4AgencyComplianceExpiryEngine.test.ts` | A | `510d5925fd4b148629a684c6cd6bfc03b8e07d8b` | NOT ALLOWED (gate fails) |
| `server/v4AgencyComplianceExpiryEngine.ts` | A | `d39bff9f630ed3ae7e508a5e9a31ebb9d0b064fc` | NOT ALLOWED (gate fails) |
| `server/v4AgencyWorkerDeepAudit.test.ts` | A | `7e07348f05a0d98dba479b901b7447c88e3b1aaa` | NOT ALLOWED (gate fails) |
| `server/v4AgencyWorkerGuards.test.ts` | A | `11d1ff09f3229d47d1cf84c1a90c218c84938e67` | NOT ALLOWED (gate fails) |
| `server/v4AgencyWorkerPolishRules.test.ts` | A | `a0246f773c1bb57c01e7dbf0907d9bf14147cb4a` | NOT ALLOWED (gate fails) |
| `server/v4AgencyWorkerPolishRules.ts` | A | `9ff80ddb4349caca24101b5737dc8f25847bd8b1` | NOT ALLOWED (gate fails) |
| `server/v4All31RoutesHttpMatrix.test.ts` | A | `b8defe82ef813d71de35fa07dc288ebdbedd340e` | NOT ALLOWED (gate fails) |
| `server/v4AllRoutersCookieAuthLock.test.ts` | A | `a54aef0d305831a54e30bc5614274d1721f6db84` | NOT ALLOWED (gate fails) |
| `server/v4ApiErrorEnvelope.test.ts` | A | `d9416895fb6699b54b13c02a253b834c86fb8f1b` | NOT ALLOWED (gate fails) |
| `server/v4ApiErrorEnvelope.ts` | A | `8e7c2491a13272b0663f753fd9c17710e721771f` | NOT ALLOWED (gate fails) |
| `server/v4ApiKeyRotationGuard.test.ts` | A | `476fae08c5ee8e71f291172354f5e40259857b34` | NOT ALLOWED (gate fails) |
| `server/v4ApiKeyRotationGuard.ts` | A | `7c3425645652a183159c7bbcba853509565a965c` | NOT ALLOWED (gate fails) |
| `server/v4ApiResponseSchemaGuard.test.ts` | A | `3a9056262301941c4fab0ab031f22c7ac49cfbb5` | NOT ALLOWED (gate fails) |
| `server/v4ApiResponseSchemaGuard.ts` | A | `35d859a8f765dde344a1c1d533ee825b6b39c56a` | NOT ALLOWED (gate fails) |
| `server/v4ApprovalQueueCursorCodec.test.ts` | A | `9fc7f4394b0108cda0766b1057b201453ae2a898` | NOT ALLOWED (gate fails) |
| `server/v4ApprovalQueueCursorCodec.ts` | A | `1ac0f256bd8747ebe9d5e006a75b367b82c9ec05` | NOT ALLOWED (gate fails) |
| `server/v4AttendanceStateMachine.test.ts` | A | `06d84c73053f32b352c2abf8950cf644e256b2de` | NOT ALLOWED (gate fails) |
| `server/v4AttendanceStateMachine.ts` | A | `e1377d31e97f15d384552ed14356419d99d1bfc7` | NOT ALLOWED (gate fails) |
| `server/v4AudienceIsolation.test.ts` | A | `377d88812da6710fc493e9d6bb45b2d8bf1d92d3` | NOT ALLOWED (gate fails) |
| `server/v4AudienceIsolation.ts` | A | `0450d5286a4bb15fceca86161763cfcc79c9df67` | NOT ALLOWED (gate fails) |
| `server/v4AuditBundleExporter.test.ts` | A | `fe50ac54549f576681be78fb0f4e6ad613f5d63d` | NOT ALLOWED (gate fails) |
| `server/v4AuditBundleExporter.ts` | A | `a71587471b44e1da24be2617db560d1ea791b847` | NOT ALLOWED (gate fails) |
| `server/v4AuditChainVerifier.test.ts` | A | `cd9d31d6b1e086c874cb8cecd100f75514106e5b` | NOT ALLOWED (gate fails) |
| `server/v4AuditChainVerifier.ts` | A | `5e5f24907c5c0289409f235fe6d2f9040982bca2` | NOT ALLOWED (gate fails) |
| `server/v4AuditEventDigestChain.test.ts` | A | `12517acd4d8b002e51dffe23014271ccf1e4dfe3` | NOT ALLOWED (gate fails) |
| `server/v4AuditEventDigestChain.ts` | A | `d8cc7e4323bc01c727e8af5da2d42f6432d86681` | NOT ALLOWED (gate fails) |
| `server/v4AuditTrailIntegrityChecker.test.ts` | A | `027e5f8e72a4310f87e7467dc8f1f4ff44c12d16` | NOT ALLOWED (gate fails) |
| `server/v4AuditTrailIntegrityChecker.ts` | A | `870cda2bdeafea6e2f186290b3d3f741270ca745` | NOT ALLOWED (gate fails) |
| `server/v4BackupRestoreVerifier.test.ts` | A | `498735bbd07e6a8ae7bb70200827e7b6de70e0db` | NOT ALLOWED (gate fails) |
| `server/v4BackupRestoreVerifier.ts` | A | `74228bc0c0c2d593b6b7cd357d320fe2344822c6` | NOT ALLOWED (gate fails) |
| `server/v4BankUpiValidationGuard.test.ts` | A | `443579142316051b7e418d560f3e496bdb75af53` | NOT ALLOWED (gate fails) |
| `server/v4BankUpiValidationGuard.ts` | A | `618bc0dd2aa6b8dc8726b7191a8155d14cdc187d` | NOT ALLOWED (gate fails) |
| `server/v4BanquetEventRosterEngine.test.ts` | A | `ec18903c47e94fc9cff3a96648c6391a5b2ae13e` | NOT ALLOWED (gate fails) |
| `server/v4BanquetEventRosterEngine.ts` | A | `ba92fde9697aada85914939412d545ab6be9d58f` | NOT ALLOWED (gate fails) |
| `server/v4BanquetMealBreakGuard.test.ts` | A | `bd782829539ae7833d94924f262de9cc9969d698` | NOT ALLOWED (gate fails) |
| `server/v4BanquetMealBreakGuard.ts` | A | `579195676dba4cdf2dc8cfa8fb0f8d0aff60647a` | NOT ALLOWED (gate fails) |
| `server/v4BulkOpsAuditContract.test.ts` | A | `aba2f800e65ee4185d3a3f2aa6d31fffebea5ac6` | NOT ALLOWED (gate fails) |
| `server/v4BulkOpsAuditContract.ts` | A | `d67617726e81f9df90f8632bb002767ba3d0587e` | NOT ALLOWED (gate fails) |
| `server/v4BuyerCreditLimitGuard.test.ts` | A | `ffdcbd79a93b1310e69a56fed372a0f7365154d8` | NOT ALLOWED (gate fails) |
| `server/v4BuyerCreditLimitGuard.ts` | A | `0d02c0006289be70c902f41503444d7b04dc1e07` | NOT ALLOWED (gate fails) |
| `server/v4BuyerRebookContract.test.ts` | A | `1f4e97c9dba0472a84849dadd0f91ba0a4676e4d` | NOT ALLOWED (gate fails) |
| `server/v4BuyerRetryBanners.test.ts` | A | `6cd897d73e53c78d169500d8d08d921fc4ab0b1c` | NOT ALLOWED (gate fails) |
| `server/v4CanaryAutoRollbackEvaluator.test.ts` | A | `3a2937ff8f2ed08a956f88ae5bb30e30509685da` | NOT ALLOWED (gate fails) |
| `server/v4CanaryAutoRollbackEvaluator.ts` | A | `fdc4fafece838c905f828ec052d6473eed62c852` | NOT ALLOWED (gate fails) |
| `server/v4ChunkAWiring.test.ts` | A | `77a0111c10c1428224d9f9aac9907b60cf4b77c2` | NOT ALLOWED (gate fails) |
| `server/v4ChunkCWiring.test.ts` | A | `853a4fee60dde6861e9e09463f5c073b26671df0` | NOT ALLOWED (gate fails) |
| `server/v4CiEvidenceAlignment.test.ts` | A | `1dfebc55febcf54d26cea3e155e35865b713461c` | NOT ALLOWED (gate fails) |
| `server/v4CiWorkflowIntegrity.test.ts` | A | `18208411579c5f58a04c53be36b413ab6e290b37` | NOT ALLOWED (gate fails) |
| `server/v4CidrLockoutGuard.test.ts` | A | `4ddbb877866101185f7d13cf274f78e3dc4097b4` | NOT ALLOWED (gate fails) |
| `server/v4CidrLockoutGuard.ts` | A | `45df65df3597d911603d89c1f4cc5d2a16b2411e` | NOT ALLOWED (gate fails) |
| `server/v4CommercialBigIntInr.test.ts` | A | `bfaefee8300817b13a3655cadcd7beaffb0e0488` | NOT ALLOWED (gate fails) |
| `server/v4ConcurrencyLocks.test.ts` | A | `b0ee3c8579222ee0a1b0003a1fc32357cea875db` | NOT ALLOWED (gate fails) |
| `server/v4ContractLock.test.ts` | A | `7c9915f0ff1a2f71815e0d0705fc2dc3a29b5729` | NOT ALLOWED (gate fails) |
| `server/v4ContractLock.ts` | A | `20d7426c0cf928de7c9ce6ef9dd5f7bf85bf05a5` | NOT ALLOWED (gate fails) |
| `server/v4CookieAuthBatch1.test.ts` | A | `95e7e34fa1252a9d698a1a7cfb25a845436355b9` | NOT ALLOWED (gate fails) |
| `server/v4CookieAuthBatch2.test.ts` | A | `4824e47384d9d2b0790258e3cc0e7dc406f351b3` | NOT ALLOWED (gate fails) |
| `server/v4CookieAuthBatch3.test.ts` | A | `36c2477761e587692e2406b2e39be3e7fa82ea3e` | NOT ALLOWED (gate fails) |
| `server/v4CookieAuthParity.test.ts` | A | `77571cac0081c835cf34bb5c81090e8d3703ab3a` | NOT ALLOWED (gate fails) |
| `server/v4CookieSecurityGuard.test.ts` | A | `4e88c8ee843282249d6accd39e401a34b1f4b613` | NOT ALLOWED (gate fails) |
| `server/v4CookieSecurityGuard.ts` | A | `e616d8d51c178ceff98766e830928ef57eed876b` | NOT ALLOWED (gate fails) |
| `server/v4CsrfOriginGuard.test.ts` | A | `dc8a477104489c44526325b3be3c37c4f10b34fe` | NOT ALLOWED (gate fails) |
| `server/v4CsrfOriginGuard.ts` | A | `91566c7ec901bc7c7312acaf0fe9b52a738a4228` | NOT ALLOWED (gate fails) |
| `server/v4CsvSafeExporter.test.ts` | A | `a73bdc3d8cd2dfdc4d695b71ee8985c7ca1ffe33` | NOT ALLOWED (gate fails) |
| `server/v4CsvSafeExporter.ts` | A | `023c21d91707fde7e8b74245824ac613caf71917` | NOT ALLOWED (gate fails) |
| `server/v4DataExportAuditContract.test.ts` | A | `cf798a9a6d9c3bda325ce0a16fc5005f95c1690c` | NOT ALLOWED (gate fails) |
| `server/v4DataRetentionPurgeCli.test.ts` | A | `a96dbb58b68b1eb86d0e45286816b2f489c1860c` | NOT ALLOWED (gate fails) |
| `server/v4DataRetentionPurgeCli.ts` | A | `4c061b106eedb996c8ca108d69c1ba2e765473d4` | NOT ALLOWED (gate fails) |
| `server/v4DbConnectionPoolPolicy.test.ts` | A | `5927f96dc3785bcb8c8050d661cec342b4a59998` | NOT ALLOWED (gate fails) |
| `server/v4DbConnectionPoolPolicy.ts` | A | `cc522cf2e26ca52e1678e26fb17abda22764b18e` | NOT ALLOWED (gate fails) |
| `server/v4DbSecurityGuards.test.ts` | A | `ee307592fa579488f04d275f6b6556a375231dc6` | NOT ALLOWED (gate fails) |
| `server/v4DbSecurityGuards.ts` | A | `dbc5f28dd992aaaeec7eefa64262d79b89dc974e` | NOT ALLOWED (gate fails) |
| `server/v4DecisionReceiptPresenter.test.ts` | A | `6307b52f918faa4843cdb5eda80c6e1120b72b06` | NOT ALLOWED (gate fails) |
| `server/v4DecisionReceiptPresenter.ts` | A | `74695527d965804ce6b214c1f1600c63d718a167` | NOT ALLOWED (gate fails) |
| `server/v4DeploymentSmokeCheck.test.ts` | A | `fea938c0909edc3bf7449d75730f7d676cc6bc66` | NOT ALLOWED (gate fails) |
| `server/v4DeploymentSmokeCheck.ts` | A | `a031fe4739063d5e8b16e1ee4a0137467dfaadb5` | NOT ALLOWED (gate fails) |
| `server/v4DisputeEvidencePackVerifier.test.ts` | A | `f306d120cd402ae6d5f70081c4f4242f1247b1d9` | NOT ALLOWED (gate fails) |
| `server/v4DisputeEvidencePackVerifier.ts` | A | `48c0182324c4c4acc34b9bf3986976725521e0b9` | NOT ALLOWED (gate fails) |
| `server/v4DomainIntegrationSmoke.test.ts` | A | `441e43d5b2f12cecbbd007025facdd245b87460e` | NOT ALLOWED (gate fails) |
| `server/v4DpdpConsentContract.test.ts` | A | `239510cc05f1a964c9d07ab4c1bad57bc401e964` | NOT ALLOWED (gate fails) |
| `server/v4DpdpConsentContract.ts` | A | `752446a2db1e4eea86c622a4be3da7457d8ccfed` | NOT ALLOWED (gate fails) |
| `server/v4DpdpConsentLedger.test.ts` | A | `6b01d2ba2ff2dddfaf3c86df69fe1e5bab6c66f6` | NOT ALLOWED (gate fails) |
| `server/v4DpdpConsentLedger.ts` | A | `3ece78dbe83a824daa5805241d4040491fff000c` | NOT ALLOWED (gate fails) |
| `server/v4DpdpDsarWorkflowGuard.test.ts` | A | `b2af2d82dadb39276077a8bfe5faf4b62310aebc` | NOT ALLOWED (gate fails) |
| `server/v4DpdpDsarWorkflowGuard.ts` | A | `067d5f5a3083c91e114402ad6da828036f39349c` | NOT ALLOWED (gate fails) |
| `server/v4DurableCallbackGuard.test.ts` | A | `45e6617afb0207ce724aaffd58dbd467330e942c` | NOT ALLOWED (gate fails) |
| `server/v4DurableCallbackGuard.ts` | A | `84258b9d573f962299a615e796cf310395f2afdb` | NOT ALLOWED (gate fails) |
| `server/v4E2eSuiteManifest.test.ts` | A | `b83996816f79b1ebbac2bc7a026996ee912a7716` | NOT ALLOWED (gate fails) |
| `server/v4EnvAndSecretLeakVerifier.test.ts` | A | `b3a722004cc01bf268b0f0d503bc583a1ea3a984` | NOT ALLOWED (gate fails) |
| `server/v4EnvAndSecretLeakVerifier.ts` | A | `b68d2787f5e5561aeebb6647b69e0121a467fbdc` | NOT ALLOWED (gate fails) |
| `server/v4EnvConfigValidator.test.ts` | A | `dbb9f6735d8d02ede54aa80c547811f9b66ca0e4` | NOT ALLOWED (gate fails) |
| `server/v4EnvConfigValidator.ts` | A | `58d0275949b2da40f9be59688213a51af6f8e316` | NOT ALLOWED (gate fails) |
| `server/v4EnvStartupGuard.test.ts` | A | `881cd8a902c03c166ea18d387e9e15cf15dbda1e` | NOT ALLOWED (gate fails) |
| `server/v4EnvStartupGuard.ts` | A | `d0c196c9f3f419da236c096dc52e17f006f78a70` | NOT ALLOWED (gate fails) |
| `server/v4EpfoEsicStatutoryCalc.test.ts` | A | `50b6f5e44876249610b49b7928ef5a16e3e75a56` | NOT ALLOWED (gate fails) |
| `server/v4EpfoEsicStatutoryCalc.ts` | A | `d277130a83fb019b24a3049b9e790badbe207010` | NOT ALLOWED (gate fails) |
| `server/v4ErrorRecoveryContract.test.ts` | A | `14409421cacd1874d201defdc95afe0f98c9a6d3` | NOT ALLOWED (gate fails) |
| `server/v4ErrorRecoveryContract.ts` | A | `d96eeb6c4f841932fc1f2d6e5fc4637be6221530` | NOT ALLOWED (gate fails) |
| `server/v4ExactInrFormat.test.ts` | A | `977583432288069e563cf6f2fa87735bf33c91d1` | NOT ALLOWED (gate fails) |
| `server/v4ExternalAdapters.test.ts` | A | `be51e39382ee600d000f552cc0b1293adf199497` | NOT ALLOWED (gate fails) |
| `server/v4ExternalAdapters.ts` | A | `c8df74b59524d47bb37f62312b77afbfacc49aab` | NOT ALLOWED (gate fails) |
| `server/v4ExternalProviderGate.test.ts` | A | `c14b6943072f134c52dfacd0799ae1e7a895b87e` | NOT ALLOWED (gate fails) |
| `server/v4ExternalProviderGate.ts` | A | `4b8d5a3af87e2bab4c2510690740e1af7b9e460c` | NOT ALLOWED (gate fails) |
| `server/v4FeatureFlagRolloutGuard.test.ts` | A | `b8f1921439074d88e1c0db4ced7d1804f1552c92` | NOT ALLOWED (gate fails) |
| `server/v4FeatureFlagRolloutGuard.ts` | A | `f1137851926863358ed04f4f58161a9a2784e078` | NOT ALLOWED (gate fails) |
| `server/v4FinalAdminOps.test.ts` | A | `926640ed107ab050b1c9274d56d1b8ffac6d42d0` | NOT ALLOWED (gate fails) |
| `server/v4FinalAdminOpsApi.ts` | A | `476eed8f7090fd55cb3ff1e0f8267941f9b8df4b` | exact blob MISMATCH (expected 75b0ec15) |
| `server/v4FinalAgencyOps.test.ts` | A | `99216366589487ab65fc7ac26722c4090f2d6bb0` | NOT ALLOWED (gate fails) |
| `server/v4FinalAgencyOpsApi.ts` | A | `a5ac349ccb67a073b9eeb4bd84d4787b80120f9b` | exact blob MATCH |
| `server/v4FinalBuyerOps.test.ts` | A | `a4881ba5aca124cb42b3b451a0a9c5f7d1312ce4` | NOT ALLOWED (gate fails) |
| `server/v4FinalBuyerOpsApi.ts` | A | `b6d1092a848dabdb3b7c7ceaaae9389a1b9f2201` | exact blob MISMATCH (expected fd943892) |
| `server/v4FinalWorkerOps.test.ts` | A | `d6fc39a2cb3e56f51b37e5f907f698b2914fd3db` | NOT ALLOWED (gate fails) |
| `server/v4FinalWorkerOpsApi.ts` | A | `e68d02b6ae2fea72b02381c9c1806c3f0572f7dc` | NOT ALLOWED (gate fails) |
| `server/v4FinalWorkerOpsMount.test.ts` | A | `02b099b13c12cb7f9cca4476d437b665d3df6dfe` | NOT ALLOWED (gate fails) |
| `server/v4FinanceMfaGrant.test.ts` | A | `4364d70f1b0bdc8a382c79d056df073d7ff5fd9c` | NOT ALLOWED (gate fails) |
| `server/v4FormValidationContract.test.ts` | A | `b4431e08118cb726573362700c5b3a9de1e539ba` | NOT ALLOWED (gate fails) |
| `server/v4FormValidationContract.ts` | A | `e86f01540510ebf9b94bc4214031054242b85e52` | NOT ALLOWED (gate fails) |
| `server/v4FourRoleRbacMatrix.test.ts` | A | `d71779550442187ac9686e0dac50e4602acf4460` | NOT ALLOWED (gate fails) |
| `server/v4GateRunner.test.ts` | A | `8192fe3a674783bd9b0efff784e8ebb9e6a88f71` | NOT ALLOWED (gate fails) |
| `server/v4GithubActionsMatrixCheck.test.ts` | A | `48fea48a4fe602019dc6b8a3949d6eb9c74764ea` | NOT ALLOWED (gate fails) |
| `server/v4GithubActionsMatrixCheck.ts` | A | `d08e9e1452ed432724b3a95bd57ca7a5b3e10dce` | NOT ALLOWED (gate fails) |
| `server/v4Gm25AcceptanceRunner.test.ts` | A | `c21f70a5fef56f38a2f70e6ce930dc9a53ef6ca3` | NOT ALLOWED (gate fails) |
| `server/v4Gm25ApiAdapters.test.ts` | A | `fc82f5cd6e92f4ee6becffe0f2fa7ad5957e59a4` | NOT ALLOWED (gate fails) |
| `server/v4Gm25AtomicSettlement.test.ts` | A | `d14a1fedf3eb3dafc1a201aa8b4e463982927796` | NOT ALLOWED (gate fails) |
| `server/v4Gm25AuditExport.test.ts` | A | `254835a46ae5033b4f44a11c97699ee11cb02817` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Bootstrap.test.ts` | A | `fdfa881b91ef5fde718c65c4953f3712a70ced54` | NOT ALLOWED (gate fails) |
| `server/v4Gm25CanonicalSchema.test.ts` | A | `4fbbe7abfc5cdbf5c93eb7b2a9fb89fe2a2bff46` | NOT ALLOWED (gate fails) |
| `server/v4Gm25ChaosSafetyMega.test.ts` | A | `babc0e0496c0d4de1e1ba912712fabb7a8d802b4` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Compliance.test.ts` | A | `93fe0243224123f1528ed8654e1a97a14370c28b` | NOT ALLOWED (gate fails) |
| `server/v4Gm25ComplianceAndOnboarding.test.ts` | A | `f78f5c5ed20e60a75f339a2a932ec79c31d758dc` | NOT ALLOWED (gate fails) |
| `server/v4Gm25DbAndWebhookContracts.test.ts` | A | `8157549b91005fb7966d711be5de009d01aa42c1` | NOT ALLOWED (gate fails) |
| `server/v4Gm25DdlRlsContract.test.ts` | A | `e71153fb54569af7181dca6b534c8a8d8a3c7a72` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Dispatch.test.ts` | A | `7c50fccb26e83c00ba2e65872563e82fddb8fff5` | NOT ALLOWED (gate fails) |
| `server/v4Gm25EpfoEsicAdapter.test.ts` | A | `847d33cc150bb4a7e2312760a1fe12fca312253f` | NOT ALLOWED (gate fails) |
| `server/v4Gm25ExpressMount.test.ts` | A | `862188bbfedaa3e44755acb50bf82a098b787250` | NOT ALLOWED (gate fails) |
| `server/v4Gm25FixtureFactory.test.ts` | A | `ee7e99392526e1b030f0479bed2d6e37facd782e` | NOT ALLOWED (gate fails) |
| `server/v4Gm25HealthAndMetrics.test.ts` | A | `aa6858b18fa84404930ae6f26d006689f7eac5b8` | NOT ALLOWED (gate fails) |
| `server/v4Gm25HistoricalUtrs033k.test.ts` | A | `1f36f4c51d7adaa11f3e8df2b261deb041223fba` | NOT ALLOWED (gate fails) |
| `server/v4Gm25L10nAndA11y.test.ts` | A | `69d4bba8b2460ddd9d457e3efac97ca9ffbebcf7` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Muster.test.ts` | A | `a4bc372af4b03cc26e440ced54d46b26c0a079fb` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Observability.test.ts` | A | `20f29cb4ae33b62209389e99a6e03dcfffea8d81` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Offline.test.ts` | A | `e953057f5567c18dc10fc07c78ae21d2a8ab4237` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Payments.test.ts` | A | `772531eb7332a8b7036b93151ebbd33ea54b782f` | NOT ALLOWED (gate fails) |
| `server/v4Gm25PgHistoricalUtrAdapter.test.ts` | A | `f04e9bd8227bb0bae3fa3941d7a2a8b988ca5bf9` | NOT ALLOWED (gate fails) |
| `server/v4Gm25PgIntegrationCheck.test.ts` | A | `2214af0242ee908acaad8395a5d05170f426fc23` | NOT ALLOWED (gate fails) |
| `server/v4Gm25PgRepos.test.ts` | A | `8b5fa8beec3e39b3b2b02b5613f545a0be330a48` | NOT ALLOWED (gate fails) |
| `server/v4Gm25PgStoreAndSql.test.ts` | A | `b2514a3fe72845c0dd7fe202219a4e4cd77ca683` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Public10.test.ts` | A | `364bf4ef632f0717f9f162e0104e93fa6acb48cb` | NOT ALLOWED (gate fails) |
| `server/v4Gm25RollbackCli.test.ts` | A | `ea7c1c6b92e12e1f32b729a46ad923cde81027e9` | NOT ALLOWED (gate fails) |
| `server/v4Gm25Routes.test.ts` | A | `d27e5306c1494bba154b804563613ecaa4dd0d44` | NOT ALLOWED (gate fails) |
| `server/v4Gm25RunbookContract.test.ts` | A | `a66804b2e2abc2f5c8b7e31e58d7ee093d35c463` | NOT ALLOWED (gate fails) |
| `server/v4Gm25SecurityAudit.test.ts` | A | `7618b84d79434296920b29b48bcecc69f91c78b6` | NOT ALLOWED (gate fails) |
| `server/v4Gm25SeedCli.test.ts` | A | `b33b9ea551326cb3d139763e2d079d1b430248d0` | NOT ALLOWED (gate fails) |
| `server/v4Gm25ServerMiddleware.test.ts` | A | `4659c7b4c70928420aa1fe60acf6dcd0dd2620bb` | NOT ALLOWED (gate fails) |
| `server/v4Gm25SettlementReconciler.test.ts` | A | `3fcaeecdc998c457b272d684c2caef3f22139d2f` | NOT ALLOWED (gate fails) |
| `server/v4Gm25SharedContract.test.ts` | A | `5127163a2340778053c43002d3648afbc0ee3e9e` | NOT ALLOWED (gate fails) |
| `server/v4Gm25SignedReceipt.test.ts` | A | `9a6b0fb87da2651e0516580c795acbc0643f4174` | NOT ALLOWED (gate fails) |
| `server/v4Gm25StreamingExport.test.ts` | A | `d71ac42907deec76892097e5febedc347ddd6616` | NOT ALLOWED (gate fails) |
| `server/v4Gm25SyncAndMuster.test.ts` | A | `30cc73f55153176d6c40e13e6e31b9bb71e89efb` | NOT ALLOWED (gate fails) |
| `server/v4Gm25TenantUnique033j.test.ts` | A | `c3086ff5f3a6217cbfb8893cde1f2b94018b5064` | NOT ALLOWED (gate fails) |
| `server/v4GracefulShutdown.test.ts` | A | `097b9d012c3ed0d60d2946e19b332110cafe4efe` | NOT ALLOWED (gate fails) |
| `server/v4GracefulShutdown.ts` | A | `c5ebc4a8f20146b12c2801729a69dd172794d24d` | NOT ALLOWED (gate fails) |
| `server/v4GstInvoiceCalculator.test.ts` | A | `204d8bb649246351112b55532ddf6e16b20bd4a4` | NOT ALLOWED (gate fails) |
| `server/v4GstInvoiceCalculator.ts` | A | `70024d2553f1b78c7aba7fc9ff21ca17cbdc905d` | NOT ALLOWED (gate fails) |
| `server/v4GstInvoiceNumberingGuard.test.ts` | A | `32027768fe620834b938502c800a7b899caffda4` | NOT ALLOWED (gate fails) |
| `server/v4GstInvoiceNumberingGuard.ts` | A | `e2d1dc6f7a71c369c451b83379a5674c12536ad4` | NOT ALLOWED (gate fails) |
| `server/v4GstTdsSettlementContract.test.ts` | A | `738c5f4bc1ddd6590205251861c755465d43e417` | NOT ALLOWED (gate fails) |
| `server/v4HealthReadinessGuard.test.ts` | A | `2bb0f8ff6fa3c2694a2dbf5e9b56ca30b73a62f5` | NOT ALLOWED (gate fails) |
| `server/v4HealthReadinessGuard.ts` | A | `226b223868947d02778acec4b1a046eca06388dd` | NOT ALLOWED (gate fails) |
| `server/v4HubCoverageAudit.test.ts` | A | `f2400d28d4f63bf141fb96378144b519e8c39050` | NOT ALLOWED (gate fails) |
| `server/v4HubCoverageAudit.ts` | A | `4cfbe0cd093cc3b1033883479bbbbf6b422d4638` | NOT ALLOWED (gate fails) |
| `server/v4HubIndexWiring.test.ts` | A | `0e2d633185027dae8d1d9e6af9030f6f748012e0` | NOT ALLOWED (gate fails) |
| `server/v4HubIndexWiring.ts` | A | `dd214b38754c6be14c01bcf6b0ea69ab3bc66f42` | NOT ALLOWED (gate fails) |
| `server/v4HubMountHelper.test.ts` | A | `1c378fdf4e18c51fa2a4c6173cbba13640134ad2` | NOT ALLOWED (gate fails) |
| `server/v4HubMountHelper.ts` | A | `dca4cad20ba7aad591e1432612b27b27edecd4f7` | NOT ALLOWED (gate fails) |
| `server/v4HubRegistryManifestIndex.test.ts` | A | `561fd7ba5f7b96163e8a9a3d853b8fabd536f0a4` | NOT ALLOWED (gate fails) |
| `server/v4HubSafetyGate.test.ts` | A | `1c9771ea99bc76348d36c6a996f14c9bc364442b` | NOT ALLOWED (gate fails) |
| `server/v4HubUnifiedRegistry.test.ts` | A | `19b23b2c4cbe7b0662d1e52fa1166ccb02685cae` | NOT ALLOWED (gate fails) |
| `server/v4HubWaveXAlias.test.ts` | A | `27e1101ec006226240dc7fbc7175b6d249129340` | NOT ALLOWED (gate fails) |
| `server/v4HubWaveXAlias.ts` | A | `aa2733147b10c7a9a7e7f1c66d90939523dcf1b6` | NOT ALLOWED (gate fails) |
| `server/v4I18nAuthCsvPanIndia.test.ts` | A | `18546d9e823d7bc3295db6558dd7a5fee8d2b8ef` | NOT ALLOWED (gate fails) |
| `server/v4IdempotencyReserveGuard.test.ts` | A | `eb359daf79739b4875c507b293e1f8550e27e23a` | NOT ALLOWED (gate fails) |
| `server/v4IdempotencyReserveGuard.ts` | A | `e30f1318f497eaf3f001cccbb63f57bd1cfd9ae2` | NOT ALLOWED (gate fails) |
| `server/v4InboundEventDeduper.test.ts` | A | `e490b2a736a7e6bf4bbb8724b31b0d7eb990d158` | NOT ALLOWED (gate fails) |
| `server/v4InboundEventDeduper.ts` | A | `b51cd6bc2c0e1cf4933f03e4b84b0276a67a0af0` | NOT ALLOWED (gate fails) |
| `server/v4IncidentCommsTemplateGuard.test.ts` | A | `9a8cf43f605eb971b6c27b9cb0be3ea8a53510bf` | NOT ALLOWED (gate fails) |
| `server/v4IncidentCommsTemplateGuard.ts` | A | `1f240c0b36a77afc57a5b12cc0c83c0fd5e66b6d` | NOT ALLOWED (gate fails) |
| `server/v4IntegrationPendingAdapterMap.test.ts` | A | `1b479425b9ec611803813a1c9b1ef580cdea126d` | NOT ALLOWED (gate fails) |
| `server/v4IntegrationPendingAdapterMap.ts` | A | `cab4ee681623ef736d8c55c0116e254d6d8862e6` | NOT ALLOWED (gate fails) |
| `server/v4IntegrationPendingMatrix.test.ts` | A | `5719ad1db9de1e15503bb58e595806e0b2f063bb` | NOT ALLOWED (gate fails) |
| `server/v4InvoicePromoBigIntInr.test.ts` | A | `8f3a908b39e577d69cf3e5bc1c7972084e651418` | NOT ALLOWED (gate fails) |
| `server/v4KeyRingManager.test.ts` | A | `3922e15590133c1d7c27dc02211b3f84ebe39c59` | NOT ALLOWED (gate fails) |
| `server/v4KeyRingManager.ts` | A | `b9a39635cd9b0621f613f5e2c48b27b6cf658940` | NOT ALLOWED (gate fails) |
| `server/v4LaunchGateEvaluator.test.ts` | A | `048b024815347488407f18bd139162de75f2acff` | NOT ALLOWED (gate fails) |
| `server/v4LaunchGateEvaluator.ts` | A | `69624c0a65479e3f2a3a640af64a7df14c8fda7d` | NOT ALLOWED (gate fails) |
| `server/v4LedgerReconciliation.test.ts` | A | `de3344e8e988ad10530446dbe9289853d4a94bf1` | NOT ALLOWED (gate fails) |
| `server/v4LedgerReconciliation.ts` | A | `e0bc7ad89ed11797edbaba8572e08ee46c9f8ec8` | NOT ALLOWED (gate fails) |
| `server/v4LocaleBundleParityChecker.test.ts` | A | `7e99c88c68b41c56a1dce993a4b1c74ec025c36b` | NOT ALLOWED (gate fails) |
| `server/v4LocaleBundleParityChecker.ts` | A | `a1b7c6f508a53d7f78badc4bead4d082e6ac2204` | NOT ALLOWED (gate fails) |
| `server/v4LocalizationParity.test.ts` | A | `fd656070e236d14e28fe5012d89e9d3d515460bf` | NOT ALLOWED (gate fails) |
| `server/v4LogSanitizer.test.ts` | A | `622d9bb1d76b1f71707bc1dc7fefb52cef2a7827` | NOT ALLOWED (gate fails) |
| `server/v4LogSanitizer.ts` | A | `508d05762d9dfee15836c45be293e2bd983979ac` | NOT ALLOWED (gate fails) |
| `server/v4MakerCheckerContract.test.ts` | A | `cb4a04246202cef9f80637016fae3192cbbc5ea7` | NOT ALLOWED (gate fails) |
| `server/v4MakerCheckerContract.ts` | A | `d1c04d71f29046ebda83d7eb824c07bc1432cf69` | NOT ALLOWED (gate fails) |
| `server/v4ManifestPromotionDryRun.test.ts` | A | `ba5653f98c8f7818f1b24e313438026ab5b8965e` | NOT ALLOWED (gate fails) |
| `server/v4ManifestPromotionDryRun.ts` | A | `97228a14fb714053f9c9ab8116dd6c1681773c44` | NOT ALLOWED (gate fails) |
| `server/v4MarketplaceBuyerNullGuard.test.ts` | A | `94e1ee98607e071253058baf6c04aaf1cbf869f0` | NOT ALLOWED (gate fails) |
| `server/v4MigrationOrderGuard.test.ts` | A | `f000e986ea2824f5b4be39f95c60f24bfb6d18a5` | NOT ALLOWED (gate fails) |
| `server/v4MigrationOrderGuard.ts` | A | `3d5d337b482c2bbc483657d9b900d6b6fe26e4b6` | NOT ALLOWED (gate fails) |
| `server/v4MoneyContractGuard.test.ts` | A | `73f81db894cfe09450966b89d8a00ba73893bbee` | NOT ALLOWED (gate fails) |
| `server/v4MoneyContractGuard.ts` | A | `5f794e27e9eb28373b9d23501dc41a14cbab9bbb` | NOT ALLOWED (gate fails) |
| `server/v4MultiCityTaxZoneResolver.test.ts` | A | `282092fbb5384fe694444bcb7d65a6dc01642fe3` | NOT ALLOWED (gate fails) |
| `server/v4MultiCityTaxZoneResolver.ts` | A | `591da17cc5f30fcdefa212135a7d667b528cb797` | NOT ALLOWED (gate fails) |
| `server/v4MultiLangI18nParityGuard.test.ts` | A | `211bf57b39ec1d6ea9b2b60833972b3dc6655b8d` | NOT ALLOWED (gate fails) |
| `server/v4MultiLangI18nParityGuard.ts` | A | `e635c8d29a2a4df7fa586ed2f92f1b8d66b36b21` | NOT ALLOWED (gate fails) |
| `server/v4MultiPropertyContextGuard.test.ts` | A | `bfb3246561b4a84b06aad9aab4687168fcc6741e` | NOT ALLOWED (gate fails) |
| `server/v4MultiPropertyContextGuard.ts` | A | `b5a9b03082b2a48a5dc41dd44ab6e34f7fd5dd97` | NOT ALLOWED (gate fails) |
| `server/v4NineteenCatMatrix.test.ts` | A | `891e0a5bd6fba538fc66ffd10bf32926069539af` | NOT ALLOWED (gate fails) |
| `server/v4NotificationContract.test.ts` | A | `324faf04c671998c526e5ba87e7034db8913ef37` | NOT ALLOWED (gate fails) |
| `server/v4NotificationContract.ts` | A | `a4de982559fab8332eca925362f768cee7409ea5` | NOT ALLOWED (gate fails) |
| `server/v4NotificationDispatchEngine.test.ts` | A | `8b2b1b8a34bdee354e2b270e9a4545b8a6a523f0` | NOT ALLOWED (gate fails) |
| `server/v4NotificationDispatchEngine.ts` | A | `e0b6e9ffe133fdde4137dabde0ebe9f4256ee93a` | NOT ALLOWED (gate fails) |
| `server/v4OfflineAttendanceQueue.test.ts` | A | `a526e5338e21c528e68ef4262950a7315b4bdd92` | NOT ALLOWED (gate fails) |
| `server/v4OneShotSecurity.test.ts` | A | `60fd477851e0aab9f308c91dafb03e211468e560` | NOT ALLOWED (gate fails) |
| `server/v4OpenApiContractVerifier.test.ts` | A | `65a947be1ca46a1216db78232773ba1b5de7baff` | NOT ALLOWED (gate fails) |
| `server/v4OpenApiContractVerifier.ts` | A | `792954d51c46c1834459cbf701426230bc2a1be4` | NOT ALLOWED (gate fails) |
| `server/v4PaginationCursorCodec.test.ts` | A | `7d0bcb8c3eea72fe2da73e32f122bb3fff47a17d` | NOT ALLOWED (gate fails) |
| `server/v4PaginationCursorCodec.ts` | A | `467880356f47511a167b4662afec7a9d6a491bdb` | NOT ALLOWED (gate fails) |
| `server/v4PanIndiaCityRegistry.test.ts` | A | `fd019a7da24832e7e01f0fca8678aa904e34214a` | NOT ALLOWED (gate fails) |
| `server/v4PanIndiaFormat.test.ts` | A | `08ecc29722783d0aca1e77c3fe489edc8f624104` | NOT ALLOWED (gate fails) |
| `server/v4PayoutDisputeContract.test.ts` | A | `0d51b5b2b3705e5f5ddc2cac4df3c6ee0ad6ccad` | NOT ALLOWED (gate fails) |
| `server/v4PayoutDisputeContract.ts` | A | `a57ea4a552ef9798ba6f7c1779c71e93a57fdcf6` | NOT ALLOWED (gate fails) |
| `server/v4PayoutOutboxZeroFee.test.ts` | A | `050763b5e30a7639a150e80f83ed1b7c50022a00` | NOT ALLOWED (gate fails) |
| `server/v4PayoutReconciliationAlertRules.test.ts` | A | `a8353e57cc305e7a7cae024dbf2d2ee8e336cbc8` | NOT ALLOWED (gate fails) |
| `server/v4PayoutReconciliationAlertRules.ts` | A | `efa9871c6940f2035ef4414e4dad92fc2714ab34` | NOT ALLOWED (gate fails) |
| `server/v4PendingAgencyApi.pg16.test.ts` | A | `9f751e2f5b2062f7a2f0384df4c39a51bbcb8f87` | NOT ALLOWED (gate fails) |
| `server/v4PendingAgencyApi.test.ts` | A | `8c2c6c7fcdd47bf6da47915b4273a1667618f8ed` | NOT ALLOWED (gate fails) |
| `server/v4PendingAgencyApi.ts` | A | `16df4cd080daf1ffd15f95a4212b61d81108d7b3` | NOT ALLOWED (gate fails) |
| `server/v4PendingBuyerApi.test.ts` | A | `fb6df4d3036c29dfeecd0aa1b124d70ba1c36324` | NOT ALLOWED (gate fails) |
| `server/v4PendingBuyerApi.ts` | A | `13de483b1ab80a6e11fd6dd90024e59c2595fc39` | NOT ALLOWED (gate fails) |
| `server/v4PendingBuyerWorker.pg16.test.ts` | A | `968ded72f9c258a0e3f70cb9e346b8ade9d48085` | NOT ALLOWED (gate fails) |
| `server/v4PendingPublicApi.test.ts` | A | `2aad35942c16c87dc348ff14a2002add4ff6bb05` | NOT ALLOWED (gate fails) |
| `server/v4PendingPublicApi.ts` | A | `c560d3c37b9bf7078c3d4c1748b1af2626c54ec7` | NOT ALLOWED (gate fails) |
| `server/v4PendingReadSafety.ts` | A | `94bcda78014f0160a0a969f0f90c699427a15f85` | NOT ALLOWED (gate fails) |
| `server/v4PendingWorkerApi.test.ts` | A | `954cb8647e2db9ec3103c3c4d6142ed5da2268be` | NOT ALLOWED (gate fails) |
| `server/v4PendingWorkerApi.ts` | A | `a30bcc50b92d585de518ce412d2fbc7627f4e8ae` | NOT ALLOWED (gate fails) |
| `server/v4PerfBudgetContract.test.ts` | A | `980cb2b02f12398b70fce9e2266190815ae9ed26` | NOT ALLOWED (gate fails) |
| `server/v4PerformanceSlo.test.ts` | A | `510dfeb804ff0b32b7f8033c06a371aacecc8a9f` | NOT ALLOWED (gate fails) |
| `server/v4PerformanceSlo.ts` | A | `b5921f908dad0a354148200f8de79b46ef6b9eb3` | NOT ALLOWED (gate fails) |
| `server/v4PgRetentionArchivalGuard.test.ts` | A | `bb912fa9aa87ebf5c718563a30aff215da23209b` | NOT ALLOWED (gate fails) |
| `server/v4PgRetentionArchivalGuard.ts` | A | `acee89c9f8903b80c1183ebbc6d585e113f163ed` | NOT ALLOWED (gate fails) |
| `server/v4PiiLogScrubber.test.ts` | A | `6c568f8fbb141e276322db36f6a1be6ee936b5db` | NOT ALLOWED (gate fails) |
| `server/v4PiiLogScrubber.ts` | A | `725563f087c1197a88f0f4efb08b2e920b5a7892` | NOT ALLOWED (gate fails) |
| `server/v4PilotOpsBearer.test.ts` | A | `75c94d1ab8a4581c4f49a66dd4ee0db0e81ef238` | NOT ALLOWED (gate fails) |
| `server/v4PolicyPacksPanIndia.test.ts` | A | `97cfe978197be78b507028ad6a79da044ad622c6` | NOT ALLOWED (gate fails) |
| `server/v4PreCiReadiness.test.ts` | A | `89c6c07c0f31fe833a74a37322a84e3d442aa340` | NOT ALLOWED (gate fails) |
| `server/v4PrePushGateCheck.test.ts` | A | `84e69db766d8241ca8342a8156bf91e7d83a80e9` | NOT ALLOWED (gate fails) |
| `server/v4PrePushGateCheck.ts` | A | `39005171f82b0c9cafdfa53a3e3ac0bc443d1c76` | NOT ALLOWED (gate fails) |
| `server/v4PrivacyPiiShield.test.ts` | A | `8f554643ae0e5d6a53078972c0974b324f6e1428` | NOT ALLOWED (gate fails) |
| `server/v4PrivacyPiiShield.ts` | A | `04f5480d583fec403db2ec82ebbfd66a897791ce` | NOT ALLOWED (gate fails) |
| `server/v4ProductShellLazy.test.ts` | A | `5ffc39daa1aefd46707ac0a8d3cdcbc5acb62e12` | NOT ALLOWED (gate fails) |
| `server/v4PromotionReadiness.test.ts` | A | `3f4f365a8f9544d0a58c09a95a9a205fdaa57561` | NOT ALLOWED (gate fails) |
| `server/v4PublicSupportTicketGuard.test.ts` | A | `6290ec3a40619c388fd8a73b48ad6f02b66a1dc4` | NOT ALLOWED (gate fails) |
| `server/v4PublicSupportTicketGuard.ts` | A | `3f3d1a004995f231cbb7a2ca80b916d39d2d31c6` | NOT ALLOWED (gate fails) |
| `server/v4PwaCompatContract.test.ts` | A | `6e603f5fb224a95f88b563f3d220421f587376d0` | NOT ALLOWED (gate fails) |
| `server/v4RateLimitAndAbusePolicy.test.ts` | A | `bd6a76c583f54fc3c91060f40d52d0ddbe3790f6` | NOT ALLOWED (gate fails) |
| `server/v4RateLimitAndAbusePolicy.ts` | A | `7aba370a60cb9ba9be45b73e47e228bede19ade2` | NOT ALLOWED (gate fails) |
| `server/v4RecoveryPlaybook.test.ts` | A | `b36346a74736f494db96c316cd29a8f85cda3ea6` | NOT ALLOWED (gate fails) |
| `server/v4ReleaseReadiness.test.ts` | A | `6cf73b6c75f7d385ab47303117229e853b25f611` | NOT ALLOWED (gate fails) |
| `server/v4RemoteCiTriageRules.test.ts` | A | `03a118d3a6b2f1cbf34ea1767759b8db4cd5553e` | NOT ALLOWED (gate fails) |
| `server/v4RemoteCiTriageRules.ts` | A | `ebce153d99ab8e50e3bad9def89a2acead44f9b9` | NOT ALLOWED (gate fails) |
| `server/v4ReportCsv.ts` | A | `cc633b45d6ba2c7a4f8e5aee86a79700cff2becb` | NOT ALLOWED (gate fails) |
| `server/v4ReportPrivacy.ts` | A | `40e3dd556ba414c6092efc6a37b87ab4ce98a1ad` | NOT ALLOWED (gate fails) |
| `server/v4ReportsExportsApi.test.ts` | A | `b223847b2766931a07eac53919c9fd8d6eb51b4e` | NOT ALLOWED (gate fails) |
| `server/v4ReportsExportsApi.ts` | A | `6cbec14f51625bb1b76ddbb7121122f343eb4f78` | exact blob MATCH |
| `server/v4RequestSafetyGuard.test.ts` | A | `0b40de0b57ede7784e2ffe7e2d480e557554bd9a` | NOT ALLOWED (gate fails) |
| `server/v4RequestSafetyGuard.ts` | A | `d0b2d307e47d8f29b491e6d7425aea385a16694b` | NOT ALLOWED (gate fails) |
| `server/v4RlsPolicyVerifier.test.ts` | A | `df7a1f072b78ced963ecaf8188bb917fb4894274` | NOT ALLOWED (gate fails) |
| `server/v4RlsPolicyVerifier.ts` | A | `cf91974771a292b9a0752912fa7495752e6df544` | NOT ALLOWED (gate fails) |
| `server/v4RollbackSafetyCheck.test.ts` | A | `08258abef0f7c85a3bf71736420c83f93b537070` | NOT ALLOWED (gate fails) |
| `server/v4RollbackSafetyCheck.ts` | A | `4d22d31607503d2ffa2f92a49af9902c9995a13b` | NOT ALLOWED (gate fails) |
| `server/v4RuntimeGuardMiddleware.test.ts` | A | `2ec49fcdf22c195eceb67169e55eaf8cbe0db1ee` | NOT ALLOWED (gate fails) |
| `server/v4RuntimeGuardMiddleware.ts` | A | `a686e792ecb7fd5578d9db3020c4a386a4aa78a1` | NOT ALLOWED (gate fails) |
| `server/v4RuntimeGuardWiring.test.ts` | A | `99ae2f2b6dd7db3b02bc72406b6d06ea536ac38d` | NOT ALLOWED (gate fails) |
| `server/v4SafetySosContract.test.ts` | A | `87da1a4ea5f69c6796c4214ab203c8e2df1e26aa` | NOT ALLOWED (gate fails) |
| `server/v4SafetySosContract.ts` | A | `67358526ea18bc466bfd9d69b272067b16834a40` | NOT ALLOWED (gate fails) |
| `server/v4ScheduledExportPackager.test.ts` | A | `26833b71f7d73e6f9bf12ae79b69cf749d35351a` | NOT ALLOWED (gate fails) |
| `server/v4ScheduledExportPackager.ts` | A | `a6eb1d2a10bf9d07da08c17c2786e52b2026e0e6` | NOT ALLOWED (gate fails) |
| `server/v4ScreenCatalogPanIndia.test.ts` | A | `5a7466d1699cdb0cc7505ed9ed761a10db2620af` | NOT ALLOWED (gate fails) |
| `server/v4SecurityHeadersGuard.test.ts` | A | `ffd9274471313cf1f99baa088849bb8a5a29acf7` | NOT ALLOWED (gate fails) |
| `server/v4SecurityHeadersGuard.ts` | A | `926ee22f5241e894917320fa91f8edd82f3368dc` | NOT ALLOWED (gate fails) |
| `server/v4SecurityMiddlewareBundle.test.ts` | A | `f1fe13b6f060e7f6b81cf0732c3d60f209c918fa` | NOT ALLOWED (gate fails) |
| `server/v4SecurityMiddlewareBundle.ts` | A | `6b3738a4ea38444ced4fb2560ac4d745ed594d50` | NOT ALLOWED (gate fails) |
| `server/v4SessionPolicyEvaluator.test.ts` | A | `349c30902239e3022970eae37336213107e52557` | NOT ALLOWED (gate fails) |
| `server/v4SessionPolicyEvaluator.ts` | A | `fd87db1aa527a37920ba005fcea96129c5afabbe` | NOT ALLOWED (gate fails) |
| `server/v4SettlementBatchReconciler.test.ts` | A | `0fbb0af88e247b1d342eacd3288523e57d9c650a` | NOT ALLOWED (gate fails) |
| `server/v4SettlementBatchReconciler.ts` | A | `56d9e1252c7ea38551faa0f67ece9e5e428d9ca4` | NOT ALLOWED (gate fails) |
| `server/v4ShiftCheckinGeofenceGuard.test.ts` | A | `1cfc68ac90ad73e0064dbad49a1d1889ae048515` | NOT ALLOWED (gate fails) |
| `server/v4ShiftCheckinGeofenceGuard.ts` | A | `e02b40fd28e1afa9e54ff02e0e318274049247a6` | NOT ALLOWED (gate fails) |
| `server/v4ShiftMinimumWageGuard.test.ts` | A | `5737968296a0758e0f97a3128bbc692d48bcdbbc` | NOT ALLOWED (gate fails) |
| `server/v4ShiftMinimumWageGuard.ts` | A | `6bfbc80f5dc09979eb76b6c9b7271cbb64cf646e` | NOT ALLOWED (gate fails) |
| `server/v4ShiftOverlapDetector.test.ts` | A | `d49b055509acb9df58f341197f03286c7d52009d` | NOT ALLOWED (gate fails) |
| `server/v4ShiftOverlapDetector.ts` | A | `45b64e7ef61eb0eba10deb598d60d328974c6024` | NOT ALLOWED (gate fails) |
| `server/v4ShiftReplacementSlaGuard.test.ts` | A | `8b36bd8f4ee8d92d799247d5f81d57dbf7b4ef95` | NOT ALLOWED (gate fails) |
| `server/v4ShiftReplacementSlaGuard.ts` | A | `3879b25a21c0a446ec53cfd655041f7a60aead7a` | NOT ALLOWED (gate fails) |
| `server/v4SingleUseTokenLifecycle.test.ts` | A | `d124663f9720d9fe3d65d3f3ec27782912bbf8a8` | NOT ALLOWED (gate fails) |
| `server/v4SingleUseTokenLifecycle.ts` | A | `fe072e536574ebceb827bac20d664a9fe49df119` | NOT ALLOWED (gate fails) |
| `server/v4SlaEscalationStateMachine.test.ts` | A | `e5eda94084403ad86d437af43637bb243281410a` | NOT ALLOWED (gate fails) |
| `server/v4SlaEscalationStateMachine.ts` | A | `6bd70784141484927d9354ba9dffeecad07374c8` | NOT ALLOWED (gate fails) |
| `server/v4SlidingWindowRateLimiter.test.ts` | A | `2ba82d3e7a695c55759e89b8579f949edfa50c8b` | NOT ALLOWED (gate fails) |
| `server/v4SlidingWindowRateLimiter.ts` | A | `809a7fb37a93b50a434c358cc0de696e93ebc443` | NOT ALLOWED (gate fails) |
| `server/v4SloAndAlertThresholds.test.ts` | A | `184f2748b4888b8da12609c641021251a8d80455` | NOT ALLOWED (gate fails) |
| `server/v4SloAndAlertThresholds.ts` | A | `d245556171e5f0059d7a40d55224477724e9c421` | NOT ALLOWED (gate fails) |
| `server/v4SqlTemplateSafetyCheck.test.ts` | A | `02b8d3083b0d503f3e3918f16580fe8c9f6d56bd` | NOT ALLOWED (gate fails) |
| `server/v4SqlTemplateSafetyCheck.ts` | A | `1fc3db85b7197f1f07cfade76c0c1a427f2737cd` | NOT ALLOWED (gate fails) |
| `server/v4StandbyAutoCascadeEngine.test.ts` | A | `082ceed231930311ee1997277e8ff53f103aa486` | NOT ALLOWED (gate fails) |
| `server/v4StandbyAutoCascadeEngine.ts` | A | `37f6265b8e59d38967bf026e04d6c9a1d2b427c0` | NOT ALLOWED (gate fails) |
| `server/v4StandbyCapacityContract.test.ts` | A | `b464a47899d2a51791d3a425f0228021867d0c8e` | NOT ALLOWED (gate fails) |
| `server/v4StandbyCapacityContract.ts` | A | `861be889a492442621566e0b33ca1874afa0709b` | NOT ALLOWED (gate fails) |
| `server/v4StandbyIdempotencyKey.test.ts` | A | `45cc0868162bda8947ffc679efdfea607d690027` | NOT ALLOWED (gate fails) |
| `server/v4StandbyMultiHeadcount.test.ts` | A | `e5f76f157d7e2596e84eccf85dd2198b263d6048` | NOT ALLOWED (gate fails) |
| `server/v4StaticSecSummary.test.ts` | A | `0b6016069ccdc2cfe35c03b7369e714653a5aa70` | NOT ALLOWED (gate fails) |
| `server/v4StaticSecurityAudit.test.ts` | A | `a24de6da4e6cbec1421582d85b5723b034fe484f` | NOT ALLOWED (gate fails) |
| `server/v4StaticSecurityAudit.ts` | A | `687edda0a58548c3402b834194f4fa4f4729e9e6` | NOT ALLOWED (gate fails) |
| `server/v4StatutoryReturnFormatter.test.ts` | A | `c6cdb15c7b53a0dccde97552c3dc0c2cc4d22a94` | NOT ALLOWED (gate fails) |
| `server/v4StatutoryReturnFormatter.ts` | A | `0f5006f8ce154323b39157f96a520a3f3aa733dc` | NOT ALLOWED (gate fails) |
| `server/v4TailwindSourceHygiene.test.ts` | A | `e7b777932e66fcb6700434e47a8c3b353d134c94` | NOT ALLOWED (gate fails) |
| `server/v4TdsSection194cCalc.test.ts` | A | `27a4f76baaeb2fa8d83e4efc74a6fdcedd8fc7b6` | NOT ALLOWED (gate fails) |
| `server/v4TdsSection194cCalc.ts` | A | `58b429b194ee9c424a7964d403afa4d53db05308` | NOT ALLOWED (gate fails) |
| `server/v4TenantIsolationFuzz.test.ts` | A | `b9d963b9eabb043088939213550e51fdf2d1d3fa` | NOT ALLOWED (gate fails) |
| `server/v4TenantQuotaEnforcer.test.ts` | A | `a1ea6193f6baf6c1152148d61faf5889db5013b7` | NOT ALLOWED (gate fails) |
| `server/v4TenantQuotaEnforcer.ts` | A | `9de04fbc6a9c3c0fd16127936783f769db5116f0` | NOT ALLOWED (gate fails) |
| `server/v4TenantRbacMatrix.test.ts` | A | `a901f6a17c99cd98af83f4fdd3a89c1b9c4917d5` | NOT ALLOWED (gate fails) |
| `server/v4TenantRbacMatrix.ts` | A | `2329906a0ac74c297e939883d2eb9244218d18ac` | NOT ALLOWED (gate fails) |
| `server/v4TenantSuspensionCascade.test.ts` | A | `2d0df8767137adefc3c9cc3347a8f3448a119d2d` | NOT ALLOWED (gate fails) |
| `server/v4TenantSuspensionCascade.ts` | A | `905db26f3d852013c6d6dd83089f173ffff06128` | NOT ALLOWED (gate fails) |
| `server/v4VendorCredentialGate.test.ts` | A | `a85b606cf054b7942999a1b4884d6c2e17532f56` | NOT ALLOWED (gate fails) |
| `server/v4VendorCredentialGate.ts` | A | `873321073df1e91935a709047ea0c78e9737aa1b` | NOT ALLOWED (gate fails) |
| `server/v4VenueGeometryValidator.test.ts` | A | `4d7ce2884cbe671cec9437ed42a5f01eade97bcf` | NOT ALLOWED (gate fails) |
| `server/v4VenueGeometryValidator.ts` | A | `972c955f884ac218d574d61a5d539af0c086fcb4` | NOT ALLOWED (gate fails) |
| `server/v4WaveCBuyerProjection.test.ts` | A | `2b05d8301743a214d9c079d9e3100cba5e308d1a` | NOT ALLOWED (gate fails) |
| `server/v4WcagStaticSourceAudit.test.ts` | A | `1b9748c67ff5d1eb5c1fd6c6b5a41f4a5647b3a2` | NOT ALLOWED (gate fails) |
| `server/v4WcagStaticSourceAudit.ts` | A | `2451460e4fd1cbd9d606c0d7197dcc91994cf025` | NOT ALLOWED (gate fails) |
| `server/v4WebhookCryptoGuard.test.ts` | A | `91e59f98ccddf7a743cf3d8d4e84026875c18176` | NOT ALLOWED (gate fails) |
| `server/v4WebhookCryptoGuard.ts` | A | `dd8162f2258df2a2ae7084e673a48931b6750c46` | NOT ALLOWED (gate fails) |
| `server/v4WebhookDeliveryLedger.test.ts` | A | `545a2e3518d7f4fa61d642ddb8e9ca0701174063` | NOT ALLOWED (gate fails) |
| `server/v4WebhookDeliveryLedger.ts` | A | `ca19f824a312c6cd5f87e6cf9b53d491683f4297` | NOT ALLOWED (gate fails) |
| `server/v4WebhookReplayStore.test.ts` | A | `baa97502041156ed8c47050099ececea9f386e8c` | NOT ALLOWED (gate fails) |
| `server/v4WebhookReplayStore.ts` | A | `c561e16e03ed073545a72cb124db80492d159fcf` | NOT ALLOWED (gate fails) |
| `server/v4WebhookRetryPolicy.test.ts` | A | `1a4d7a954f9b2575a053c88be82db9a065286e06` | NOT ALLOWED (gate fails) |
| `server/v4WebhookRetryPolicy.ts` | A | `74f421b076d280c9cd6755a0041f5891313a4306` | NOT ALLOWED (gate fails) |
| `server/v4WiredRequestSchemas.test.ts` | A | `2c4726da8b65efab66e70c1c53ac0dc9e962f458` | NOT ALLOWED (gate fails) |
| `server/v4WiredRequestSchemas.ts` | A | `6bc69c5b4781ab8d9c989c257a0bca9fab07aea7` | NOT ALLOWED (gate fails) |
| `server/v4WorkerBigIntJson.test.ts` | A | `298d28c4bf80ab7359749d53eb576ac279450d08` | NOT ALLOWED (gate fails) |
| `server/v4WorkerDocumentExpiryGuard.test.ts` | A | `1690cfd5d4ae131c139a71e8cc5d3d4dd3484ce4` | NOT ALLOWED (gate fails) |
| `server/v4WorkerDocumentExpiryGuard.ts` | A | `bb61d95e8f94e66806ddca0f954e47776d4f47c2` | NOT ALLOWED (gate fails) |
| `server/v4WorkerEarningsZeroFee.test.ts` | A | `fba3113230a97c89ba2651c71d979337312572b1` | NOT ALLOWED (gate fails) |
| `server/v4WorkerReliabilityScorer.test.ts` | A | `63b1ae156e1c198d0f2e7e14297e6a8a4d6e4fa6` | NOT ALLOWED (gate fails) |
| `server/v4WorkerReliabilityScorer.ts` | A | `c08f14df807e493d4119b9f92de5ce5e0bfeda43` | NOT ALLOWED (gate fails) |
| `server/v4WorkerShiftIdemKey.test.ts` | A | `ef0582a0149a438aea93180fc350012b3f9cfbef` | NOT ALLOWED (gate fails) |
| `server/v4ZeroMockHygiene.test.ts` | A | `9a38b09fca54aff174499f22bc800ec575a9abff` | NOT ALLOWED (gate fails) |
| `server/waveB.test.ts` | M | `0fd29fba09ff457f48ebc0ed2c0c7880f921b36c` | allowlisted |
| `server/waveBApi.ts` | M | `5688f803a43d79e34010c27a513c9e265dc789d2` | allowlisted |
| `server/waveC.test.ts` | M | `e00cad6306b66b8a5c571f53c3cd88e07dc5945c` | allowlisted |
| `server/waveCApi.ts` | M | `b8a0640e47bb449a1d58fece71b00dfe886f93e3` | allowlisted |
| `server/waveCBatch2Api.queuePaging.test.ts` | A | `2e4c52fc8d86dd537e6abaa6997a6e00f15df503` | NOT ALLOWED (gate fails) |
| `server/waveCBatch2Api.ts` | A | `ac561117ac1aeef869901faa4ca3bc6fb33faec6` | allowlisted |
| `server/waveCBatch3Api.ts` | A | `15b49be233a508e756b1567ce452997865f55413` | allowlisted |
| `server/waveCBindings.pg16.test.ts` | A | `61ea6a5f787fef84913dbcc841c2ba937eb74812` | allowlisted |
| `server/waveCCanonicalEffectsA.pg16.test.ts` | A | `deaf0c09cf12b36aa1c7c9ad10504dc17e48b457` | NOT ALLOWED (gate fails) |
| `server/waveCCanonicalEffectsA.test.ts` | A | `d48fbb40f8722207c101437d1e0d89111137499f` | NOT ALLOWED (gate fails) |
| `server/waveCCanonicalEffectsA.ts` | A | `aa296030db5e575d810498d896240d7228191f71` | NOT ALLOWED (gate fails) |
| `server/waveCCanonicalEffectsB.pg16.test.ts` | A | `bae4bbd8053ea12e0bd5c126181f7bd37ac229fe` | allowlisted |
| `server/waveCCanonicalEffectsB.test.ts` | A | `4cdd37128dd297f68503ac31e82adaa7d2490dad` | allowlisted |
| `server/waveCCanonicalEffectsB.ts` | A | `a09994bb5172b2feb99b7df2672018f8978892d0` | allowlisted |
| `server/waveCCanonicalEffectsBApi.pg16.test.ts` | A | `d7f7493b00e4269b8c7b656685e375b04f4d010e` | NOT ALLOWED (gate fails) |
| `server/waveCCanonicalEffectsBApi.test.ts` | A | `cdc57b8c80a4e2ed3af65f1082330865539d76d3` | NOT ALLOWED (gate fails) |
| `server/waveCCanonicalEffectsBApi.ts` | A | `c5b81ecbce36988361092694381259e92be8b3b1` | NOT ALLOWED (gate fails) |
| `server/waveCE2e.pg16.test.ts` | A | `d8840f9459a1f8546784974d5b842b9b60751a65` | allowlisted |
| `server/waveCE2eApi.ts` | A | `930e7f81eb6e27ae47cf813c45e680e1007f86f8` | allowlisted |
| `server/waveCWebhookEgressGuard.test.ts` | A | `6dc500ce058d20a1723cd5090f5f17edbb65dc10` | NOT ALLOWED (gate fails) |
| `server/waveCWebhookEgressGuard.ts` | A | `626e989016809df15fce76d57a93371b225c4d1d` | NOT ALLOWED (gate fails) |
| `server/waveDApi.ts` | M | `3c4aa727942c0deb7795fecff94049e2012660c6` | allowlisted |
| `server/waveE.test.ts` | M | `927a82a2f0399f44115d972bf7f3c5c9d76e2cb5` | NOT ALLOWED (gate fails) |
| `server/waveEApi.ts` | M | `44972306caaffd58e290c21daddde35248aa5772` | exact blob MISMATCH (expected 9382a6a4) |
| `server/waveF.test.ts` | M | `4b458407854d84c92c6ba3463ae4ce9eded0ad7e` | allowlisted |
| `server/waveFApi.ts` | M | `756f73742cc9f08d37d14db737c5dd7c4ec93782` | allowlisted |
| `server/waveIApi.ts` | M | `426ecd5eb7a3ec39999287c54e9b0a95e3d1ddf2` | allowlisted |
| `server/waveJApi.ts` | M | `8f96fbc5cd36a42e25cd9353e59da824dbfaf7f3` | NOT ALLOWED (gate fails) |
| `server/waveKApi.ts` | M | `bee4ec77a35243918146edec2c243865b0dd1a94` | NOT ALLOWED (gate fails) |
| `server/waveLApi.ts` | M | `909bf8fd1e8c2624560db16597f1a6793d2af799` | NOT ALLOWED (gate fails) |
| `server/waveMApi.ts` | M | `b2e7bc6341fa0e526dafa576716f47612a7f8667` | NOT ALLOWED (gate fails) |
| `server/waveNApi.ts` | M | `8141d3ddb59a181d31f998c99d93ef16c9d3fd69` | NOT ALLOWED (gate fails) |
| `server/waveOApi.ts` | M | `2e0a8880c4d7e20c472fa405b5391619a72b4102` | NOT ALLOWED (gate fails) |
| `server/wavePApi.ts` | M | `7e70d3cf9d054f067c576b83315f843b5a2742d6` | exact blob MISMATCH (expected 499bdbb1) |
| `server/waveQ.test.ts` | M | `9d4026dc1e0bbce0b89295473b31c96b3787916f` | NOT ALLOWED (gate fails) |
| `server/waveQApi.ts` | M | `14bd084b247d52c79f507c15530389ef897cd013` | NOT ALLOWED (gate fails) |
| `server/waveR.test.ts` | M | `0a6fd355e987e06ed5a04279b0f9e9441f16d5c1` | allowlisted |
| `server/waveRApi.ts` | M | `23be666e2fceb30ff0857714a5d2a8af0b88a5b5` | allowlisted |
| `server/waveS.test.ts` | M | `1e7159efaa1e39c3d0e5d4ce4e68198529ae6028` | NOT ALLOWED (gate fails) |
| `server/waveSApi.ts` | M | `5e0708f6dc1a7efb55e027e64f4a34881491813f` | exact blob MISMATCH (expected 577f888a) |
| `server/waveT.test.ts` | M | `008c656fc8642cbac0f265178f4d10a26bfbb944` | allowlisted |
| `server/waveU.test.ts` | M | `76ada72ffb7190860c56bda9ed6caa827a22e6af` | NOT ALLOWED (gate fails) |
| `server/waveX.test.ts` | M | `531835e56d0a30d9f7b8cbdc17d657952b4d2277` | NOT ALLOWED (gate fails) |
| `server/waveXApi.ts` | M | `68e587fba876d34f26117d8465e81fa20c596c2c` | NOT ALLOWED (gate fails) |
| `server/waveY.test.ts` | M | `78a5cfbe3b89fb7f51fd805f7b191045079f4a47` | NOT ALLOWED (gate fails) |
| `server/whatsapp.test.ts` | M | `26cc7ef74bb4683a32d5bfdfbc9c965fd7f7cdb9` | NOT ALLOWED (gate fails) |
| `server/whatsappClient.ts` | M | `a7c2994a1b6cbcc3eb97a7d07131acd024109486` | NOT ALLOWED (gate fails) |

## Untracked frozen-prefix files (not committed)

- `docs/CI_531_FROZEN_PATH_INVENTORY.md`

## Changed outside frozen prefixes (context only)

- `.gitattributes` (M)
- `.github/CODEOWNERS` (A)
- `.github/workflows/ci.yml` (M)
- `REMEDIATION_R1_R5_3AUDITOR_REPORT.md` (A)
- `deploy/staging/docker-compose.staging.yml` (M)
- `e2e/fixtures/core15.pg16.ts` (A)
- `e2e/gm25.pg16.spec.ts` (A)
- `e2e/remaining038.spec.ts` (A)
- `e2e/v4-09-isolated-smoke.spec.ts` (A)
- `e2e/v4-19cat-accessibility-compat.spec.ts` (A)
- `e2e/v4-market-ready-19cat.spec.ts` (A)
- `e2e/v4AdminSurfaceContract.spec.ts` (A)
- `e2e/v4AgencyWorkerSurfaceContract.spec.ts` (A)
- `e2e/v4BuyerSurfaceContract.spec.ts` (A)
- `e2e/v4CoreRenderBudgets.spec.ts` (A)
- `e2e/v4ErrorHandlingAndOfflineState.spec.ts` (A)
- `e2e/v4FinalBatch1.spec.ts` (A)
- `e2e/v4FinalBatch2.spec.ts` (A)
- `e2e/v4FinalBatch3.spec.ts` (A)
- `e2e/v4FiveLocaleParity.spec.ts` (A)
- `e2e/v4InjectionAndPathTraversal.spec.ts` (A)
- `e2e/v4JourneyAgencyComplianceDispatch.spec.ts` (A)
- `e2e/v4JourneyBuyerShiftLifecycle.spec.ts` (A)
- `e2e/v4JourneyWorkerScanAndZeroFee.spec.ts` (A)
- `e2e/v4MobileViewportTouchTargets.spec.ts` (A)
- `e2e/v4PanIndiaComplianceAndZeroFee.spec.ts` (A)
- `e2e/v4PendingAuthFailClosed.spec.ts` (A)
- `e2e/v4PendingPublicCatalog.spec.ts` (A)
- `e2e/v4PiiZeroLeakE2e.spec.ts` (A)
- `e2e/v4SessionAndCsrfFlow.spec.ts` (A)
- `e2e/v4WaveCRbacAndSecurityHeaders.spec.ts` (A)
- `e2e/v4Wcag21AaLightMode.spec.ts` (A)
- `e2e/verify-core15.pg16.spec.ts` (A)
- `e2e/waveC.pg16.spec.ts` (A)
- `e2e/waveCE2e.pg16.spec.ts` (A)
- `engineering/blueprints/pendingBlueprints.ts` (M)
- `openapi.product.v1.yaml` (M)
- `playwright.config.ts` (M)
- `playwright.core15.config.ts` (A)
- `playwright.gm25.config.ts` (A)
- `scripts/audit-a11y-landmarks.mjs` (A)
- `scripts/check-all-slices-reconciliation.mjs` (A)
- `scripts/check-ci-hardening.test.mjs` (A)
- `scripts/check-ci-workflow-integrity.mjs` (A)
- `scripts/check-gm25-pg16-runtime.ts` (A)
- `scripts/check-gm25-pg16-schema.mjs` (A)
- `scripts/check-isolated-hardening.test.mjs` (A)
- `scripts/check-not-available-promotion-ready.mjs` (A)
- `scripts/check-pending-blueprints.mjs` (M)
- `scripts/check-pre-ci-readiness.mjs` (A)
- `scripts/check-remaining038.mjs` (A)
- `scripts/check-silent-skips.mjs` (A)
- `scripts/check-ui-rollout-gates.mjs` (M)
- `scripts/check-verification-evidence.mjs` (A)
- `scripts/check-wave-c-contracts.mjs` (A)
- `scripts/check-zero-mock-hygiene.mjs` (A)
- `scripts/fix-report-static-sec.mjs` (A)
- `scripts/gm25-rollback-pilot.mjs` (A)
- `scripts/gm25-seed-pilot.mjs` (A)
- `scripts/print-hub-truth.mjs` (A)
- `scripts/run-19cat-gate.mjs` (A)
- `scripts/run-19cat-gate.test.mjs` (A)
- `scripts/run-all-v4-contract-tests.mjs` (A)
- `scripts/run-e2e-contract-suite.mjs` (A)
- `scripts/run-gm25-acceptance.ts` (A)
- `scripts/ui-rollout-baseline.json` (M)
- `scripts/verify-19cat-completeness.mjs` (A)
- `scripts/verify-isolated-pg16.mjs` (A)
- `scripts/verify-release-readiness.mjs` (A)
- `src/App.tsx` (M)
- `src/components/AccessGovernancePanel.tsx` (A)
- `src/components/AdminControlsPanel.tsx` (M)
- `src/components/AdminFinanceControlsPanel.tsx` (A)
- `src/components/AdminMfaPanel.tsx` (M)
- `src/components/AgencySettlementControlsPanel.tsx` (A)
- `src/components/BuyerInvoiceControlsPanel.tsx` (A)
- `src/components/BuyerMusterPanel.tsx` (M)
- `src/components/CityReadinessPanel.tsx` (M)
- `src/components/CommercialOpsPanel.tsx` (M)
- `src/components/CoreOpsPanel.tsx` (M)
- `src/components/DataTableShell.tsx` (M)
- `src/components/DevWorkbenchView.tsx` (A)
- `src/components/GovernanceEvidencePanel.tsx` (A)
- `src/components/IntegrationHealthPanel.tsx` (A)
- `src/components/MarketplaceOpsPanel.tsx` (M)
- `src/components/PlatformSettingsPanel.tsx` (A)
- `src/components/PortalReadViewsPanel.tsx` (M)
- `src/components/SafetySosIncidentsPanel.tsx` (M)
- `src/components/ScreenCatalogWorkbench.tsx` (M)
- `src/components/ShellAuthOpsPanel.tsx` (M)
- `src/components/StandbyCalloutsPanel.tsx` (A)
- `src/components/StandbyReplacementsPanel.tsx` (M)
- `src/components/TeamReliabilityPanel.tsx` (A)
- `src/components/UserDirectoryPanel.tsx` (M)
- `src/components/V4AdminCommandPanel.tsx` (A)
- `src/components/V4AdminComplianceDeskPanel.tsx` (A)
- `src/components/V4AdminDisputeDeskPanel.tsx` (A)
- `src/components/V4AdminReportingPanel.tsx` (A)
- `src/components/V4AdminReportsPanel.tsx` (A)
- `src/components/V4AgencyCaptainOpsPanel.tsx` (A)
- `src/components/V4AgencyCrewOpsPanel.tsx` (A)
- `src/components/V4AgencyDispatchOpsPanel.tsx` (A)
- `src/components/V4AgencyHomeOpsPanel.tsx` (A)
- `src/components/V4AgencyJobsOpsPanel.tsx` (A)
- `src/components/V4AgencyOnboardingOpsPanel.tsx` (A)
- `src/components/V4AgencyReportsPanel.tsx` (A)
- `src/components/V4AgencySettingsOpsPanel.tsx` (A)
- `src/components/V4BuyerAnalyticsPanel.tsx` (A)
- `src/components/V4BuyerBookingOpsPanel.tsx` (A)
- `src/components/V4BuyerBriefingPanel.tsx` (A)
- `src/components/V4BuyerComplianceDeskPanel.tsx` (A)
- `src/components/V4BuyerHomeOpsPanel.tsx` (A)
- `src/components/V4BuyerPartnerOpsPanel.tsx` (A)
- `src/components/V4BuyerReportsPanel.tsx` (A)
- `src/components/V4BuyerSettingsOpsPanel.tsx` (A)
- `src/components/V4BuyerVenueOpsPanel.tsx` (A)
- `src/components/V4ExtAdminApprovalsPanel.tsx` (A)
- `src/components/V4ExtAdminCompliancePanel.tsx` (A)
- `src/components/V4ExtAdminFinancePanel.tsx` (A)
- `src/components/V4ExtAdminPlatformPanel.tsx` (A)
- `src/components/V4ExtAdminWorkforcePanel.tsx` (A)
- `src/components/V4ExtAgencyCompliancePanel.tsx` (A)
- `src/components/V4ExtAgencyReliabilityPanel.tsx` (A)
- `src/components/V4ExtBuyerApprovalsPanel.tsx` (A)
- `src/components/V4ExtBuyerGatePanel.tsx` (A)
- `src/components/V4ExtBuyerRelationsPanel.tsx` (A)
- `src/components/V4ExtWorkerRightsPanel.tsx` (A)
- `src/components/V4WorkerAccountOpsPanel.tsx` (A)
- `src/components/V4WorkerSafetyGuidePanel.tsx` (A)
- `src/components/V4WorkerScanOpsPanel.tsx` (A)
- `src/components/V4WorkerScheduleOpsPanel.tsx` (A)
- `src/components/V4WorkerShiftOpsPanel.tsx` (A)
- `src/components/V4WorkerTrustOpsPanel.tsx` (A)
- `src/components/WorkerPayStatementsPanel.tsx` (A)
- `src/components/gm25/Gm25AuthenticatedRoute.tsx` (A)
- `src/components/gm25/Gm25PublicRoute.tsx` (A)
- `src/components/gm25/compliance/AdminComplianceVendorDocsPanel.tsx` (A)
- `src/components/gm25/compliance/AgencyVaultInsurancePanel.tsx` (A)
- `src/components/gm25/compliance/AgencyVaultLicencesPanel.tsx` (A)
- `src/components/gm25/compliance/AgencyVaultPfEsicPanel.tsx` (A)
- `src/components/gm25/compliance/BuyerComplianceRecordsPanel.tsx` (A)
- `src/components/gm25/compliance/complianceShared.tsx` (A)
- `src/components/gm25/compliance/index.ts` (A)
- `src/components/gm25/dispatch/AgencyDispatchBoardPanel.tsx` (A)
- `src/components/gm25/dispatch/AgencyDispatchTransportPanel.tsx` (A)
- `src/components/gm25/dispatch/BuyerHomeShiftFeedPanel.tsx` (A)
- `src/components/gm25/dispatch/BuyerHomeTodayShiftsPanel.tsx` (A)
- `src/components/gm25/dispatch/WorkerScheduleOffersPanel.tsx` (A)
- `src/components/gm25/dispatch/dispatchShared.tsx` (A)
- `src/components/gm25/dispatch/index.ts` (A)
- `src/components/gm25/gm25Shared.ts` (A)
- `src/components/gm25/muster/AdminApprovalsInboxPanel.tsx` (A)
- `src/components/gm25/muster/AgencyDispatchReportsPanel.tsx` (A)
- `src/components/gm25/muster/BuyerApprovalsPendingReportsPanel.tsx` (A)
- `src/components/gm25/muster/BuyerComplianceMusterArchivePanel.tsx` (A)
- `src/components/gm25/muster/BuyerGateSupervisorPadPanel.tsx` (A)
- `src/components/gm25/muster/index.ts` (A)
- `src/components/gm25/muster/musterShared.tsx` (A)
- `src/components/gm25/offline/BuyerGateCheckoutsPanel.tsx` (A)
- `src/components/gm25/offline/OfflineStateNotice.tsx` (A)
- `src/components/gm25/offline/WorkerScanFallbackPanel.tsx` (A)
- `src/components/gm25/offline/WorkerScanHistoryPanel.tsx` (A)
- `src/components/gm25/offline/WorkerScanOfflineQueuePanel.tsx` (A)
- `src/components/gm25/offline/WorkerScanReceiptsPanel.tsx` (A)
- `src/components/gm25/offline/index.ts` (A)
- `src/components/gm25/offline/offlineTypes.ts` (A)
- `src/components/gm25/payments/AgencySettlementsSummaryPanel.tsx` (A)
- `src/components/gm25/payments/BuyerInvoicesPaymentStatusPanel.tsx` (A)
- `src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx` (A)
- `src/components/gm25/payments/WorkerEarningsStatusPanel.tsx` (A)
- `src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx` (A)
- `src/components/gm25/payments/index.ts` (A)
- `src/components/gm25/payments/paymentsShared.tsx` (A)
- `src/components/gm25/public/PublicAgenciesOverviewPanel.tsx` (A)
- `src/components/gm25/public/PublicCitiesCoveragePanel.tsx` (A)
- `src/components/gm25/public/PublicCitySelect.tsx` (A)
- `src/components/gm25/public/PublicContactSupportPanel.tsx` (A)
- `src/components/gm25/public/PublicHomeLandingPanel.tsx` (A)
- `src/components/gm25/public/PublicHotelsDemoPanel.tsx` (A)
- `src/components/gm25/public/PublicHotelsSolutionsPanel.tsx` (A)
- `src/components/gm25/public/PublicPricingOverviewPanel.tsx` (A)
- `src/components/gm25/public/PublicTrustCompliancePanel.tsx` (A)
- `src/components/gm25/public/PublicTrustSecurityPanel.tsx` (A)
- `src/components/gm25/public/PublicWorkersZeroFeePanel.tsx` (A)
- `src/components/gm25/public/index.ts` (A)
- `src/components/remaining038Client.ts` (A)
- `src/components/remaining038Copy.ts` (A)
- `src/components/waveC/ContentPolicyPageShell.tsx` (A)
- `src/components/waveC/DualControlQueueShell.tsx` (A)
- `src/components/waveC/MetricSummaryShell.tsx` (A)
- `src/components/waveC/PreferenceControlShell.tsx` (A)
- `src/components/waveC/ScopedDataTableShell.tsx` (A)
- `src/components/waveC/SecureIntakeFormShell.tsx` (A)
- `src/components/waveC/WaveCDestinationRoute.tsx` (A)
- `src/components/waveC/WaveCPolishLocale-en.ts` (A)
- `src/components/waveC/WaveCPolishLocale-hi.ts` (A)
- `src/components/waveC/WaveCPolishLocale-kn.ts` (A)
- `src/components/waveC/WaveCPolishLocale-ta.ts` (A)
- `src/components/waveC/WaveCPolishLocale-te.ts` (A)
- `src/components/waveC/wavec-executive.css` (A)
- `src/components/waveC/wavecFormCopy.ts` (A)
- `src/config/panIndiaCityRegistry.ts` (A)
- `src/data/policyPacks.ts` (M)
- `src/domain/commercial.ts` (M)
- `src/domain/domain.test.ts` (M)
- `src/domain/gm25/gm25A11yContracts.ts` (A)
- `src/domain/gm25/gm25AgencyScorecard.ts` (A)
- `src/domain/gm25/gm25BulkOnboarding.ts` (A)
- `src/domain/gm25/gm25ComplianceGates.ts` (A)
- `src/domain/gm25/gm25EventLedgerContract.ts` (A)
- `src/domain/gm25/gm25HttpCore.ts` (A)
- `src/domain/gm25/gm25L10nKeys.ts` (A)
- `src/domain/gm25/gm25MusterWorkflow.ts` (A)
- `src/domain/gm25/gm25OpsAdapter.ts` (A)
- `src/domain/gm25/gm25PublicIntakeContract.ts` (A)
- `src/domain/gm25/gm25SettlementAdapter.ts` (A)
- `src/domain/gm25/gm25SyncEngine.ts` (A)
- `src/domain/gm25/gm25WebhookIntakeContract.ts` (A)
- `src/domain/offlineActionQueue.ts` (M)
- `src/domain/ownerPlaybook.ts` (M)
- `src/domain/payoutOutbox.ts` (M)
- `src/domain/pilotOpsClient.ts` (M)
- `src/domain/productApiClient.ts` (M)
- `src/domain/promotions.ts` (M)
- `src/domain/v4AdminGuards.ts` (A)
- `src/domain/v4AgencyWorkerGuards.ts` (A)
- `src/domain/v4BuyerRebookContract.ts` (A)
- `src/domain/v4GstTdsSettlementContract.ts` (A)
- `src/domain/v4MidEventAgencySwapContract.ts` (A)
- `src/domain/v4OfflineAttendanceQueue.ts` (A)
- `src/domain/v4PartialShiftOvertimeContract.ts` (A)
- `src/domain/v4SupervisedOfflineRecovery.ts` (A)
- `src/domain/v4WorkerEarningsZeroFee.ts` (A)
- `src/domain/waveCBindingsClient.ts` (A)
- `src/domain/waveCClient.ts` (M)
- `src/domain/waveIClient.ts` (M)
- `src/domain/waveJClient.ts` (M)
- `src/domain/waveLClient.ts` (M)
- `src/domain/waveQClient.ts` (M)
- `src/domain/waveRClient.ts` (M)
- `src/domain/zeroPocketRiskGuard.ts` (M)
- `src/hooks/usePilotOpsResource.ts` (M)
- `src/i18n/en.ts` (M)
- `src/i18n/hi.ts` (M)
- `src/i18n/index.tsx` (M)
- `src/i18n/landingCopy.ts` (A)
- `src/i18n/panIndiaFormat.ts` (A)
- `src/i18n/te.ts` (M)
- `src/i18n/v4PublicCopy.ts` (A)
- `src/i18n/waveC.en.ts` (A)
- `src/i18n/waveC.hi.ts` (A)
- `src/i18n/waveC.kn.ts` (A)
- `src/i18n/waveC.ta.ts` (A)
- `src/i18n/waveC.te.ts` (A)
- `src/index.css` (M)
- `src/navigation/gm25Catalog.ts` (A)
- `src/navigation/gm25Registry.test.ts` (A)
- `src/navigation/gm25Registry.ts` (A)
- `src/navigation/manifest.test.ts` (M)
- `src/navigation/manifest.ts` (M)
- `src/navigation/pendingPublicCopy.ts` (M)
- `src/navigation/remaining038Bindings.ts` (A)
- `src/navigation/selectors.ts` (M)
- `src/navigation/types.ts` (M)
- `src/navigation/v4FinalBatch1.ts` (A)
- `src/navigation/v4FinalBatch2.ts` (A)
- `src/navigation/v4FinalBatch3.ts` (A)
- `src/navigation/v4Finance09aBindings.ts` (A)
- `src/navigation/v4Governance034MountedBindings.ts` (A)
- `src/navigation/v4HubRegistryManifestIndex.ts` (A)
- `src/navigation/v4HubUnifiedRegistry.ts` (A)
- `src/navigation/v4StandbyH2MountedBindings.ts` (A)
- `src/navigation/v4WiredChunkA.ts` (A)
- `src/navigation/v4WiredChunkC.ts` (A)
- `src/navigation/waveC/admin.ts` (A)
- `src/navigation/waveC/agency.ts` (A)
- `src/navigation/waveC/batch2Contracts.ts` (A)
- `src/navigation/waveC/batch3Contracts.ts` (A)
- `src/navigation/waveC/buyer.ts` (A)
- `src/navigation/waveC/contracts.ts` (A)
- `src/navigation/waveC/public.ts` (A)
- `src/navigation/waveC/registry.ts` (A)
- `src/navigation/waveC/waveC.test.ts` (A)
- `src/navigation/waveC/worker.ts` (A)
- `src/views/LandingPage.tsx` (M)
- `src/views/ProductShellView.tsx` (M)
- `src/views/V4PublicDestinationPage.tsx` (A)
- `src/views/V4PublicLandingPage.tsx` (A)
- `vite.config.ts` (M)
- `vite.core15-preview.config.ts` (A)
