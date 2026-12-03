import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppointmentReminderProvider } from '../../appointmentReminders/AppointmentReminderContext';
import { AppRouteContent } from '../AppRouteContent';
import type { AppRouteContentProps } from '../AppProps';
import { createConversationSessions } from '../../ragConversation/conversationSessions';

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
  const runtime = { overviewPreparationTargets: new Map() };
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
  ['ready', true, '진료 준비하기', 'visit-day-questions'],
  ['ready', false, '진료 일정 보기', 'schedule'],
  ['failed', true, '진료 일정 보기', 'schedule'],
  ['loading', true, '진료 일정 보기', 'schedule'],
] as const)(
  'quick actions reuse existing routes with visit state %s and retained visit %s',
  async (appointmentState, hasVisit, visitLabel, visitRoute) => {
    const push = jest.fn(name => ({ name, key: 'selected-route' }));
    const isCurrent = jest.fn(() => true);
    const runtime = { overviewPreparationTargets: new Map() };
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
                  effectiveAt: '2035-06-02T00:00:00Z',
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
    isCurrent.mockReturnValue(false);
    for (const name of [review, visitLabel, ask]) {
      await fireEvent.press(group.getByRole('button', { name }));
    }
    expect(push).toHaveBeenCalledTimes(3);
    expect(mockStore.getSnapshot()).toBe(before);
  },
);
