import { isDeepStrictEqual } from 'node:util';
import { isAbsolute, join } from 'node:path';
import { verifyIosTestResults } from './ios-test-results.mjs';

/** Production verification is an explicit route and is never part of fixture defaults. */
export const productionConversationTest =
  'OrotUITests/ProductionRagConversationUITests/testProductionConversation';
export const productionCancellationTest =
  'OrotUITests/ProductionRagConversationUITests/testProductionCancellationBeforeSend';
export const productionDailyReportTest =
  'OrotUITests/DailyReportEntryUITests/testDailyEntryAndConversationDateSurviveRestart';
export const productionOverviewStorageTest =
  'OrotUITests/OverviewUpgradeColdLaunchUITests/testStorageOnlyRestoresOverviewOnTwoColdLaunches';
export const productionOverviewDailyDetailTest =
  'OrotUITests/OverviewUpgradeColdLaunchUITests/testSavedDailyOverviewDetailOpensSourceAndReopens';
export const productionOverviewSavedAnalysisTest =
  'OrotUITests/OverviewUpgradeColdLaunchUITests/testSavedAnalysisShowsDatesBodiesAndSources';
export const productionOverviewWorkoutTest =
  'OrotUITests/OverviewUpgradeColdLaunchUITests/testNativeWorkoutAndSavedOverviewRestoreOnTwoColdLaunches';

/** Bind the runner to one seeded installation and one evidence category. */
export function overviewUpgradeSelection(flag, environment) {
  const dailyDetail = flag === '--overview-saved-daily-detail';
  const storage = flag === '--overview-upgrade-storage' || dailyDetail;
  const savedAnalysis = flag === '--overview-upgrade-saved-analysis';
  if (!storage && !savedAnalysis && flag !== '--overview-upgrade-workout') return undefined;
  const receipt = storage || savedAnalysis ? 'ready-storage-only' : 'ready-with-native-workout';
  if (environment.OROT_TEST_OVERVIEW_UPGRADE_SEED_RECEIPT !== receipt)
    throw new Error('The observed seed receipt must match the selected Overview upgrade case');
  if (savedAnalysis) {
    const expectedPossibilityDate = environment.OROT_TEST_OVERVIEW_POSSIBILITY_DATE;
    if (!/^(?:[1-9]|1[0-2])\/(?:[1-9]|[12][0-9]|3[01])$/.test(expectedPossibilityDate ?? ''))
      throw new Error('Supply the seed UTC date as M/D before running');
    return {
      test: productionOverviewSavedAnalysisTest,
      receipt,
      expectedPossibilityDate,
    };
  }
  if (storage)
    return {
      test: dailyDetail ? productionOverviewDailyDetailTest : productionOverviewStorageTest,
      receipt,
    };
  const expectedMean = environment.OROT_TEST_OVERVIEW_WORKOUT_MEAN_BPM;
  if (!/^[1-9][0-9]{0,2}$/.test(expectedMean ?? ''))
    throw new Error('Supply the expected native workout mean before running');
  return { test: productionOverviewWorkoutTest, receipt, expectedMean };
}

export const productionTestInventory = [
  productionConversationTest,
  productionCancellationTest,
  productionDailyReportTest,
  productionOverviewStorageTest,
  productionOverviewWorkoutTest,
  productionOverviewSavedAnalysisTest,
  productionOverviewDailyDetailTest,
];

/** A successful Xcode process is insufficient when the opt-in case was skipped. */
export function verifyDailyReportResult(report) {
  return verifyIosTestResults(report, [productionDailyReportTest]);
}

/** Fail before installing a runner that cannot expose the selected XCTest case. */
export function verifyProductionTestSymbols(
  symbols,
  strings,
  probe = false,
  dailyReport = false,
  overviewUpgrade,
) {
  if (overviewUpgrade) {
    if (
      probe ||
      dailyReport ||
      !symbols.includes('OverviewUpgradeColdLaunchUITests') ||
      !strings.includes(overviewUpgrade.test.split('/').at(-1) + 'AndReturnError:')
    )
      throw new Error('Production Overview upgrade test is absent from the runner');
    return;
  }
  if (dailyReport) {
    if (
      probe ||
      !symbols.includes('OrotUITests23DailyReportEntryUITests') ||
      !strings.includes('testDailyEntryAndConversationDateSurviveRestartAndReturnError:')
    )
      throw new Error('Production daily report entry test is absent from the runner');
    return;
  }
  if (
    !symbols.includes('OrotUITests32ProductionRagConversationUITests') ||
    !strings.includes('testProductionConversationAndReturnError:') ||
    (probe && !strings.includes('testProductionCancellationBeforeSendWithCompletionHandler:'))
  )
    throw new Error('Production conversation test is absent from the runner');
}

