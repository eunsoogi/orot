import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { insertAnswer } from '../../aiFeatures/integration/testSupport/joinedUnreadableFixture';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import {
  conversationTableHashes,
  minute,
  saveTurn,
} from '../../storage/testSupport/joinedConversationFixture';
import {
  cloud,
  joinedScreen,
  onDevice,
  ownerOf,
  selectModel,
} from '../testSupport/joinedScreenFixture';

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

type Fixture = ReturnType<typeof joinedScreen>;
type Option = Parameters<Fixture['use']>[0];

/** Models A, B, A with six turns each, then the selected model `shown`. */
async function withThree(
  run: (
    f: Fixture,
    database: Parameters<
      Parameters<typeof withMigratedDatabase>[0]
    >[0]['database'],
  ) => Promise<void>,
  [a, b]: readonly [Option, Option] = [onDevice, cloud],
) {
  await withMigratedDatabase(async ({ database }) => {
    const f = joinedScreen(database, a);
    let at = 0;
    for (const [index, option] of [a, b, a].entries()) {
      const { id } = await selectModel(
        f.storage,
        option,
        `epoch-${index}`,
        minute(at),
      );
      for (let turn = 0; turn < 6; turn++)
        await saveTurn(f.storage, id, `${index}-${turn}`, minute(at++));
    }
    const view = await f.mount();
    try {
      await screen.findByText('Answer 2-5');
      await run(f, database);
    } finally {
      await view.unmount();
    }
  });
}

/** The text of the transcript from the top, with `|` where a session starts. */
/** Session starts as `|`, and with `choices` their own divider as `=`. */
function transcript(choices = false) {
  const container = screen.getByTestId('conversation-message-container');
  const found: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') {
      const answer = /^Answer (\d-\d)$/u.exec(node);
      if (answer) found.push(answer[1]!);
      return;
    }
    const element = node as {
      props?: { testID?: string };
      children?: unknown[];
    } | null;
    if (element?.props?.testID === 'conversation-session-start')
      found.push('|');
    if (choices && element?.props?.testID === 'conversation-choices-divider')
      found.push('=');
    element?.children?.forEach(walk);
  };
  walk(container);
  return found.join(' ');
}
const older = async () => {
  await fireEvent.press(screen.getByTestId('conversation-earlier-messages'));
};

test('reads one page at first and each older page only on request, in time order with a divider', async () => {
  await withThree(async (f, database) => {
    const before = await conversationTableHashes(database);
    expect(transcript()).toBe('1-2 1-3 1-4 1-5 | 2-0 2-1 2-2 2-3 2-4 2-5');
    expect(f.pageStarts.every(Boolean)).toBe(true);
    const opened = f.pageStarts.length;
    await act(() => new Promise(resolve => setTimeout(resolve, 20)));
    expect(f.pageStarts).toHaveLength(opened);

    await older();
    await waitFor(() =>
      expect(transcript()).toBe(
        '0-0 0-1 0-2 0-3 0-4 0-5 | 1-0 1-1 1-2 1-3 1-4 1-5 | 2-0 2-1 2-2 2-3 2-4 2-5',
      ),
    );
    expect(f.pageStarts.slice(opened)).not.toContain(true);
    // Nothing older is stored, and reading changed nothing.
    expect(screen.getByTestId('conversation-earlier-messages')).toBeDisabled();
    expect(await conversationTableHashes(database)).toEqual(before);
    expect(f.send).not.toHaveBeenCalled();
  });
});

test('a message typed while earlier turns are shown is stored in the current conversation', async () => {
  await withThree(async (f, database) => {
    await older();
    await screen.findByText('Answer 0-0');
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      'Synthetic new question',
    );
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    expect(await screen.findByText('Synthetic new reply')).toBeTruthy();
    expect(f.send).toHaveBeenCalledTimes(1);
    const [, history, , observer] = f.send.mock.calls[0]!;
    expect(observer?.retentionSession?.id).toBe('epoch-2');
    expect(JSON.stringify([history, observer?.retainedHistory])).not.toMatch(
      /(Question|Answer) [01]-/u,
    );
    const { rows } = await database.execute(
      'SELECT session_id FROM conversation_requests WHERE question = ?',
      ['Synthetic new question'],
    );
    expect(rows.map(row => row.session_id)).toEqual(['epoch-2']);
    // The new turn follows every stored one.
    expect(transcript()).toMatch(/^0-0 .* 2-5$/u);
  });
});

test('leaving, locking and returning keep the shown entries without another read', async () => {
  const move = installReportAppState();
  await withThree(async f => {
    await older();
    const row = await screen.findByText('Answer 0-0');
    const reads = f.pageStarts.length;
    for (const next of [
      'inactive',
      'background',
      'active',
    ] satisfies AppStateStatus[]) {
      await move(next);
      expect(screen.getByText('Answer 0-0')).toBe(row);
    }
    expect(f.pageStarts).toHaveLength(reads);
  });
});

test('a change of model keeps every entry and puts one divider above the new turns', async () => {
  await withThree(async (f, database) => {
    f.use(cloud);
    await act(() => f.store().synchronizeModel(true));
    await screen.findByText('Answer 2-5');
    // Nothing was said in the new conversation yet.
    expect(transcript()).toMatch(/1-5 \| 2-0 .* 2-5$/u);
    const id = f.store().getSnapshot().activeId;
    const current = f.store().toolSourceSessionId(id)!;
    expect(current).not.toBe('epoch-2');
    f.send.mockResolvedValueOnce({
      status: 'answer',
      answer: 'Answer 3-0',
      citations: [],
    });
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      'Question 3-0',
    );
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await screen.findByText('Answer 3-0');
    // One divider marks the new start, and the choices keep their plain rule.
    expect(transcript(true)).toMatch(/1-5 \| 2-0 .* 2-5 \| = 3-0$/u);
    expect(await ownerOf(database, 'conversation_requests')).toBe(current);
  });
});

test('an on-device model and a cloud model show the same history', async () => {
  const shown: string[] = [];
  for (const models of [
    [onDevice, cloud],
    [cloud, onDevice],
  ] as const)
    await withThree(async () => {
      await older();
      await screen.findByText('Answer 0-0');
      shown.push(transcript());
    }, models);
  expect(shown[0]).toBe(shown[1]);
  expect(shown[0]).toContain('|');
});

test('one unreadable row shows one line and the rest of the page and older pages load', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const f = joinedScreen(database);
    await selectModel(f.storage, onDevice, 'epoch-0', minute(0));
    for (let turn = 0; turn < 14; turn++)
      if (turn === 10 || turn === 11)
        await insertAnswer(database, `0-${turn}`, minute(turn), '{', 'epoch-0');
      else await saveTurn(f.storage, 'epoch-0', `0-${turn}`, minute(turn));
    const before = await conversationTableHashes(database);
    const view = await f.mount();
    try {
      await screen.findByText('Answer 0-13');
      const line = screen.getByText('저장된 대화 일부를 표시할 수 없어요.');
      expect(line).toBeVisible();
      expect(
        within(
          screen.getByTestId('conversation-message-container'),
        ).queryByRole('alert'),
      ).toBeNull();
      await older();
      expect(await screen.findByText('Answer 0-0')).toBeVisible();
      expect(
        screen.queryAllByTestId('conversation-unreadable-rows'),
      ).toHaveLength(1);
      expect(await conversationTableHashes(database)).toEqual(before);
    } finally {
      await view.unmount();
    }
  });
});
