import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppointmentReminderProvider } from '../../appointmentReminders/AppointmentReminderContext';
import { AppRouteContent } from '../AppRouteContent';
import type { AppRouteContentProps } from '../AppProps';
import { createConversationSessions } from '../../ragConversation/conversationSessions';

import type { Appointment } from '@orot/storage';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { createNavigationController } from '../../navigation/navigationController';
import {
  AppOverviewDataBoundary,
  AppOverviewDataRouteContent,
} from '../AppOverviewDataBoundary';
import type { AppNavigationRoute } from '../appNavigationRoute';

const mockStore = createConversationSessions();
jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  useConversationSessions: () => mockStore,
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../OverviewPreparedVisits', () => ({
  OverviewPreparedVisits: () => null,
}));
jest.mock('../overview/OverviewMetrics', () => ({
  OverviewMetrics: () => null,
}));

test('the real Overview root has no daily report entry and still opens its guarded visit questions route', async () => {
  const selectTab = jest.fn();
  const push = jest.fn(() => ({
    name: 'visit-day-questions',
    key: 'day-route',
  }));
  const runtime = {
    overviewPreparationTargets: new Map(),
    visitDayExpectedStarts: new Map(),
  };
  const id = mockStore.getSnapshot().activeId;
  mockStore.setDraft(id, 'Existing synthetic conversation draft');
  const before = mockStore.getSnapshot();
  await render(
    <AppointmentReminderProvider runtime={runtime as never}>
      <AppRouteContent
        {...({
          actions: { route: { key: 'root', name: 'root' }, push },
          activeTab: 'overview',
          selectTab,
          recordings: [],
          appointmentState: 'ready',
          nextAppointment: {
            id: 'synthetic-visit',
            effectiveAt: '2035-06-02T00:00:00Z',
            recordedAt: '2026-10-20T09:00:00Z',
            ingestedAt: '2026-10-20T09:00:00Z',
            provenance: { origin: 'user_reported', sourceRecordIds: [] },
            reviewState: { status: 'unreviewed' },
            status: 'scheduled',
            clinicLabel: '합성 의원',
          },
        } as unknown as AppRouteContentProps)}
      />
    </AppointmentReminderProvider>,
  );
  expect(screen.getByTestId('overview-screen')).toBeTruthy();
  expect(screen.queryByTestId('overview-open-daily-report')).toBeNull();
  expect(screen.queryByRole('button', { name: '일일 보고서' })).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', { name: '준비한 진료 질문' }),
  );
  expect(push).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith('visit-day-questions');
  expect(runtime.overviewPreparationTargets.get('day-route')).toBe(
    'synthetic-visit',
  );
  expect(selectTab).not.toHaveBeenCalled();
  expect(mockStore.getSnapshot()).toBe(before);
});

// An unavailable calendar can retain a prior appointment without confirming it.
test.each([
  ['ready', true, '6월 2일 진료 준비', 'visit-day-questions'],
  ['ready', false, '진료 일정 보기', 'schedule'],
  ['failed', true, '진료 일정 보기', 'schedule'],
  ['loading', true, '진료 일정 보기', 'schedule'],
] as const)(
  'quick actions reuse existing routes with visit state %s and retained visit %s',
  async (appointmentState, hasVisit, visitLabel, visitRoute) => {
    const push = jest.fn(name => ({ name, key: 'selected-route' }));
    const isCurrent = jest.fn(() => true);
    const runtime = {
      overviewPreparationTargets: new Map(),
      visitDayExpectedStarts: new Map(),
    };
    const before = mockStore.getSnapshot();
    await render(
      <AppointmentReminderProvider runtime={runtime as never}>
        <AppRouteContent
          {...({
            actions: {
              route: { key: 'root', name: 'root' },
              ownership: { isCurrent, subscribe: () => () => {} },
              push,
            },
            activeTab: 'overview',
            appointmentState,
            nextAppointment: hasVisit
              ? {
                  id: 'synthetic-visit',
                  effectiveAt: new Date(2035, 5, 2, 10).toISOString(),
                  status: 'scheduled',
                }
              : null,
            recordings: [],
          } as unknown as AppRouteContentProps)}
        />
      </AppointmentReminderProvider>,
    );

    const group = within(screen.getByTestId('overview-quick-actions'));
    const review = '최근 건강 기록 보기';
    const ask = '건강 질문하기';
    const order =
      visitRoute === 'visit-day-questions'
        ? [visitLabel, review, ask]
        : [review, visitLabel, ask];
    expect(group.getAllByRole('button')).toEqual(
      order.map(name => group.getByRole('button', { name })),
    );

    expect(group.getByText(visitLabel)).toBeVisible();

    if (appointmentState === 'failed') {
      expect(screen.getByRole('alert')).toHaveTextContent(
        '예약을 불러오지 못했어요. 다시 시도해 주세요.',
      );
      expect(screen.queryByTestId('overview-open-schedule')).toBeNull();
    }

    for (const name of [review, visitLabel, ask]) {
      await fireEvent.press(group.getByRole('button', { name }));
    }
    expect(push.mock.calls).toEqual([
      ['recent-records'],
      [visitRoute],
      ['rag-conversation'],
    ]);
    expect(runtime.overviewPreparationTargets.get('selected-route')).toBe(
      visitRoute === 'visit-day-questions' ? 'synthetic-visit' : undefined,
    );
    expect(runtime.visitDayExpectedStarts.get('selected-route')).toBe(
      visitRoute === 'visit-day-questions'
        ? new Date(2035, 5, 2, 10).getTime()
        : undefined,
    );
    isCurrent.mockReturnValue(false);
    for (const name of [review, visitLabel, ask]) {
      await fireEvent.press(group.getByRole('button', { name }));
    }
    expect(push).toHaveBeenCalledTimes(3);
    expect(mockStore.getSnapshot()).toBe(before);
  },
);

