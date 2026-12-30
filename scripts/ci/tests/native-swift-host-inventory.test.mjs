import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { workflow } from './fixtures/ios-workflow.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';

const standaloneList = 'scripts/tests/standalone-host-checks.sh';

/** The Mac job runner together with the list of standalone checks that it starts. */
function hostRunner() {
  const runner = readFileSync('scripts/tests/native-swift-regressions-host.sh', 'utf8');
  assert.ok(runner.includes(`\nTMPDIR="$orot_host_root" "$repository_root/${standaloneList}"\n`));
  return runner + readFileSync(standaloneList, 'utf8');
}

test('host regressions retain every migrated test outside the iOS inventory', () => {
  const runner = hostRunner();
  const candidates = {
    MedicationDoseCursorTests: [
      'testCatalogShrinkageAndEmptyVisibilityRetainDeletionScope',
      'testReplayExpansionAndErrorsPreserveCheckpointInvariants',
      'testRejectedAnchorReplayAndContinuationKeepTheSameConcepts',
      'testFrozenScopeRejectsUnconfirmedOrMissingInnerAnchor',
    ],
    WorkoutPeriodQuantityRoutingTests: [
      'testRouteSeparatesSingletonsFromRealSeries',
      'testMixedExactAssociatedInputsKeepTheSampleWeightedPeriod',
      'testOverlappingAssociationsKeepTheSampleWeightedPartialPeriodAfterChanges',
      'testConflictingLinksCannotAuthorizeTheSameHeartRateParent',
      'testRecordsRollingMonthUsesObservedLocalDatesAcrossDST',
      'testWrongOrIncompleteMembershipAndCancellationNeverBecomeAnAverage',
      'testVisibleWorkoutCohortCannotOmitNativeWorkoutsOrAdmitDuplicatedRows',
    ],
    WorkoutPeriodRequestTests: [
      'testEveryMonthTheAppRequestsIsAccepted',
      'testAnyOtherWindowIsRefusedForTheRecordsChart',
      'testTheMonthRuleAppliesOnlyToTheRecordsChart',
    ],
    AppleNativeToolLifecycleTests: [
      'testDailyCallbackCannotCrossRunOrProtectionChange',
      'testPrivateCloudToolResultResumesOnlyItsMatchingProducer',
      'testToolResultsCannotCrossModelRoutes',
      'testCallbackResultDrainsBeforeFreshGeneration',
      'testCancellationReleasesWaitingCallback',
      'testDrainFailureDoesNotStartFreshGeneration',
      'testSecondCallbackDuringDrainIsRejected',
      'testCancellationDuringDrainReleasesTheNextRequest',
      'testWatchdogReleasesAnOrphanedCallback',
      'testParallelCallbackFailsWithoutPublishingAnotherTool',
    ],
    AppleKeptSessionSlotTests: [
      'testAnotherConversationReplacesTheOnlySession',
      'testClosingReleasesTheSessionAndARunningTurnCannotPutItBack',
      'testAFailedTurnIsNotKept',
      'testAStoppedTurnThatNeverEndsIsReplaced',
      'testASmallRequestNeverBuildsOrReplacesASession',
      'testMemoryPressureReleasesTheSession',
    ],
  };
  const inventory = iosTestInventory('provider-data');
  const unitWorkflow = workflow('.github/workflows/unit-test.yml');
  const host = unitWorkflow.jobs.host_regressions;
  // Runner choice must not create a fourth test level or duplicate execution.
  assert.equal(existsSync('.github/workflows/native-swift-host.yml'), false);
  assert.equal(host.name, 'Swift host regressions');
  assert.equal(host['runs-on'], 'xcode-27');
  assert.equal(host.env.DEVELOPER_DIR, '/Applications/Xcode_27.2.app/Contents/Developer');
  assert.equal(host['timeout-minutes'], 15);
  assert.equal(host.needs, 'selection');
  assert.equal(
    host.if,
    "${{ !cancelled() && github.event_name != 'schedule' && (needs.selection.result != 'success' || needs.selection.outputs.selection_complete != 'true' || needs.selection.outputs.host_regressions != 'false') }}",
  );
  assert.equal(
    unitWorkflow.jobs.selection.outputs.host_regressions,
    '${{ steps.scope.outputs.host_regressions }}',
  );
  // The Linux selection job forwards the real changed-path decision through the shared action.
  const scope = unitWorkflow.jobs.selection.steps.find((step) => step.id === 'scope');
  assert.equal(scope.uses, './.github/actions/select-unit-scope');
  const scopeAction = workflow(scope.uses + '/action.yml');
  assert.equal(
    scopeAction.outputs.host_regressions.value,
    '${{ steps.select.outputs.host_regressions }}',
  );
  const selector = scopeAction.runs.steps.find((step) => step.id === 'select');
  assert.equal(selector.run, 'node scripts/ci/select-changed-paths.mjs');
  assert.equal(selector.env.SELECT_SWIFT_HOST, 'true');
  const reusable = workflow('.github/workflows/ios-swift-host-regressions.yml');
  const reusableHost = reusable.jobs.host_regressions;
  assert.deepEqual(Object.keys(reusable.on), ['workflow_call']);
  assert.deepEqual(reusable.permissions, { contents: 'read' });
  assert.deepEqual(reusableHost.steps, host.steps);
  assert.equal(reusableHost['runs-on'], host['runs-on']);
  assert.equal(reusableHost.env.DEVELOPER_DIR, host.env.DEVELOPER_DIR);
  assert.equal(reusableHost['timeout-minutes'], host['timeout-minutes']);
  assert.equal(reusableHost['continue-on-error'], undefined);
  assert.ok(reusableHost.steps.every((step) => step['continue-on-error'] === undefined));

  const release = workflow('.github/workflows/release.yml').jobs;
  assert.equal(release.host_regressions.uses, './.github/workflows/ios-swift-host-regressions.yml');
  assert.equal(release.host_regressions.needs, 'verify');
  assert.deepEqual(release.host_regressions.permissions, { contents: 'read' });
  assert.equal(release.host_regressions.if, undefined);
  assert.equal(release.host_regressions['continue-on-error'], undefined);
  assert.deepEqual(release.publish.needs, [
    'verify',
    'host_regressions',
    'unit_suite',
    'ios_compile',
  ]);

  const e2eHost = workflow('.github/workflows/e2e-test.yml').jobs.host_regressions;
  assert.equal(e2eHost.uses, './.github/workflows/ios-swift-host-regressions.yml');
  assert.equal(e2eHost.needs, 'selection');
  assert.equal(
    e2eHost.if,
    "${{ !cancelled() && needs.selection.result == 'success' && needs.selection.outputs.run_ios == 'true' }}",
  );
  assert.equal(e2eHost['continue-on-error'], undefined);

  assert.deepEqual(unitWorkflow.jobs.selection.permissions, {
    contents: 'read',
    actions: 'read',
  });
  // Required Unit Test checks must never wait on the optional host job.
  for (const requiredJob of ['typecheck', 'unit_tests']) {
    const needs = unitWorkflow.jobs[requiredJob].needs;
    const list = Array.isArray(needs) ? needs : needs ? [needs] : [];
    assert.ok(
      !list.includes('host_regressions'),
      `${requiredJob} must not depend on host_regressions`,
    );
  }
  assert.deepEqual(unitWorkflow.permissions, { contents: 'read' });
  // The Keychain and SQLCipher checks compile installed and patched packages.
  assert.ok(host.steps.some((step) => step.uses === './.github/actions/ios-host-dependencies'));
  const commands = host.steps.filter((step) => step.run).map((step) => step.run);
  assert.deepEqual(commands, [
    'swift scripts/tests/host-file-protection-capability.swift',
    'scripts/tests/native-swift-regressions-host.sh',
  ]);
  // Schedule resume and thumbnail first-read hosts run on this Mac job.
  assert.match(runner, /node scripts\/tests\/native-return-hosts\.mjs /);
  // Conversation file validation and picker lifecycle host regressions run on this Mac job.
  assert.match(runner, /scripts\/tests\/ConversationFileValidationHostRegression\.swift/);
  assert.match(runner, /scripts\/tests\/ConversationFilePickerHostRegression\.swift/);
  // Navigation action tone, shape and disabled appearance run on this Mac job.
  assert.match(runner, /scripts\/tests\/navigation-action-appearance-host\.sh/);
  const actionHost = readFileSync('scripts/tests/navigation-action-appearance-host.sh', 'utf8');
  for (const [suite, product] of [
    ['NavigationActionToneHostRegression', 'navigation-action-tone'],
    ['NavigationPageIconShapeHostRegression', 'navigation-page-icon-shape'],
    ['NavigationDisabledActionHostRegression', 'navigation-disabled-action'],
    ['NavigationBlockedLeaveHostRegression', 'navigation-blocked-leave'],
  ]) {
    assert.ok(actionHost.includes(`scripts/tests/${suite}.swift`), `Host must compile ${suite}`);
    assert.ok(actionHost.includes(`\n"$orot_test_root/${product}"\n`), `Host must run ${product}`);
  }
  // Frames of the top buttons that UIKit screens draw themselves are read back on this Mac job.
  assert.match(runner, /scripts\/tests\/top-action-native-host\.sh/);
  assert.match(
    readFileSync('scripts/tests/top-action-native-host.sh', 'utf8'),
    /\n"\$orot_test_root\/top-action-native"\n/,
  );
  // Recording export copies run here; protected-file cases skip only through the shared guard.
  assert.match(runner, /scripts\/tests\/recording-export-files-host\.sh/);
  assert.match(
    readFileSync('scripts/tests/recording-export-files-host.sh', 'utf8'),
    /scripts\/tests\/HostProtectedFiles\.swift/,
  );
  // Recording backup eligibility runs the shipping store here behind the same guard.
  assert.match(runner, /scripts\/tests\/recording-backup-eligibility-host\.sh/);
  const backupHost = readFileSync('scripts/tests/recording-backup-eligibility-host.sh', 'utf8');
  assert.match(backupHost, /scripts\/tests\/HostProtectedFiles\.swift/);
  assert.match(backupHost, /OrotMobile\/RecordingFileStore\.swift/);
  assert.match(backupHost, /OrotMobile\/RecordingBackupEligibility\.swift/);
  // A flag that stays excluded runs through a generated readback copy, never a shipping change.
  assert.match(backupHost, /node scripts\/tests\/extract-recording-backup-stuck-host\.mjs/);
  assert.match(backupHost, /RecordingBackupEligibilityStuckHostRegression\.swift/);
  // The canonical file check runs as test Simulator, device and ordinary products here.
  assert.match(runner, /scripts\/tests\/canonical-protection-host\.sh/);
  const project = readFileSync('apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj', 'utf8');
  for (const [suite, methods] of Object.entries(candidates)) {
    const source = readFileSync(`scripts/tests/${suite}.swift`, 'utf8');
    assert.ok(runner.includes(suite), `Host runner must include ${suite}`);
    assert.ok(!project.includes(`${suite}.swift`), `iOS target must not compile ${suite}`);
    assert.deepEqual(
      [...source.matchAll(/func (test\w+)\(/g)].map((match) => match[1]).sort(),
      [...methods].sort(),
    );
    for (const method of methods) {
      assert.ok(source.includes(`func ${method}(`), `Missing original ${suite}/${method}`);
      assert.ok(!inventory.includes(`OrotIntegrationTests/${suite}/${method}`));
    }
  }
});

/** Names of the host checks that a runner script starts. A mention in a comment does not count. */
function startedHostChecks(runner) {
  const commands = runner.replace(/^\s*#.*$/gm, '').replaceAll('\\\n', ' ');
  return [
    ...commands.matchAll(
      /^\s*(?:\w+="[^\n]*?"\s+)*"\$repository_root\/scripts\/tests\/([\w-]+-host\.sh)"\s*$/gm,
    ),
  ].map((match) => match[1]);
}

test('the Mac job starts every host check, so none can exist without running', () => {
  const existing = readdirSync('scripts/tests').filter(
    (file) => file.endsWith('-host.sh') && file !== 'native-swift-regressions-host.sh',
  );
  assert.deepEqual(startedHostChecks(hostRunner()).toSorted(), existing.toSorted());
});

test('a host check that is only mentioned, disabled or excused does not count as started', () => {
  const line = (rest) => `${rest}\n`;
  const check = '"$repository_root/scripts/tests/example-host.sh"';
  assert.deepEqual(startedHostChecks(line(check)), ['example-host.sh']);
  assert.deepEqual(startedHostChecks(line(`TMPDIR="$root" ${check}`)), ['example-host.sh']);
  assert.deepEqual(startedHostChecks(line(`A="$(b)/c" \\\n  ${check}`)), ['example-host.sh']);
  for (const rest of [
    `# ${check}`,
    `echo ${check}`,
    `${check} || true`,
    `false && ${check}`,
    `if false; then ${check}; fi`,
  ])
    assert.deepEqual(startedHostChecks(line(rest)), [], rest);
});

test('the native workout period producer does not send regular discrete samples to the series iterator', () => {
  const producer = readFileSync(
    'apps/mobile/ios/OrotMobile/WorkoutPeriodHealthKitProducer.swift',
    'utf8',
  );
  assert.match(producer, /for singleton in singletons\.values/);
  assert.match(producer, /singleton\.quantity\.doubleValue\(for: unit\)/);
  assert.match(
    producer,
    /let seriesIDs = Set\(parentCounts\.keys\)\.subtracting\(singletons\.keys\)/,
  );
  assert.match(producer, /if !seriesIDs\.isEmpty \{/);
  assert.match(producer, /predicateForObjects\(with: seriesIDs\)/);
  assert.doesNotMatch(producer, /predicateForObjects\(with: Set\(parentCounts\.keys\)\)/);
});
