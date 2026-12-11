import test from 'node:test';
import assert from 'node:assert/strict';
import {
  productionTestRun,
  overviewUpgradeSelection,
  verifyProductionTestSymbols,
} from '../production-ui-contract.mjs';

import { productionInput as input } from './production-ui-contract-fixture.mjs';

test('saved Daily and Analysis bind distinct test symbols and receipt requirements', () => {
  const dailyFlag = '--overview-saved-daily-detail';
  const analysisFlag = '--overview-upgrade-saved-analysis';
  const receipt = {
    OROT_TEST_OVERVIEW_UPGRADE_SEED_RECEIPT: 'ready-storage-only',
  };
  const analysisEnv = {
    ...receipt,
    OROT_TEST_OVERVIEW_POSSIBILITY_DATE: '12/11',
  };
  const cases = [
    [dailyFlag, 'testSavedDailyOverviewDetailOpensSourceAndReopens', receipt],
    [analysisFlag, 'testSavedAnalysisShowsDatesBodiesAndSources', analysisEnv],
  ];
  for (const [flag, method, expectedEnv] of cases) {
    const selection = overviewUpgradeSelection(flag, analysisEnv);
    const config = productionTestRun(input, undefined, false, selection).OrotUITests;
    assert.deepEqual(config.OnlyTestIdentifiers, [`OverviewUpgradeColdLaunchUITests/${method}`]);
    assert.deepEqual(config.TestingEnvironmentVariables, expectedEnv);
    const verify = (symbols) =>
      verifyProductionTestSymbols(
        'OverviewUpgradeColdLaunchUITests',
        symbols,
        false,
        false,
        selection,
      );
    assert.doesNotThrow(() => verify(method + 'AndReturnError:'));
    assert.throws(() => verify(cases.find((entry) => entry[0] !== flag)[1] + 'AndReturnError:'));
    assert.throws(() =>
      overviewUpgradeSelection(flag, {
        ...analysisEnv,
        OROT_TEST_OVERVIEW_UPGRADE_SEED_RECEIPT: 'ready-with-native-workout',
      }),
    );
    assert.throws(() => overviewUpgradeSelection(flag, {}));
  }
  assert.throws(() => overviewUpgradeSelection(analysisFlag, receipt));
  assert.throws(() =>
    overviewUpgradeSelection(analysisFlag, {
      ...analysisEnv,
      OROT_TEST_OVERVIEW_POSSIBILITY_DATE: '2026-12-11',
    }),
  );
});
