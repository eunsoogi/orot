// Synthetic data and replies only: a card for reading only while a message is
// sent, and the new questions that its action makes.
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  appointment,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { ConversationVisitQuestionCard } from '../../aiFeatures/integration/ConversationVisitQuestionCard';
import { sha256 } from '../../aiFeatures/integration/testSupport/storedVisitTurn';
import { t } from '../../i18n';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { installExecutionPhases } from '../../routes/overview/testSupport/syntheticExecutionPhases';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { cloud, joinedScreen } from '../testSupport/joinedScreenFixture';
import {
  cardQuestion,
  cardRequest,
  readySentence,
  reopenedVisitCards,
  saveVisitQuestions,
  visitCardResult,
  type VisitLaunch,
} from '../testSupport/storedVisitCards';

jest.mock('../../memory/openSavedGeneratedReportReferences');

const setFingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
const closed = '이 질문은 지금 저장할 수 없어요.';
const offer =
  '이 질문은 지금 저장할 수 없어요. 질문을 다시 만들면 선택해서 저장할 수 있어요.';
const saved = t('visitQuestions.inline.question.origin.saved');
const actionID = 'archived-visit-regenerate';
const priorState = AppState.currentState;
type Prepare = NonNullable<ConversationScreenProps['prepareVisitQuestions']>;

