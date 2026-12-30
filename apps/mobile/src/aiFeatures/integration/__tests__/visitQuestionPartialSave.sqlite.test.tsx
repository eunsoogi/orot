import '../testSupport/mockVisitSaveOwners';
import { fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import {
  countLine,
  generalRefusal,
  problemLines,
  saveButton,
  screenVisitChanged,
  typeInto,
  unsupportedLine,
} from '../testSupport/visitQuestionSaveAssertions';
import {
  changeHeartRate,
  rewriteAppointment,
} from '../testSupport/visitQuestionSaveChanges';
import {
  questionTexts,
  type Fixture,
} from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';
import { pairRows } from '../../../../test-support/pairRows';

const quoted = '심박수 71회/분 기록은 다음 진료에서 어떻게 설명할까요?';
const quotingTexts = [questionTexts[0]!, quoted, questionTexts[2]!];
/** Three questions with one source each. */
const three = { earlier: 0, cites: [[1], [2], [3]] } as const;

let announce: jest.SpyInstance;
beforeEach(() => {
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {})
    .mockClear();
});
afterEach(() => jest.restoreAllMocks());

const stored = async (f: Fixture) =>
  (await f.records.list('visit_question'))
    .sort((a, b) => a.position! - b.position!)
    .map(row => row.questionText);

const typed = '심박수 99회/분 기록은 다음 진료에서 어떻게 설명할까요?';
const recordChanges = [
  [
    'the source was deleted',
    (f: Fixture) => f.records.delete('health_observation', 'heart-rate'),
  ],
  ['the quoted value changed', (f: Fixture) => changeHeartRate(f, 88)],
] as const;
type Place = Pick<
  Parameters<typeof saveGeneratedVisitQuestions>[0],
  'surface' | 'model'
>;

/** What the questions were written from may change before the person saves. */
async function saveAllThree(
  place: Place,
  beforeSave: (f: Fixture) => Promise<unknown>,
) {
  const { rows, restored } = await saveGeneratedVisitQuestions({
    ...{ ...place, ...three, texts: quotingTexts, beforeSave },
    async afterSave({ f }) {
      expect(await stored(f)).toEqual(quotingTexts);
      expect([0, 1, 2].flatMap(problemLines)).toEqual([]);
      expect(screen.queryByText(screenVisitChanged)).toBeNull();
      expect(screen.queryByText(generalRefusal)).toBeNull();
    },
  });
  expect(rows).toHaveLength(3);
  if (restored.status !== 'ready') throw new Error(restored.status);
  expect(restored.questions).toHaveLength(3);
}

/** The second of three questions is refused, the other two are saved. */
async function saveTwoOfThree(place: Place) {
  const expectShownThroughout = watchAppSwitches();
  const { rows, restored } = await saveGeneratedVisitQuestions({
    ...{ ...place, ...three },
    beforeSave: () => typeInto('text', 1, typed),
    async afterSave({ f, press, emit }) {
      expect(await stored(f)).toEqual([questionTexts[0], questionTexts[2]]);
      expect([0, 1, 2].map(problemLines)).toEqual([[], [unsupportedLine], []]);
      expect(screen.getByText(countLine(1))).toBeVisible();
      expect(screen.queryByText(generalRefusal)).toBeNull();
      if (place.surface !== 'question screen')
        for (const index of [0, 1, 2])
          expect(
            screen.getByTestId(`inline-visit-select-${index}`),
          ).toBeChecked();
      // The card in Conversation listens to no app phase at all.
      if (place.surface === 'At a Glance')
        await expectShownThroughout([unsupportedLine, countLine(1)], emit);
      expect(announce.mock.calls).toEqual([[countLine(1)]]);

      // The refused question is still there to save, and nothing is stored twice.
      const before = await f.records.list('visit_question');
      await press();
      expect(await f.records.list('visit_question')).toEqual(before);
      expect(problemLines(1)).toEqual([unsupportedLine]);
      expect(announce).toHaveBeenCalledTimes(2);
    },
  });
  expect(rows).toHaveLength(2);
  if (restored.status !== 'ready') throw new Error(restored.status);
  expect(restored.questions).toHaveLength(2);
}

