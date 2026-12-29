import { screen } from '@testing-library/react-native';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import {
  conversation,
  newText,
} from '../testSupport/savedQuestionConversation';
import {
  pressSave,
  putQuestionThatLostItsSource,
  savedRows,
  saveRefused,
} from '../testSupport/savedQuestionSaveFixture';

const notice = '질문은 저장됐지만 검색 반영은 다시 시도해야 해요.';

beforeEach(() => {
  installFingerprint();
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test.each([
  ['is not shown when saving again gives the same result', false],
  ['is shown when the memory write failed and can succeed later', true],
])('the notice about the search %s', async (_name, fails) => {
  await conversation(putQuestionThatLostItsSource, async ({ f }) => {
    if (fails)
      await f.database.execute(
        "CREATE TRIGGER synthetic_reject_memory BEFORE INSERT ON agent_memory_records BEGIN SELECT RAISE(ABORT, 'synthetic'); END",
      );
    await pressSave();
    expect(await savedRows(f)).toHaveLength(2);
    expect(screen.queryByText(saveRefused)).toBeNull();
    expect(Boolean(screen.queryByText(notice, { exact: false }))).toBe(fails);
    const memories = await new SqlCipherAgentMemoryStorage(
      f.database,
    ).listRecords();
    // The new question is remembered, the one of the deleted source is not.
    expect(memories.map(memory => memory.text)).toEqual(
      fails
        ? []
        : [
            expect.stringMatching(
              `질문:\\n1\\. ${newText.replace('?', '\\?')}$`,
            ),
          ],
    );
  });
});
