import '../../../test-support/mocks/conversationExecution';
import { screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationProcess } from '../../storage/conversationSessionStarts';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  conversationTableHashes,
  minute,
  saveTurn,
} from '../../storage/testSupport/joinedConversationFixture';
import {
  cloud,
  joinedScreen,
  onDevice,
  selectModel,
} from '../testSupport/joinedScreenFixture';

const divider = '여기부터 새 세션이에요. 이전 대화는 요약과 기억으로 이어져요.';
const phase = AppState.currentState;
const known = conversationProcess.id;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
  conversationProcess.id = known;
});

/** Every conversation table, without the list of the starts themselves. */
const savedTurns = async (
  database: Parameters<typeof conversationTableHashes>[0],
) =>
  Object.entries(await conversationTableHashes(database)).filter(
    ([name]) => !/^conversation_session_(?:starts|turns)$/u.test(name),
  );
/** The answers and the divider in the order in which the screen shows them. */
const shown = () =>
  screen
    .getAllByText(/^(?:Answer \d|여기부터 새 세션이에요\. .*)$/u)
    .map(({ props }) => String(props.children));

test.each([
  ['on-device', onDevice],
  ['cloud', cloud],
])(
  '%s: a new process shows every earlier turn as before, and the divider above the new ones',
  async (_name, option) => {
    await withMigratedDatabase(async ({ database }) => {
      const before = joinedScreen(database, option);
      const { id } = await selectModel(
        before.storage,
        option,
        'one',
        minute(0),
      );
      const earlier = [0, 1, 2, 3].map(turn => `Answer ${turn}`);
      for (const turn of earlier.keys())
        await saveTurn(before.storage, id, String(turn), minute(turn));
      const stored = await savedTurns(database);

      conversationProcess.id += '+';
      const opened = joinedScreen(database, option);
      const first = await opened.mount();
      await screen.findByText('Answer 3');
      expect(shown()).toEqual(earlier);
      expect(await savedTurns(database)).toEqual(stored);
      await first.unmount();

      await saveTurn(opened.storage, id, '4', minute(4));
      const second = await joinedScreen(database, option).mount();
      await screen.findByText('Answer 4');
      expect(shown()).toEqual([...earlier, divider, 'Answer 4']);
      await second.unmount();
    });
  },
);