// At a Glance runs once for each model below, 'account' included.
const otherSurfaces = visitSaveSurfaces.filter(name => name !== 'At a Glance');
// The paired rows leave this combination out.
const deletedOnScreen = ['question screen', recordChanges[0]] as const;
test.each(
  [...pairRows(otherSurfaces, recordChanges), deletedOnScreen].map(
    ([surface, change]) => [surface, ...change] as const,
  ),
)('%s: saves every question when %s', (surface, _how, change) =>
  saveAllThree({ surface }, change),
);
test.each(otherSurfaces)(
  '%s: saves the other questions when one is refused',
  surface => saveTwoOfThree({ surface }),
);

describe.each(visitSaveSurfaces)('%s', surface => {
  test('stores nothing when the only question is refused, and keeps it', async () => {
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ surface, earlier: 0, cites: [[2]], texts: [quoted] },
      beforeSave: () => typeInto('text', 0, typed),
      async afterSave() {
        expect(problemLines(0)).toEqual([unsupportedLine]);
        expect(screen.getByText(countLine(1))).toBeVisible();
      },
    });
    expect(rows).toEqual([]);
  });

  test('names a typed value that the records do not hold, and saves the corrected text', async () => {
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: () => typeInto('text', 1, typed),
      async afterSave({ f, press }) {
        expect(await stored(f)).toEqual([questionTexts[0], questionTexts[2]]);
        expect(problemLines(1)).toEqual([unsupportedLine]);
        expect(screen.getByDisplayValue(typed)).toBeVisible();
        expect(screen.queryByText(screenVisitChanged)).toBeNull();
        // The text is still the refused one.
        await fireEvent.press(
          screen.getByTestId('next-visit-question-priority-1'),
        );
        expect(problemLines(1)).toEqual([unsupportedLine]);
        await typeInto('text', 1, quoted);
        expect(problemLines(1)).toEqual([]);
        await press();
        expect(await stored(f)).toEqual(quotingTexts);
      },
    });
    expect(rows).toHaveLength(3);
  });

  test.each([
    ['moved to another hour', { effectiveAt: '2026-11-01T11:00:00+09:00' }],
    ['got another place', { clinicLabel: '합성 다른 병원' }],
    ['is no longer confirmed', { status: 'cancelled' }],
  ])('saves nothing when the visit %s', async (_change, change) => {
    const line =
      surface === 'question screen'
        ? screenVisitChanged
        : '진료 일정이 바뀌었어요. 일정을 확인하고 질문을 다시 준비해 주세요.';
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: f => rewriteAppointment(f, change),
      async afterSave() {
        expect(screen.getByText(line)).toBeVisible();
        expect([0, 1, 2].flatMap(problemLines)).toEqual([]);
        expect(screen.queryByText(generalRefusal)).toBeNull();
        expect(announce).toHaveBeenCalledTimes(1);
      },
    });
    expect(rows).toEqual([]);
  });

  test('says that storage failed, and saves on the next try', async () => {
    const line =
      surface === 'question screen'
        ? '질문을 저장하지 못했어요. 수정 내용은 남아 있어요.'
        : '질문을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: f =>
        f.database.execute(
          "CREATE TRIGGER full_disk BEFORE INSERT ON visit_questions BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
        ),
      async afterSave({ f, press }) {
        expect(await stored(f)).toEqual([]);
        expect(screen.getByText(line)).toBeVisible();
        expect(screen.queryByText(screenVisitChanged)).toBeNull();
        expect(screen.queryByText(generalRefusal)).toBeNull();
        expect(announce.mock.calls).toEqual([[line]]);
        expect(screen.getByTestId(saveButton(surface))).toBeEnabled();
        await f.database.execute('DROP TRIGGER full_disk');
        await press();
      },
    });
    expect(rows).toHaveLength(3);
  });
});

test.each(
  pairRows(visitModelKinds, recordChanges).map(
    ([model, change]) => [model, ...change] as const,
  ),
)('%s: saves every question when %s', (model, _how, change) =>
  saveAllThree({ surface: 'At a Glance', model }, change),
);
test.each(visitModelKinds)(
  '%s: saves the other questions when one is refused',
  model => saveTwoOfThree({ surface: 'At a Glance', model }),
);
