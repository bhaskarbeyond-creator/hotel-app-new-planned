# V4 Module Wiring Status

Machine-checked by `server/v4ModuleWiringStatus.test.ts`, which recomputes the classification from the repo on every run (classifier: `server/wiringStatusClassifier.ts`). If a module is added, moved or re-wired, the test fails until this table is regenerated.

## Classes

- **WIRED_CORE_ROUTER**: reachable through relative imports from the production entry `server/index.ts`.
- **GUARD_CLI**: not reachable from the entry, but referenced by `scripts/`, a CI workflow, or `package.json`.
- **STANDALONE_LIBRARY**: neither. Only tests or nothing import it. This is the integration backlog.

Tests (`*.test.ts`) never count toward any class.

## Totals

Total server/v4*.ts production modules: **145** = WIRED_CORE_ROUTER 47 + GUARD_CLI 14 + STANDALONE_LIBRARY 84

## Modules

| Module | Class | Evidence |
|---|---|---|
| `server/v4AdminBuyerPolishRules.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4AgencyCompliance.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4AgencyComplianceExpiryEngine.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4AgencyWorkerPolishRules.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ApiErrorEnvelope.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4ApiKeyRotationGuard.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4ApiResponseSchemaGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ApprovalQueueCursorCodec.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4AttendanceDisputeWorkflow.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4AttendanceStateMachine.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4AudienceIsolation.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4AuditBundleExporter.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4AuditChainVerifier.ts` | GUARD_CLI | referenced by scripts/fix-report-static-sec.mjs |
| `server/v4AuditEventDigestChain.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4AuditTrailIntegrityChecker.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4BackupRestoreVerifier.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4BankUpiValidationGuard.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4BanquetEventRosterEngine.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4BanquetMealBreakGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4BulkOpsAuditContract.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4BulkShiftCsvValidator.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4BuyerCreditLimitGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4CanaryAutoRollbackEvaluator.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4CidrLockoutGuard.ts` | GUARD_CLI | referenced by scripts/fix-report-static-sec.mjs |
| `server/v4ContractLock.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4CookieSecurityGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4CsrfOriginGuard.ts` | GUARD_CLI | referenced by scripts/fix-report-static-sec.mjs |
| `server/v4CsvSafeExporter.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4DataRetentionPurgeCli.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DbConnectionPoolPolicy.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DbSecurityGuards.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4DecisionReceiptPresenter.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DeploymentSmokeCheck.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DisputeEvidencePackVerifier.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4DpdpConsentContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DpdpConsentLedger.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DpdpDsarWorkflowGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4DurableCallbackGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4EnvAndSecretLeakVerifier.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4EnvConfigValidator.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4EnvStartupGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4EpfoEsicStatutoryCalc.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4ErrorRecoveryContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ExternalAdapters.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ExternalProviderGate.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4FeatureFlagRolloutGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4FinalAdminOpsApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4FinalAgencyOpsApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4FinalBuyerOpsApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4FinalWorkerOpsApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4FormValidationContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4GithubActionsMatrixCheck.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4GracefulShutdown.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4GstInvoiceCalculator.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4GstInvoiceNumberingGuard.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4HealthReadinessGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4HubCoverageAudit.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4HubIndexWiring.ts` | GUARD_CLI | referenced by .github/workflows/ci.yml |
| `server/v4HubMountHelper.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4HubWaveXAlias.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4IdempotencyReserveGuard.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4InboundEventDeduper.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4IncidentCommsTemplateGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4IntegrationPendingAdapterMap.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4KeyRingManager.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4LaunchGateEvaluator.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4LedgerReconciliation.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4LocaleBundleParityChecker.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4LocaleDraftPreserver.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4LogSanitizer.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4MakerCheckerContract.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4ManifestPromotionDryRun.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4MethodAllowHeader.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4MigrationOrderGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4MoneyContractGuard.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4MultiCityTaxZoneResolver.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4MultiLangI18nParityGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4MultiPropertyContextGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4MultiPropertyRbacMatrix.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4NotificationContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4NotificationDispatchEngine.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4NotificationPreferenceGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4OfflineCheckinSyncQueue.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4OpenApiContractVerifier.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PaginationCursorCodec.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PayoutDisputeContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PayoutReconciliationAlertRules.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PendingAgencyApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PendingBuyerApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PendingPagination.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PendingPublicApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PendingReadSafety.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PendingWorkerApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PerformanceSlo.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PgRetentionArchivalGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PiiLogScrubber.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PrePushGateCheck.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4PrivacyPiiShield.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4PublicSupportTicketGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4QrCheckinTokenPolicy.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4RateLimitAndAbusePolicy.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4RemoteCiTriageRules.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ReportCsv.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4ReportPrivacy.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4ReportsExportsApi.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4RequestSafetyGuard.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4RlsPolicyVerifier.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4RollbackSafetyCheck.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4RuntimeGuardMiddleware.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SafetySosContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ScheduledExportPackager.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SecurityHeadersGuard.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SecurityMiddlewareBundle.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SessionPolicyEvaluator.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SettlementBatchReconciler.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ShiftCheckinGeofenceGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4ShiftMinimumWageGuard.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4ShiftOverlapDetector.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4ShiftReplacementSlaGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4SingleUseTokenLifecycle.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4SlaEscalationStateMachine.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4SlidingWindowRateLimiter.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SloAndAlertThresholds.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4SqlMigrationLintRules.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4SqlTemplateSafetyCheck.ts` | GUARD_CLI | referenced by scripts/verify-v4-sql-template-safety.ts |
| `server/v4StandbyAutoCascadeEngine.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4StandbyCapacityContract.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4StaticSecurityAudit.ts` | GUARD_CLI | referenced by scripts/fix-report-static-sec.mjs |
| `server/v4StatutoryCompliancePipeline.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4StatutoryReturnFormatter.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4TdsSection194cCalc.ts` | GUARD_CLI | referenced by scripts/verify-v4-money-payout-contracts.ts |
| `server/v4TenantQuotaEnforcer.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4TenantRbacMatrix.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4TenantSuspensionCascade.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4VendorCredentialGate.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4VenueGeometryValidator.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4WaveCRouteDriftChecker.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4WcagStaticSourceAudit.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4WebhookCryptoGuard.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4WebhookDeliveryLedger.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4WebhookReplayStore.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4WebhookRetryPolicy.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4WiredRequestSchemas.ts` | WIRED_CORE_ROUTER | imported from server/index.ts graph |
| `server/v4WorkerDocumentExpiryGuard.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
| `server/v4WorkerReliabilityScorer.ts` | STANDALONE_LIBRARY | no runtime import, no CLI or CI reference |
