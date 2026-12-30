import '../testSupport/mockVisitSaveOwners';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import {
  countLine,
  problemLines,
  typeInto,
  unsupportedLine,
} from '../testSupport/visitQuestionSaveAssertions';
import {
  button,
  expectButton,
  expectMarks,
  expectSameThroughPhases,
  expectSaved,
  failedLine,
  numbered,
  pendingLine,
  savedLine,
  select,
  settle,
  unnumbered,
} from '../testSupport/visitQuestionSaveFeedback';
import {
  questionTexts,
  type Fixture,
} from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

const three = { earlier: 0, cites: [[1], [2], [3]] } as const;
const two = { earlier: 0, cites: [[1], [2]] } as const;
/** The two surfaces of the card. The question screen has its own review. */
const cards = visitSaveSurfaces.filter(name => name !== 'question screen');

let announce: jest.SpyInstance;
beforeEach(() => {
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {})
    .mockClear();
});
afterEach(() => jest.restoreAllMocks());

const rows = (f: Fixture) => f.records.list('visit_question');
const memories = async (f: Fixture) =>
  (await f.database.execute('SELECT id FROM agent_memory_records')).rows.length;

describe.each(cards)('%s', surface => {
  test.each(visitModelKinds)(
    'says once that the questions were saved, and stores each once: %s',
    async model => {
      await saveGeneratedVisitQuestions({
        ...{ ...three, surface, model },
        async beforeSave() {
          expectMarks(false, false, false);
          expectButton(numbered(3), true);
        },
        async afterSave({ f, save }) {
          expect(await rows(f)).toHaveLength(3);
          expectSaved();
          expectMarks(true, true, true);
          expect(announce.mock.calls).toEqual([[savedLine]]);

          await fireEvent.press(button());
          await settle();
          expect(save).toHaveBeenCalledTimes(1);
          expect(announce).toHaveBeenCalledTimes(1);
        },
      });
    },
  );

  test('stores each question once for two presses in one frame', async () => {
    await saveGeneratedVisitQuestions({
      ...{ ...two, surface },
      async beforeSave(f) {
        const pressed = button();
        await act(async () => {
          pressed.props.onClick({ nativeEvent: {} });
          pressed.props.onClick({ nativeEvent: {} });
        });
        await settle();
        expect(defaultVisitQuestionRouteOperations.save).toHaveBeenCalledTimes(
          1,
        );
        expect(await rows(f)).toHaveLength(2);
        expectSaved();
        // The scene presses once more, for which something has to change.
        await typeInto('text', 0, '수면 변화를 어떻게 설명하면 좋을까요?');
      },
      async afterSave({ f }) {
        expect(await rows(f)).toHaveLength(2);
        expect(announce.mock.calls).toEqual([[savedLine], [savedLine]]);
      },
    });
  });

  test('keeps the line and the marks when the app is left, locked or the card is drawn anew', async () => {
    const expectShownThroughout = watchAppSwitches();
    await saveGeneratedVisitQuestions({
      ...{ ...two, surface },
      async afterSave({ emit, redraw }) {
        if (surface === 'At a Glance')
          await expectShownThroughout([savedLine, questionTexts[0]!], emit);
        else await expectSameThroughPhases(emit);
        await redraw();
        await settle();
        expectSaved();
        expectMarks(true, true);
        expect(announce.mock.calls).toEqual([[savedLine]]);

        await select(0);
        expect(screen.queryByText(savedLine)).toBeNull();
        expectMarks(true, true);
      },
    });
  });

  test('offers a save again only for a change, and counts new and edited questions', async () => {
    const edited = '수면 변화를 어떻게 설명하면 좋을까요?';
    await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: () => select(2),
      async afterSave({ f, press }) {
        expect(await rows(f)).toHaveLength(2);
        expectSaved();
        expectMarks(true, true, false);

        await select(2);
        expect(screen.queryByText(savedLine)).toBeNull();
        expectButton(numbered(1), true);
        await select(2);
        expectButton(unnumbered, false);

        await typeInto('text', 0, edited);
        expectButton(numbered(1), true);
        await typeInto('text', 0, questionTexts[0]!);
        expectButton(unnumbered, false);
        await fireEvent.press(
          screen.getByTestId('next-visit-question-priority-0'),
        );
        expectButton(numbered(1), true);
        await fireEvent.press(
          screen.getByTestId('next-visit-question-priority-0'),
        );
        expectButton(unnumbered, false);

        await fireEvent.press(screen.getByTestId('next-visit-question-down-0'));
        expectButton(unnumbered, true);
        await press();
        expect(
          (await rows(f))
            .sort((a, b) => a.position! - b.position!)
            .map(row => row.questionText),
        ).toEqual([questionTexts[1], questionTexts[0]]);
        expectSaved();

        await select(0);
        expectButton(unnumbered, true);
        await select(0);
        expectButton(unnumbered, false);
      },
    });
  });

  test('marks and stops counting the stored questions of a partly refused save', async () => {
    await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: () =>
        typeInto(
          'text',
          1,
          '심박수 99회/분 기록은 다음 진료에서 어떻게 설명할까요?',
        ),
      async afterSave({ f, press }) {
        const before = await rows(f);
        expect(before).toHaveLength(2);
        const expectPartial = () => {
          expectMarks(true, false, true);
          expect(problemLines(1)).toEqual([unsupportedLine]);
          expect(screen.getByTestId('inline-visit-select-1')).toBeChecked();
          expect(screen.getByText(countLine(1))).toBeVisible();
          expect(screen.queryByText(savedLine)).toBeNull();
          expectButton(numbered(1), true);
        };
        expectPartial();
        await press();
        expectPartial();
        expect(await rows(f)).toEqual(before);

        await select(1);
        expectButton(unnumbered, false);
      },
    });
  });

  test('keeps the selection and the button after a failed save', async () => {
    await saveGeneratedVisitQuestions({
      ...{ ...two, surface },
      beforeSave: f =>
        f.database.execute(
          "CREATE TRIGGER full_disk BEFORE INSERT ON visit_questions BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
        ),
      async afterSave({ f, press }) {
        expect(await rows(f)).toEqual([]);
        expect(screen.getByText(failedLine)).toBeVisible();
        expect(screen.queryByText(savedLine)).toBeNull();
        expectMarks(false, false);
        expectButton(numbered(2), true);
        await f.database.execute('DROP TRIGGER full_disk');
        await press();
        expectSaved();
        expect(screen.queryByText(failedLine)).toBeNull();
      },
    });
  });

  test('keeps the button on until the review memory is stored', async () => {
    await saveGeneratedVisitQuestions({
      ...{ ...two, surface },
      beforeSave: f =>
        f.database.execute(
          "CREATE TRIGGER no_memory BEFORE INSERT ON agent_memory_records BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
        ),
      async afterSave({ f, press, redraw }) {
        const before = await rows(f);
        expect(before).toHaveLength(2);
        expect(await memories(f)).toBe(0);
        expect(announce.mock.calls).toEqual([[pendingLine]]);
        await redraw();
        expect(screen.getByText(pendingLine)).toBeVisible();
        expect(screen.queryByText(savedLine)).toBeNull();
        expectMarks(true, true);
        expectButton(unnumbered, true);

        await f.database.execute('DROP TRIGGER no_memory');
        await press();
        expect(await memories(f)).toBe(1);
        expect(await rows(f)).toEqual(before);
        expect(screen.queryByText(pendingLine)).toBeNull();
        expectSaved();
        expect(announce.mock.calls).toEqual([[pendingLine], [savedLine]]);
      },
    });
  });
});
