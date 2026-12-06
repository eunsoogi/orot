import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { AppointmentReminderProvider } from '../../appointmentReminders/AppointmentReminderContext';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { openVisitWidgetJoinFixture } from './overviewVisitWidgetJoinFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
// The Visit action awaits its whole request; a press must not wait for it.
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

jest.setTimeout(60_000);

const summaryError = '결과를 준비하지 못했어요.';
const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const possibilityAnswering =
  '대화에서 답변을 준비하고 있어요. 끝나면 새 보고서를 요청할 수 있어요.';
// The saved Summary and Possibility readers, told apart from the request's
// own reads by their call stack.
const savedReportReader =
  /readOverviewPossibilitySelection|readLatestOwnedPossibility|readOverviewEarlierSessionPossibility|overviewHealthSummaryRead|overviewNewestSavedSummary|readSavedOverviewSummary/;

/** Each sibling card's visible state, scoped to its own container. */
function siblingCards() {
  const summary = within(
    screen.getByTestId('overview-artifact-health-summary'),
  );
  const possibility = within(
    screen.getByTestId('overview-possibility-artifact'),
  );
  return {
    summary: summary.queryByTestId('health-summary-card')
      ? 'ready'
      : summary.queryByText(summaryError)
        ? 'error'
        : 'other',
    summaryReload: Boolean(
      summary.queryByTestId('overview-artifact-health-summary-retry'),
    ),
    possibility: possibility.queryByText(answer.observations)
      ? 'ready'
      : possibility.queryByText(possibilityError)
        ? 'error'
        : 'other',
    possibilityReload: Boolean(
      possibility.queryByTestId('overview-possibility-reload'),
    ),
  };
}

const steady = {
  summary: 'ready',
  summaryReload: false,
  possibility: 'ready',
  possibilityReload: false,
};

