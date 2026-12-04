import { AppState, NativeModules } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import type { Appointment } from '@orot/storage';
import { savedOverviewQuestions } from '../../../test-helpers/overviewFixtures';
import { AppointmentReminderProvider } from '../../appointmentReminders/AppointmentReminderContext';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { notifyReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { captureOverviewAppState } from '../overview/testSupport/overviewHeartForegroundFixture';
import { VisitDayQuestionsRoute } from '../VisitDayQuestionsRoute';

jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface: require('react-native').View,
  }),
);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
beforeEach(() => {
  jest.mocked(useIsFocused).mockReturnValue(true);
  AppState.currentState = 'active';
});
const appointment: Appointment = {
  id: 'visit',
  effectiveAt: '2035-06-02T00:00:00Z',
  recordedAt: '2026-10-20T09:00:00Z',
  ingestedAt: '2026-10-20T09:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  status: 'scheduled',
  clinicLabel: 'Synthetic clinic',
};
function fixture(
  load = jest.fn(async () =>
    savedOverviewQuestions('visit', ['Synthetic question']),
  ),
  onOpenPreparation?: () => void,
) {
  const runtime = {
    list: jest.fn(async () => [appointment]),
    overviewPreparationTargets: new Map([['route', 'visit']]),
  };
  const view = () => (
    <AppointmentReminderProvider runtime={runtime as never}>
      <VisitDayQuestionsRoute
        routeKey="route"
        loadSavedQuestions={load}
        onOpenPreparation={onOpenPreparation}
      />
    </AppointmentReminderProvider>
  );
  return { runtime, load, view };
}
test('reads the exact visit and refreshes safely after a source deletion', async () => {
  const f = fixture();
  await render(f.view());
  expect(await screen.findByText('Synthetic question')).toBeTruthy();
  expect(
    screen.getByTestId('visit-day-question-synthetic-0'),
  ).toHaveTextContent('Synthetic question');
  expect(f.load).toHaveBeenCalledWith('visit');
  f.load.mockResolvedValue(savedOverviewQuestions('visit'));
  await act(() => notifyLocalSourceDeleted());
  expect(screen.queryByText('Synthetic question')).toBeNull();
  expect(
    await screen.findByText(/이 진료에 저장한 질문이 아직 없어요/),
  ).toBeTruthy();
});
test('reports failures and retries without generating or changing records', async () => {
  const f = fixture(
    jest
      .fn()
      .mockRejectedValueOnce(new Error('locked'))
      .mockResolvedValue(savedOverviewQuestions('visit')),
  );
  await render(f.view());
  await fireEvent.press(await screen.findByTestId('visit-day-questions-retry'));
  expect(
    await screen.findByText(/이 진료에 저장한 질문이 아직 없어요/),
  ).toBeTruthy();
  expect(f.load).toHaveBeenCalledTimes(2);
});
test('rejects a cancelled appointment while its question read was pending', async () => {
  let finish!: (value: ReturnType<typeof savedOverviewQuestions>) => void;
  const f = fixture(
    jest.fn(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    ),
  );
  await render(f.view());
  f.runtime.list.mockResolvedValue([{ ...appointment, status: 'cancelled' }]);
  await act(() =>
    finish(savedOverviewQuestions('visit', ['Late private question'])),
  );
  expect(await screen.findByTestId('visit-day-questions-retry')).toBeTruthy();
  expect(screen.queryByText('Late private question')).toBeNull();
});
test('does not display another appointment result or late unmounted content', async () => {
  const f = fixture(
    jest.fn(async () => savedOverviewQuestions('other', ['Wrong visit'])),
  );
  const rendered = await render(f.view());
  expect(await screen.findByTestId('visit-day-questions-retry')).toBeTruthy();
  expect(screen.queryByText('Wrong visit')).toBeNull();
  await rendered.unmount();
});
test('does not publish a late question result after the route is unmounted', async () => {
  let finish!: (value: ReturnType<typeof savedOverviewQuestions>) => void;
  const f = fixture(
    jest.fn(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    ),
  );
  const view = await render(f.view());
  await view.unmount();
  await act(() =>
    finish(savedOverviewQuestions('visit', ['Unmounted result'])),
  );
  expect(f.load).toHaveBeenCalledTimes(1);
});
test('never reads questions when the bound visit has been removed', async () => {
  const f = fixture();
  f.runtime.list.mockResolvedValue([]);
  await render(f.view());
  expect(await screen.findByTestId('visit-day-questions-retry')).toBeTruthy();
  expect(f.load).not.toHaveBeenCalled();
});
test.each([true, false])(
  'retains the settled visit and requires a positive action witness: %s',
  async positive => {
    const initialNative = NativeModules.ConversationExecutionModule;
    const app = captureOverviewAppState();
    let generation = '01010101-0101-0101-0101-010101010101';
    const stamp = jest.fn(async () => generation);
    const protectedDataAvailable = jest.fn(async () => true);
    let nativeEvent!: Parameters<
      Parameters<
        NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
      >[0]
    >[0];
    let emit!: (event: typeof nativeEvent) => void;
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: stamp,
    };
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      protectedDataAvailable,
      begin: jest.fn(),
      end: jest.fn(),
      isActive: jest.fn(),
      subscribe(listener) {
        emit = listener;
        return () => {};
      },
    });
    const onOpen = jest.fn();
    const f = fixture(undefined, onOpen);
    const preparation = () =>
      screen.getByRole('button', {
        name: t('appointments.preparation.preparationTitle'),
      });
    const view = await render(f.view());
    try {
      expect(await screen.findByText('Synthetic question')).toBeVisible();
      const settledNode = screen.getByText('Synthetic question');
      const settledNative = stamp.mock.calls.length;
      jest.mocked(useIsFocused).mockReturnValue(false);
      await view.rerender(f.view());
      jest.mocked(useIsFocused).mockReturnValue(true);
      await view.rerender(f.view());
      expect(screen.getByText('Synthetic question')).toBeVisible();
      expect(f.load).toHaveBeenCalledTimes(1);
      expect(f.runtime.list).toHaveBeenCalledTimes(2);
      await act(() => app.move('background'));
      let completeProof!: (value: string) => void;
      stamp.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            completeProof = resolve;
          }),
      );
      await act(() => app.move('active'));
      expect(screen.getByText('Synthetic question')).toBe(settledNode);
      expect(screen.getByTestId('visit-day-questions')).toHaveProp(
        'pointerEvents',
        'auto',
      );
      expect(preparation()).toHaveProp('accessibilityState', {
        disabled: true,
        busy: true,
      });
      await fireEvent.press(preparation());
      expect(onOpen).not.toHaveBeenCalled();
      await act(() => completeProof(positive ? generation : ''));
      expect(preparation().props.accessibilityState.disabled).toBe(!positive);
      expect(settledNode).toBeVisible();
      expect(stamp).toHaveBeenCalledTimes(settledNative + 1);
      expect(protectedDataAvailable).toHaveBeenCalledTimes(1);
      expect(f.load).toHaveBeenCalledTimes(1);
      expect(f.runtime.list).toHaveBeenCalledTimes(2);

      await act(() => notifyReviewedQuestionCommit('other'));
      expect(f.load).toHaveBeenCalledTimes(1);
      f.load.mockResolvedValue(
        savedOverviewQuestions('visit', ['Saved replacement']),
      );
      await act(() => notifyReviewedQuestionCommit('visit'));
      expect(await screen.findByText('Saved replacement')).toBeVisible();
      expect(f.load).toHaveBeenCalledTimes(2);

      await act(() => emit({ kind: 'protectedData', available: false }));
      expect(screen.queryByText('Saved replacement')).toBeNull();
      generation = '02020202-0202-0202-0202-020202020202';
      await act(() => emit({ kind: 'protectedData', available: true }));
      expect(await screen.findByText('Saved replacement')).toBeVisible();
      expect(f.load).toHaveBeenCalledTimes(3);

      // A missed JS notification is not permission to restore an old read.
      await act(() => app.move('background'));
      generation = '03030303-0303-0303-0303-030303030303';
      f.load.mockResolvedValue(
        savedOverviewQuestions('visit', ['Current generation']),
      );
      await act(() => app.move('active'));
      expect(screen.queryByText('Saved replacement')).toBeNull();
      expect(await screen.findByText('Current generation')).toBeVisible();
      expect(f.load).toHaveBeenCalledTimes(4);
    } finally {
      await view.unmount();
      app.restore();
      NativeModules.ConversationExecutionModule = initialNative;
      jest.mocked(conversationExecutionNative).mockReset();
    }
  },
);
