import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createAgentMemory } from '@orot/agent-memory';
import { clarificationQuestions } from '../../agent/visitQuestions/clarificationQuestions';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../../aiFeatures/integration/visitQuestionsRouteSave';
import { t } from '../../i18n';
import { openLocalAgentMemory } from '../../memory/localAgentMemory';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import {
  departingCanonicalDatabase,
  type DepartingCanonicalDatabase,
} from '../../storage/testSupport/departingCanonicalDatabase';
import {
  Mounted,
  create,
  fixture,
  upcoming,
} from './testSupport/overviewVisitContinuityFixture';

// The real storage. Only the lazy import is replaced, which Jest cannot run.
jest.mock('../../agent/visitQuestions/secureDatabaseLoader', () => ({
  loadSecureDatabaseModule: async () => require('../../storage/secureDatabase'),
}));
// Only the embedding model is synthetic. Records and memories are the real ones.
jest.mock('../../rag/localE5RagService', () => ({
  openLocalE5RagService: jest.fn(async () => ({})),
}));
jest.mock('../../memory/localMemoryProvider', () => ({
  localMemoryProvider: () => ({}),
}));
jest.mock('../../memory/localAgentMemory', () => ({
  openLocalAgentMemory: jest.fn(),
  openLocalAgentMemoryStore: jest.fn(async () => undefined),
}));

const edited = '합성 질문을 진료에서 확인할까요?';
const [first, second] = clarificationQuestions;
let app: DepartingCanonicalDatabase;

/** The connection is opened once, as in one process of the app. Its startup
 * check is therefore spent from the first departure on, for every test. */
beforeAll(async () => {
  app = await departingCanonicalDatabase();
  await app.records.put('appointment', upcoming);
  jest.mocked(openLocalAgentMemory).mockResolvedValue(
    createAgentMemory({
      embedder: {
        embed: async (texts: string[]) =>
          texts.map(() => Float32Array.from([1, 0, 0])),
      },
      storage: new SqlCipherAgentMemoryStorage(app.database),
    }),
  );
  // The phone was never left before the first case.
  expect(app.startupCurrent()).toBe(true);
});
afterAll(() => app.close());

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function scene(run: (f: Fixture) => Promise<void>) {
  const f = await fixture();
  const answer = f.prepare.getMockImplementation()!;
  f.prepare.mockImplementation(async (...input) => {
    const result = await answer(...input);
    if (result.status !== 'answer' || !result.visitQuestions)
      throw new Error('The synthetic model gave no questions.');
    let id = 0;
    return {
      ...result,
      visitQuestions: {
        ...result.visitQuestions,
        review: createInlineVisitReview(
          'overview-synthetic',
          [],
          [first!, second!].map(question => ({
            ...question,
            kind: 'clarification' as const,
            priority: 'routine' as const,
            citations: [],
          })),
          [],
          () => `synthetic-question-${++id}`,
        ),
      },
    };
  });
  // The production save. Only its lazy import is replaced, which Jest cannot run.
  const operations = {
    ...f.props.operations,
    loadAppointment: defaultVisitQuestionRouteOperations.loadAppointment,
    save: (input: Parameters<typeof saveVisitQuestionRoute>[0]) =>
      saveVisitQuestionRoute(input, async () =>
        require('../../agent/visitQuestions/localContext'),
      ),
  };
  const view = await render(<Mounted {...f.props} operations={operations} />);
  try {
    await run(f);
  } finally {
    await view.unmount();
    f.close();
    for (const { id } of await stored())
      await app.records.delete('visit_question', id);
  }
}

