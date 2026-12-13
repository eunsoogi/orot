import { detail } from './testSupport/overviewRemovalHost';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import {
  listGeneratedReports,
  listRecentMaterial,
} from '../../generatedReports/catalog';
import { recentRemovalSelection } from '../../generatedReports/catalogRowOwner';
import {
  bindRecentSummaryTap,
  reopenCertifiedRecentSummary,
} from '../../generatedReports/recentSummaryTap';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { OverviewReportRemoval } from './OverviewReportRemoval';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../encounterReview/localEncounterProtection');
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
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

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

test('live Overview Health Summary can delete the rendered saved run', async () => {
  const f = await overviewHealthSummaryFixture();
  const page = detail(f.database);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    end: jest.fn(),
    isActive: async () => true,
    subscribe: () => () => {},
  });
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  try {
    await store.synchronizeModel();
    await page.show(
      <Summary
        active
        store={store}
        services={f.services}
        openStorage={f.openStorage}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    const create = 'overview-artifact-health-summary-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId('health-summary-card');
    // Both Records projections must refer to this one Overview run.
    const [row] = await listGeneratedReports(f.database, undefined, true);
    const recent = (await listRecentMaterial(f.database)).find(
      r => r.key === row?.key,
    );
    if (!recent || !row?.removalVersion) throw Error('Missing shared run');
    bindRecentSummaryTap(recent, {
      database: f.database,
      isCurrent: () => true,
    });
    const selected = await reopenCertifiedRecentSummary(recent, () => true);
    expect(recentRemovalSelection(selected!)?.version).toBe(row.removalVersion);
    const buttons = await page.prompt();
    await act(async () => buttons[1]?.onPress?.());
    await waitFor(() => expect(page.back).toHaveBeenCalledTimes(1));
    expect(await f.storage.list()).toHaveLength(0);
    expect(
      (await listRecentMaterial(f.database)).map(item => item.key),
    ).not.toContain(row.key);
    expect(
      await reopenCertifiedRecentSummary(recent, () => true),
    ).toBeUndefined();
    expect(await listGeneratedReports(f.database)).toHaveLength(0);
  } finally {
    await cleanup();
    store.dispose();
    f.close();
  }
});
