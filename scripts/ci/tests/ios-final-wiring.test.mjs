import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REQUIRED_CI_JOBS_BY_WORKFLOW } from '../../release/ci-required-jobs.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import { iosTestExecutionPlan } from '../ios-test-execution-plan.mjs';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const workflow = (path) => yaml.load(readFileSync(path, 'utf8'));

test('nightly E2E receipt is outside the PR required-check namespace', () => {
  const e2e = workflow('.github/workflows/e2e-test.yml');
  assert.equal(REQUIRED_CI_JOBS_BY_WORKFLOW['.github/workflows/e2e-test.yml'], undefined);
  assert.equal(e2e.jobs.completeness.uses, './.github/workflows/ios-test-completeness.yml');
  assert.ok(e2e.jobs.completeness.needs.includes('authentication'));
});

function resolveDefaultJobName(name) {
  return name.replace(
    /\$\{\{\s*github\.event_name == 'workflow_dispatch' && inputs\.candidate_pr_number != '' && 'Candidate \/ [^']+' \|\| '([^']+)'\s*\}\}/g,
    '$1',
  );
}

test('scheduled cohort jobs use one consistent role and target', () => {
  const root = workflow('.github/workflows/e2e-test.yml');
  assert.equal(root.name, 'E2E Test');
  assert.equal(
    root.jobs.ios_validation,
    undefined,
    'The redundant Full display wrapper must be absent',
  );
  const entry = root.jobs;
  const full = Object.fromEntries(
    Object.entries(entry).filter(
      ([id]) =>
        id !== 'authentication' && [...entry.completeness.needs, 'completeness'].includes(id),
    ),
  );
  const names = [];
  for (const job of Object.values(full)) {
    const jobName = resolveDefaultJobName(job.name);
    if (!job.uses) {
      names.push(jobName);
      continue;
    }
    const leaves = Object.values(workflow(job.uses.replace(/^\.\//, '')).jobs);
    // A matrix caller adds raw parameter suffixes in GitHub. Each feature therefore has one explicit call.
    assert.equal(job.strategy, undefined);
    for (const leaf of leaves) {
      if (leaf.name === 'Report / Archived Full run') {
        assert.equal(leaf.if, '${{ inputs.report_only }}');
        continue;
      }
      const name = leaf.name.replace('${{ inputs.name }}', job.with?.name);
      if (
        /^\.\/\.github\/workflows\/ios-(question|navigation|calendar|recording)-tests\.yml$/.test(
          leaf.uses ?? '',
        )
      ) {
        for (const question of Object.values(workflow(leaf.uses).jobs))
          names.push([jobName, name, question.name].join(' / '));
      } else names.push([jobName, name].join(' / '));
    }
  }
  const expected = [
    'Plan / Coverage',
    'Plan / Select',
    'Validate / Complete',
    'Build / Production defaults',
    ...['Debug', 'Release', 'Production', 'OAuth'].map((name) => 'Build / ' + name),
    ...iosTestExecutionPlan().map((item) => 'Test / ' + item.name),
    'Test / OAuth',
  ];
  assert.deepEqual(names.sort(), expected.sort());
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    const visible = root.name + ' / ' + name;
    assert.equal(visible.match(/E2E/g)?.length, 1);
    assert.doesNotMatch(name, /\$\{\{|[()\d]/);
  }
});

test('full integration execution preserves profile observations and every registered provider case', () => {
  const scheduled = ['release', 'speech', 'debug'].flatMap((cohort) =>
    iosTestCohortTasks(cohort).flatMap((task) => task.identifiers),
  );
  // Current main includes conversation retention and visit preparation in the full schedule.
  // Nine host regressions run outside iOS; eight picker journeys still repeat across cohorts.
  // Visit preparation adds one native accessibility fixture; fade lifecycle adds six cases.
  // The ticketed voice continuation completion case is in the core schedule once.
  // Daily reminder, Records history, and the native workout chart each add an observation.
  // Chart recovery stays in Debug; the rail and Date anchor cases stay in Core integration.
  // The owned medical viewer layout adds three content-free native placement cases.
  // The measured physical pager adds three Core integration checks.
  assert.equal(scheduled.length, 345);
  for (const identifier of [
    'OrotUITests/HealthImportUITests/testWorkoutHeartRateChartReportsLinkedRangesSingletonsAndMissingDays',
    'OrotUITests/HealthImportUITests/testRecordsWorkoutNativeDeadlineRequiresExplicitRetry',
    'OrotUITests/HealthImportUITests/testRecordsOwnedChartRetryAndDisplaySurviveAppSwitch',
    'OrotIntegrationTests/HealthIntegrationTests/testWorkoutReadScopeAndDurationStayExplicit',
    'OrotIntegrationTests/MedicalDocumentViewerActionLayoutTests/testMeasuredLeftAndRightLanesKeepTargetsOutOfTheDocumentViewport',
    'OrotIntegrationTests/MedicalDocumentViewerActionLayoutTests/testShortDockedOverlapKeepsTheSameSideWithDirectPages',
    'OrotIntegrationTests/NavigationRailFrameIntegrationTests/testShortRailUsesEachEntireDirectButtonInTheOwnedWindowClip',
    'OrotIntegrationTests/NavigationRailFrameIntegrationTests/testShortRailReportsActualPortalFitBeforeItCanReplaceTheEscape',
    'OrotIntegrationTests/NavigationRailFrameIntegrationTests/testNativeSheetActionsKeepOriginalOrderAtEachCompleteShortTarget',
    'OrotIntegrationTests/MedicalDocumentViewerActionLayoutTests/testNoReceiptOrUsableLaneCannotReplaceTheAccessibleFallback',
    'OrotIntegrationTests/WindowPresentationAnchorIntegrationTests/testMedicalDocumentPickerIgnoresCallbacksFromAnUnownedPicker',
    'OrotIntegrationTests/WindowPresentationAnchorIntegrationTests/testRejectedMedicalPickerDismissesOnlyTheOwnedModalWhenTheKeyWindowChanges',
  ])
    assert.equal(scheduled.filter((value) => value === identifier).length, 1);
  const identifiers = new Set(scheduled);
  assert.equal(identifiers.size, 337);
  const frequencies = new Map();
  for (const identifier of scheduled)
    frequencies.set(identifier, (frequencies.get(identifier) ?? 0) + 1);
  // Both synthetic Voice catalog journeys run once in Debug, not in Core.
  for (const voiceCatalog of [
    'OrotUITests/SettingsVoiceCatalogUITests/testLegacyCachedVoiceModelsExposeOnlyPublicIdentifiersAndKeepRefresh',
    'OrotUITests/SettingsVoiceCatalogUITests/testFeatureVoiceCatalogKeepsCachedSpeechUnavailableAndRefreshesWithoutKeys',
  ]) {
    assert.equal(frequencies.get(voiceCatalog), 1);
    assert.ok(iosTestCohortTasks('debug').some((task) => task.identifiers.includes(voiceCatalog)));
  }
  // The synthetic disclosure journey belongs to conversation fixtures and remains singular in the full schedule.
  assert.equal(
    frequencies.get(
      'OrotUITests/ConversationToolEventsUITests/testSyntheticToolCallsExpandIndependentlyWithNativeTargets',
    ),
    1,
  );
  assert.equal(
    frequencies.get(
      'OrotIntegrationTests/DailyReminderNotificationTests/testReconcileKeepsAnAlreadyMatchingAuthorizedRequest',
    ),
    1,
  );
  assert.equal(
    frequencies.get(
      'OrotUITests/RecordsReadingUITests/testHistoricalMemoryReopensSameOriginalAfterForegroundReturn',
    ),
    1,
  );
  const repeated = [...frequencies]
    .filter(([, count]) => count > 1)
    .sort(([left], [right]) => left.localeCompare(right));
  assert.deepEqual(repeated, [
    [
      'OrotUITests/MedicalDocumentImportJourneyUITests/testDuplicateImportKeepsSavedOriginalAndProvenance',
      2,
    ],
    [
      'OrotUITests/MedicalDocumentImportJourneyUITests/testPlainTextOriginalCanPageAndCloseWithoutPdfCounter',
      2,
    ],
    [
      'OrotUITests/MedicalDocumentImportJourneyUITests/testScannedPdfIsRejectedWithoutSavingSource',
      2,
    ],
    [
      'OrotUITests/MedicalDocumentImportJourneyUITests/testTextBasedPdfCanBeReviewedSavedAndOpenedWithProvenance',
      2,
    ],
    ['OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch', 2],
    [
      'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerCancelRestoresInteraction',
      2,
    ],
    [
      'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerGestureDismissalRestoresInteraction',
      2,
    ],
    [
      'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerRecoversAfterBackgroundAndForeground',
      2,
    ],
  ]);
  const provider = iosTestInventory('provider-data');
  const expectedProvider = [
    'RagWorkflowIntegrationTests/testPublicRetrievalReturnsAnAnswerWithGroundedCitations',
    'AppleModelIntegrationTests/testStreamingFailurePreservesKnownNativeDecisions',
    'AppleModelIntegrationTests/testPrivateCloudRouteAdmissionIsFailClosed',
    'AppleModelIntegrationTests/testMockAvailabilityGenerationStreamingCancellationAndFailures',
    'AppleWorkflowIntegrationTests/testMockCalendarClassificationCitedQuestionsAndWorkflowCancellation',
    'AppleWorkflowIntegrationTests/testThreeMockCalendarClassificationsAndTwoImportsKeepOneMedicalOccurrence',
    'ProviderIntegrationTests/testSyntheticCatalogStreamLimitAndCancellationUseProviderBridge',
    'ProviderIntegrationTests/testSyntheticToolDefinitionAndLocalResultRoundTripUseProviderBridge',
    'StandardAdapterIntegrationTests/testStandardAdaptersPreserveNativeDispatchSchemasToolsUsageAndCancellation',
    'HealthIntegrationTests/testAuthorizationScopesAndSyntheticSamplesStayExplicit',
    'HealthIntegrationTests/testBatchSampleSnapshotMatchesPerSampleSerialization',
    'HealthIntegrationTests/testWorkoutReadScopeAndDurationStayExplicit',
    'HealthIntegrationTests/testSyntheticSleepNormalizationAndAnchorResume',
  ].map((name) => `OrotIntegrationTests/${name}`);
  // Exact identities preserve native bridge and SDK boundaries; a count can hide replacements.
  assert.deepEqual([...provider].sort(), expectedProvider.sort());
  for (const identifier of provider) assert.ok(identifiers.has(identifier));
  const workflowSource = readFileSync('.github/workflows/e2e-test.yml', 'utf8');
  assert.doesNotMatch(
    workflowSource,
    /supported-provider-receipt|availability.*skip|continue-on-error/,
  );
  const mapping = readFileSync('docs/ios-validation.md', 'utf8');
  const [replacements, classification] = mapping.split(
    '## Requirement classification, reset and cost',
  );
  const expectedRequirements = Array.from(
    { length: 55 },
    (_, index) => `N${String(index + 1).padStart(3, '0')}`,
  );
  // Each table must cover all original requirements once; a duplicated row cannot hide a missing requirement.
  for (const table of [replacements, classification]) {
    const requirements = [...table.matchAll(/^\| (N\d{3}) \|/gm)].map((match) => match[1]);
    assert.deepEqual(requirements, expectedRequirements);
  }
});

test('removes unavailable Simulator devices before preparing iOS test products', () => {
  const steps = workflow('.github/actions/ios-test-products-build/action.yml').runs.steps;
  const toolchainIndex = steps.findIndex(
    (step) => step.uses === './.github/actions/ios-native-toolchain',
  );
  const cleanupIndex = steps.findIndex(
    (step) => step.name === 'Remove unavailable Simulator devices',
  );
  const dependenciesIndex = steps.findIndex(
    (step) => step.uses === './.github/actions/ios-platform-dependencies',
  );
  const finalCleanupIndex = steps.findIndex(
    (step) => step.name === 'Remove unavailable Simulator devices before build',
  );
  const buildIndex = steps.findIndex((step) => step.name === 'Build without booting a Simulator');

  // Keep Xcode's device scan after unavailable runtime records have been removed and warning-checked.
  assert.ok(toolchainIndex < cleanupIndex && cleanupIndex < dependenciesIndex);
  assert.ok(dependenciesIndex < finalCleanupIndex && finalCleanupIndex === buildIndex - 1);
  assert.equal(steps[finalCleanupIndex].shell, 'bash');
  assert.equal(
    steps[finalCleanupIndex].run,
    'scripts/ci/run-command.sh ios-simulator-cleanup-before-build artifacts/ios-focus/simulator-cleanup-before-build.log -- node scripts/ci/fail-on-warning.mjs -- xcrun simctl delete unavailable',
  );
  assert.equal(steps[cleanupIndex].shell, 'bash');
  assert.equal(
    steps[cleanupIndex].run,
    'scripts/ci/run-command.sh ios-simulator-cleanup artifacts/ios-simulator-cleanup.log -- node scripts/ci/fail-on-warning.mjs -- xcrun simctl delete unavailable',
  );
});
