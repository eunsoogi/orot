import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useOwnedOverviewContent } from '../../aiFeatures/integration/useOwnedOverviewContent';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from '../../aiFeatures/integration/openDailyReportDatabase';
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
} from './testSupport/overviewDailyArtifactTestFixture';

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
  const phaseListeners = new Set<(state: AppStateStatus) => void>();
  const subscribe = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, notify) => {
      phaseListeners.add(notify);
      return {
        remove: () => {
          phaseListeners.delete(notify);
        },
      };
    });
  try {
    const seed = fixture.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (seed.status !== 'started') throw new Error('Missing synthetic seed');
    await seed.result;
    const owner = guardedNativeDatabase(fixture.database);
    const admittedDatabase = agentMemoryDatabaseFacade(owner);
    database.mockResolvedValue(admittedDatabase);
    jest
      .mocked(openDailyReportPresentationOwner)
      .mockImplementation(async () => ({
        database: await database(),
        current: () => true,
      }));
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
    let routeOwned = true;
    const routeChanges = new Set<() => void>();
    const setRouteOwned = (next: boolean) => {
      routeOwned = next;
      for (const listener of [...routeChanges]) listener();
    };
    const ownership = {
      isCurrent: () => routeOwned,
      subscribe(listener: () => void) {
        routeChanges.add(listener);
        return () => {
          routeChanges.delete(listener);
        };
      },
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
      for (const lifecycle of ['inactive', 'background', 'active'] as const) {
        await act(async () => {
          AppState.currentState = lifecycle;
          for (const notify of phaseListeners) notify(lifecycle);
        });
        const details = screen.getByTestId(
          'overview-artifact-daily-report-details',
        );
        const sources = screen.getByTestId(
          'overview-daily-report-source-sources',
        );
        expect(details).toBeEnabled();
        expect(sources).toBeEnabled();
        expect(screen.getByTestId(body)).toBeVisible();
        expect(database).toHaveBeenCalledTimes(reads);
        if (lifecycle !== 'active') {
          await fireEvent.press(details);
          await fireEvent.press(sources);
        }
        expect(resolveSources).toHaveBeenCalledTimes(sourceReads);
      }
      await view.rerender(renderDashboard(false));
      const create = screen.getByTestId(
        'overview-artifact-daily-report-details',
      );
      expect(create).toBeDisabled();
      await fireEvent.press(create);
      // Same mounted owner retains the body, but an unselected route cannot
      // present source controls or reuse an outstanding source action.
      const sourceControl = 'overview-daily-report-source-sources';
      expect(screen.getByTestId(body)).toBeVisible();
      expect(screen.queryByTestId(sourceControl)).toBeNull();
      expect(resolveSources).toHaveBeenCalledTimes(sourceReads);
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      await view.rerender(renderDashboard(true));
      expect(screen.getByTestId(body)).toBeVisible();
      expect(database).toHaveBeenCalledTimes(reads);
      const restoredSources = screen.getByTestId(sourceControl);
      expect(restoredSources).toBeEnabled();
      expect(resolveSources).toHaveBeenCalledTimes(sourceReads);
      // A nested presentation covers the private body but retains its day.
      await view.rerender(renderDashboard(true, true, true));
      expect(
        screen.queryByTestId(body, { includeHiddenElements: true }),
      ).toBeNull();
      expect(database).toHaveBeenCalledTimes(reads);
      await view.rerender(renderDashboard(true));
      expect(await screen.findByTestId(body)).toBeVisible();
      expect(database).toHaveBeenCalledTimes(reads);

      // Lock does not withdraw the retained body from the parked root.
      await view.rerender(renderDashboard(false));
      await act(async () => changeProtection(false));
      expect(screen.getByTestId(body)).toBeVisible();
      await view.rerender(renderDashboard(true));
      expect(screen.getByTestId(body)).toBeVisible();
      await act(async () => changeProtection(true));
      await screen.findByTestId(body);

      // A true route loss is not a parked sibling tab and must revoke display.
      const readsBeforeRetirement = database.mock.calls.length;
      await act(async () => setRouteOwned(false));
      await view.rerender(renderDashboard(false, false));
      expect(screen.queryByTestId(body)).toBeNull();
      expect(screen.queryByTestId(sourceControl)).toBeNull();
      await act(async () => setRouteOwned(true));
      await view.rerender(renderDashboard(true));
      await screen.findByTestId(body);
      expect(database.mock.calls.length).toBeGreaterThan(readsBeforeRetirement);
      expect(fixture.generate).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  } finally {
    subscribe.mockRestore();
    AppState.currentState = phase;
    now.mockRestore();
    database.mockReset();
    fixture.close();
  }
});
