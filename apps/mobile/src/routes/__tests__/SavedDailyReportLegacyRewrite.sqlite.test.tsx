import '../../../test-support/mocks/conversationExecution';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyArtifactFixture,
  identity,
} from '../overview/testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from '../overview/useOverviewDailyReportArtifact';
import { exactDailyFixtureState } from '../testSupport/legacyDailyOriginalFixture';
import { readReportAvailability } from '../../storage/testSupport/savedReportAvailabilityFixture';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test.each(['missing', 'malformed'] as const)(
  'optional source occurrence changed after a Daily save is an unreceipted rewrite: %s',
  async state => {
    const fixture = await dailyArtifactFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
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
    const dashboard = () => (
      <Mounted active store={fixture.store} services={fixture.services} />
    );
    let view = await render(dashboard());
    try {
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-create'),
      );
      expect(
        await screen.findByTestId('overview-artifact-daily-report-body'),
      ).toBeVisible();
      await view.unmount();
      const id = 'synthetic-run';
      const { database } = fixture;
      await database.execute(
        `UPDATE symptom_summary_runs SET result_json=${
          state === 'missing'
            ? "json_remove(result_json, '$.context.sourceSnapshot.records[0].occurrence')"
            : "json_set(result_json, '$.context.sourceSnapshot.records[0].occurrence', NULL)"
        } WHERE id=?`,
        [id],
      );
      const before = await exactDailyFixtureState(database, id);
      expect(before).toMatchObject({ sameTime: 1, marked: 1, receipt: 0 });
      view = await render(dashboard());
      expect(
        await screen.findByText(
          '기록이 바뀌어 저장된 보고서를 표시할 수 없어요. 오늘을 선택해 다시 요약할 수 있어요.',
        ),
      ).toBeVisible();
      expect(
        screen.getByTestId('overview-artifact-daily-report-create'),
      ).toBeEnabled();
      expect(
        screen.queryByTestId('overview-artifact-daily-report-body'),
      ).toBeNull();
      expect(
        screen.queryByTestId('overview-artifact-daily-report-details'),
      ).toBeNull();
      expect(
        await readReportAvailability(
          database,
          id,
          '기록된 심박수 측정값은 72 회/분이에요.',
        ),
      ).toMatchObject({
        recordsReadable: false,
        detailOriginal: false,
        detailClosed: true,
        parentOriginal: false,
        parentClosed: true,
        recentStock: false,
        recentIndexed: false,
        deletable: true,
      });
      expect(await exactDailyFixtureState(database, id)).toEqual(before);
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      clock.mockRestore();
      AppState.currentState = previous;
      fixture.close();
    }
  },
);
