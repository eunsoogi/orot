import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  DietProviders,
  dietScreenFixture,
} from '../../diet/testSupport/dietScreenSupport';
import { localDateKey } from '../../diet/dietSession';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { initializeMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { readDailyOverviewEligibility } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { notifyExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import type { AppRouteContentProps } from '../AppProps';
import { AppOverviewRoute } from '../AppOverviewRoute';
import { OverviewOwnedArtifacts } from './OverviewOwnedArtifacts';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  ...jest.requireActual('../../ragConversation/ConversationSessionsContext'),
  useConversationSessions: jest.fn(),
}));
let mockShowHealthHeading = false;
jest.mock('./OverviewMetrics', () => ({
  OverviewMetrics: ({
    dailyReportTemplate,
    onConnectHealthData,
  }: {
    dailyReportTemplate?: React.ReactNode;
    onConnectHealthData?: () => void;
  }) => {
    if (!mockShowHealthHeading) return dailyReportTemplate ?? null;
    const { OverviewHealthConnectionAction } = jest.requireActual<
      typeof import('./OverviewHealthConnectionAction')
    >('./OverviewHealthConnectionAction');
    const { OverviewHealthSectionHeading } = jest.requireActual<
      typeof import('./OverviewHealthSectionHeading')
    >('./OverviewHealthSectionHeading');
    return (
      <OverviewHealthConnectionAction.Provider value={onConnectHealthData}>
        <OverviewHealthSectionHeading
          data={{
            state: 'ready',
            selection: [],
            metrics: {},
            quantityTruncated: false,
            workoutRead: { status: 'reading' as const },
            retry: jest.fn(),
            save: jest.fn(),
          }}
          target={undefined}
          connectionAction={onConnectHealthData}
        />
        {dailyReportTemplate}
      </OverviewHealthConnectionAction.Provider>
    );
  },
}));

const createAction = 'overview-artifact-daily-report-create';
const connection = 'overview-artifact-daily-report-connect';
const prerequisite = '분석하려면 앱에 저장된 건강 기록이 필요해요.';

