import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { AppointmentReminderProvider } from '../../appointmentReminders/AppointmentReminderContext';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { awaitIndependentReadSettlementResult } from '../../storage/protectedReadEpoch';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { openVisitWidgetJoinFixture } from './overviewVisitWidgetJoinFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
jest.mock('../../layout/AppButton', () => {
  const actual: typeof import('../../layout/AppButton') = jest.requireActual(
    '../../layout/AppButton',
  );
  return {
    ...actual,
    AppButton(props: React.ComponentProps<typeof actual.AppButton>) {
      if (props.testID !== 'overview-artifact-visit-questions-create')
        return <actual.AppButton {...props} />;
      return (
        <actual.AppButton
          {...props}
          onPress={() => {
            props.onPress?.();
          }}
        />
      );
    },
  };
});
jest.mock('../../aiFeatures/integration/contextualConversationOpening', () => ({
  startContextualConversationOpening: () => ({
    done: Promise.resolve(),
    dispose: jest.fn(),
  }),
}));
jest.mock('../../aiFeatures/integration/visitQuestionsRouteOperations', () => ({
  defaultVisitQuestionRouteOperations: {
    loadAppointment: jest.fn(),
    generate: jest.fn(),
  },
}));

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
test('same protected Overview selection restores settled siblings while Visit fails', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({
    now: new Date(now),
    doNotFake: ['setImmediate', 'clearImmediate'],
  });
  const {
    f,
    seed,
    db,
    store,
    sql,
    receipts,
    send,
    row: appointment,
    runtime,
    Possibility,
    Summary,
    Visit,
    held,
    release,
    cleanup,
  } = await openVisitWidgetJoinFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === db);
  const generate = jest.mocked(defaultVisitQuestionRouteOperations.generate);
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await f.save();
    const before = await f.records.list('visit_question');
    expect(before).toHaveLength(1);
    jest
      .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
      .mockResolvedValue(appointment);
    generate.mockReset().mockImplementation(async input => {
      await input.beforeResearch?.();
      await held;
      return { status: 'unavailable', message: 'Synthetic failure' };
    });
    const callbacks = new Set<
      Parameters<
        NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
      >[0]
    >();
    let available = true;
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => available,
      begin: async () => true,
      isActive: async () => true,
      end: () => {},
      subscribe: cb => {
        callbacks.add(cb);
        return () => {
          callbacks.delete(cb);
        };
      },
    });
    await store.synchronizeModel();
    view = await render(
      <AppointmentReminderProvider runtime={runtime}>
        <Summary />
        <Possibility />
      </AppointmentReminderProvider>,
    );

    const summary = await screen.findByTestId(
      'overview-artifact-health-summary-create',
    );
    await waitFor(() => expect(summary).toBeEnabled());
    await fireEvent.press(summary);
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    const possibility = await screen.findByTestId(
      'overview-create-possibility',
    );
    await waitFor(() => expect(possibility).toBeEnabled());
    await fireEvent.press(possibility);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    await view.rerender(
      <AppointmentReminderProvider runtime={runtime}>
        <Summary />
        <Possibility />
        <Visit />
      </AppointmentReminderProvider>,
    );
    expect(await screen.findByText(f.question.questionText)).toBeVisible();
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(screen.getByTestId('health-summary-card')).toBeVisible();
    sql.length = 0;
    receipts.length = 0;
    const activeId = store.getSnapshot().activeId;
    const lease = store.savedReportLease(activeId);
    expect(lease).toBeDefined();
    const action = screen.getByTestId(
      'overview-artifact-visit-questions-create',
    );
    await waitFor(() => expect(action).toBeEnabled());
    await fireEvent.press(action);
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(await awaitIndependentReadSettlementResult(db, 1000)).toBe(
      'settled',
    );
    expect(receipts.length).toBeGreaterThan(0);
    expect(new Set(receipts)).toEqual(new Set(['committed']));
    expect(sql).toEqual([
      'INSERT INTO conversation_request_identities (id) VALUES (?)',
      'INSERT INTO conversation_requests (id, session_id, session_version, question,',
    ]);
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(screen.getByTestId('health-summary-card')).toBeVisible();
    expect(
      store.getSnapshot().sessions.find(row => row.id === activeId)?.error,
    ).toBe('');
    await act(async () => release());
    expect(await screen.findByText('결과를 준비하지 못했어요.')).toBeVisible();
    expect(
      store.getSnapshot().sessions.find(row => row.id === activeId)?.error,
    ).toContain('답변을 만들지 못했어요');
    expect(store.getSnapshot().activeId).toBe(activeId);
    expect(store.savedReportLease(activeId)).toEqual(lease);
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(screen.getByTestId('health-summary-card')).toBeVisible();
    expect(screen.getByTestId('overview-saved-visit-questions')).toBeVisible();
    expect(await f.records.list('visit_question')).toEqual(before);
    expect(callbacks.size).toBeGreaterThan(0);
    available = false;
    await act(async () => {
      for (const cb of [...callbacks])
        cb({ kind: 'protectedData', available: false });
    });
    expect(screen.queryByText(answer.observations)).toBeNull();
    expect(screen.queryByTestId('health-summary-card')).toBeNull();
  } finally {
    release();
    await view?.unmount();
    store.dispose();
    f.close();
    seed.close();
    cleanup();
    AppState.currentState = prior;
    jest.useRealTimers();
  }
});
