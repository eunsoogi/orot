import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import {
  conversation,
  newText,
} from '../testSupport/savedQuestionConversation';
import {
  editQuestion,
  pressSave,
  savedRows,
} from '../testSupport/savedQuestionSaveFixture';
import {
  problemLines,
  unsupportedLine,
} from '../testSupport/visitQuestionSaveAssertions';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;

beforeEach(() => {
  installFingerprint();
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe.each([
  ['beside a kept saved question', true],
  ['alone', false],
])('a new question %s', (_place, kept) => {
  const arrange = async (f: Fixture) => (kept ? f.save() : undefined);
  const index = kept ? 1 : 0;

  test('is refused when the person edits in a value that its records lack', async () => {
    await conversation(
      arrange,
      async ({ f, before }) => {
        await editQuestion(index, '체온 39도를 진료에서 어떻게 물어볼까요?');
        await pressSave();
        expect(problemLines(index)).toEqual([unsupportedLine]);
        expect(await savedRows(f)).toEqual(before);
      },
      { cited: true },
    );
  });

  test('is saved when its own records are gone', async () => {
    await conversation(
      arrange,
      async ({ f, before }) => {
        await f.records.delete('health_observation', f.observation.id);
        await pressSave();
        expect(problemLines(index)).toEqual([]);
        const after = await savedRows(f);
        expect(after).toHaveLength(before.length + 1);
        expect(after).toEqual(expect.arrayContaining(before));
        expect(after.map(row => row.questionText)).toContain(newText);
      },
      { cited: true },
    );
  });
});
