import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useOwnedOverviewContent } from '../../aiFeatures/integration/useOwnedOverviewContent';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { openDailyReportDatabase } from '../../aiFeatures/integration/openDailyReportDatabase';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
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
  nested,
}: {
  services: Parameters<typeof useOwnedOverviewContent>[1];
  selected: boolean;
  sameRoute: boolean;
  nested: boolean;
}) {
  const current = useConversationVisibility(
    () => selected,
    nested,
    false,
    true,
  );
  const retained = useConversationVisibility(() => sameRoute, nested, false);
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
    const admittedDatabase = agentMemoryDatabaseFacade(owner);
    database.mockResolvedValue(admittedDatabase);
    const resolveSources = jest.fn(fixture.services.dailyReportSources);
    const services = {
      ...createAiFeatureServices(consent, {}),
      ...fixture.services,
      dailyReport: createDailyReportFeature(consent, {}),
      dailyReportSources: resolveSources,
    };
    let protectedDataAvailable = true;
    const watchers = new Set<(event: ConversationExecutionEvent) => void>();
    const changeProtection = (available: boolean) => {
      protectedDataAvailable = available;
      for (const watcher of watchers)
        watcher({ kind: 'protectedData', available });
    };
    const nativeCheck = jest.fn(async () => protectedDataAvailable);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: nativeCheck,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe(listener) {
        watchers.add(listener);
        return () => watchers.delete(listener);
      },
    });
    const ownership = {
      isCurrent: () => true,
      subscribe: () => () => undefined,
    };
    const renderDashboard = (
      selected: boolean,
      sameRoute = true,
      nested = false,
    ) => (
      <ConversationOverviewContent.Provider
        value={{ body: <Templates />, ownership }}
      >
        <Mounted
          services={services}
          selected={selected}
          sameRoute={sameRoute}
          nested={nested}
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
      // A nested presentation is not a sibling root and retires the report.
      await view.rerender(renderDashboard(true, true, true));
      expect(screen.queryByTestId(body)).toBeNull();
      let releaseRead!: () => void;
      const heldRead = new Promise<typeof admittedDatabase>(resolve => {
        releaseRead = () => resolve(admittedDatabase);
      });
      const readsBeforeReturn = database.mock.calls.length;
      database.mockImplementationOnce(() => heldRead);
      try {
        await view.rerender(renderDashboard(true));
        await waitFor(() =>
          expect(database).toHaveBeenCalledTimes(readsBeforeReturn + 1),
        );
        expect(screen.queryByTestId(body)).toBeNull();
        expect(
          screen.getByTestId('overview-artifact-daily-report-create'),
        ).toBeDisabled();
      } finally {
        await act(async () => releaseRead());
      }
      await screen.findByTestId(body);

      // Real native protection loss also withdraws rows while this root is parked.
      await view.rerender(renderDashboard(false));
      await act(async () => changeProtection(false));
      expect(screen.queryByTestId(body)).toBeNull();
      await view.rerender(renderDashboard(true));
      expect(screen.queryByTestId(body)).toBeNull();
      await act(async () => changeProtection(true));
      await screen.findByTestId(body);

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
