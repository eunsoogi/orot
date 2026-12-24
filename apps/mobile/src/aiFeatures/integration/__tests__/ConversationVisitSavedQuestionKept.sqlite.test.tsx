import { fireEvent, screen } from '@testing-library/react-native';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import {
  conversation,
  newText,
} from '../testSupport/savedQuestionConversation';
import {
  addNight,
  answerDeletion,
  deleteCitedSource,
  editedRow,
  editedText,
  editQuestion,
  press,
  pressSave,
  putExcerptQuestion,
  putQuestionThatLostItsSource,
  recordChanges,
  saveMovedQuestion,
  savedRows,
  saveRefused,
} from '../testSupport/savedQuestionSaveFixture';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
const memoryPending = '질문은 저장됐지만 검색 반영은 다시 시도해야 해요.';

beforeEach(() => {
  installFingerprint();
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const savedWithoutQuestion = (alert: jest.SpyInstance) => {
  expect(screen.queryByText(saveRefused)).toBeNull();
  expect(screen.queryByText(memoryPending)).toBeNull();
  expect(alert).not.toHaveBeenCalled();
};

describe.each(recordChanges)('when %s', (_change, seed, change) => {
  const arrange = async (f: Fixture) => {
    await seed(f);
    await change(f);
  };

  test('saves a new question and keeps the saved one as stored', async () => {
    await conversation(arrange, async ({ f, before, alert, reopen }) => {
      expect(before).toHaveLength(1);
      await pressSave();
      savedWithoutQuestion(alert);
      const after = await savedRows(f);
      expect(after).toHaveLength(2);
      expect(after).toContainEqual(before[0]);
      expect(await reopen()).toMatchObject({
        status: 'ready',
        questions: [
          { questionText: before[0]!.questionText },
          { questionText: newText },
        ],
      });
    });
  });

  test('saves an edited saved question with its stored sources', async () => {
    await conversation(arrange, async ({ f, before, alert, reopen }) => {
      await editQuestion(0, editedText);
      await fireEvent.changeText(
        screen.getByTestId('next-visit-question-rationale-0'),
        '고친 이유를 함께 볼 수 있어요.',
      );
      await pressSave();
      savedWithoutQuestion(alert);
      expect(await savedRows(f)).toContainEqual(
        editedRow(before[0]!, {
          questionText: editedText,
          rationale: '고친 이유를 함께 볼 수 있어요.',
        }),
      );
      expect(await reopen()).toMatchObject({
        status: 'ready',
        questions: [{ questionText: editedText }, { questionText: newText }],
      });
    });
  });

  test('treats an undone edit as unchanged', async () => {
    await conversation(arrange, async ({ f, before, alert }) => {
      await editQuestion(0, editedText, before[0]!.questionText);
      await pressSave();
      savedWithoutQuestion(alert);
      const after = await savedRows(f);
      expect(after).toHaveLength(2);
      expect(after).toContainEqual(before[0]);
    });
  });
});

test('does not compare the values of an edited saved question with the records', async () => {
  const text = '체온 39도를 진료에서 어떻게 물어볼까요?';
  await conversation(
    f => f.save(),
    async ({ f, before, alert }) => {
      await editQuestion(0, text);
      await pressSave();
      savedWithoutQuestion(alert);
      expect(await savedRows(f)).toContainEqual(
        editedRow(before[0]!, { questionText: text }),
      );
    },
  );
});

test.each([
  ['records changed', (f: Fixture) => f.save(), addNight],
  ['source was deleted', putExcerptQuestion, deleteCitedSource],
])(
  'saves only a new priority of a saved question whose %s',
  async (_what, seed, change) => {
    await conversation(
      async f => {
        await seed(f);
        await change(f);
      },
      async ({ f, before, alert }) => {
        await press('next-visit-question-details-0');
        await press('next-visit-question-priority-0');
        await pressSave();
        savedWithoutQuestion(alert);
        expect(await savedRows(f)).toContainEqual(
          editedRow(before[0]!, { priority: 'important' }),
        );
      },
    );
  },
);

test('moves a saved question whose source was deleted', async () => {
  await conversation(putQuestionThatLostItsSource, async ({ f, alert }) => {
    await saveMovedQuestion(f);
    savedWithoutQuestion(alert);
  });
});

test('refuses an edited saved question that is not a question', async () => {
  await conversation(
    f => f.save(),
    async ({ f, before }) => {
      await editQuestion(0, '고친 질문을 진료에서 물어보기');
      await pressSave();
      expect(screen.getByText(saveRefused)).toBeVisible();
      expect(await savedRows(f)).toEqual(before);
    },
  );
});

describe.each([
  ['beside a kept saved question', true],
  ['alone', false],
])('a new question %s', (_place, kept) => {
  const arrange = async (f: Fixture) => (kept ? f.save() : undefined);
  const index = kept ? 1 : 0;

  test('is refused when its own records changed', async () => {
    await conversation(
      arrange,
      async ({ f, before }) => {
        await addNight(f);
        await pressSave();
        expect(screen.getByText(saveRefused)).toBeVisible();
        expect(await savedRows(f)).toEqual(before);
      },
      { cited: true },
    );
  });

  test('is refused when the person edits in a value that its records lack', async () => {
    await conversation(
      arrange,
      async ({ f, before }) => {
        await editQuestion(index, '체온 39도를 진료에서 어떻게 물어볼까요?');
        await pressSave();
        expect(screen.getByText(saveRefused)).toBeVisible();
        expect(await savedRows(f)).toEqual(before);
      },
      { cited: true },
    );
  });
});

test.each([
  ['an untouched question', async () => undefined],
  ['a question whose source was deleted', deleteCitedSource],
])(
  'changes only the place of %s after an earlier one is removed',
  async (_what, change) => {
    await conversation(
      async f => {
        await f.save();
        await putExcerptQuestion(f, 2);
        await change(f);
      },
      async ({ f, before, alert, reopen }) => {
        await press('inline-visit-select-0');
        await pressSave();
        expect(await savedRows(f)).toEqual(before);
        await answerDeletion(alert, 'destructive');
        const kept = before.find(row => row.id === 'excerpt-question')!;
        const after = await savedRows(f);
        expect(after).toHaveLength(2);
        expect(after).toContainEqual({ ...kept, position: 1 });
        expect(await reopen()).toMatchObject({ status: 'ready' });
      },
    );
  },
);

test.each([
  ['the saved list', (f: Fixture) => putExcerptQuestion(f, 2)],
  [
    'the saved question',
    async (f: Fixture) => {
      const [row] = await savedRows(f);
      await f.records.put('visit_question', { ...row!, questionText: newText });
    },
  ],
  [
    'the appointment',
    (f: Fixture) =>
      f.records.put('appointment', { ...appointment, status: 'cancelled' }),
  ],
])('refuses the save when %s changed elsewhere', async (_what, change) => {
  await conversation(
    f => f.save(),
    async ({ f }) => {
      await change(f);
      const current = await savedRows(f);
      await pressSave();
      expect(screen.getByText(saveRefused)).toBeVisible();
      expect(await savedRows(f)).toEqual(current);
    },
  );
});
