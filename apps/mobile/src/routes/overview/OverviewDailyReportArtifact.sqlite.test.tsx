import '../../../test-support/mocks/conversationExecution';
import { formatDateTime } from '../../i18n';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { createCalendarBridge } from '../../calendar/calendarBridge';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import {
  notifyLocalSourceDeleted,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { storeCalendarAccess } from '../../storage/calendarAccessRecord';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
jest.mock('../../calendar/calendarBridge', () => ({
  ...jest.requireActual('../../calendar/calendarBridge'),
  createCalendarBridge: jest.fn(),
}));
function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}
function native() {
  const watchers = new Set<(event: ConversationExecutionEvent) => void>();
  let available = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => available,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  return (next: boolean) => {
    available = next;
    for (const watch of watchers)
      watch({ kind: 'protectedData', available: next });
  };
}
const originalPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
});
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.restoreAllMocks();
});

test('protected Home reads an existing report, creates only through the shared owned turn, then keeps it after its source is deleted', async () => {
  native();
  const f = await dailyArtifactFixture();
  const view = await render(
    <Mounted active store={f.store} services={f.services} />,
  );
  try {
    const action = screen.getByTestId('overview-artifact-daily-report-create');
    await waitFor(() => expect(action).toBeEnabled());
    expect(screen.getByText('아직 오늘의 일일 요약이 없어요.')).toBeVisible();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    await fireEvent.press(action);
    await screen.findByTestId('overview-artifact-daily-report-body');
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
    expect(f.services.sendRagMessage.mock.calls[0]?.[4]).toMatchObject({
      intent: 'daily-report',
      reportRequest: identity,
      directDailyReportRequest: true,
    });
    const saved = await f.reportStorage.lookup(identity);
    if (saved.status !== 'saved') throw new Error('Missing saved fixture');
    expect(
      screen.getByText(formatDateTime(new Date(saved.report.generatedAt))),
    ).toBeVisible();
    expect(screen.queryByText(/선택한 보고서|기록 확인 기준 시각/)).toBeNull();
    await view.rerender(
      <Mounted active={false} store={f.store} services={f.services} />,
    );
    expect(screen.queryByTestId('overview-artifact-daily-report')).toBeNull();
    await view.rerender(
      <Mounted active store={f.store} services={f.services} />,
    );
    await screen.findByTestId('overview-artifact-daily-report-body');
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      await f.repository.delete('health_observation', reportObservation.id);
      notifyLocalSourceDeleted('local', new Set([reportObservation.id]));
    });
    // The saved body stays, with no error and no prompt to create it again.
    expect(
      screen.getByTestId('overview-artifact-daily-report-body'),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('아직 오늘의 일일 요약이 없어요.')).toBeNull();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('OS file access changes leave the exact saved body visible', async () => {
  const protect = native();
  const f = await dailyArtifactFixture();
  const view = await render(
    <Mounted active store={f.store} services={f.services} />,
  );
  try {
    await waitFor(() =>
      expect(
        screen.getByTestId('overview-artifact-daily-report-create'),
      ).toBeEnabled(),
    );
    await fireEvent.press(
      screen.getByTestId('overview-artifact-daily-report-create'),
    );
    const body = await screen.findByTestId(
      'overview-artifact-daily-report-body',
    );
    const lookup = jest.spyOn(f.services.dailyReport!, 'lookup');
    const reads = lookup.mock.calls.length;
    await act(async () => protect(false));
    expect(screen.getByTestId('overview-artifact-daily-report-body')).toBe(
      body,
    );
    await act(async () => protect(true));
    expect(screen.getByTestId('overview-artifact-daily-report-body')).toBe(
      body,
    );
    expect(lookup).toHaveBeenCalledTimes(reads);
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    f.close();
  }
});

/** A saved same-day Calendar report is shown as saved: display never reads
 * the Calendar and never follows Calendar access, which governs only reading
 * the Calendar again. A re-read of the shown report keeps its body until the
 * re-read settles. */
test.each([
  'saved',
  'changed',
  'revoked',
  'unconfirmed',
  'withdrawn while shown',
  'reread',
  'older',
] as const)('saved same-day Calendar report: %s', async scenario => {
  native();
  const calendar = calendarFixture();
  jest
    .mocked(createCalendarBridge)
    .mockReturnValue(
      calendar.bridge as ReturnType<typeof createCalendarBridge>,
    );
  const f = await dailyArtifactFixture();
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const { run } = calendarReportService(f.database, calendar);
    const stored = await run(calendarTestRequest());
    if (stored.status !== 'completed' || !stored.context.systemCalendar)
      throw new Error('Expected saved Calendar-bound fixture');
    const reads = jest.spyOn(calendar.bridge, 'listEventsInRange');
    const deletions = jest.fn();
    const stop = subscribeLocalSourceDeletion(deletions);
    if (scenario !== 'unconfirmed')
      await storeCalendarAccess(f.database, 'fullAccess');
    if (scenario === 'changed') calendar.change();
    else if (scenario === 'revoked') {
      calendar.revoke();
      await storeCalendarAccess(f.database, 'denied');
    } else if (scenario === 'older')
      jest
        .mocked(today.todayIdentity)
        .mockReturnValue(createDailyReportIdentity('2035-01-02', 'UTC'));
    view = await render(
      <Mounted active store={f.store} services={f.services} />,
    );
    const body = 'overview-artifact-daily-report-body';
    if (scenario === 'older')
      await screen.findByText('아직 오늘의 일일 요약이 없어요.');
    else expect(await screen.findByTestId(body)).toBeVisible();
    if (scenario === 'withdrawn while shown') {
      // Withdrawal stops Calendar reads; the saved body and its sources stay.
      await act(async () => {
        await storeCalendarAccess(f.database, 'denied');
      });
      expect(screen.getByTestId(body)).toBeVisible();
    }
    if (scenario === 'reread') {
      // The same saved report is read again (a new service owner); until the
      // read settles, the shown body stays instead of a loading state.
      const feature = f.services.dailyReport!;
      const held = Promise.withResolvers<void>();
      const lookup = jest.fn(
        async (...args: Parameters<typeof feature.lookup>) => {
          await held.promise;
          return feature.lookup(...args);
        },
      );
      await view.rerender(
        <Mounted
          active
          store={f.store}
          services={{ ...f.services, dailyReport: { ...feature, lookup } }}
        />,
      );
      await waitFor(() => expect(lookup).toHaveBeenCalled());
      expect(screen.getByTestId(body)).toBeVisible();
      await act(async () => held.resolve());
      expect(await screen.findByTestId(body)).toBeVisible();
    }
    stop();
    expect(deletions).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    expect(calendar.listeners.size).toBe(0);
  } finally {
    await view?.unmount();
    f.close();
  }
});
