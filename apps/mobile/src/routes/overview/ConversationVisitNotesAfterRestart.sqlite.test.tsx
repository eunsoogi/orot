// Synthetic data and model replies only: the read-only card of new questions
// that were not saved, in a conversation that is opened again after a restart.
import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  documentNotice,
  expectLinesInOrder,
  mealNotice,
  photoNotice,
  shownTimes,
} from '../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { evidenceCaveatCopy } from '../../nextVisitQuestions/copy';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import {
  cloud,
  joinedScreen,
  onDevice,
  selectModel,
} from '../../ragConversation/testSupport/joinedScreenFixture';
import { conversationProcess } from '../../storage/conversationSessionStarts';
import { saveTurn } from '../../storage/testSupport/joinedConversationFixture';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import { watchAppSwitches } from './testSupport/overviewAppSwitches';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { expectVisitAfterRestart } from './testSupport/overviewVisitRestart';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { questions, read } from './testSupport/visitReplyScripts';

jest.mock('../../memory/openSavedGeneratedReportReferences');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
  ),
);
jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));
// The run itself is real. Its result gains two notices, and the text that the
// question cites becomes an imported document without an exam date.
jest.mock('../../aiFeatures/integration/visitQuestionsRouteResult', () => {
  const actual = jest.requireActual(
    '../../aiFeatures/integration/visitQuestionsRouteResult',
  );
  return {
    ...actual,
    visitRouteGenerationResult: (...args: unknown[]) =>
      require('./testSupport/notedVisitGeneration').withSyntheticNotes(
        actual.visitRouteGenerationResult(...args),
      ),
  };
});
// A turn of another app version is written with its own value from the start:
// changing a stored turn later withdraws it.
let mockOtherVersion:
  { readonly visitQuestionGeneration?: unknown } | undefined;
jest.mock('../../ragConversation/conversationVisitQuestionGeneration', () => {
  const actual = jest.requireActual(
    '../../ragConversation/conversationVisitQuestionGeneration',
  );
  return {
    ...actual,
    visitQuestionGenerationField: (generation: unknown) =>
      mockOtherVersion ?? actual.visitQuestionGenerationField(generation),
  };
});

const generated = '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';
const divider = '여기부터 새 세션이에요. 이전 대화는 요약과 기억으로 이어져요.';
const caveat = evidenceCaveatCopy.incomplete_coverage;
type Scene = Parameters<
  NonNullable<Parameters<typeof pressCreateVisitQuestions>[0]['afterCreate']>
>[0];

