import { useSyncExternalStore } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import type { VisitQuestionCandidate } from '../../../agent/visitQuestions/taskContract';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { ConversationVisitQuestionCard } from '../ConversationVisitQuestionCard';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import {
  addNight,
  answerDeletion,
  editedRow,
  editedText,
  editQuestion,
  installSavedQuestionSave,
  press,
  pressSave,
  putExcerptQuestion,
  recordChanges,
  savedRows,
  saveRefused,
} from '../testSupport/savedQuestionSaveFixture';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
const memoryPending = '질문은 저장됐지만 검색 반영은 다시 시도해야 해요.';
const newText = '새로 만든 질문을 진료에서 어떻게 물어볼까요?';

beforeEach(() => {
  installFingerprint();
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** The card in Conversation over the saved questions and one new question,
 * which is selected. `cited` gives the new question the period as its source. */
async function conversation(
  arrange: (f: Fixture) => Promise<unknown>,
  review: (
    scene: {
      readonly f: Fixture;
      readonly before: Awaited<ReturnType<typeof savedRows>>;
      readonly reopen: () => ReturnType<typeof loadSavedVisitQuestionState>;
    } & Awaited<ReturnType<typeof installSavedQuestionSave>>,
  ) => Promise<void>,
  { cited = false } = {},
) {
  const f = await visitHealthFixture('sleep');
  const store = createConversationSessions();
  try {
    await arrange(f);
    const registry = new LocalEvidenceReferenceRegistry();
    const reopen = () =>
      loadSavedVisitQuestionState({
        appointmentId: appointment.id,
        records: f.records,
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
        registry,
      });
    const saved = await reopen();
    if (saved.status !== 'ready') throw new Error('The saved list was hidden.');
    const added: VisitQuestionCandidate = {
      ...(cited ? {} : { kind: 'clarification' as const }),
      questionText: newText,
      rationale: '진료에서 확인할 수 있어요.',
      priority: 'routine',
      citations: cited ? [f.item] : [],
    };
    const sessionId = store.getSnapshot().activeId;
    store.setDraft(sessionId, '진료 질문');
    await store.send(sessionId, async () => ({
      status: 'answer',
      answer: '질문을 준비했어요.',
      citations: [],
      visitQuestions: {
        appointment,
        review: createInlineVisitReview(
          'turn',
          saved.questions,
          [added],
          saved.caveats,
          () => 'new-question',
        ),
        validateSource: (reference, signal) =>
          registry.revalidateEvidence([reference], signal),
      },
    }));
    const ports = await installSavedQuestionSave(f);
    function View() {
      const { sessions } = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
      );
      return (
        <ConversationVisitQuestionCard
          message={sessions[0]!.messages[1]!}
          sessionId={sessionId}
          store={store}
          operations={defaultVisitQuestionRouteOperations}
          services={{
            resolveSource: reference => registry.resolve(reference),
            registerVisitQuestionSource: reference => reference,
          }}
          onOpenSource={() => undefined}
          onRegenerate={() => undefined}
          theme={theme}
        />
      );
    }
    const view = await render(<View />);
    await press(`inline-visit-select-${saved.questions.length}`);
    await review({ f, before: await savedRows(f), reopen, ...ports });
    await view.unmount();
  } finally {
    store.dispose();
    f.close();
  }
}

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

test('changes only the place of an untouched question after an earlier one is removed', async () => {
  await conversation(
    async f => {
      await f.save();
      await putExcerptQuestion(f, 2);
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
});

test.each([
  ['the saved list', (f: Fixture) => putExcerptQuestion(f, 2)],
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
