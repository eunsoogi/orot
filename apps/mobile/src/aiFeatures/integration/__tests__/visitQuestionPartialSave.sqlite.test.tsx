import '../testSupport/mockVisitSaveOwners';
import { screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import {
  changedLine,
  countLine,
  deletedLine,
  generalRefusal,
  problemLines,
  saveButton,
  screenSourceChanged,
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

type Refusal = readonly [
  change: string,
  texts: readonly string[],
  beforeSave: (f: Fixture) => Promise<unknown>,
  line: string,
];
const refusals: readonly Refusal[] = [
  [
    'the source was deleted',
    questionTexts,
    (f: Fixture) => f.records.delete('health_observation', 'heart-rate'),
    deletedLine,
  ],
  [
    'the quoted value changed',
    quotingTexts,
    (f: Fixture) => changeHeartRate(f, 88),
    changedLine,
  ],
];

/** The second of three questions is refused, the other two are saved. */
async function saveTwoOfThree(
  scene: Pick<
    Parameters<typeof saveGeneratedVisitQuestions>[0],
    'surface' | 'model'
  >,
  [, texts, beforeSave, line]: Refusal,
) {
  const expectShownThroughout = watchAppSwitches();
  const { rows, restored } = await saveGeneratedVisitQuestions({
    ...{ ...scene, ...three, texts, beforeSave },
    async afterSave({ f, press, emit }) {
      const kept = [texts[0], texts[2]];
      expect(await stored(f)).toEqual(kept);
      expect([0, 1, 2].map(problemLines)).toEqual([[], [line], []]);
      expect(screen.getByText(countLine(1))).toBeVisible();
      expect(screen.queryByText(generalRefusal)).toBeNull();
      if (scene.surface === 'question screen')
        expect(screen.getByText(screenSourceChanged)).toBeVisible();
      else
        for (const index of [0, 1, 2])
          expect(
            screen.getByTestId(`inline-visit-select-${index}`),
          ).toBeChecked();
      // The card in Conversation listens to no app phase at all.
      if (scene.surface === 'At a Glance')
        await expectShownThroughout([texts[1]!, line, countLine(1)], emit);
      expect(announce.mock.calls).toEqual([[countLine(1)]]);

      // The refused question is still there to save, and nothing is stored twice.
      const before = await f.records.list('visit_question');
      await press();
      expect(await f.records.list('visit_question')).toEqual(before);
      expect(problemLines(1)).toEqual([line]);
      expect(announce).toHaveBeenCalledTimes(2);

      // New words do not bring a deleted record back.
      if (line !== deletedLine) return;
      const reworded = '심박수 기록을 다음 진료에서 어떻게 이야기할까요?';
      await typeInto('text', 1, reworded);
      expect(problemLines(1)).toEqual([line]);
      await press();
      expect(problemLines(1)).toEqual([line]);
      expect(screen.getByDisplayValue(reworded)).toBeVisible();
      expect(await f.records.list('visit_question')).toEqual(before);
    },
  });
  expect(rows).toHaveLength(2);
  if (restored.status !== 'ready') throw new Error(restored.status);
  expect(restored.questions).toHaveLength(2);
}

// At a Glance runs once for each model below, 'account' included.
const otherSurfaces = visitSaveSurfaces.filter(name => name !== 'At a Glance');
// The only row that rewords a question with a deleted source on this screen.
const deletedOnScreen = ['question screen', refusals[0]!] as const;
test.each(
  [...pairRows(otherSurfaces, refusals), deletedOnScreen].map(
    ([surface, refusal]) => [surface, ...refusal] as const,
  ),
)('%s: saves the other questions when %s', (surface, ...refusal) =>
  saveTwoOfThree({ surface }, refusal),
);

describe.each(visitSaveSurfaces)('%s', surface => {
  test('stores nothing when the only question is refused, and keeps it', async () => {
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ surface, earlier: 0, cites: [[2]], texts: [quoted] },
      beforeSave: f => changeHeartRate(f, 88),
      async afterSave() {
        expect(problemLines(0)).toEqual([changedLine]);
        expect(screen.getByText(countLine(1))).toBeVisible();
      },
    });
    expect(rows).toEqual([]);
  });

  test('names a typed value that the records do not hold, and saves the corrected text', async () => {
    const typed = '심박수 99회/분 기록은 다음 진료에서 어떻게 설명할까요?';
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ ...three, surface },
      beforeSave: () => typeInto('text', 1, typed),
      async afterSave({ f, press }) {
        expect(await stored(f)).toEqual([questionTexts[0], questionTexts[2]]);
        expect(problemLines(1)).toEqual([unsupportedLine]);
        expect(screen.getByDisplayValue(typed)).toBeVisible();
        expect(screen.queryByText(screenSourceChanged)).toBeNull();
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
        ? screenSourceChanged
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
        expect(screen.queryByText(screenSourceChanged)).toBeNull();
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
  pairRows(visitModelKinds, refusals).map(
    ([model, refusal]) => [model, ...refusal] as const,
  ),
)('%s: saves the other questions when %s', (model, ...refusal) =>
  saveTwoOfThree({ surface: 'At a Glance', model }, refusal),
);
