# 정책 테스트 입력 목록

`CI, release, and quality gate tests`가 pull request에서 어떤 테스트를 실행할지 정하는 목록입니다. 판정 규칙과 갱신 방법은 [코드 품질 검사](code-quality.md#변경-범위-선택)를 따릅니다.

- `always`: 저장소 전체나 Git 목록을 읽어 항상 실행합니다. 이 표에 없는 테스트도 항상 실행합니다.
- `tools`: `scripts/`, `.github/`, 의존성과 설정만 읽습니다. 이 입력이 바뀌면 전체 테스트를 실행합니다.
- 경로: 해당 파일이나 `디렉터리/**` 안에서 수정·추가·삭제·이름 변경이 있으면 실행합니다.

| 테스트 | 입력 |
| --- | --- |
| `scripts/ci/tests/ai-feature-disease-probe-entry.test.mjs` | `apps/mobile/e2e/aiFeatureVisitQuestionsProbeEntry.tsx`, `apps/mobile/e2e/aiFeatureVisitQuestionsSyntheticEvidence.ts` |
| `scripts/ci/tests/app-switcher-real-screen.test.mjs` | `apps/mobile/ios/Navigation/**`, `apps/mobile/ios/OrotMobile/**` |
| `scripts/ci/tests/appointment-viewport-geometry.test.mjs` | `apps/mobile/ios/OrotUITests/AppointmentViewportGeometry.swift` |
| `scripts/ci/tests/automatic-recap-persistence-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/backup-container-ownership.test.mjs` | `apps/mobile/e2e/backupContainerSnapshot.js` |
| `scripts/ci/tests/backup-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/change-record.test.mjs` | `always` |
| `scripts/ci/tests/check-duplication.test.mjs` | `tools` |
| `scripts/ci/tests/check-loc.test.mjs` | `tools` |
| `scripts/ci/tests/check-scope.test.mjs` | `tools` |
| `scripts/ci/tests/classification-failure-reader.test.mjs` | `apps/mobile/ios/OrotUITests/AppointmentConsentUITests.swift`, `apps/mobile/ios/OrotUITests/DisclosureLayoutUITestObservations.swift`, `apps/mobile/src/medicalAppointments/classificationTextPagination.ts` |
| `scripts/ci/tests/classification-native-layout-receipt.test.mjs` | `apps/mobile/e2e/ClassificationProbeScreen.tsx`, `apps/mobile/e2e/classificationLayoutReceipt.tsx`, `apps/mobile/ios/OrotMobile/NavigationGeometryTestObservation.swift`, `apps/mobile/ios/OrotMobile/TestControl.swift`, `apps/mobile/ios/OrotUITests/ClassificationResultScrollingUITestConditions.swift`, `apps/mobile/ios/OrotUITests/ClassificationStagesUITests.swift`, `apps/mobile/ios/OrotUITests/DisclosureLayoutUITestObservations.swift`, `apps/mobile/ios/OrotUITests/FormWindowOwnership.swift` |
| `scripts/ci/tests/classification-reader-geometry.test.mjs` | `apps/mobile/e2e/ClassificationReaderGeometryProbe.tsx`, `apps/mobile/e2e/e2eRouterEntry.tsx`, `apps/mobile/ios/OrotUITests/ClassificationReaderGeometryUITests.swift` |
| `scripts/ci/tests/classification-synthetic-gate-target.test.mjs` | `apps/mobile/e2e/ClassificationProbeScreen.tsx`, `apps/mobile/ios/OrotUITests/ClassificationStagesUITests.swift` |
| `scripts/ci/tests/cocoapods-null-byte-diagnostic.test.mjs` | `tools` |
| `scripts/ci/tests/cocoapods-realdirpath-input.test.mjs` | `tools` |
| `scripts/ci/tests/conversation-bubble-copy-registration.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotMobile/ConversationBubbleCopyViewManager.m`, `apps/mobile/src/ragConversation/ConversationBubbleCopyHost.tsx` |
| `scripts/ci/tests/conversation-cold-usability-contract.test.mjs` | `apps/mobile/ios/OrotUITests/ConversationContinuousEntryUITests.swift` |
| `scripts/ci/tests/conversation-tool-channel-boundary.test.mjs` | `apps/mobile/src/**` |
| `scripts/ci/tests/daily-recovery-native-inventory.test.mjs` | `apps/mobile/e2e/DailyRecoveryConsumerProbe.tsx`, `apps/mobile/e2e/dailyRecoveryNativeSession.ts`, `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotUITests/DailyReportLocalRecoveryUITests.swift`, `apps/mobile/src/aiFeatures/integration/dailyReportRecoveryActions.ts` |
| `scripts/ci/tests/daily-reminder-native-contract.test.mjs` | `apps/mobile/ios/OrotMobile/DailyReminderModule.swift`, `apps/mobile/ios/OrotMobile/DailyReminderNotifications.swift`, `apps/mobile/ios/OrotUITests/DailyReminderDeliveryUITests.swift`, `apps/mobile/ios/OrotUITests/DailyReminderHistoryRetryObservation.swift`, `apps/mobile/ios/OrotUITests/ReminderJourneyObservation.swift` |
| `scripts/ci/tests/duo-inventory-profile.test.mjs` | `tools` |
| `scripts/ci/tests/duo-profile.test.mjs` | `tools` |
| `scripts/ci/tests/duplication-detector.test.mjs` | `tools` |
| `scripts/ci/tests/duplication-policy.test.mjs` | `tools` |
| `scripts/ci/tests/duplication-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/e2e-dependent-check-selection.test.mjs` | `apps/mobile/e2e/**` |
| `scripts/ci/tests/encounter-review-persistence-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/encounter-review-runner-guards.test.mjs` | `tools` |
| `scripts/ci/tests/encounter-review-test-impact.test.mjs` | `tools` |
| `scripts/ci/tests/encounter-review-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/fixture-isolation-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/form-action-occlusion.test.mjs` | `apps/mobile/ios/OrotUITests/FormScrollGeometryUITests.swift`, `apps/mobile/ios/OrotUITests/FormUITestConditions.swift`, `apps/mobile/ios/OrotUITests/HealthImportUITests.swift`, `apps/mobile/ios/OrotUITests/HealthImportWorkoutDeadlineUITestSupport.swift`, `apps/mobile/ios/OrotUITests/NavigationRootBoundaryUITestConditions.swift` |
| `scripts/ci/tests/google-model-lifecycle.test.mjs` | `tools` |
| `scripts/ci/tests/hosted-spotlight.test.mjs` | `tools` |
| `scripts/ci/tests/icloud-backup-signing.test.mjs` | `always` |
| `scripts/ci/tests/icloud-backup-zone-contract.test.mjs` | `always` |
| `scripts/ci/tests/ios-app-localizations.test.mjs` | `apps/mobile/ios/OrotMobile/Info.plist`, `apps/mobile/src/i18n/index.ts` |
| `scripts/ci/tests/ios-appearance-save-reveal.test.mjs` | `apps/mobile/ios/OrotUITests/AssistantAppearanceUITests.swift` |
| `scripts/ci/tests/ios-apple-model-product.test.mjs` | `tools` |
| `scripts/ci/tests/ios-auth-diagnostic-record.test.mjs` | `tools` |
| `scripts/ci/tests/ios-auth-diagnostics-cohort.test.mjs` | `tools` |
| `scripts/ci/tests/ios-auth-diagnostics-collection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-auth-diagnostics-runner.test.mjs` | `tools` |
| `scripts/ci/tests/ios-automatic-start.test.mjs` | `tools` |
| `scripts/ci/tests/ios-browser-global-patches.test.mjs` | `tools` |
| `scripts/ci/tests/ios-build-inventory.test.mjs` | `tools` |
| `scripts/ci/tests/ios-build-resolved-packages.test.mjs` | `tools` |
| `scripts/ci/tests/ios-build-warning-configuration.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/xcshareddata/xcschemes/OrotTests.xcscheme`, `apps/mobile/ios/OrotMobile/Info.plist` |
| `scripts/ci/tests/ios-build-warning-gate.test.mjs` | `tools` |
| `scripts/ci/tests/ios-build-warning-signal.test.mjs` | `apps/mobile/package.yaml`, `packages/**` |
| `scripts/ci/tests/ios-build-workflow-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-bundle-warning-patches.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj` |
| `scripts/ci/tests/ios-candidate-dispatch.test.mjs` | `tools` |
| `scripts/ci/tests/ios-cocoapods-warning-disposition.test.mjs` | `tools` |
| `scripts/ci/tests/ios-codegen-empty-states.test.mjs` | `tools` |
| `scripts/ci/tests/ios-cohort-destination-checks.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-cache.test.mjs` | `always` |
| `scripts/ci/tests/ios-compile-config-inputs.test.mjs` | `always` |
| `scripts/ci/tests/ios-compile-fail-safe.test.mjs` | `always` |
| `scripts/ci/tests/ios-compile-inputs.test.mjs` | `always` |
| `scripts/ci/tests/ios-compile-proof.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-pull-request-await.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-pull-request-cli.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-pull-request-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-pull-request.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-selection-cli.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile-shared-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-compile.test.mjs` | `always` |
| `scripts/ci/tests/ios-core-viewport-profiles.test.mjs` | `tools` |
| `scripts/ci/tests/ios-date-selection-sheet.test.mjs` | `apps/mobile/ios/OrotMobile/DateSelectionMonth.swift`, `apps/mobile/ios/OrotMobile/DateSelectionSheetDate.swift` |
| `scripts/ci/tests/ios-dependency-patch-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-dependency-warning-repairs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-duo-rail-geometry.test.mjs` | `apps/mobile/ios/OrotUITests/NavigationGeometryReservedRegionMatcher.swift` |
| `scripts/ci/tests/ios-e2e-concurrency.test.mjs` | `tools` |
| `scripts/ci/tests/ios-e2e-dispatch-policy.test.mjs` | `tools` |
| `scripts/ci/tests/ios-e2e-execution-policy.test.mjs` | `tools` |
| `scripts/ci/tests/ios-e2e-hard-limit.test.mjs` | `tools` |
| `scripts/ci/tests/ios-eager-modules.test.mjs` | `tools` |
| `scripts/ci/tests/ios-encounter-input-observation.test.mjs` | `apps/mobile/ios/OrotMobile/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-encounter-input-replace-parity.test.mjs` | `apps/mobile/ios/OrotUITests/EncounterInputObservation.swift`, `apps/mobile/ios/OrotUITests/FormUITestConditions.swift` |
| `scripts/ci/tests/ios-executor-dependencies.test.mjs` | `apps/mobile/e2e/backupContainerSnapshot.js` |
| `scripts/ci/tests/ios-fabric-registrations.test.mjs` | `tools` |
| `scripts/ci/tests/ios-fixture-setup-failure.test.mjs` | `apps/mobile/e2e/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-final-wiring.test.mjs` | `docs/ios-validation.md` |
| `scripts/ci/tests/ios-fixture-command-completion.test.mjs` | `tools` |
| `scripts/ci/tests/ios-fixture-command-timing.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-candidate-impact.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-candidate-results.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-execution.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-exit-status.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-partitions.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-results.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-runtime-evidence.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-selection-cli.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-focused-step-forms.test.mjs` | `tools` |
| `scripts/ci/tests/ios-form-reveal-contract.test.mjs` | `apps/mobile/ios/OrotUITests/FormUITestConditions.swift` |
| `scripts/ci/tests/ios-generated-output-path-exclusion.test.mjs` | `tools` |
| `scripts/ci/tests/ios-health-cohort-budget.test.mjs` | `tools` |
| `scripts/ci/tests/ios-host-bootstrap.test.mjs` | `tools` |
| `scripts/ci/tests/ios-job-stages.test.mjs` | `tools` |
| `scripts/ci/tests/ios-job-time-limit.test.mjs` | `tools` |
| `scripts/ci/tests/ios-literature-action-reveal.test.mjs` | `apps/mobile/e2e/LiteratureSettingsProbe.tsx`, `apps/mobile/e2e/literatureVisualFixtures.ts`, `apps/mobile/ios/OrotUITests/LiteratureActionGeometry.swift`, `apps/mobile/ios/OrotUITests/LiteratureActionReveal.swift`, `apps/mobile/ios/OrotUITests/LiteratureConsentUITestConditions.swift`, `apps/mobile/ios/OrotUITests/SummaryAndLiteratureUITests.swift` |
| `scripts/ci/tests/ios-literature-ordinary-action.test.mjs` | `apps/mobile/ios/OrotUITests/SummaryAndLiteratureUITests.swift` |
| `scripts/ci/tests/ios-literature-search-observation.test.mjs` | `apps/mobile/ios/OrotUITests/LiteratureConsentUITestConditions.swift`, `apps/mobile/ios/OrotUITests/SummaryAndLiteratureUITests.swift` |
| `scripts/ci/tests/ios-navigation-current-route.test.mjs` | `apps/mobile/ios/OrotUITests/NavigationCurrentRouteObservation.swift` |
| `scripts/ci/tests/ios-nightly-authentication-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/ios-oauth-harness-packages.test.mjs` | `tools` |
| `scripts/ci/tests/ios-oauth-package-resolution.test.mjs` | `tools` |
| `scripts/ci/tests/ios-pinned-toolchain-policy.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `docs/development.md` |
| `scripts/ci/tests/ios-plain-cohort-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-pr-edit-payload.test.mjs` | `tools` |
| `scripts/ci/tests/ios-prebuilt-warning-patches.test.mjs` | `tools` |
| `scripts/ci/tests/ios-product-input-digest.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-cache-save.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-cache.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-defaults.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-independence.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-receipt-policy.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-retention-api.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-retention-apply.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-retention-cli.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-retention-guards.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-retention-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-retention.test.mjs` | `tools` |
| `scripts/ci/tests/ios-production-signing-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-progress.test.mjs` | `tools` |
| `scripts/ci/tests/ios-questions-cohort-budget.test.mjs` | `tools` |
| `scripts/ci/tests/ios-react-native-bundle-outputs.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/react-native-bundle-Debug-outputs.xcfilelist`, `apps/mobile/ios/react-native-bundle-Release-outputs.xcfilelist` |
| `scripts/ci/tests/ios-ready-e2e-draft-metadata-policy.test.mjs` | `tools` |
| `scripts/ci/tests/ios-ready-e2e-policy.test.mjs` | `tools` |
| `scripts/ci/tests/ios-ready-validation-evidence-discovery.test.mjs` | `tools` |
| `scripts/ci/tests/ios-ready-validation-evidence-skipped-jobs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-ready-validation-evidence.test.mjs` | `tools` |
| `scripts/ci/tests/ios-recorded-phase.test.mjs` | `tools` |
| `scripts/ci/tests/ios-required-statuses.test.mjs` | `tools` |
| `scripts/ci/tests/ios-rnscreens-empty-state.test.mjs` | `tools` |
| `scripts/ci/tests/ios-rotation-control-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-safe-area-mount-event.test.mjs` | `tools` |
| `scripts/ci/tests/ios-simulator-biometric-capabilities.test.mjs` | `tools` |
| `scripts/ci/tests/ios-simulator-biometric-control.test.mjs` | `tools` |
| `scripts/ci/tests/ios-simulator-lifecycle-diagnostics.test.mjs` | `tools` |
| `scripts/ci/tests/ios-simulator-lifecycle-readiness.test.mjs` | `tools` |
| `scripts/ci/tests/ios-speech-assets-workflow.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/SpeechAssetPreparationTests.swift` |
| `scripts/ci/tests/ios-speech-diagnostics.test.mjs` | `tools` |
| `scripts/ci/tests/ios-speech-fresh-samples.test.mjs` | `tools` |
| `scripts/ci/tests/ios-superseded-runs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-system-appearance-driver.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-archive.test.mjs` | `always` |
| `scripts/ci/tests/ios-test-backup-host-lifecycle.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-backup-state-diagnostics.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-boot-observation.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-boot-readiness.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-build-compatibility.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-cleanup-evidence.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-cohort-execution.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-cohort-plan-cli.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-cohort-results.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-cohorts.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-daily-reminder-diagnostic.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-execution-completeness.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-execution-plan.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-cleanup-failures.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-container.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-continuation.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-groups.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-runloop.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-session.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-setup-failures.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-fixture-transport.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-impact.test.mjs` | `apps/mobile/e2e/transcription/**`, `apps/mobile/ios/OrotIntegrationTests/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-test-install-observation.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-inventory.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-test-legacy-log.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-owned-process-supervisor.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-path-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-plan-results.test.mjs` | `apps/mobile/e2e/transcription/fixtures/synthetic-korean.json`, `apps/mobile/src/transcription/accuracyEvaluation.ts` |
| `scripts/ci/tests/ios-test-preparation-contract.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-preparation-diagnostics.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-product-integrity.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-products.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-profile-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-project-source-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-reminder-diagnostic.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-reminder-group-session.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-reminder-native-host.test.mjs` | `apps/mobile/ios/OrotMobile/AppointmentReminderDiagnosticTrace.swift`, `apps/mobile/ios/OrotMobile/AppointmentReminderModule.swift`, `apps/mobile/ios/OrotMobile/AppointmentReminderNotifications.swift`, `apps/mobile/ios/OrotMobile/DailyReminderModule.swift`, `apps/mobile/ios/OrotUITests/ReminderJourneyDiagnostic.swift` |
| `scripts/ci/tests/ios-test-resource-snapshots.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-resources-during-snapshot.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-resources-final-snapshot.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-resources-initial-snapshot.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-resources.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-results.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-run-actions-api.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-run-contract.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-run-incomplete-observations.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-run-source-inventory.test.mjs` | `always` |
| `scripts/ci/tests/ios-test-run-summary-cli.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-test-run-summary-report.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-test-run-summary-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-run-summary.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/ios-test-run-timing.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-runner.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-scoped-reset.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-simulator.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-stateful-guards.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-ui-preparation-policy.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-ui-preparation-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-test-ui-preparation.test.mjs` | `tools` |
| `scripts/ci/tests/ios-title-blur-colorless.test.mjs` | `apps/mobile/ios/Navigation/TitleBlurRecipe.swift` |
| `scripts/ci/tests/ios-validation-tier.test.mjs` | `tools` |
| `scripts/ci/tests/ios-vendored-package-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/ios-viewport-diagnostic-selection.test.mjs` | `tools` |
| `scripts/ci/tests/ios-workflow-allocation.test.mjs` | `tools` |
| `scripts/ci/tests/ios-workflow-budget.test.mjs` | `tools` |
| `scripts/ci/tests/ios-workflow-completion.test.mjs` | `apps/mobile/e2e/appleModelMockFixtures.ts`, `apps/mobile/e2e/appleWorkflowProbe.ts`, `apps/mobile/e2e/calendarClassificationTestOperation.ts`, `apps/mobile/e2e/ragWorkflowProbe.ts`, `apps/mobile/src/agent/evidenceWorkflowBudget.ts`, `apps/mobile/src/ragConversation/budget.ts`, `packages/agent-runtime/src/multiAgent/evidenceContracts.ts` |
| `scripts/ci/tests/jest-fast-transformer.test.mjs` | `apps/browserslist`, `apps/mobile/browserslist` |
| `scripts/ci/tests/langchain-message-transforms.test.mjs` | `apps/browserslist`, `apps/mobile/browserslist` |
| `scripts/ci/tests/live-stock-health-attestation.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/**`, `apps/mobile/ios/OrotMobile/**`, `apps/mobile/src/agent/**`, `apps/mobile/src/aiFeatures/**`, `apps/mobile/src/conversationTools/**`, `apps/mobile/src/healthEvidence/**`, `apps/mobile/src/voiceConversation/**`, `packages/agent-runtime/src/multiAgent/**` |
| `scripts/ci/tests/local-model-artifact-policy.test.mjs` | `tools` |
| `scripts/ci/tests/local-model-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/mac-check-exclusions.test.mjs` | `always` |
| `scripts/ci/tests/mac-check-rule-comparison.test.mjs` | `always` |
| `scripts/ci/tests/main-check-health.test.mjs` | `tools` |
| `scripts/ci/tests/material-swipe-delete-copy.test.mjs` | `apps/mobile/ios/Navigation/ConversationHistoryView.swift`, `apps/mobile/ios/Navigation/MaterialSwipeActionArtwork.h`, `apps/mobile/ios/Navigation/NavigationGlassViewManager.m`, `apps/mobile/ios/OrotMobile/NativeInterfaceCopy.strings`, `apps/mobile/src/layout/SwipeActionIconTiles.tsx` |
| `scripts/ci/tests/medical-appointment-probe-entry.test.mjs` | `apps/mobile/e2e/e2eRouterEntry.tsx`, `apps/mobile/e2e/medicalAppointmentClassificationProbeEntry.tsx`, `apps/mobile/e2e/medicalAppointmentNavigationProbeEntry.tsx`, `apps/mobile/e2e/selectEntryRoute.js` |
| `scripts/ci/tests/medical-document-import-probe-entry.test.mjs` | `apps/mobile/e2e/e2eRouterEntry.tsx`, `apps/mobile/e2e/medicalDocumentImportProbeEntry.tsx`, `apps/mobile/e2e/selectEntryRoute.js` |
| `scripts/ci/tests/medical-document-pdf-text.test.mjs` | `tools` |
| `scripts/ci/tests/medical-document-photo-fixture.test.mjs` | `tools` |
| `scripts/ci/tests/medical-document-security-scope.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/MedicalDocumentFileOperationsTests.swift`, `apps/mobile/ios/OrotIntegrationTests/MedicalDocumentOriginalPhotoTests.swift` |
| `scripts/ci/tests/medical-photo-copy.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotMobile/MedicalDocumentPhotoPicker.swift`, `apps/mobile/ios/OrotMobile/NativeInterfaceCopy.strings`, `apps/mobile/src/medicalDocuments/medicalDocumentImportRecords.ts` |
| `scripts/ci/tests/mobile-change-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-direct-reader-inventory.test.mjs` | `always` |
| `scripts/ci/tests/mobile-jest-discovery.test.mjs` | `always` |
| `scripts/ci/tests/mobile-selection-commands.test.mjs` | `always` |
| `scripts/ci/tests/mobile-selection-evidence.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-selection-history.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-selection-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-selection-plan.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-selection-qualification.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-selection-recovery.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-selection-workflow.test.mjs` | `always` |
| `scripts/ci/tests/mobile-shadow-compare.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-shadow-selector.test.mjs` | `tools` |
| `scripts/ci/tests/mobile-test-map-collector.test.mjs` | `apps/browserslist`, `apps/mobile/browserslist` |
| `scripts/ci/tests/mobile-transform-cache.test.mjs` | `always` |
| `scripts/ci/tests/model-location-checks.test.mjs` | `always` |
| `scripts/ci/tests/native-cache-header-isolation.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotMobile/NativeCacheFixtureSetup.mm`, `apps/mobile/ios/OrotMobile/NativeCacheOwnerFixture.mm`, `apps/mobile/ios/OrotMobile/NativeCacheTestModule.mm`, `apps/mobile/ios/OrotMobile/NativeCacheTestTrace.h` |
| `scripts/ci/tests/native-cache-host-contract.test.mjs` | `tools` |
| `scripts/ci/tests/native-cache-owner-boundaries.test.mjs` | `apps/mobile/ios/OrotMobile/NativeCacheFixtureSetup.mm`, `apps/mobile/ios/OrotMobile/NativeCacheFixtureState.h`, `apps/mobile/ios/OrotMobile/NativeCacheOwnerFixture.h`, `apps/mobile/ios/OrotMobile/NativeCacheOwnerFixture.mm`, `apps/mobile/ios/OrotMobile/NativeCacheTestModule.mm`, `apps/mobile/ios/OrotMobile/NativeCacheTestTrace.h` |
| `scripts/ci/tests/native-conversation-route-policy.test.mjs` | `apps/mobile/ios/OrotIntegrationTests/**`, `apps/mobile/ios/OrotMobile/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/native-period-cache-registration.test.mjs` | `apps/mobile/e2e/healthContextPersistenceTestOperation.ts`, `apps/mobile/e2e/nativePeriodCacheOperation.ts` |
| `scripts/ci/tests/native-swift-host-inventory.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotMobile/WorkoutPeriodHealthKitProducer.swift` |
| `scripts/ci/tests/native-view-event-registration.test.mjs` | `apps/mobile/ios/Navigation/GlassIconButton.swift`, `apps/mobile/ios/Navigation/NavigationGlassViewManager.m`, `apps/mobile/src/layout/GlassIconButton.tsx` |
| `scripts/ci/tests/navigation-fade-inventory.test.mjs` | `tools` |
| `scripts/ci/tests/next-visit-questions-profile-routing.test.mjs` | `tools` |
| `scripts/ci/tests/notification-trigger-class-contract.test.mjs` | `apps/mobile/e2e/notificationPermissionPreparationEntry.tsx`, `apps/mobile/ios/OrotIntegrationTests/DailyReminderSystemCenterTests.swift`, `apps/mobile/ios/OrotMobile/AppointmentReminderModule.swift`, `apps/mobile/ios/OrotMobile/AppointmentReminderNotifications.swift`, `apps/mobile/ios/OrotMobile/AppointmentReminderTestObservation.swift`, `apps/mobile/ios/OrotUITests/DailyReminderHistoryRetryObservation.swift` |
| `scripts/ci/tests/nutrition-reference-bundle.test.mjs` | `always` |
| `scripts/ci/tests/nutrition-reference-cafe.test.mjs` | `apps/mobile/src/nutritionReference/americanoReferenceSearch.ts`, `apps/mobile/src/nutritionReference/foodSearchName.ts`, `apps/mobile/src/nutritionReference/nutritionReferenceManufacturer.ts`, `apps/mobile/src/nutritionReference/nutritionReferenceQuery.ts`, `apps/mobile/src/nutritionReference/nutritionReferenceSearch.ts` |
| `scripts/ci/tests/nutrition-reference-download.test.mjs` | `apps/mobile/src/nutritionReference/foodSearchName.ts` |
| `scripts/ci/tests/nutrition-reference-refine.test.mjs` | `apps/mobile/src/nutritionReference/foodSearchName.ts` |
| `scripts/ci/tests/nutrition-reference-search.test.mjs` | `apps/mobile/src/nutritionReference/**` |
| `scripts/ci/tests/nutrition-reference-xcode.test.mjs` | `apps/mobile/src/nutritionReference/foodSearchName.ts`, `apps/mobile/src/nutritionReference/nutritionReferenceManifest.json` |
| `scripts/ci/tests/oauth-test-context.test.mjs` | `tools` |
| `scripts/ci/tests/oauth-test-products.test.mjs` | `always` |
| `scripts/ci/tests/oauth-test-results.test.mjs` | `tools` |
| `scripts/ci/tests/onnx-artifact-cache.test.mjs` | `tools` |
| `scripts/ci/tests/onnx-vendor-integrity.test.mjs` | `README.md`, `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj` |
| `scripts/ci/tests/openai-fixture-compilation-contract.test.mjs` | `apps/mobile/ios/OrotMobile/**`, `packages/provider-openai/Sources/OpenAIProvider/**` |
| `scripts/ci/tests/physical-routing-diagnostic.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotMobile/Info.plist`, `apps/mobile/ios/OrotMobile/OrotMobile.entitlements`, `apps/mobile/ios/OrotMobile/OrotMobile.routing-diagnostic.entitlements` |
| `scripts/ci/tests/pnpm-lockfile-cache-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/policy-input-audit.test.mjs` | `always` |
| `scripts/ci/tests/policy-test-inputs.test.mjs` | `tools` |
| `scripts/ci/tests/probe-ios-test-products.test.mjs` | `tools` |
| `scripts/ci/tests/production-overview-saved-selectors.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-cancellation-probe.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-cancellation.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-contract.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-diagnostics.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-execution.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-native-cancellation.test.mjs` | `tools` |
| `scripts/ci/tests/production-ui-provenance.test.mjs` | `tools` |
| `scripts/ci/tests/quality-daily-validation.test.mjs` | `tools` |
| `scripts/ci/tests/quality-local-action-checkout.test.mjs` | `tools` |
| `scripts/ci/tests/quality-platform-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/realtime-voice-registration.test.mjs` | `tools` |
| `scripts/ci/tests/recording-library-scroll-contract.test.mjs` | `apps/mobile/e2e/transcription/**`, `apps/mobile/ios/OrotUITests/**`, `apps/mobile/src/recording/**` |
| `scripts/ci/tests/recording-persistence-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/require-jest-summary.test.mjs` | `tools` |
| `scripts/ci/tests/require-quality-aggregate.test.mjs` | `tools` |
| `scripts/ci/tests/require-unit-lanes.test.mjs` | `tools` |
| `scripts/ci/tests/right-rail-appearance-preparation.test.mjs` | `apps/mobile/ios/OrotUITests/RootNavigationUITests.swift` |
| `scripts/ci/tests/right-rail-records-section.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotUITests/NavigationGeometryUITestConditions.swift`, `apps/mobile/ios/OrotUITests/NavigationRootBoundaryUITestConditions.swift`, `apps/mobile/ios/OrotUITests/RecordingCaptureUITestConditions.swift`, `apps/mobile/ios/OrotUITests/RootNavigationUITests.swift`, `apps/mobile/src/navigation/rootTabs.ts`, `apps/mobile/src/recording/RecordingControls.tsx` |
| `scripts/ci/tests/routes-appearance-preparation.test.mjs` | `apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj`, `apps/mobile/ios/OrotUITests/AiFeatureNavigationUITests.swift`, `apps/mobile/ios/OrotUITests/RoutesAppearanceUITestConditions.swift`, `apps/mobile/ios/OrotUITests/RoutesVisibleContentUITestConditions.swift` |
| `scripts/ci/tests/routes-current-records.test.mjs` | `apps/mobile/e2e/capabilityTestEntry.ts`, `apps/mobile/e2e/e2eRouterEntry.tsx`, `apps/mobile/e2e/routesGeneratedRecordsFixture.ts`, `apps/mobile/e2e/routesGeneratedRecordsProbeEntry.tsx`, `apps/mobile/e2e/routesGeneratedRecordsSelection.ts`, `apps/mobile/ios/OrotMobile.xcodeproj/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/run-unit-packages.test.mjs` | `tools` |
| `scripts/ci/tests/runtime-test-import-selection.test.mjs` | `apps/mobile/**`, `packages/**` |
| `scripts/ci/tests/runtime-test-imports-fail-closed.test.mjs` | `tools` |
| `scripts/ci/tests/runtime-test-imports.test.mjs` | `tools` |
| `scripts/ci/tests/runtime-test-symbolic-links.test.mjs` | `tools` |
| `scripts/ci/tests/screen-lifecycle-observers.test.mjs` | `always` |
| `scripts/ci/tests/select-changed-paths-cli.test.mjs` | `tools` |
| `scripts/ci/tests/select-changed-paths.test.mjs` | `tools` |
| `scripts/ci/tests/settings-consent-inventory.test.mjs` | `apps/mobile/ios/OrotUITests/SettingsConsentUITests.swift` |
| `scripts/ci/tests/settings-consent-native-boundaries.test.mjs` | `apps/mobile/e2e/NativeCanonicalQueueFixtureControls.tsx`, `apps/mobile/e2e/SettingsConsentBoundaryEntry.tsx`, `apps/mobile/e2e/settingsConsentCanonicalQueueProbe.ts`, `apps/mobile/ios/OrotMobile/**`, `apps/mobile/ios/OrotUITests/**` |
| `scripts/ci/tests/shared-persistence-runner-guards.test.mjs` | `tools` |
| `scripts/ci/tests/shared-persistence-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/speech-journey-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/speech-test-evidence.test.mjs` | `apps/mobile/src/transcription/accuracyEvaluation.ts` |
| `scripts/ci/tests/stacked-pull-request-workflow.test.mjs` | `tools` |
| `scripts/ci/tests/staged-e2e-validation.test.mjs` | `tools` |
| `scripts/ci/tests/standard-adapter-registration.test.mjs` | `tools` |
| `scripts/ci/tests/state-persistence-test-phases.test.mjs` | `tools` |
| `scripts/ci/tests/swift-host-exclusions.test.mjs` | `always` |
| `scripts/ci/tests/swift-host-main-history.test.mjs` | `tools` |
| `scripts/ci/tests/swift-host-recovery.test.mjs` | `always` |
| `scripts/ci/tests/swift-host-selection.test.mjs` | `always` |
| `scripts/ci/tests/transcription-profile-routing.test.mjs` | `tools` |
| `scripts/ci/tests/ui-test-recorded-screens.test.mjs` | `apps/mobile/ios/OrotUITests/AccessibilityReadingOrder.swift`, `apps/mobile/ios/OrotUITests/CompactBackSwipe.swift`, `apps/mobile/ios/OrotUITests/ConversationVisitPreparationUITests.swift`, `apps/mobile/ios/OrotUITests/FormDragStart.swift`, `apps/mobile/ios/OrotUITests/FormScrollGeometry.swift`, `apps/mobile/ios/OrotUITests/FormScrollTopOcclusion.swift`, `apps/mobile/ios/OrotUITests/FormUITestConditions.swift`, `apps/mobile/ios/OrotUITests/HealthRecordsBoundaryUITestConditions.swift`, `apps/mobile/ios/OrotUITests/OverviewCardTouchPoint.swift`, `apps/mobile/ios/OrotUITests/OverviewMetricScrollUITestConditions.swift` |
| `scripts/ci/tests/verify-cocoapods-toolchain.test.mjs` | `tools` |
| `scripts/ci/tests/verify-toolchain.test.mjs` | `tools` |
| `scripts/ci/tests/workflow-progress-registration.test.mjs` | `apps/mobile/e2e/workflowProgressFixture.ts`, `apps/mobile/e2e/workflowProgressProbe.ts` |
| `scripts/ci/tests/workspace-typecheck-incremental.test.mjs` | `packages/**` |
| `scripts/ci/tests/xcode-test-target-sources.test.mjs` | `always` |
| `scripts/quality/tests/actionlint-queue-compatibility.test.mjs` | `tools` |
| `scripts/quality/tests/affected.test.mjs` | `apps/eslint.config.cjs`, `apps/eslint.config.js`, `apps/eslint.config.mjs`, `apps/mobile/**`, `packages/**` |
| `scripts/quality/tests/archive.test.mjs` | `tools` |
| `scripts/quality/tests/inventory.test.mjs` | `tools` |
| `scripts/quality/tests/lint-warning-gate.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-adversarial-color.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-adversarial-component.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-adversarial-token.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-color-rules.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-component-rules.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-scope.test.mjs` | `apps/eslint.config.cjs`, `apps/eslint.config.js`, `apps/eslint.config.mjs`, `apps/mobile/**`, `packages/**` |
| `scripts/quality/tests/orot-design-style-context.test.mjs` | `tools` |
| `scripts/quality/tests/orot-design-token-rules.test.mjs` | `tools` |
| `scripts/quality/tests/platform-partitions.test.mjs` | `always` |
| `scripts/quality/tests/shared-date-rules.test.mjs` | `tools` |
| `scripts/quality/tests/shared-module-rules.test.mjs` | `tools` |
| `scripts/quality/tests/shared-module-scope.test.mjs` | `apps/mobile/src/**` |
| `scripts/quality/tests/ui-copy-aliases.test.mjs` | `tools` |
| `scripts/quality/tests/ui-copy-audit.test.mjs` | `always` |
| `scripts/quality/tests/ui-copy-spreads.test.mjs` | `tools` |
| `scripts/release/tests/application-version.test.mjs` | `tools` |
| `scripts/release/tests/changelog.test.mjs` | `tools` |
| `scripts/release/tests/ci-required-jobs.test.mjs` | `tools` |
| `scripts/release/tests/github-api.test.mjs` | `tools` |
| `scripts/release/tests/github.test.mjs` | `tools` |
| `scripts/release/tests/publication.test.mjs` | `tools` |
| `scripts/release/tests/selected-ci-isolation.test.mjs` | `tools` |
| `scripts/release/tests/validate.test.mjs` | `tools` |
| `scripts/release/tests/version-tags.test.mjs` | `tools` |
| `scripts/release/tests/workflow.test.mjs` | `tools` |
