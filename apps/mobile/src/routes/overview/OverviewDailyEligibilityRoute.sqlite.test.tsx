import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { previewDailyReport } from '../../aiFeatures/integration/dailyReportPreview';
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
} from './overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';

jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  ...jest.requireActual('../../ragConversation/ConversationSessionsContext'),
  useConversationSessions: jest.fn(),
}));
jest.mock('./OverviewMetrics', () => ({
  OverviewMetrics: ({
    dailyReportTemplate,
  }: {
    dailyReportTemplate?: React.ReactNode;
  }) => dailyReportTemplate ?? null,
}));

const createAction = 'overview-artifact-daily-report-create';
const connection = 'overview-artifact-daily-report-connect';
const prerequisite = '분석하려면 앱에 저장된 건강 기록이 필요해요.';

test.each(['empty', 'eligible', 'error'] as const)(
  'Overview derives Daily Summary eligibility from the protected day (%s)',
  async mode => {
    const fixture = await dailyArtifactFixture();
    if (mode !== 'eligible')
      await fixture.repository.delete(
        'health_observation',
        reportObservation.id,
      );
    type PreviewIdentity = Parameters<typeof previewDailyReport>[0]['identity'];
    const preview = jest.fn(
      (reportIdentity: PreviewIdentity, signal: AbortSignal) =>
        previewDailyReport({
          identity: reportIdentity,
          currentTimeZone: 'UTC',
          now: '2035-01-01T16:00:00Z',
          openDatabase: async () => {
            if (mode === 'error')
              throw new Error('synthetic protected read failure');
            return fixture.database;
          },
          signal,
        }),
    );
    Object.assign(fixture.services.dailyReport!, { preview });
    jest.mocked(useConversationSessions).mockReturnValue(fixture.store);
    const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    const original = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const push = jest.fn();
    const view = await render(
      <OverviewOwnedArtifacts
        services={{
          ...createAiFeatureServices(consent, {}),
          ...fixture.services,
        }}
        onOpenSource={jest.fn()}
        prepare={jest.fn()}
        isCurrent={() => true}
        retainedPresentation={() => true}
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
      >
        <AppOverviewRoute
          active
          actions={
            {
              route: { name: 'root', key: 'root' },
              push,
            } as unknown as AppRouteContentProps['actions']
          }
          nextAppointment={null}
          appointmentState="ready"
        />
      </OverviewOwnedArtifacts>,
    );
    try {
      await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
      await act(async () => {
        await preview.mock.results[0]!.value;
      });
      const button = screen.getByTestId(createAction);
      if (mode === 'empty') {
        expect(button).toBeDisabled();
        expect(screen.getByText(prerequisite)).toBeVisible();
        await fireEvent.press(button);
        await fireEvent.press(
          screen.getByRole('link', { name: '건강 데이터 연결' }),
        );
        expect(push).toHaveBeenCalledWith('settings-health-data');
      } else {
        expect(button).toBeEnabled();
        expect(screen.queryByText(prerequisite)).toBeNull();
        expect(screen.queryByTestId(connection)).toBeNull();
      }
      await act(async () => app.move('background'));
      await act(async () => app.move('active'));
      expect(preview).toHaveBeenCalledTimes(1);
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      if (mode === 'empty') {
        await fixture.repository.put('health_observation', reportObservation);
        await act(async () => notifyExplicitHealthDataRefresh());
        await waitFor(() => {
          expect(preview).toHaveBeenCalledTimes(2);
          expect(screen.queryByText(prerequisite)).toBeNull();
          expect(screen.getByTestId(createAction)).toBeEnabled();
          expect(screen.queryByTestId(connection)).toBeNull();
        });
      }
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = original;
      clock.mockRestore();
      fixture.close();
    }
  },
);
