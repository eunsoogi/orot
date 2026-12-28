import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { deletePreparedVisitQuestions } from '../../../storage/deletePreparedVisitQuestions';
import { visitQuestionRemovalsSettled } from '../../../storage/visitQuestionRemovalLog';
import { appointment } from '../testSupport/persistenceFixtures';
import {
  everyRead,
  pastRecord,
  usable,
  withReviewMemory,
  type ReviewMemoryScene,
} from '../testSupport/reviewMemoryScene';
import { saveSecondQuestion } from '../testSupport/reviewOverResults';

async function expectPast(
  s: ReviewMemoryScene,
  text: string,
  ...earlier: string[]
) {
  await visitQuestionRemovalsSettled();
  expect(await s.aiReads()).toEqual(everyRead());
  const listed = await s.listed();
  expect(listed).toHaveLength(1 + earlier.length);
  expect(listed).toEqual(
    expect.arrayContaining([...earlier, text].map(pastRecord)),
  );
}
async function expectUsable(s: ReviewMemoryScene, text: string) {
  expect(await s.aiReads()).toEqual(everyRead(text));
  expect(await s.listed()).toEqual([usable(text)]);
}

test('deleting one of two questions withdraws the memory of both', () =>
  withReviewMemory('excerpt', async s => {
    await saveSecondQuestion(s);
    const [kept] = await s.questionRows();
    const stored = await s.stored();
    await s.database.transaction(async tx => {
      await deletePreparedVisitQuestions(tx, appointment.id, ['second']);
    });
    await expectPast(s, 'v0,v2', 'v0');
    // Nothing is saved again at that moment, and the other question stays.
    expect(await s.stored()).toEqual(stored);
    expect(await s.questionRows()).toEqual([kept]);
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0'));
  }));

const setAppointment =
  (path: string, value: string) => (s: ReviewMemoryScene) =>
    s.database.execute(
      'UPDATE appointments SET payload_json = json_set(payload_json, ?, ?)',
      [path, value],
    );
test.each<[string, boolean, (s: ReviewMemoryScene) => Promise<unknown>]>([
  ['another title', true, setAppointment('$.calendarEventSnapshot.title', 'X')],
  ['another status', true, setAppointment('$.status', 'completed')],
  ['a place', true, setAppointment('$.location', 'Synthetic place')],
  [
    'another time',
    false,
    setAppointment('$.effectiveAt', '2026-11-01T10:00:00+09:00'),
  ],
  [
    'another date',
    false,
    setAppointment('$.effectiveAt', '2026-11-02T09:00:00+09:00'),
  ],
  ['its deletion', false, s => s.records.delete('appointment', appointment.id)],
])('an appointment with %s keeps the memory in use: %s', (_name, kept, edit) =>
  withReviewMemory('excerpt', async s => {
    const stored = await s.stored();
    await edit(s);
    await (kept ? expectUsable : expectPast)(s, 'v0');
    expect(await s.stored()).toEqual(stored);
  }),
);

const inPeriod = (id: string) =>
  healthObservation(id, 'heart_rate', '2026-10-01T03:00:00Z');
const amount = (s: ReviewMemoryScene, value: number) => ({
  ...s.observation,
  value: { ...s.observation.value, amount: value } as never,
});
test.each<[string, boolean, (s: ReviewMemoryScene) => Promise<unknown>]>([
  [
    'a record that is added',
    true,
    s => s.records.put('health_observation', inPeriod('added')),
  ],
  [
    'an added record that is deleted again',
    true,
    async s => {
      const later = {
        ...inPeriod('added'),
        ingestedAt: '2099-01-01T00:00:00Z',
      };
      await s.records.put('health_observation', later);
      await s.records.delete('health_observation', 'added');
    },
  ],
  [
    'the same record synced again',
    true,
    s =>
      s.records.put('health_observation', {
        ...s.observation,
        ingestedAt: '2026-10-08T00:00:00Z',
      }),
  ],
  [
    'an edited record',
    false,
    s => s.records.put('health_observation', amount(s, 99)),
  ],
  [
    'a record whose edit is undone',
    false,
    async s => {
      await s.records.put('health_observation', amount(s, 99));
      await s.records.put('health_observation', s.observation);
    },
  ],
  [
    'a deleted record',
    false,
    s => s.records.delete('health_observation', s.observation.id),
  ],
])(
  'a cited period with %s keeps the memory in use: %s',
  (_name, kept, change) =>
    withReviewMemory('period', async s => {
      // Synthetic, in the form in which a sync from Apple Health stores it.
      expect(s.observation.provenance.origin).toBe('imported');
      await change(s);
      await (kept ? expectUsable : expectPast)(s, 'v0');
    }),
);

test.each<[string, (s: ReviewMemoryScene) => Promise<unknown>]>([
  ['edited', s => s.records.put('health_observation', amount(s, 99))],
  ['deleted', s => s.records.delete('health_observation', s.observation.id)],
])('a record cited without an excerpt is %s', (_name, change) =>
  withReviewMemory('sources without excerpt', async s => {
    await change(s);
    await expectPast(s, 'v0');
  }),
);

test('questions saved again after a record was edited have a new memory', () =>
  withReviewMemory('sources without excerpt', async s => {
    await s.records.put('health_observation', amount(s, 99));
    await expectPast(s, 'v0');
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0'));
    // The earlier memory stays withdrawn beside the new one.
    const listed = await s.listed();
    expect(listed).toHaveLength(2);
    expect(listed).toEqual(
      expect.arrayContaining([usable('v0'), pastRecord('v0')]),
    );
  }));

test.each([
  [
    'edited',
    "UPDATE evidence_spans SET payload_json = json_set(payload_json, '$.text', 'after')",
  ],
  ['deleted', 'DELETE FROM evidence_spans'],
])('a cited excerpt is %s', (_name, sql) =>
  withReviewMemory('excerpt', async s => {
    await s.database.execute(`${sql} WHERE id = 'source-b-span'`);
    await expectUsable(s, 'v0');
    await s.database.execute(`${sql} WHERE id = 'source-a-span'`);
    await expectPast(s, 'v0');
  }),
);
