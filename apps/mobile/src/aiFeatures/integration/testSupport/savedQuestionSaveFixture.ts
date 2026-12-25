import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { createBoundedVisitQuestionChunkBuilder } from '../../../agent/visitQuestions/boundedEvidenceChunks';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  appointment,
  evidenceSpan,
  oldQuestion,
  sourceRecord,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { installTypedVisitReviewedSave } from './typedVisitReviewedSave';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;

export const saveRefused =
  '질문을 저장하지 못했어요. 예약과 근거를 확인하고 다시 시도해 주세요.';
/** The moment of the save, later than every stored row. */
export const savedLater = '2026-10-07T05:00:00.000Z';
export const editedText = '고친 질문을 진료에서 어떻게 물어볼까요?';

/** One more night in the period that the saved sleep question cites. */
export const addNight = (f: Fixture) =>
  f.records.put('health_observation', {
    ...f.observation,
    id: 'added-night',
    effectiveAt: '2026-10-03T01:10:00Z',
    endedAt: '2026-10-03T01:20:00Z',
    value: { kind: 'text', text: '3' },
  });

/** A saved question over one record excerpt. Its provenance also names a
 * record without an excerpt, which only the stored row still knows. */
export async function putExcerptQuestion(f: Fixture, position = 1) {
  await f.records.put('source_record', sourceRecord as never);
  await f.records.put('evidence_span', evidenceSpan as never);
  await f.records.put('visit_question', {
    ...oldQuestion('excerpt-question', appointment.id),
    provenance: {
      origin: 'derived',
      sourceRecordIds: [appointment.id, 'source-1', 'observation-9'],
    },
    evidenceSpanIds: ['span-1'],
    position,
  } as never);
}

/** What the app does when the person deletes a source: the question stays, and
 * the source is fenced against every new use. */
export const deleteCitedSource = (f: Fixture) =>
  f.records.delete('source_record', 'source-1');

export async function putQuestionThatLostItsSource(f: Fixture) {
  await putExcerptQuestion(f);
  await deleteCitedSource(f);
}

const saveHealthQuestion = (f: Fixture) => f.save();
/** What can happen to the records after a question was saved. */
export const recordChanges = [
  ['its period has a new reading', saveHealthQuestion, addNight],
  [
    'its excerpt is gone',
    putExcerptQuestion,
    (f: Fixture) =>
      f.database.execute("DELETE FROM evidence_spans WHERE id='span-1'"),
  ],
  ['its source was deleted in the app', putExcerptQuestion, deleteCitedSource],
  [
    'its transcript was corrected',
    putExcerptQuestion,
    (f: Fixture) =>
      f.database.execute(
        "INSERT INTO transcript_artifact_staleness VALUES ('t','evidence_span','span-1','a','b','2026-10-01T00:00:00Z')",
      ),
  ],
  [
    'a health record outside its period was deleted',
    saveHealthQuestion,
    async (f: Fixture) => {
      await f.records.put('health_observation', {
        ...healthObservation('old-steps', 'step_count', '2026-06-01T01:00:00Z'),
        value: { kind: 'quantity', amount: 10, unit: 'count' },
      });
      await f.records.delete('health_observation', 'old-steps');
    },
  ],
] as const satisfies readonly (readonly [
  string,
  (f: Fixture) => Promise<unknown>,
  (f: Fixture) => Promise<unknown>,
])[];

/** The production save with real memory over the fixture database. */
export async function installSavedQuestionSave(f: Fixture) {
  const data = createLocalEvidenceData(f.database);
  jest.spyOn(defaultVisitQuestionRouteOperations, 'save');
  const save = installTypedVisitReviewedSave(f.records, appointment, {
    context: {
      buildChunks: createBoundedVisitQuestionChunkBuilder(async () => data),
      readHealthContext: f.read,
      resolveHealthContextWindow: data.resolveHealthContextWindow,
    },
    memory: await f.memory(),
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  return { save, alert };
}

export const savedRows = (f: Fixture) => f.records.list('visit_question');
export const press = (id: string) => fireEvent.press(screen.getByTestId(id));
export async function editQuestion(index: number, ...texts: string[]) {
  await press(`next-visit-question-details-${index}`);
  for (const text of texts)
    await fireEvent.changeText(
      screen.getByTestId(`next-visit-question-text-${index}`),
      text,
    );
}
/** Saves at a later time and waits until the card has settled. */
export async function pressSave() {
  jest.setSystemTime(new Date(savedLater));
  await press('inline-visit-save');
  await settle();
}
/** Moves the first saved question below the next one and saves. */
export async function saveMovedQuestion(f: Fixture) {
  const [row] = await savedRows(f);
  await press('next-visit-question-details-0');
  await press('next-visit-question-down-0');
  await pressSave();
  const after = await savedRows(f);
  expect(after).toHaveLength(2);
  expect(after).toContainEqual({ ...row!, position: 2 });
}
export const settle = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });

/** The person answers the one question about a permanent deletion. */
export async function answerDeletion(
  alert: jest.SpyInstance,
  style: 'cancel' | 'destructive',
) {
  expect(alert).toHaveBeenCalledTimes(1);
  const [title, , buttons] = alert.mock.calls[0]!;
  expect(title).toBe('제외한 질문을 영구 삭제할까요?');
  alert.mockClear();
  await act(async () =>
    buttons
      .find((button: { style: string }) => button.style === style)
      .onPress(),
  );
  await settle();
}

/** The stored row after an edit: new words and save times, nothing else. */
export const editedRow = (row: object, change: object) => ({
  ...row,
  ...change,
  recordedAt: expect.stringMatching(/^2026-10-07T05:/),
  ingestedAt: expect.stringMatching(/^2026-10-07T05:/),
  reviewState: {
    status: 'reviewed',
    reviewerId: 'local-user',
    reviewedAt: expect.stringMatching(/^2026-10-07T05:/),
  },
});
