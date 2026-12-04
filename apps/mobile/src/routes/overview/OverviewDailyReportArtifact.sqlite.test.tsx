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
  listGeneratedReports,
  listRecentMaterial,
} from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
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

test('protected Home reads an existing report, creates only through the shared owned turn, then retires a deleted source', async () => {
  native();
  const f = await dailyArtifactFixture();
  const view = await render(
    <Mounted active store={f.store} services={f.services} />,
  );
  try {
    const action = screen.getByTestId('overview-artifact-daily-report-create');
    await waitFor(() => expect(action).toBeEnabled());
    expect(
      screen.getByText('오늘의 건강 기록을 일일 보고서로 정리할 수 있어요.'),
    ).toBeVisible();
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
    expect((await f.reportStorage.lookup(identity)).status).toBe('saved');
    expect(screen.getByText('1/1')).toBeVisible();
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
    await screen.findByRole('alert');
    expect(
      screen.queryByTestId('overview-artifact-daily-report-body'),
    ).toBeNull();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('catalog deletion retires the mounted saved daily report and preserves its health source', async () => {
  native();
  const f = await dailyArtifactFixture();
  const view = await render(
    <Mounted active store={f.store} services={f.services} />,
  );
  try {
    const action = screen.getByTestId('overview-artifact-daily-report-create');
    await waitFor(() => expect(action).toBeEnabled());
    await fireEvent.press(action);
    await screen.findByTestId('overview-artifact-daily-report-body');
    const before = await f.repository.get(
      'health_observation',
      reportObservation.id,
    );
    expect(before).not.toBeNull();
    const rows = await listGeneratedReports(f.database, undefined, true);
    const row = rows.find(item => item.kind === 'daily_report');
    if (!row) throw new Error('Missing synthetic daily report');
    expect(
      (await listRecentMaterial(f.database)).map(item => item.id),
    ).toContain(row.id);
    const remove = await protectedConversationCatalogRemoval(
      f.database,
      owner => owner === f.database,
    )(row, new AbortController().signal, () => true);
    await act(async () => {
      expect(await remove?.()).toBe(true);
    });
    expect(
      await f.repository.get('health_observation', reportObservation.id),
    ).toEqual(before);
    expect((await f.reportStorage.lookup(identity)).status).toBe('deleted');
    expect(
      (await listRecentMaterial(f.database)).map(item => item.id),
    ).not.toContain(row.id);
    await screen.findByRole('alert');
    expect(
      screen.queryByTestId('overview-artifact-daily-report-body'),
    ).toBeNull();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('native protection loss masks the exact saved body until a new positive read', async () => {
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
    await screen.findByTestId('overview-artifact-daily-report-body');
    await act(async () => protect(false));
    expect(
      screen.queryByTestId('overview-artifact-daily-report-body'),
    ).toBeNull();
    expect(
      screen.getByTestId('overview-artifact-daily-report-create'),
    ).toBeDisabled();
    await act(async () => protect(true));
    await screen.findByTestId('overview-artifact-daily-report-body');
    expect(f.services.sendRagMessage).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    f.close();
  }
});

test.each([
  'first sample',
  'revalidation',
  'store notification',
  'changed',
  'revoked',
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
    const initial = calendar.bridge.listEventsInRange;
    const invalidRows = async () =>
      (
        await f.database.execute(
          'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
          ['calendar-report'],
        )
      ).rows;
    let releaseSample: (() => void) | undefined;
    if (scenario === 'changed') calendar.change();
    else if (scenario === 'revoked') calendar.revoke();
    else if (scenario === 'older')
      jest
        .mocked(today.todayIdentity)
        .mockReturnValue(createDailyReportIdentity('2035-01-02', 'UTC'));
    else {
      let read = 0;
      calendar.bridge.listEventsInRange = async (...args) => {
        if (++read !== (scenario === 'first sample' ? 1 : 2))
          return initial(...args);
        if (scenario !== 'store notification')
          throw new Error('synthetic bridge unavailable once');
        const unchanged = await initial(...args);
        await new Promise<void>(resolve => {
          releaseSample = resolve;
        });
        return unchanged;
      };
    }

    view = await render(
      <Mounted active store={f.store} services={f.services} />,
    );
    if (scenario === 'store notification') {
      await waitFor(() => expect(releaseSample).toBeDefined());
      await act(async () => {
        for (const listener of calendar.listeners) listener();
        releaseSample?.();
      });
    }
    if (scenario === 'older') {
      await screen.findByText(
        '오늘의 건강 기록을 일일 보고서로 정리할 수 있어요.',
      );
      expect(await invalidRows()).toHaveLength(0);
    } else {
      await screen.findByText('결과를 준비하지 못했어요.');
      expect(await invalidRows()).toHaveLength(
        scenario === 'changed' || scenario === 'revoked' ? 1 : 0,
      );
    }
    expect(
      screen.queryByTestId('overview-artifact-daily-report-body'),
    ).toBeNull();
    if (
      scenario !== 'older' &&
      scenario !== 'changed' &&
      scenario !== 'revoked'
    ) {
      await view.rerender(
        <Mounted active={false} store={f.store} services={f.services} />,
      );
      await view.rerender(
        <Mounted active store={f.store} services={f.services} />,
      );
      await screen.findByTestId('overview-artifact-daily-report-body');
      expect(screen.getByText('1/1')).toBeVisible();
    }
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    expect(calendar.listeners.size).toBe(0);
  } finally {
    await view?.unmount();
    f.close();
  }
});
