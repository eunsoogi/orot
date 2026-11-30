import { overviewVisitCard } from './testSupport/overviewVisitCardAssertions';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  appointment,
  candidate,
} from '../../agent/visitQuestions/testing/persistenceFixtures';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { setup } from '../../ragConversation/testSupport/continuousSessionFixture';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from './useOverviewVisitQuestionsArtifact';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';

jest.mock('../../ragConversation/conversationExecutionNative');
function Mounted(props: OverviewVisitQuestionsOwner) {
  return useOverviewVisitQuestionsArtifact(props) ?? null;
}
const upcoming = { ...appointment, effectiveAt: '2038-01-01T12:00:00.000Z' };
const create = 'overview-artifact-visit-questions-create';
const originalPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = originalPhase;
});
async function fixture() {
  let unlocked = true;
  const observers = new Set<
    Parameters<
      NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
    >[0]
  >();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => unlocked,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      observers.add(listener);
      return () => observers.delete(listener);
    },
  });
  const retention = await setup();
  const store = createConversationSessions({
    retention: retention.options.retention,
  });
  const sourceValid = jest.fn(async () => true);
  type Prepare = NonNullable<ConversationScreenProps['prepareVisitQuestions']>;
  const prepare = jest.fn<ReturnType<Prepare>, Parameters<Prepare>>(
    async (question, _history, signal, observer, context) => {
      if (context?.appointmentId !== upcoming.id)
        throw new Error('wrong visit');
      const answer = '합성 진료 질문을 준비했어요.';
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer,
          providerId: 'synthetic',
          modelId: 'synthetic',
          sources: [],
          citations: [],
        },
        signal!,
      );
      return {
        status: 'answer',
        answer,
        citations: [],
        visitQuestions: {
          appointment: upcoming,
          review: createInlineVisitReview(
            'overview-synthetic',
            [],
            [candidate],
            [],
            () => 'question-1',
          ),
          validateSource: sourceValid,
        },
      };
    },
  );
  const loadAppointment = jest.fn(async (_now: string, id?: string) =>
    id === upcoming.id ? upcoming : null,
  );
  const props = {
    active: true,
    appointment: upcoming,
    store,
    prepare,
    theme,
    services: {
      resolveSource: () => undefined,
      registerVisitQuestionSource: reference => reference,
    },
    onOpenSource: jest.fn(),
    operations: {
      loadAppointment,
      generate: async () => {
        throw new Error('The existing selected sender owns generation.');
      },
      save: async input => ({
        questions: input.questions.map(question => ({
          ...question,
          identity: { id: 'question-1', expectedRevision: 'saved-1' },
        })),
        caveats: [],
        validateSource: sourceValid,
        memoryStatus: 'saved',
      }),
    },
  } satisfies OverviewVisitQuestionsOwner;
  return {
    props,
    store,
    prepare,
    sourceValid,
    loadAppointment,
    database: retention.database,
    protect(next: boolean) {
      unlocked = next;
      for (const observer of observers)
        observer({ kind: 'protectedData', available: next });
    },
    close() {
      store.dispose();
      retention.store.dispose();
      retention.close();
    },
  };
}
test('the actual Home action starts one typed request and displays the editable retained Visit without a duplicate action', async () => {
  const f = await fixture();
  const save = jest.spyOn(f.props.operations, 'save');
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(f.prepare).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId('inline-visit-select-0');
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(
      (
        await f.database.execute(
          'SELECT message_id FROM conversation_completions',
        )
      ).rows,
    ).toHaveLength(1);
    expect(screen.queryByText('진료에서 물어볼 질문')).toBeNull();
    expect(screen.queryByTestId('next-visit-appointment-icon')).toBeNull();
    expect(screen.queryByTestId('inline-visit-generation-details')).toBeNull();
    expect(screen.getAllByTestId('inline-visit-regenerate')).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
    await fireEvent.press(screen.getByTestId('inline-visit-save'));
    await waitFor(() =>
      expect(
        f.store.getSnapshot().sessions[0]?.messages[1]?.visitQuestions?.review
          .expectedSavedQuestions,
      ).toEqual([{ id: 'question-1', revision: 'saved-1' }]),
    );
    overviewVisitCard.afterSave();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        appointment: expect.objectContaining({
          id: upcoming.id,
          effectiveAt: upcoming.effectiveAt,
        }),
      }),
    );
    await act(async () => {
      f.protect(false);
    });
    expect(screen.queryByTestId('inline-visit-select-0')).toBeNull();
    await act(async () => {
      f.protect(true);
    });
    await screen.findByTestId('inline-visit-select-0');
    expect(f.prepare).toHaveBeenCalledTimes(1);
    f.sourceValid.mockResolvedValue(false);
    await act(async () => {
      notifyLocalSourceDeleted();
    });
    await screen.findByRole('alert');
    expect(screen.queryByTestId('inline-visit-select-0')).toBeNull();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a changed appointment at explicit tap does not prepare another appointment or send anything', async () => {
  const f = await fixture();
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    f.loadAppointment.mockResolvedValue({
      ...upcoming,
      effectiveAt: '2038-01-02T12:00:00.000Z',
    });
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() =>
      expect(f.loadAppointment.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    expect(f.prepare).not.toHaveBeenCalled();
    expect(
      (
        await f.database.execute(
          "SELECT name FROM sqlite_master WHERE name = 'conversation_completions'",
        )
      ).rows,
    ).toHaveLength(0);
  } finally {
    await view.unmount();
    f.close();
  }
});

test('opening with a manual upcoming visit does not report a failed result', async () => {
  const f = await fixture();
  const visit = {
    ...upcoming,
    calendarEventIdentifier: undefined,
    calendarEventSnapshot: undefined,
  };
  const view = await render(<Mounted {...f.props} appointment={visit} />);
  try {
    await screen.findByText('다가오는 확정 캘린더 예약을 찾지 못했어요.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId(create)).toBeDisabled();
    expect(f.loadAppointment).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    f.close();
  }
});
