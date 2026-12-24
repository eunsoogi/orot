import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  addNight,
  answerDeletion,
  editedRow,
  editedText,
  editQuestion,
  installSavedQuestionSave,
  press,
  pressSave,
  recordChanges,
  savedRows,
  saveRefused,
} from '../../aiFeatures/integration/testSupport/savedQuestionSaveFixture';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import { watchAppSwitches } from './testSupport/overviewAppSwitches';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { questions, read } from './testSupport/visitReplyScripts';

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

describe.each(visitModelKinds)('%s', model => {
  test.each(recordChanges)(
    'saves a new question and keeps the saved one as stored when %s',
    async (_change, seed, change) => {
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
          await expectShownThroughout(
            [before[0]!.questionText, generated],
            emit,
          );
          // Neither the save nor the return asks a model.
          expect(wires).toHaveLength(requests);
        },
      );
    },
  );

  test('saves an edited saved question whose records changed, with its stored sources', async () => {
    await home(
      model,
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

  test('refuses a new question whose own records changed beside a kept one', async () => {
    await home(
      model,
      f => f.save(),
      async ({ f }) => {
        const before = await savedRows(f);
        await addNight(f);
        await pressSave();
        expect(screen.getByText(saveRefused)).toBeVisible();
        expect(await savedRows(f)).toEqual(before);
      },
    );
  });

  test('deletes a deselected saved question only after the person confirms', async () => {
    await home(
      model,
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
});
