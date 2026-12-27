import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  captureEnabledButton,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { exactDailyFixtureState } from '../testSupport/legacyDailyOriginalFixture';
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
const stale =
  '기록이 바뀌어 저장된 보고서를 표시할 수 없어요. 오늘을 선택해 다시 요약할 수 있어요.';
const create = 'overview-artifact-daily-report-create';

/** Actual failed I/O remains recoverable; a persisted unreceipted rewrite
 * cannot be retried into a body the app no longer knows is original (#4446). */
test.each(['sql', 'rewrite'] as const)(
  'saved Daily distinguishes a transient read failure from a persisted %s',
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
        await database.execute(
          "UPDATE symptom_summary_runs SET result_json = '{}' WHERE id = ?",
          [run],
        );
        const mutated = await exactDailyFixtureState(database, run);
        expect(mutated).toMatchObject({
          sameTime: null,
          marked: 1,
          receipt: 0,
        });
        reopened = await render(dashboard(), { wrapper: commits.wrapper });
        const notice = await screen.findByText(stale);
        const checkCreate = captureEnabledButton(() =>
          screen.getByTestId(create),
        );
        const reads = lookup.mock.calls.length;
        expect(reads).toBeGreaterThan(0);
        const stable = () => {
          expect(screen.getByText(stale)).toBe(notice);
          expect(screen.queryByText(failed)).toBeNull();
          expect(screen.queryByText(empty)).toBeNull();
          expect(screen.queryByTestId(body)).toBeNull();
          expect(screen.queryByTestId(retry)).toBeNull();
          checkCreate();
          expect(lookup).toHaveBeenCalledTimes(reads);
          expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
        };
        commits.watch(stable);
        await exerciseDisplayTransitions(app, stable);
        commits.stop();
        expect(await exactDailyFixtureState(database, run)).toEqual(mutated);
        return;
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
