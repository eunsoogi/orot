import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useOwnedOverviewContent } from '../../aiFeatures/integration/useOwnedOverviewContent';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from '../../aiFeatures/integration/openDailyReportDatabase';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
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
} from './overviewDailyArtifactTestFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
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
    const chart = acquireIndependentReadEpoch(owner);
    if (!chart) throw new Error('Missing synthetic protected chart');
    jest
      .mocked(openDailyReportDatabase)
      .mockResolvedValue(agentMemoryDatabaseFacade(owner));
    jest.mocked(openDailyReportPresentationOwner).mockResolvedValue({
      database: agentMemoryDatabaseFacade(owner),
      current: () => chart.current(),
    });
    const services = {
      ...createAiFeatureServices(consent, {}),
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
          await screen.findByText(
            '아직 오늘의 일일 보고서가 없어요. 오늘 기록으로 만들 수 있어요.',
          );
          expect(chart.current()).toBe(true);
        }
        expect(
          screen.queryByText('저장한 일일 보고서를 불러오지 못했어요.'),
        ).toBeNull();
        await screen.findByTestId('overview-artifact-health-summary');
        await screen.findByTestId('overview-possibility-artifact');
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
      AppState.currentState = phase;
    }
  },
);