const stored = () => app.records.list('visit_question');
const leaveAndReturn = async (f: Fixture, locked: boolean) => {
  await act(async () => {
    app.leave();
    f.phase('background');
  });
  if (locked) {
    await act(async () => {
      app.lock();
      f.protect(false);
    });
    await act(async () => {
      app.unlock();
      f.protect(true);
    });
  }
  await act(async () => {
    app.comeBack();
    f.phase('active');
  });
  expect(app.startupCurrent()).toBe(false);
};
const pressCreate = async () => {
  await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
  await fireEvent.press(screen.getByTestId(create));
};
const save = () => fireEvent.press(screen.getByTestId('inline-visit-save'));
const saved = async (texts: readonly string[]) => {
  await waitFor(async () => expect(await stored()).toHaveLength(texts.length));
  expect((await stored()).map(row => row.questionText)).toEqual(texts);
  expect(await screen.findByText(t('nextVisit.review.saved'))).toBeVisible();
};

describe.each([false, true])('left, with the phone locked: %s', locked => {
  test('before the questions were made, the save works', () =>
    scene(async f => {
      await leaveAndReturn(f, locked);
      await pressCreate();
      await fireEvent.press(await screen.findByTestId('inline-visit-select-0'));
      await save();
      await saved([first!.questionText]);
    }));

  test('while the questions were made, the save works', () =>
    scene(async f => {
      let finish = () => {};
      const answer = f.prepare.getMockImplementation()!;
      f.prepare.mockImplementation(async (...input) => {
        await new Promise<void>(resolve => {
          finish = resolve;
        });
        return answer(...input);
      });
      await pressCreate();
      await waitFor(() => expect(f.prepare).toHaveBeenCalledTimes(1));
      await leaveAndReturn(f, locked);
      await act(async () => finish());
      if (!screen.queryByTestId('inline-visit-select-0')) await pressCreate();
      await fireEvent.press(await screen.findByTestId('inline-visit-select-0'));
      await save();
      await saved([first!.questionText]);
    }));

  test('after the draft appeared, the same draft is saved', () =>
    scene(async f => {
      await pressCreate();
      await fireEvent.press(await screen.findByTestId('inline-visit-select-0'));
      await fireEvent.press(
        screen.getByTestId('next-visit-question-details-0'),
      );
      await fireEvent.changeText(
        await screen.findByTestId('next-visit-question-text-0'),
        edited,
      );
      const shown = JSON.stringify(screen.toJSON());
      await leaveAndReturn(f, locked);
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
      expect(await stored()).toEqual([]);
      await save();
      await saved([edited]);
    }));
});

test('a save on a locked phone stores and reads nothing, and the next one stores each question once', () =>
  scene(async f => {
    await pressCreate();
    await fireEvent.press(await screen.findByTestId('inline-visit-select-0'));
    await fireEvent.press(screen.getByTestId('inline-visit-select-1'));
    await leaveAndReturn(f, false);
    const input = {
      appointment: upcoming,
      questions: [
        {
          ...first!,
          identity: { id: 'synthetic-locked' },
          kind: 'clarification' as const,
          priority: 'routine' as const,
          citations: [],
        },
      ],
      caveats: [],
      expectedSavedQuestions: [],
      resolveSource: () => undefined,
    };
    const shown = JSON.stringify(screen.toJSON());
    await act(async () => {
      app.lock();
      f.protect(false);
    });
    const before = app.statements.length;
    await expect(
      saveVisitQuestionRoute(input, async () =>
        require('../../agent/visitQuestions/localContext'),
      ),
    ).rejects.toThrow('retention owner retired');
    expect(app.statements).toHaveLength(before);
    expect(JSON.stringify(screen.toJSON())).toBe(shown);

    // Pressed before the person unlocks: nothing is stored and the draft stays.
    await save();
    expect(
      await screen.findByText(t('visitQuestions.save.storageFailed')),
    ).toBeVisible();
    expect(screen.getByText(first!.questionText)).toBeVisible();
    await act(async () => {
      app.unlock();
      f.protect(true);
    });
    expect(await stored()).toEqual([]);
    await save();
    await saved([first!.questionText, second!.questionText]);
  }));