const priorState = AppState.currentState;
const knownProcess = conversationProcess.id;
beforeAll(installFingerprint);
beforeEach(() => {
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = priorState;
  conversationProcess.id = knownProcess;
  mockOtherVersion = undefined;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const storedTurns = async ({ f }: Scene) =>
  (
    await f.database.execute(
      'SELECT id, result_json FROM conversation_artifacts ORDER BY id',
    )
  ).rows;

/** Makes one question from records with a stated gap, restarts and runs the
 * check on the reopened conversation. No stored turn may change by it. */
const afterRestart = (
  model: (typeof visitModelKinds)[number],
  whileShown: (scene: Scene) => Promise<unknown>,
) =>
  pressCreateVisitQuestions({
    model,
    savedQuestion: true,
    records: 'gap',
    replies: [read, questions()],
    async afterCreate(scene) {
      const stored = await storedTurns(scene);
      expect(stored).toHaveLength(1);
      await expectVisitAfterRestart(scene, {
        home: [scene.f.question.questionText],
        conversation: [generated],
        whileShown: () => whileShown(scene),
      });
      expect(await storedTurns(scene)).toEqual(stored);
    },
  });

test.each(visitModelKinds)(
  'shows the document mark and the caveat on the card, and each notice once in the message: %s',
  async model => {
    const expectShownThroughout = watchAppSwitches();
    await afterRestart(model, async ({ emit }) => {
      const lines = [generated, documentNotice, caveat];
      expectLinesInOrder(lines);
      // The answer text above the card already holds both notices.
      const tree = JSON.stringify(screen.toJSON());
      for (const notice of [photoNotice, mealNotice]) {
        expect(shownTimes(notice)).toBe(1);
        expect(tree.indexOf(notice)).toBeLessThan(tree.indexOf(generated));
      }
      expect(
        screen.queryByTestId('next-visit-caveat-truncated_results'),
      ).toBeNull();
      expect(screen.queryByTestId('inline-visit-save')).toBeNull();
      await expectShownThroughout(lines, emit);
    });
  },
);

test.each([
  ['the same conversation', [onDevice]],
  ['a conversation of another model', [onDevice, cloud]],
])(
  'keeps the card with its notes above the divider of a new session in %s',
  async (_name, options) => {
    const expectShownThroughout = watchAppSwitches();
    await pressCreateVisitQuestions({
      model: 'account',
      records: 'gap',
      replies: [read, questions()],
      async afterCreate(scene) {
        const { f, storage, leave, emit } = scene;
        const [stored] = await storedTurns(scene);
        await leave();
        conversationProcess.id += '+';
        jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
          ...withUnownedBookmarkCatalogFixture(storage),
          isCurrentDatabase: () => true,
        });
        const card = [generated, documentNotice, caveat];
        const expectOnce = () => {
          for (const line of [...card, photoNotice, mealNotice])
            expect(shownTimes(line)).toBe(1);
        };
        const later = (minutes: number) =>
          new Date(Date.parse(now) + minutes * 60_000).toISOString();

        const opened = await joinedScreen(f.database, onDevice).mount();
        await screen.findByText(generated);
        expectLinesInOrder(card);
        expectOnce();
        expect(screen.queryByText(divider)).toBeNull();
        await opened.unmount();

        let session = '';
        for (const [index, option] of options.entries())
          session = (
            await selectModel(storage, option, `next-${index}`, later(index))
          ).id;
        await saveTurn(storage, session, 'next', later(5));
        const again = await joinedScreen(f.database, options.at(-1)).mount();
        await screen.findByText('Answer next');
        await screen.findByText(generated);
        const lines = [...card, divider, 'Answer next'];
        expectLinesInOrder(lines);
        expectOnce();
        await expectShownThroughout(lines, emit);
        expect(await storedTurns(scene)).toContainEqual(stored);
        await again.unmount();
      },
    });
  },
);

test('shows a notice on the card that the answer text does not hold', async () => {
  const otherNotice = '합성 사진 2장을 반영하지 못했어요.';
  mockOtherVersion = {
    visitQuestionGeneration: {
      version: 1,
      caveats: ['incomplete_coverage'],
      notices: [photoNotice, otherNotice],
    },
  };
  await afterRestart('account', async () => {
    expectLinesInOrder([generated, documentNotice, otherNotice, caveat]);
    expect(shownTimes(otherNotice)).toBe(1);
  });
});

test.each([
  ['made before the notes were stored', {}],
  ['with damaged notes', { version: 1, caveats: 'incomplete_coverage' }],
  ['with an unknown kind of caveat', { version: 1, caveats: ['later'] }],
  ['of an unknown version', { version: 2, caveats: ['incomplete_coverage'] }],
])(
  'keeps the questions of a turn %s, without caveats',
  async (_name, value) => {
    mockOtherVersion =
      'version' in value ? { visitQuestionGeneration: value } : {};
    await afterRestart('account', async scene => {
      const [row] = await storedTurns(scene);
      expect(JSON.parse(row!.result_json as string)).toMatchObject(
        mockOtherVersion!,
      );
      // The mark follows from the stored citation and needs no stored note.
      expectLinesInOrder([generated, documentNotice]);
      expect(screen.queryByTestId('next-visit-caveats')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });
  },
);
