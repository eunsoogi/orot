import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  captureEnabledButton,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

const body = 'overview-artifact-daily-report-body';
const retry = 'overview-artifact-daily-report-retry';
const failed = '저장한 일일 보고서를 불러오지 못했어요.';
const empty = '아직 오늘의 일일 요약이 없어요.';

/** #3150: a saved daily report whose read fails (a SQL error, or a saved row
 * that cannot be decoded) shows as a failure with a re-read, never as the
 * create prompt. Reading again shows the saved body once the read works. */
test.each(['sql', 'decode'] as const)(
  'a failed saved daily report read (%s) shows a failure and reads again',
  async mode => {
    const fixture = await dailyArtifactFixture();
    const app = captureDisplayTransitions();
    const commits = monitorDisplayCommits();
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
    const first = await render(dashboard());
    let reopened: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-create'),
      );
      expect(await screen.findByTestId(body)).toBeVisible();
      await first.unmount();
      const { database } = fixture;
      const lookup = jest.spyOn(fixture.services.dailyReport, 'lookup');
      let restore: () => Promise<void>;
      if (mode === 'sql') {
        let failing = true;
        const transaction = database.transaction.bind(database);
        const spy = jest
          .spyOn(database, 'transaction')
          .mockImplementation(async work =>
            failing
              ? Promise.reject(new Error('Synthetic SQLITE_IOERR'))
              : transaction(work),
          );
        restore = async () => {
          failing = false;
          spy.mockRestore();
        };
      } else {
        const run = (
          await database.execute(
            'SELECT active_run_id AS id FROM daily_report_heads',
          )
        ).rows[0]?.id as string;
        const raw = (
          await database.execute(
            'SELECT result_json FROM symptom_summary_runs WHERE id = ?',
            [run],
          )
        ).rows[0]?.result_json;
        await database.execute(
          "UPDATE symptom_summary_runs SET result_json = '{}' WHERE id = ?",
          [run],
        );
        restore = async () => {
          await database.execute(
            'UPDATE symptom_summary_runs SET result_json = ? WHERE id = ?',
            [raw, run],
          );
        };
      }
      reopened = await render(dashboard(), { wrapper: commits.wrapper });
      expect(await screen.findByText(failed)).toBeVisible();
      expect(screen.queryByText(empty)).toBeNull();
      expect(screen.queryByTestId(body)).toBeNull();
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
      await restore();
      const message = screen.getByText(failed);
      const checkRetry = captureEnabledButton(() => screen.getByTestId(retry));
      const reads = lookup.mock.calls.length;
      expect(reads).toBeGreaterThan(0);
      const stable = () => {
        expect(screen.getByText(failed)).toBe(message);
        expect(screen.queryByTestId(body)).toBeNull();
        checkRetry();
        expect(lookup).toHaveBeenCalledTimes(reads);
      };
      commits.watch(stable);
      await exerciseDisplayTransitions(app, stable);
      commits.stop();
      await fireEvent.press(screen.getByTestId(retry));
      expect(await screen.findByTestId(body)).toBeVisible();
      expect(screen.queryByText(failed)).toBeNull();
      expect(screen.queryByTestId(retry)).toBeNull();
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
    } finally {
      commits.stop();
      await reopened?.unmount();
      app.restore();
      clock.mockRestore();
      fixture.close();
    }
  },
);