test.each([
  'empty',
  'empty-with-heading',
  'empty-with-heading-and-meals',
  'eligible',
  'error',
] as const)(
  'Overview derives Daily Summary eligibility from the protected day (%s)',
  async mode => {
    const showMeals = mode === 'empty-with-heading-and-meals';
    const showHeading = mode === 'empty-with-heading' || showMeals;
    const empty = mode === 'empty' || showHeading;
    mockShowHealthHeading = showHeading;
    const fixture = await dailyArtifactFixture();
    if (mode !== 'eligible')
      await fixture.repository.delete(
        'health_observation',
        reportObservation.id,
      );
    const database = guardedNativeDatabase(fixture.database);
    await initializeMemoryOnlyTempStore(database);
    type CheckIdentity = Parameters<
      typeof readDailyOverviewEligibility
    >[0]['identity'];
    const check = jest.fn(
      (reportIdentity: CheckIdentity, signal: AbortSignal) =>
        readDailyOverviewEligibility({
          identity: reportIdentity,
          timeZone: 'UTC',
          now: '2035-01-01T16:00:00Z',
          openOwner: async () => {
            if (mode === 'error')
              throw new Error('synthetic protected read failure');
            return { database, current: () => true };
          },
          signal,
        }),
    );
    jest.mocked(useConversationSessions).mockReturnValue(fixture.store);
    const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    const original = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const push = jest.fn();
    const onOpenDiet = jest.fn();
    let ownsRoute = true;
    const diet = showMeals ? await dietScreenFixture('2026-01-01') : undefined;
    const services = {
      ...createAiFeatureServices(consent, {}),
      ...fixture.services,
      overviewDailyEligibility: check,
    };
    const stableOwner = { isCurrent: () => true, subscribe: () => () => {} };
    const prepare = jest.fn();
    const openSource = jest.fn();
    const dashboard = (active = true) => (
      <OverviewOwnedArtifacts
        services={services}
        onOpenSource={openSource}
        prepare={prepare}
        isCurrent={stableOwner.isCurrent}
        retainedPresentation={stableOwner.isCurrent}
        ownership={stableOwner}
      >
        <AppOverviewRoute
          active={active}
          onOpenDiet={showMeals ? onOpenDiet : undefined}
          actions={
            {
              route: { name: 'root', key: 'root' },
              push,
              ownership: { isCurrent: () => ownsRoute },
            } as unknown as AppRouteContentProps['actions']
          }
          nextAppointment={null}
          appointmentState="ready"
        />
      </OverviewOwnedArtifacts>
    );
    const withDiet = (active = true) =>
      diet ? (
        <DietProviders repository={diet.repository} session={diet.session}>
          {dashboard(active)}
        </DietProviders>
      ) : (
        dashboard(active)
      );
    const view = await render(withDiet());
    try {
      await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
      await act(async () => {
        await check.mock.results[0]!.value;
      });
      const button = screen.getByTestId(createAction);
      if (empty) {
        expect(button).toBeDisabled();
        expect(screen.getByText(prerequisite)).toBeVisible();
        await fireEvent.press(button);
        const healthActions = screen.getAllByText('건강 데이터 연결');
        expect(healthActions).toHaveLength(1);
        const healthAction = showHeading
          ? screen.getByTestId('overview-connect-health-data')
          : screen.getByRole('link', { name: '건강 데이터 연결' });
        if (showHeading) expect(screen.queryByTestId(connection)).toBeNull();
        await fireEvent.press(healthAction);
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith('settings-privacy');
        if (diet) {
          const addMeal = screen.getByRole('button', { name: '식단 추가' });
          await fireEvent.press(
            screen.getByRole('button', { name: '식단 보기' }),
          );
          expect(onOpenDiet).toHaveBeenCalledTimes(1);
          expect(diet.session.getState()).toMatchObject({
            date: localDateKey(),
            pendingOverviewAdd: false,
          });
          ownsRoute = false;
          await fireEvent.press(addMeal);
          expect(onOpenDiet).toHaveBeenCalledTimes(1);
          expect(diet.session.getState().pendingOverviewAdd).toBe(false);
          ownsRoute = true;
          await fireEvent.press(addMeal);
          expect(onOpenDiet).toHaveBeenCalledTimes(2);
          expect(diet.session.getState().pendingOverviewAdd).toBe(true);
          // Mirror the real tab shell keeping Overview mounted while Diet is active.
          await view.rerender(withDiet(false));
          await view.rerender(withDiet());
          expect(screen.getByTestId(createAction)).toBeDisabled();
          expect(screen.getByText(prerequisite)).toBeVisible();
          expect(screen.getAllByText('건강 데이터 연결')).toHaveLength(1);
          await fireEvent.press(
            screen.getByTestId('overview-connect-health-data'),
          );
          expect(push.mock.calls).toEqual([
            ['settings-privacy'],
            ['settings-privacy'],
          ]);
          expect(check).toHaveBeenCalledTimes(1);
        }
      } else {
        expect(button).toBeEnabled();
        expect(screen.queryByText(prerequisite)).toBeNull();
        expect(screen.queryByTestId(connection)).toBeNull();
        expect(screen.queryByText(/오늘 기록으로 만들 수 있어요/)).toBeNull();
        expect(
          screen.getByText('아직 오늘의 일일 요약이 없어요.'),
        ).toBeVisible();
      }
      await act(async () => app.move('background'));
      await act(async () => app.move('active'));
      expect(check).toHaveBeenCalledTimes(1);
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      if (empty) {
        await fixture.repository.put('health_observation', reportObservation);
        await act(async () => notifyExplicitHealthDataRefresh());
        await waitFor(() => {
          expect(check).toHaveBeenCalledTimes(2);
          expect(screen.queryByText(prerequisite)).toBeNull();
          expect(screen.getByTestId(createAction)).toBeEnabled();
          expect(screen.queryByTestId(connection)).toBeNull();
        });
      }
    } finally {
      await view.unmount();
      mockShowHealthHeading = false;
      app.restore();
      AppState.currentState = original;
      clock.mockRestore();
      fixture.close();
      diet?.close();
    }
  },
);
