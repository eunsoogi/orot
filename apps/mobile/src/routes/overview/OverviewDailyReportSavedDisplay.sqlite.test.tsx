import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { withoutSavedReportChecks } from '../../storage/testSupport/withoutSavedReportChecks';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

/** Reopening At a Glance shows the saved daily report from one lookup. It
 * resolves no source, runs no check, and still shows the body when every
 * source lookup fails. */
test('a saved daily report reopens with no source lookup or check', async () => {
  const fixture = await dailyArtifactFixture();
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  const body = 'overview-artifact-daily-report-body';
  const dashboard = () => (
    <Mounted active store={fixture.store} services={fixture.services} />
  );
  const first = await render(dashboard());
  try {
    await fireEvent.press(
      await screen.findByTestId('overview-artifact-daily-report-create'),
    );
    expect(await screen.findByTestId(body)).toBeVisible();
    const text = screen.getByTestId(body).props.accessibilityLabel;
    await first.unmount();

    const lookup = jest.spyOn(fixture.services.dailyReport!, 'lookup');
    const sources = jest
      .spyOn(fixture.services, 'dailyReportSources')
      .mockRejectedValue(new Error('source lookup failed'));
    await withoutSavedReportChecks(async () => {
      const reopened = await render(dashboard());
      expect(await screen.findByTestId(body)).toBeVisible();
      expect(screen.getByTestId(body).props.accessibilityLabel).toBe(text);
      await fireEvent.press(
        screen.getByTestId('overview-artifact-daily-report-details'),
      );
      expect(
        await screen.findByTestId('overview-daily-report-detail'),
      ).toBeVisible();
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
      await reopened.unmount();
    });
    // A change marker set after saving is not shown: still the saved body.
    await fixture.database.execute(
      'INSERT OR IGNORE INTO conversation_invalid_summaries SELECT active_run_id FROM daily_report_heads WHERE active_run_id IS NOT NULL',
    );
    await withoutSavedReportChecks(async () => {
      const marked = await render(dashboard());
      expect(await screen.findByTestId(body)).toBeVisible();
      await marked.unmount();
    });
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup.mock.calls.map(call => call[2])).toEqual([
      'overview-presentation',
      'overview-presentation',
    ]);
    expect(sources).not.toHaveBeenCalled();
  } finally {
    app.restore();
    clock.mockRestore();
    AppState.currentState = originalPhase;
    fixture.close();
  }
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