// Visit questions are generated in the same conversation that saved the
// Summary and Possibility. Its send re-confirms the same model, conversation
// and lease; the saved cards must keep showing what they read, and so must
// not depend on a re-read succeeding while the request writes.
test.each([
  ['completed', 'no read failure'],
  ['failed', 'no read failure'],
  ['completed', 'busy reads while pending'],
  ['failed', 'busy reads while pending'],
] as const)(
  'saved sibling cards stay readable while visit questions generate: %s, %s',
  async (outcome, reads) => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({
      now: new Date(now),
      doNotFake: ['setImmediate', 'clearImmediate'],
    });
    const fixture = await openVisitWidgetJoinFixture();
    const { f, db, store, send, runtime, Possibility, Summary, Visit } =
      fixture;
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(candidate => candidate === db);
    const generate = jest.mocked(defaultVisitQuestionRouteOperations.generate);
    const states: Record<string, ReturnType<typeof siblingCards>> = {};
    let view: Awaited<ReturnType<typeof render>> | undefined;
    const settle = () =>
      act(async () => {
        await new Promise<void>(resolve => setImmediate(resolve));
      });
    try {
      await f.save();
      jest
        .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
        .mockResolvedValue(fixture.row);
      generate.mockReset().mockImplementation(async input => {
        await input.beforeResearch?.();
        await fixture.held;
        return outcome === 'failed'
          ? { status: 'unavailable', message: 'Synthetic failure' }
          : {
              status: 'ready',
              questions: [
                {
                  kind: 'clarification',
                  questionText: '다음 진료에서 확인할 합성 질문',
                  rationale: '합성 근거',
                  priority: 'important',
                  citations: [],
                },
              ],
              caveats: [],
              validateSource: reference =>
                f.prepared.revalidateEvidence([reference]),
            };
      });
      jest.mocked(conversationExecutionNative).mockReturnValue({
        bridgeAvailable: true,
        currentPhase: () => 'active',
        protectedDataAvailable: async () => true,
        begin: async () => true,
        isActive: async () => true,
        end: () => {},
        subscribe: () => () => {},
      });
      await store.synchronizeModel();
      const tree = (visit: boolean) => (
        <AppointmentReminderProvider runtime={runtime}>
          <Summary />
          <Possibility />
          {visit ? <Visit /> : null}
        </AppointmentReminderProvider>
      );
      view = await render(tree(false));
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
      await view.rerender(tree(true));
      expect(await screen.findByText(f.question.questionText)).toBeVisible();
      await waitFor(() => expect(siblingCards()).toEqual(steady));
      states.before = siblingCards();

      // A transient SQLITE_BUSY on the saved-report reads, as a shared
      // connection can report under the request's concurrent writes. The
      // request's own reads are left alone.
      const reportReads: string[] = [];
      let busy = reads === 'busy reads while pending';
      const raw = fixture.seed.database;
      const failRead = (query: string) => {
        if (!/^\s*SELECT/i.test(query)) return false;
        if (!savedReportReader.test(new Error().stack ?? '')) return false;
        reportReads.push(query.trim().replace(/\s+/g, ' ').slice(0, 80));
        return busy;
      };
      const rawExecute = raw.execute;
      raw.execute = (query, args) =>
        failRead(query)
          ? Promise.reject(new Error('database is locked'))
          : rawExecute(query, args);
      const rawTransaction = raw.transaction;
      raw.transaction = work =>
        rawTransaction(tx =>
          work({
            ...tx,
            execute: (query, args) =>
              failRead(query)
                ? Promise.reject(new Error('database is locked'))
                : tx.execute(query, args),
          }),
        );
      const admissions = new Set<number | undefined>();
      const activeId = store.getSnapshot().activeId;
      const lease = store.savedReportLease(activeId);
      const unsubscribe = store.subscribe(() => {
        const snapshot = store.getSnapshot();
        admissions.add(
          snapshot.sessions.find(row => row.id === snapshot.activeId)
            ?.modelSelectionAdmissionRevision,
        );
      });

      const action = screen.getByTestId(
        'overview-artifact-visit-questions-create',
      );
      await waitFor(() => expect(action).toBeEnabled());
      await fireEvent.press(action);
      await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      await settle();
      states.pending = siblingCards();
      // The generation lock still holds: no second request of either kind.
      expect(screen.getByTestId('overview-create-possibility')).toBeDisabled();
      expect(screen.getByText(possibilityAnswering)).toBeVisible();
      await fireEvent.press(action);
      await settle();
      busy = false;
      await act(async () => fixture.release());
      await settle();
      states[outcome] = siblingCards();
      unsubscribe();
      expect(states).toEqual({
        before: steady,
        pending: steady,
        [outcome]: steady,
      });
      expect(generate).toHaveBeenCalledTimes(1);
      // The send re-confirmed the same owner; nothing was read again.
      expect(store.getSnapshot().activeId).toBe(activeId);
      expect(store.savedReportLease(activeId)).toEqual(lease);
      expect(admissions.size).toBeLessThanOrEqual(1);
      expect(reportReads).toEqual([]);

      // A real invalidation still reads again, and a real read failure is
      // still reported with its reload, which then recovers.
      busy = true;
      await act(async () => notifyConversationVisibilityChanged());
      await waitFor(() =>
        expect(siblingCards()).toEqual({
          summary: 'error',
          summaryReload: true,
          possibility: 'error',
          possibilityReload: true,
        }),
      );
      busy = false;
      await fireEvent.press(
        screen.getByTestId('overview-artifact-health-summary-retry'),
      );
      await fireEvent.press(screen.getByTestId('overview-possibility-reload'));
      await waitFor(() => expect(siblingCards()).toEqual(steady));
    } finally {
      fixture.release();
      await view?.unmount();
      store.dispose();
      f.close();
      fixture.seed.close();
      fixture.cleanup();
      AppState.currentState = prior;
      jest.useRealTimers();
    }
  },
);