test('a tab-return reread retains the visit card while withholding quick visit preparation', async () => {
  const appointment: Appointment = {
    id: 'previous-appointment',
    effectiveAt: new Date(Date.now() + 86_400_000).toISOString(),
    recordedAt: '2026-10-20T09:00:00Z',
    ingestedAt: '2026-10-20T09:00:00Z',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    status: 'scheduled',
    clinicLabel: '합성 예약',
  };
  const store = createAppointmentStore([appointment]);
  let resolveReread!: (appointments: Appointment[]) => void;
  const reread = new Promise<Appointment[]>(resolve => {
    resolveReread = resolve;
  });
  store.repository.list
    .mockResolvedValueOnce([appointment])
    .mockReturnValueOnce(reread);
  const loadAppointments = async () => store.repository;
  const loadRecordings = async () => [];
  const controller = createNavigationController<AppNavigationRoute>('root');
  const push = jest.fn();
  const runtime = {
    overviewPreparationTargets: new Map(),
    visitDayExpectedStarts: new Map(),
  };
  type RouteProps = Parameters<typeof AppOverviewDataRouteContent>[0];
  function scene(activeTab: 'overview' | 'settings') {
    return (
      <AppointmentReminderProvider runtime={runtime as never}>
        <AppOverviewDataBoundary
          activeTab={activeTab}
          controller={controller}
          loadAppointments={loadAppointments}
          loadRecordings={loadRecordings}
        >
          {activeTab === 'overview' && (
            <AppOverviewDataRouteContent
              {...({
                actions: { route: { name: 'root', key: 'root' }, push },
                activeTab,
              } as unknown as RouteProps)}
            />
          )}
        </AppOverviewDataBoundary>
      </AppointmentReminderProvider>
    );
  }

  const view = await render(scene('overview'));
  const group = () => within(screen.getByTestId('overview-quick-actions'));
  expect(group().getAllByRole('button')[0]).toBe(
    group().getByRole('button', { name: /진료 준비$/ }),
  );
  await view.rerender(scene('settings'));
  expect(store.repository.list).toHaveBeenCalledTimes(1);
  await view.rerender(scene('overview'));
  expect(store.repository.list).toHaveBeenCalledTimes(2);
  expect(screen.getByText('합성 예약')).toBeTruthy();

  const expectDefaultOrder = () => {
    expect(group().getAllByRole('button')).toEqual(
      ['최근 건강 기록 보기', '진료 일정 보기', '건강 질문하기'].map(name =>
        group().getByRole('button', { name }),
      ),
    );
  };
  const pressSchedule = () =>
    fireEvent.press(group().getByRole('button', { name: '진료 일정 보기' }));
  expectDefaultOrder();
  await pressSchedule();

  await act(async () =>
    resolveReread([{ ...appointment, status: 'cancelled' }]),
  );
  expect(screen.queryByText('합성 예약')).toBeNull();
  expectDefaultOrder();
  await pressSchedule();
  expect(push.mock.calls).toEqual([['schedule'], ['schedule']]);
  expect(runtime.overviewPreparationTargets.size).toBe(0);
});