beforeEach(() => {
  AppState.currentState = 'active';
  installExecutionPhases();
  jest.useFakeTimers({ now: new Date(now) });
  setFingerprint({ sha256: async (text: string) => sha256(text) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** The Conversation screen with a generation that answers when `reply` runs. */
function screenWithGeneration(launch: VisitLaunch) {
  let reply!: () => void;
  const allowed = new Promise<void>(resolve => {
    reply = resolve;
  });
  const prepare = jest.fn<ReturnType<Prepare>, Parameters<Prepare>>(
    async (question, _history, signal, observer) => {
      await allowed;
      const { result, candidateOf } = await visitCardResult(launch, 'new');
      await observer?.onRetentionCandidate?.(
        await candidateOf(readySentence, question),
        signal!,
      );
      return {
        status: 'answer',
        answer: readySentence,
        citations: [],
        visitQuestions: {
          appointment,
          review: (result as unknown as { review: never }).review,
          validateSource: async () => true,
        },
      };
    },
  );
  const host = joinedScreen(launch.database, undefined, undefined, undefined, {
    prepare,
    renderLive: (message, sessionId, store, onRegenerate) => (
      <ConversationVisitQuestionCard
        {...{ message, sessionId, store, theme, onRegenerate }}
        operations={
          {
            save: (input: Parameters<typeof saveVisitQuestions>[1]) =>
              saveVisitQuestions(launch, input),
          } as never
        }
        services={{
          resolveSource: launch.registry.resolve.bind(launch.registry),
          registerVisitQuestionSource: jest.fn(),
        }}
        onOpenSource={jest.fn()}
      />
    ),
  });
  return { host, prepare, reply };
}

const session = (host: ReturnType<typeof joinedScreen>) => {
  const { sessions, activeId } = host.store().getSnapshot();
  return sessions.find(item => item.id === activeId)!;
};
/** Records whether the questions were on screen at every change of the store. */
function watchQuestions(host: ReturnType<typeof joinedScreen>, id: string) {
  const seen = new Set<boolean>();
  const look = () => {
    seen.add(screen.queryByText(cardQuestion(id)) !== null);
  };
  look();
  const stop = host.store().subscribe(look);
  return () => {
    look();
    stop();
    return [...seen];
  };
}

test('one press starts one generation, its questions can be saved, and the old card keeps its questions', () =>
  reopenedVisitCards(['one'], async launch => {
    const stored = await launch.rows();
    const { host, prepare, reply } = screenWithGeneration(launch);
    const view = await host.mount();
    await screen.findByText(cardQuestion('one'));
    const { id } = session(host);
    await act(async () => host.store().setDraft(id, '합성 초안'));
    const shown = watchQuestions(host, 'one');

    // Two presses before the screen can draw the busy action.
    const { onClick } = screen.getByTestId(actionID).props;
    await act(async () => {
      for (let press = 0; press < 2; press++)
        onClick({ stopPropagation: jest.fn(), nativeEvent: {} });
    });
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId(actionID)).toBeDisabled();
    expect(screen.getByText(cardQuestion('one'))).toBeVisible();
    await act(async () => reply());
    await screen.findByText(cardQuestion('new'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0]![0]).toBe(cardRequest('one'));
    expect(prepare.mock.calls[0]![4]).toMatchObject({
      intent: 'visit-questions',
      appointmentId: appointment.id,
    });
    expect(session(host).draft).toBe('합성 초안');
    expect(session(host).id).toBe(id);
    // The old card is now an older card of the visit.
    expect(shown()).toEqual([true]);
    expect(screen.getByText(closed)).toBeVisible();
    expect(screen.queryByTestId(actionID)).toBeNull();
    // The new card is one that can save, with the sentence as before.
    expect(screen.getAllByText(readySentence)).toHaveLength(1);
    expect(await launch.rows()).toEqual(expect.arrayContaining(stored));
    expect(await launch.rows()).toHaveLength(2);

    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
    await fireEvent.press(screen.getByTestId('inline-visit-save'));
    await waitFor(async () =>
      expect(await launch.records.list('visit_question')).toEqual([
        expect.objectContaining({
          id: 'question-new-1',
          questionText: cardQuestion('new'),
        }),
      ]),
    );
    expect(screen.getByText(cardQuestion('one'))).toBeVisible();

    // A change of model makes the new card one for reading only, too.
    host.use(cloud);
    await act(() => host.store().synchronizeModel(true));
    await screen.findByText(cardQuestion('new'));
    await screen.findByText(cardQuestion('one'));
    expect(screen.queryByText(readySentence)).toBeNull();
    expect(screen.queryByTestId('inline-visit-save')).toBeNull();
    expect(screen.getAllByText(closed)).toHaveLength(1);
    expect(screen.getByText(offer)).toBeVisible();
    expect(screen.getAllByText(saved)).toHaveLength(1);
    expect(screen.getByTestId(actionID)).toBeEnabled();
    await view.unmount();
  }));

test('a generation that fails leaves the card with its text and action', () =>
  reopenedVisitCards(['one'], async launch => {
    const { host, prepare } = screenWithGeneration(launch);
    prepare.mockResolvedValue({
      status: 'failure',
      kind: 'visit_no_appointment',
    });
    const view = await host.mount();
    await screen.findByText(cardQuestion('one'));
    await fireEvent.press(screen.getByTestId(actionID));
    await waitFor(() => expect(session(host).error).not.toBe(''));
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(screen.getByText(cardQuestion('one'))).toBeVisible();
    expect(screen.getByTestId(actionID)).toBeEnabled();
    await view.unmount();
  }));

test('the questions of every card stay on screen while an ordinary message is sent', () =>
  reopenedVisitCards(['one', 'two'], async launch => {
    const stored = await launch.rows();
    const { host, prepare } = screenWithGeneration(launch);
    const view = await host.mount();
    await screen.findByText(cardQuestion('one'));
    await screen.findByText(cardQuestion('two'));
    const shown = [watchQuestions(host, 'one'), watchQuestions(host, 'two')];
    const { id } = session(host);
    await act(async () => {
      host.store().setDraft(id, '합성 메시지');
      await host.store().send(id, host.send);
    });
    await screen.findByText('Synthetic new reply');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(shown.map(read => read())).toEqual([[true], [true]]);
    expect(screen.getByTestId(actionID)).toBeEnabled();
    expect(prepare).not.toHaveBeenCalled();
    expect(await launch.rows()).toEqual(expect.arrayContaining(stored));
    // What a model gets does not follow from what the screen leaves out: no
    // drawn row enters the request, and a read of the answer finds its text.
    expect(host.send).toHaveBeenCalledTimes(1);
    expect(host.send.mock.calls[0]!.slice(0, 2)).toEqual(['합성 메시지', []]);
    const found = await createConversationArtifactDiscovery(launch).read(
      'one',
      new AbortController().signal,
    );
    expect(found?.content.answer).toBe(readySentence);
    await view.unmount();
  }));
