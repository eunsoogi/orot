import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useOwnedOverviewContent } from '../../aiFeatures/integration/useOwnedOverviewContent';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from '../../aiFeatures/integration/openDailyReportDatabase';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { initializeMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { useOverviewOwnedTemplates } from './OverviewOwnedArtifacts';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';

registerOverviewNativeSceneFixture();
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
}: {
  services: Parameters<typeof useOwnedOverviewContent>[1];
}) {
  const current = useConversationVisibility(undefined, false, false, true);
  return useOwnedOverviewContent(current, services, jest.fn(), undefined);
}

test.each(['empty', 'saved', 'retired'] as const)(
  'cold Overview stays read-only on an empty day and protects saved templates (%s)',
  async mode => {
    const fixture = await dailyArtifactFixture();
    if (mode === 'empty')
      await fixture.repository.delete(
        'health_observation',
        reportObservation.id,
      );
    if (mode === 'saved') {
      // The mounted reader must not regenerate an exact existing report.
      const seed = fixture.services.dailyReport.start(identity, {
        kind: 'reuse_or_generate',
      });
      if (seed.status !== 'started') throw new Error('Missing synthetic seed');
      await seed.result;
      expect((await fixture.reportStorage.lookup(identity)).status).toBe(
        'saved',
      );
    }
    const owner = guardedNativeDatabase(fixture.database);
    await createSymptomSummaryStorage(owner).list();
    await initializeMemoryOnlyTempStore(owner);
    const chart = acquireIndependentReadEpoch(owner);
    if (!chart) throw new Error('Missing synthetic protected chart');
    jest
      .mocked(openDailyReportDatabase)
      .mockResolvedValue(agentMemoryDatabaseFacade(owner));
    jest.mocked(openDailyReportPresentationOwner).mockResolvedValue({
      database: agentMemoryDatabaseFacade(owner),
      current: () => chart.current(),
    });
    const featureServices = createAiFeatureServices(consent, {});
    const check = jest.spyOn(featureServices, 'overviewDailyEligibility');
    const services = {
      ...featureServices,
      ...fixture.services,
      dailyReport: createDailyReportFeature(consent, {}),
    };
    const phase = AppState.currentState;
    const listeners = new Set<(state: AppStateStatus) => void>();
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_, listener) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      });
    jest.useFakeTimers({ now: new Date('2035-01-01T16:00:00Z') });
    const DateTimeFormat = Intl.DateTimeFormat;
    const zone = jest
      .spyOn(Intl, 'DateTimeFormat')
      .mockImplementation(
        (locales, options) =>
          new DateTimeFormat(locales, { timeZone: 'UTC', ...options }),
      );
    const now = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    const protectedDataAvailable = jest.fn(async () => true);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'inactive',
      protectedDataAvailable,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => undefined,
    });
    let current = true;
    const ownership = {
      isCurrent: () => current,
      subscribe: () => () => undefined,
    };
    AppState.currentState = 'unknown';
    const view = await render(
      <ConversationOverviewContent.Provider
        value={{ body: <Templates />, ownership }}
      >
        <Mounted services={services} />
      </ConversationOverviewContent.Provider>,
    );
    try {
      expect(protectedDataAvailable).not.toHaveBeenCalled();
      expect(screen.queryByTestId('overview-artifact-daily-report')).toBeNull();
      current = mode !== 'retired';
      await act(async () => {
        AppState.currentState = 'active';
        for (const notify of [...listeners]) notify('active');
      });
      if (mode !== 'retired') {
        if (mode === 'saved') {
          await screen.findByTestId('overview-artifact-daily-report-body');
        } else {
          await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
          await expect(check.mock.results[0]?.value).resolves.toBe('none');
          await screen.findByText(
            '분석하려면 앱에 저장된 건강 기록이 필요해요.',
          );
          expect(chart.current()).toBe(true);
        }
        expect(
          screen.queryByText('저장한 일일 보고서를 불러오지 못했어요.'),
        ).toBeNull();
        await screen.findByTestId('overview-possibility-artifact');
        // No saved Health Record Summary widget is read or shown at startup.
        expect(
          screen.queryByTestId('overview-artifact-health-summary'),
        ).toBeNull();
        expect(protectedDataAvailable).not.toHaveBeenCalled();
      } else {
        expect(
          screen.queryByTestId('overview-artifact-daily-report'),
        ).toBeNull();
        expect(protectedDataAvailable).not.toHaveBeenCalled();
      }
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      expect(fixture.generate).toHaveBeenCalledTimes(mode === 'saved' ? 1 : 0);
    } finally {
      chart.dispose();
      await view.unmount();
      fixture.close();
      appState.mockRestore();
      now.mockRestore();
      zone.mockRestore();
      jest.useRealTimers();
      AppState.currentState = phase;
    }
  },
);
