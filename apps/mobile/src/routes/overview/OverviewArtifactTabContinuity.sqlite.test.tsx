import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useOwnedOverviewContent } from '../../aiFeatures/integration/useOwnedOverviewContent';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { openDailyReportDatabase } from '../../aiFeatures/integration/openDailyReportDatabase';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { useOverviewOwnedTemplates } from './OverviewOwnedArtifacts';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../aiFeatures/integration/openDailyReportDatabase');

function Templates() {
  const { daily, summary, possibility } = useOverviewOwnedTemplates();
  return (
    <>
      {daily}
      {summary}
      {possibility}
    </>
  );
}

function Mounted({
  services,
  selected,
  sameRoute,
}: {
  services: Parameters<typeof useOwnedOverviewContent>[1];
  selected: boolean;
  sameRoute: boolean;
}) {
  const current = useConversationVisibility(() => selected, false, false, true);
  const retained = useConversationVisibility(() => sameRoute, false, false);
  return useOwnedOverviewContent(
    current,
    services,
    jest.fn(),
    undefined,
    retained,
  );
}

test('a saved Daily Report stays admitted on a return to the same mounted Overview', async () => {
  const fixture = await dailyArtifactFixture();
  const now = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const database = jest.mocked(openDailyReportDatabase);
  database.mockClear();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const seed = fixture.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (seed.status !== 'started') throw new Error('Missing synthetic seed');
    await seed.result;
    const owner = guardedNativeDatabase(fixture.database);
    database.mockResolvedValue(agentMemoryDatabaseFacade(owner));
    const resolveSources = jest.fn(fixture.services.dailyReportSources);
    const services = {
      ...createAiFeatureServices(consent, {}),
      ...fixture.services,
      dailyReport: createDailyReportFeature(consent, {}),
      dailyReportSources: resolveSources,
    };
    const nativeCheck = jest.fn(async () => true);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: nativeCheck,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => undefined,
    });
    const ownership = {
      isCurrent: () => true,
      subscribe: () => () => undefined,
    };
    const renderDashboard = (selected: boolean, sameRoute = true) => (
      <ConversationOverviewContent.Provider
        value={{ body: <Templates />, ownership }}
      >
        <Mounted
          services={services}
          selected={selected}
          sameRoute={sameRoute}
        />
      </ConversationOverviewContent.Provider>
    );
    const view = await render(renderDashboard(true));
    try {
      const body = 'overview-artifact-daily-report-body';
      await screen.findByTestId(body);
      const reads = database.mock.calls.length;
      const sourceReads = resolveSources.mock.calls.length;
      await view.rerender(renderDashboard(false));
      const create = screen.getByTestId(
        'overview-artifact-daily-report-create',
      );
      expect(create).toBeDisabled();
      await fireEvent.press(create);
      const sources = screen.getByTestId(
        'overview-daily-report-source-sources',
      );
      expect(sources).toBeDisabled();
      await fireEvent.press(sources);
      expect(resolveSources).toHaveBeenCalledTimes(sourceReads);
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      await view.rerender(renderDashboard(true));
      expect(screen.getByTestId(body)).toBeVisible();
      expect(database).toHaveBeenCalledTimes(reads);
      // A true route loss is not a parked sibling tab and must revoke display.
      await view.rerender(renderDashboard(false, false));
      expect(screen.queryByTestId(body)).toBeNull();
      await view.rerender(renderDashboard(true));
      await screen.findByTestId(body);
      expect(database.mock.calls.length).toBeGreaterThan(reads);
      expect(fixture.generate).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = phase;
    now.mockRestore();
    database.mockReset();
    fixture.close();
  }
});