/** Preserve only the generated Xcode runner environment, rooted at the verified products. */
export function productionTestingEnvironment(environment, testRoot) {
  const root = '__TESTROOT__/Release-iphonesimulator';
  const expected = {
    __XPC_DYLD_LIBRARY_PATH: root,
    XCODE_SCHEME_NAME: 'OrotTests',
    __XPC_DYLD_FRAMEWORK_PATH: root,
    DYLD_FRAMEWORK_PATH: `${root}:${root}/PackageFrameworks:__PLATFORMS__/iPhoneSimulator.platform/Developer/Library/Frameworks`,
    __XCODE_BUILT_PRODUCTS_DIR_PATHS: root,
    DYLD_LIBRARY_PATH: `${root}:__PLATFORMS__/iPhoneSimulator.platform/Developer/usr/lib`,
  };
  if (
    !isDeepStrictEqual(environment, expected) ||
    typeof testRoot !== 'string' ||
    !testRoot.startsWith('/')
  )
    throw new Error('Unexpected Xcode runner environment');
  return Object.fromEntries(
    Object.entries(environment).map(([key, value]) => [
      key,
      value.replaceAll('__TESTROOT__', testRoot),
    ]),
  );
}

/** Bind Simulator installation to validated production and runner paths, never fixture products. */
export function productionTestRun(input, probe, dailyReport = false, overviewUpgrade) {
  validateProductionInputs(input);
  if ((probe && dailyReport) || (overviewUpgrade && (probe || dailyReport)))
    throw new Error('Conflicting production test modes');
  if (
    probe &&
    (!Number.isInteger(probe.port) ||
      probe.port < 1 ||
      probe.port > 65535 ||
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(probe.token ?? ''))
  )
    throw new Error('Invalid production cancellation probe');
  const testingEnvironment = { ...input.testingEnvironment };
  if (probe) {
    testingEnvironment.OROT_PRODUCTION_CANCEL_PORT = String(probe.port);
    testingEnvironment.OROT_PRODUCTION_CANCEL_TOKEN = probe.token;
  }
  if (dailyReport) testingEnvironment.OROT_DAILY_REPORT_PRODUCTION_UI = 'YES';
  if (overviewUpgrade) {
    testingEnvironment.OROT_TEST_OVERVIEW_UPGRADE_SEED_RECEIPT = overviewUpgrade.receipt;
    if (overviewUpgrade.expectedPossibilityDate)
      testingEnvironment.OROT_TEST_OVERVIEW_POSSIBILITY_DATE =
        overviewUpgrade.expectedPossibilityDate;
    if (overviewUpgrade.expectedMean)
      testingEnvironment.OROT_TEST_OVERVIEW_WORKOUT_MEAN_BPM = overviewUpgrade.expectedMean;
  }
  return {
    __xctestrun_metadata__: { FormatVersion: 1 },
    OrotUITests: {
      BlueprintName: 'OrotUITests',
      IsUITestBundle: true,
      IsXCTRunnerHostedTestBundle: true,
      TestHostPath: input.runnerPath,
      TestBundlePath: input.bundlePath,
      UITargetAppPath: input.productionAppPath,
      // Xcode takes pictures of UI tests on its own unless this is set.
      SystemAttachmentLifetime: 'keepNever',
      DependentProductPaths: [
        input.productionAppPath,
        input.runnerPath,
        join(input.runnerPath, 'PlugIns/OrotUITests.xctest'),
      ],
      TestHostBundleIdentifier: input.runnerId,
      TestingEnvironmentVariables: testingEnvironment,
      OnlyTestIdentifiers: [
        (
          overviewUpgrade?.test ??
          (dailyReport
            ? productionDailyReportTest
            : probe
              ? productionCancellationTest
              : productionConversationTest)
        ).slice('OrotUITests/'.length),
      ],
    },
  };
}

/** Reject ambiguous identities before any destination mutation. Provenance must be established by the caller. */
export function validateProductionInputs(input) {
  if (
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.udid ?? '') ||
    !isAbsolute(input.productionAppPath ?? '') ||
    !isAbsolute(input.runnerPath ?? '') ||
    input.appId !== 'com.orot.mobile' ||
    !/^com\.orot\.mobile\.[A-Za-z0-9.-]+$/.test(input.bundleId ?? '') ||
    input.runnerId !== input.bundleId + '.xctrunner' ||
    input.bundlePath !== '__TESTHOST__/PlugIns/OrotUITests.xctest' ||
    !/^[a-f0-9]{64}$/.test(input.binaryHash ?? '') ||
    input.binaryHash !== input.installedHash ||
    !/^[a-f0-9]{64}$/.test(input.jsBundleHash ?? '') ||
    input.jsBundleHash !== input.installedJsBundleHash ||
    input.configuration !== 'Release' ||
    input.entry !== 'index.js' ||
    input.orotTests !== false
  )
    throw new Error('Invalid production destination or product identity');
}
