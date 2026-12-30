import '../testSupport/mockVisitSaveOwners';
import { screen } from '@testing-library/react-native';
import {
  healthContextRevision,
  parseHealthContextScope,
} from '../../../healthEvidence/healthContext/scope';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import {
  changedLine,
  countLine,
  problemLines,
} from '../testSupport/visitQuestionSaveAssertions';
import {
  putHeartRate,
  questionTexts,
  type Fixture,
} from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';
import { pairRows } from '../../../../test-support/pairRows';

type Scene = Parameters<typeof saveGeneratedVisitQuestions>[0];
type Place = Pick<Scene, 'surface' | 'model'>;

const dated = '10월 1일 심박수 기록은 다음 진료에서 어떻게 설명할까요?';
/** The period names October 1 also without a record on it. */
const scene = {
  ...{ earlier: 0, cites: [[2]], texts: [dated] },
  beforeCreate: (f: Fixture) =>
    putHeartRate(f, 'later', 65, '2026-10-04T01:00:00Z'),
} as const;
const deleteDay = (f: Fixture) =>
  f.records.delete('health_observation', 'heart-rate');

const deletions: readonly (readonly [string, Partial<Scene>])[] = [
  ['was deleted before the save', { beforeSave: deleteDay }],
  [
    'was deleted during the save',
    {
      async beforeSave(f) {
        const transaction = f.records.transaction.bind(f.records);
        jest
          .spyOn(f.records, 'transaction')
          .mockImplementationOnce(async run => {
            await deleteDay(f);
            return transaction(run);
          });
      },
    },
  ],
  [
    'was deleted and only the reason names it',
    {
      texts: [questionTexts[1]!],
      rationale: '10월 1일 기록을 의료진과 함께 확인할 수 있어요.',
      beforeSave: deleteDay,
    },
  ],
  [
    'was deleted from a period that was read by week',
    { detail: 'weekly', beforeSave: deleteDay },
  ],
];

async function expectRefused(place: Place, change: Partial<Scene>) {
  const { rows } = await saveGeneratedVisitQuestions({
    ...{ ...scene, ...place, ...change },
    async afterSave() {
      expect(problemLines(0)).toEqual([changedLine]);
      expect(screen.getByText(countLine(1))).toBeVisible();
    },
  });
  expect(rows).toEqual([]);
}

/** A new row keeps the question, with the period as the generation read it. */
async function expectSavedAsGenerated(place: Place) {
  let current = '';
  let generated = '';
  const { rows } = await saveGeneratedVisitQuestions({
    ...{ ...scene, ...place },
    beforeSave: f => putHeartRate(f, 'synced', 90, '2026-10-03T01:00:00Z'),
    async afterSave({ f, save }) {
      const [citation] = save.mock.calls[0][0].questions[0].citations;
      generated = citation.evidenceRevision;
      const scope = parseHealthContextScope(citation.locator)!;
      current = healthContextRevision(
        scope,
        await f.read(scope.window, [scope.topic]),
      );
    },
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.healthContextSources).toMatchObject([
    { revision: generated },
  ]);
  expect(current).not.toBe(generated);
}

test.each(
  pairRows(visitSaveSurfaces, deletions).map(
    ([surface, deletion]) => [surface, ...deletion] as const,
  ),
)(
  '%s: refuses a question when the record of the day it names %s',
  (surface, _how, change) => expectRefused({ surface }, change),
);

describe.each(visitSaveSurfaces)('%s', surface => {
  test('saves a question that names a day with a record after a new row, over the period as generated', () =>
    expectSavedAsGenerated({ surface }));
});

describe.each(visitModelKinds)('%s', model => {
  const place = { surface: 'At a Glance', model } as const;
  test('refuses a question when the record of the day it names was deleted', () =>
    expectRefused(place, { beforeSave: deleteDay }));
  test('saves it after a new row, over the period as generated', () =>
    expectSavedAsGenerated(place));
});
