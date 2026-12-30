import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  addNight,
  answerDeletion,
  deleteCitedSource,
  editedRow,
  editedText,
  editQuestion,
  installSavedQuestionSave,
  press,
  pressSave,
  putExcerptQuestion,
  putQuestionThatLostItsSource,
  recordChanges,
  saveMovedQuestion,
  savedRows,
  saveRefused,
} from '../../aiFeatures/integration/testSupport/savedQuestionSaveFixture';
import {
  countLine,
  deletedLine,
  problemLines,
} from '../../aiFeatures/integration/testSupport/visitQuestionSaveAssertions';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import { watchAppSwitches } from './testSupport/overviewAppSwitches';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { questions, read } from './testSupport/visitReplyScripts';
import { pairRows } from '../../../test-support/pairRows';

jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));

const generated = '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';
const priorState = AppState.currentState;
beforeEach(() => {
  installFingerprint();
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

type Input = Parameters<typeof pressCreateVisitQuestions>[0];
type Scene = Parameters<NonNullable<Input['afterCreate']>>[0];

/** At a Glance with one saved question (0) and one new question (1), selected. */
const home = (
  model: Input['model'],
  beforeCreate: Input['beforeCreate'],
  review: (
    scene: Scene & Awaited<ReturnType<typeof installSavedQuestionSave>>,
  ) => Promise<void>,
) =>
  pressCreateVisitQuestions({
    model,
    replies: [read, questions()],
    beforeCreate,
    async afterCreate(scene) {
      await visitCard.generated(generated);
      const ports = await installSavedQuestionSave(scene.f);
      await press('inline-visit-select-1');
      await review({ ...scene, ...ports });
    },
  });

test.each(
  pairRows(visitModelKinds, recordChanges).map(
    ([model, [name, seed, change]]) => [model, name, seed, change] as const,
  ),
)(
  '%s saves a new question and keeps the saved one as stored when %s',
  async (model, _change, seed, change) => {
    const expectShownThroughout = watchAppSwitches();
    await home(
      model,
      async f => {
        await seed(f);
        await change(f);
      },
      async ({ f, alert, wires, emit }) => {
        const before = await savedRows(f);
        expect(before).toHaveLength(1);
        const requests = wires.length;
        await pressSave();
        expect(screen.queryByText(saveRefused)).toBeNull();
        expect(alert).not.toHaveBeenCalled();
        const after = await savedRows(f);
        expect(after).toHaveLength(2);
        expect(after).toContainEqual(before[0]);
        expect(after.map(row => row.questionText)).toContain(generated);
        await expectShownThroughout([before[0]!.questionText, generated], emit);
        // Neither the save nor the return asks a model.
        expect(wires).toHaveLength(requests);
      },
    );
  },
);

// What a save keeps does not depend on the model that wrote the new question.
test('saves an edited saved question whose records changed, with its stored sources', async () => {
  await home(
    'anthropic-api',
    async f => {
      await f.save();
      await addNight(f);
    },
    async ({ f, alert }) => {
      const [before] = await savedRows(f);
      await editQuestion(0, editedText);
      await pressSave();
      expect(screen.queryByText(saveRefused)).toBeNull();
      expect(alert).not.toHaveBeenCalled();
      const after = await savedRows(f);
      expect(after).toHaveLength(2);
      expect(after).toContainEqual(
        editedRow(before!, { questionText: editedText }),
      );
    },
  );
});

test('saves a rewritten and more important question whose source was deleted', async () => {
  await home(
    'gemini-api',
    putQuestionThatLostItsSource,
    async ({ f, alert }) => {
      const [before] = await savedRows(f);
      await editQuestion(0, editedText);
      await fireEvent.changeText(
        screen.getByTestId('next-visit-question-rationale-0'),
        '고친 이유를 함께 볼 수 있어요.',
      );
      await press('next-visit-question-priority-0');
      await pressSave();
      expect(screen.queryByText(saveRefused)).toBeNull();
      expect(alert).not.toHaveBeenCalled();
      const after = await savedRows(f);
      expect(after).toHaveLength(2);
      expect(after).toContainEqual(
        editedRow(before!, {
          questionText: editedText,
          rationale: '고친 이유를 함께 볼 수 있어요.',
          priority: 'important',
        }),
      );
    },
  );
});

test('moves a question whose source was deleted', async () => {
  await home(
    'openai-api-responses',
    putQuestionThatLostItsSource,
    async ({ f, alert }) => {
      await saveMovedQuestion(f);
      expect(screen.queryByText(saveRefused)).toBeNull();
      expect(alert).not.toHaveBeenCalled();
    },
  );
});

test('moves a question whose source was deleted after an earlier one is removed', async () => {
  await home(
    'account',
    async f => {
      await f.save();
      await putExcerptQuestion(f, 2);
      await deleteCitedSource(f);
    },
    async ({ f, alert }) => {
      const kept = (await savedRows(f)).find(
        row => row.id === 'excerpt-question',
      )!;
      // The two saved questions come first, so the new one is the third.
      await press('inline-visit-select-1');
      await press('inline-visit-select-2');
      await press('inline-visit-select-0');
      await pressSave();
      await answerDeletion(alert, 'destructive');
      expect(screen.queryByText(saveRefused)).toBeNull();
      expect(await savedRows(f)).toContainEqual({ ...kept, position: 1 });
    },
  );
});

test('refuses a new question whose own records are gone beside a kept one', async () => {
  await home(
    'private-cloud',
    f => f.save(),
    async ({ f }) => {
      const before = await savedRows(f);
      await f.records.delete('health_observation', f.observation.id);
      await pressSave();
      expect(screen.queryByText(saveRefused)).toBeNull();
      expect([0, 1].map(problemLines)).toEqual([[], [deletedLine]]);
      expect(screen.getByText(countLine(1))).toBeVisible();
      expect(await savedRows(f)).toEqual(before);
    },
  );
});

test('deletes a deselected saved question only after the person confirms', async () => {
  await home(
    'on-device',
    async f => {
      await f.save();
      await addNight(f);
    },
    async ({ f, alert }) => {
      const before = await savedRows(f);
      await press('inline-visit-select-0');
      await pressSave();
      expect(await savedRows(f)).toEqual(before);
      await answerDeletion(alert, 'cancel');
      expect(await savedRows(f)).toEqual(before);
      await pressSave();
      await answerDeletion(alert, 'destructive');
      expect((await savedRows(f)).map(row => row.questionText)).toEqual([
        generated,
      ]);
    },
  );
});
