// Synthetic data only: the card for reading only on the History screen, after
// the database file was closed and opened again.
import '../../../../test-support/mocks/conversationExecution';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { t } from '../../../i18n';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { joinedScreen } from '../../../ragConversation/testSupport/joinedScreenFixture';
import {
  cardQuestion,
  readySentence,
  reopenedVisitCards,
  saveStoredQuestions,
  type VisitLaunch,
} from '../../../ragConversation/testSupport/storedVisitCards';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import { ConversationReadOnlyRoute } from '../ConversationReadOnlyRoute';
import { sha256 } from '../testSupport/storedVisitTurn';

jest.mock('../../../memory/openSavedGeneratedReportReferences');

const setFingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
const closed = '이 질문은 지금 저장할 수 없어요.';
const saved = t('visitQuestions.inline.question.origin.saved');
const priorState = AppState.currentState;
let emit: ReturnType<typeof installExecutionPhases>;

beforeEach(() => {
  AppState.currentState = 'active';
  emit = installExecutionPhases();
  jest.useFakeTimers({ now: new Date(now) });
  setFingerprint({ sha256: async (text: string) => sha256(text) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function openHistory(launch: VisitLaunch) {
  const { options } = joinedScreen(launch.database);
  let store!: ConversationSessions;
  const always = Object.assign(() => true, {
    route: { isCurrent: () => true, subscribe: () => () => {} },
  });
  function History() {
    store = useConversationSessions();
    return (
      <ConversationReadOnlyRoute
        navigationRouteKey="history"
        isEntryCurrent={always}
        ownsConversationPresentation={always}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        services={{} as never}
      />
    );
  }
  const view = await render(
    <ConversationSessionsProvider options={options}>
      <History />
    </ConversationSessionsProvider>,
  );
  await act(async () => {
    await store.attachExisting('session', 0, now);
  });
  await screen.findByText(cardQuestion('one'));
  return view;
}

const count = (text: string) => screen.queryAllByText(text).length;
const expectNoAction = () => {
  expect(count(readySentence)).toBe(0);
  expect(count(t('visitQuestions.conversation.actions.regenerate'))).toBe(0);
  expect(screen.queryByTestId('inline-visit-save')).toBeNull();
};

test('History says on every card that it cannot be saved and offers no action', () =>
  reopenedVisitCards(['one', 'two'], async launch => {
    const expectShownThroughout = watchAppSwitches();
    const stored = await launch.rows();
    const view = await openHistory(launch);
    await screen.findByText(cardQuestion('two'));
    expect(count(closed)).toBe(2);
    expectNoAction();
    await expectShownThroughout(
      [cardQuestion('one'), cardQuestion('two')],
      emit,
    );
    expect(await launch.rows()).toEqual(stored);
    await view.unmount();
  }));

test('History marks saved questions, and says nothing when all are saved', () =>
  reopenedVisitCards(['one'], async launch => {
    await saveStoredQuestions(launch, 'one', [1, 2]);
    const view = await openHistory(launch);
    expect(count(saved)).toBe(2);
    expect(count(closed)).toBe(0);
    expectNoAction();
    await view.unmount();
  }));
