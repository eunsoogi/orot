import '../testSupport/mockVisitSaveOwners';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { visitModelKinds } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { addNight } from '../testSupport/savedQuestionSaveFixture';
import {
  deleteEarlierAnswer,
  noteCitedBefore,
  rememberNote,
  rewriteAppointment,
  symptomCitedBefore,
} from '../testSupport/visitQuestionSaveChanges';
import { putEarlierAnswers } from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';
import { pairRows } from '../../../../test-support/pairRows';

type Scene = Parameters<typeof saveGeneratedVisitQuestions>[0];
type Causes = readonly (readonly [string, Omit<Scene, 'surface' | 'model'>])[];

const read = (name: string, args: object) => ({ calls: [{ name, args }] });
/** Opens the source that the model saw last, by the ID it was shown. */
const follow = (name: string) => (sent: string) => {
  const ids = [
    ...sent.replace(/\\+"/gu, '"').matchAll(/"evidenceId":"(e\d+)"/gu),
  ];
  return read(name, { evidenceId: ids.at(-1)![1] });
};
const note = '합성 아침 진료를 선호합니다';

/** One question over sources that a person has no reason to doubt. */
const causes: Causes = [
  [
    'it cites a remembered note',
    {
      ...{ earlier: 0, searches: 0, cites: [[1, 4]] },
      beforeCreate: () => rememberNote(note),
      reads: [read(appDataReads.memory, { query: '아침 진료' })],
    },
  ],
  [
    'it cites a record opened through an earlier AI answer',
    {
      ...{ earlier: 0, cites: [[5]] },
      beforeCreate: async (f, artifacts) =>
        putEarlierAnswers(artifacts, 1, [await symptomCitedBefore(f)]),
      reads: [follow(appDataReads.personalSource)],
    },
  ],
  [
    'it cites a note opened through an earlier AI answer',
    {
      ...{ earlier: 0, cites: [[5]] },
      beforeCreate: async (f, artifacts) => {
        await rememberNote(note);
        await putEarlierAnswers(artifacts, 1, [await noteCitedBefore(f)]);
      },
      reads: [follow(appDataReads.memorySource)],
    },
  ],
  [
    'it cites both copies of an AI result that was read twice',
    {
      ...{ earlier: 1, cites: [[4, 5]] },
      reads: [read(appDataReads.conversation, { query: '이전' })],
    },
  ],
  [
    'its period got a new row',
    { ...{ earlier: 0, cites: [[1]] }, beforeSave: f => addNight(f) },
  ],
  [
    'calendar sync wrote the same visit again',
    { ...{ earlier: 0, cites: [[1]] }, beforeSave: f => rewriteAppointment(f) },
  ],
  [
    'an AI result that was only read is gone',
    { ...{ earlier: 2, cites: [[1]] }, beforeSave: deleteEarlierAnswer },
  ],
];

/** The question is stored with its sources and a new launch still shows it. */
async function expectSaved(scene: Scene) {
  const { rows, restored } = await saveGeneratedVisitQuestions(scene);
  expect(rows).toHaveLength(1);
  if (restored.status !== 'ready') throw new Error(restored.status);
  expect(restored.questions.map(question => question.questionText)).toEqual([
    rows[0]!.questionText,
  ]);
}

// At a Glance runs once for each model below, 'account' included.
const otherSurfaces = visitSaveSurfaces.filter(name => name !== 'At a Glance');
test.each(
  pairRows(otherSurfaces, causes).map(
    ([surface, cause]) => [surface, ...cause] as const,
  ),
)('%s: saves a question when %s', (surface, _cause, scene) =>
  expectSaved({ surface, ...scene }),
);

test.each(
  pairRows(visitModelKinds, causes).map(
    ([model, cause]) => [model, ...cause] as const,
  ),
)('%s: saves a question when %s', (model, _cause, scene) =>
  expectSaved({ surface: 'At a Glance', model, ...scene }),
);
