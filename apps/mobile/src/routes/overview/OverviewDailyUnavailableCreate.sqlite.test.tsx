import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';
import {
  readReportAvailability,
  savedBodies,
  setSavedReportState,
} from '../../storage/testSupport/savedReportAvailabilityFixture';
import { t } from '../../i18n';
import {
  dailyReportOverviewTakeaway,
  dailyReportPresentation,
} from '../../aiFeatures/integration/conversationDailyReportText';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('a current report without its display receipt offers explicit creation, never old prose', async () => {
  const f = await dailyArtifactFixture();
  const oldPhase = AppState.currentState;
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
  const card = 'overview-artifact-daily-report';
  const tree = () => <Mounted active store={f.store} services={f.services} />;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const { candidate } = await dailyReportRecoveryFixture(f.database);
    expect(await f.reportStorage.save(candidate)).toEqual({ status: 'saved' });
    const saved = await f.reportStorage.lookup(identity);
    if (saved.status !== 'saved')
      throw new Error('Missing synthetic saved report');
    const original = await savedBodies(f.database);
    const text = saved.report.observations[0]!.text;
    const initialCalls = f.services.sendRagMessage.mock.calls.length;
    const initialModelCalls = f.generate.mock.calls.length;
    await setSavedReportState(
      f.database,
      saved.runId,
      'daily',
      'mark-without-receipt',
    );
    const closedRows = await savedBodies(f.database);
    expect(closedRows).toEqual(original);
    view = await render(tree());
    // Wait for the actual cold presentation to complete, not simply the initial loading state.
    await waitFor(() =>
      expect(
        screen.queryByTestId(`${card}-body`) ??
          screen.queryByText(t('dailyReport.staleShort')),
      ).toBeTruthy(),
    );
    const actual = {
      oldBody: !!screen.queryByTestId(`${card}-body`),
      unavailable: !!screen.queryByText(t('dailyReport.staleShort')),
      create: !!screen.queryByTestId(`${card}-create`),
      noAutomaticModel: f.generate.mock.calls.length === initialModelCalls,
      noAutomaticSend:
        f.services.sendRagMessage.mock.calls.length === initialCalls,
    };
    console.log(
      'REPORT_AVAILABILITY ' + JSON.stringify({ family: 'overview', actual }),
    );
    expect(actual).toEqual({
      oldBody: false,
      unavailable: true,
      create: true,
      noAutomaticSend: true,
      noAutomaticModel: true,
    });
    await fireEvent.press(screen.getByTestId(`${card}-create`));
    expect(await screen.findByTestId(`${card}-body`)).toBeVisible();
    await act(async () => {
      await f.services.sendRagMessage.mock.results.at(-1)!.value;
    });
    const next = await f.reportStorage.lookup(identity);
    expect(next).toMatchObject({
      status: 'saved',
      revision: saved.revision + 1,
    });
    expect(next).not.toMatchObject({ runId: saved.runId });
    if (next.status !== 'saved')
      throw new Error('Explicit new revision was not saved');
    const takeaway = dailyReportOverviewTakeaway(
      next,
      dailyReportPresentation(next),
    );
    expect(takeaway).toBeTruthy();
    expect(takeaway).not.toBe(text);
    const newBody = within(screen.getByTestId(`${card}-body`));
    expect(newBody.getByText(takeaway!, { exact: false })).toBeVisible();
    expect(newBody.queryByText(text, { exact: false })).toBeNull();
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(initialCalls + 1);
    expect(f.generate.mock.calls.length).toBeGreaterThan(initialModelCalls);
    expect(screen.queryByText(t('dailyReport.stale'))).toBeNull();
    expect(screen.queryByText(t('dailyReport.staleShort'))).toBeNull();
    expect(
      (await savedBodies(f.database)).find(row => row.id === saved.runId),
    ).toEqual(closedRows.find(row => row.id === saved.runId));
    expect(
      await readReportAvailability(f.database, saved.runId, text),
    ).toMatchObject({
      recordsReadable: false,
      detailClosed: true,
      deletable: true,
    });
  } finally {
    await view?.unmount();
    app.restore();
    clock.mockRestore();
    AppState.currentState = oldPhase;
    f.close();
  }
});
