import '../../generatedReports/testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { detail } from './testSupport/overviewRemovalHost';
import { act, cleanup, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { OverviewReportRemoval } from './OverviewReportRemoval';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

jest.mock('../../encounterReview/localEncounterProtection');
registerOverviewNativeSceneFixture();
const phase = AppState.currentState;
afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  jest.clearAllMocks();
  AppState.currentState = phase;
});

test.each([
  'commit',
  'lock',
  'stale',
  'disposed',
  'superseded',
  'refocus',
  'foreign',
])('saved Daily detail shares catalog confirmation: %s', async outcome => {
  const f = await dailyArtifactFixture();
  try {
    const page = detail(f.database);
    await reportService(f.database, f.model)(reportRequest());
    const saved = await f.reportStorage.lookup(
      identity,
      undefined,
      'overview-presentation',
    );
    if (saved.status !== 'saved') throw Error('Missing daily report');
    const mounted = await page.show(
      <OverviewReportRemoval body={saved.report} current={() => true} />,
    );
    const first = await page.prompt();
    await act(async () => first[0]?.onPress?.());
    expect(page.back).not.toHaveBeenCalled();
    const buttons = await page.prompt(1);
    if (outcome === 'refocus') page.refocus();
    if (outcome === 'foreign')
      jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
    if (outcome === 'lock') page.confirm.mockResolvedValue(false);
    if (outcome === 'disposed') await mounted.unmount();
    if (outcome === 'superseded')
      await f.database.execute(
        'UPDATE daily_report_heads SET deleted=1,active_run_id=NULL WHERE active_run_id=?',
        [saved.runId],
      );
    if (outcome === 'stale')
      await f.database.execute(
        "UPDATE symptom_summary_runs SET model_name='replacement' WHERE id=?",
        [saved.runId],
      );
    await act(async () => buttons[1]?.onPress?.());
    if (outcome === 'commit')
      await waitFor(() => expect(page.back).toHaveBeenCalledTimes(1));
    else if (!['disposed', 'foreign', 'refocus'].includes(outcome))
      await waitFor(() => expect(page.alert).toHaveBeenCalledTimes(3));
    expect(page.back).toHaveBeenCalledTimes(outcome === 'commit' ? 1 : 0);
    expect(
      (
        await f.database.execute(
          'SELECT id FROM symptom_summary_runs WHERE id=?',
          [saved.runId],
        )
      ).rows,
    ).toHaveLength(outcome === 'commit' ? 0 : 1);
  } finally {
    await cleanup();
    f.close();
  }
});
