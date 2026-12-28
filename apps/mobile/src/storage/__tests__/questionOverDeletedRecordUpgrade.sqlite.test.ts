import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createRecordRepository } from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  questionsOver,
  recordChanges,
} from '../testSupport/questionsOverDeletedRecord';
import { citedRecords } from '../testSupport/recordsForVisitQuestions';
import { saveCitedResult } from '../testSupport/resultsForVisitQuestions';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  everyReader,
  readersOf,
  saveQuestion,
  type Opened,
} from '../testSupport/savedVisitQuestion';
import { setupVisitQuestionPeriods } from '../visitQuestionPeriods';

jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const names = ['period', 'record', 'answer'] as const;
type Seen = Record<(typeof names)[number], readonly string[]>;

/** Three saved questions: over a health period, a health record in it, and an
 * answer built on that record. */
const withQuestions = (run: (o: Opened) => Promise<void>) =>
  withSavedReports(
    async f => {
      await f.db.transaction(setupVisitQuestionPeriods);
      await saveCitedResult(f, 'answer', 'record');
    },
    async opened => {
      const { offer, save } = await questionsOver(opened, 'answer');
      expect(await save('answer', (await offer())!)).toBe('saved');
      Object.assign(opened.data, createLocalEvidenceData(opened.database));
      for (const id of ['period', 'record'] as const) {
        const source = await citedRecords[`a health ${id}`]!.cite(opened);
        expect(await saveQuestion(opened, { id, source })).toBe('saved');
      }
      await run(opened);
    },
  );
const seen = async (o: Opened) => {
  const found: Partial<Seen> = {};
  for (const id of names) found[id] = await readersOf(o, id);
  return found;
};
const schema = async ({ database }: Opened) =>
  (await database.execute('SELECT name, sql FROM sqlite_master ORDER BY name'))
    .rows;
/** The app's own start, which takes a new handle each time. */
const start = async ({ database }: Opened) => {
  const owner = guardedNativeDatabase({ ...database } as never);
  const repository = createRecordRepository(owner);
  await completeCanonicalLocalStorageSetup(owner, repository, () => true);
};

/** Leave the database as the build before this rule would have: it wrote no mark
 * for a visit question, and none for a deletion alone. */
async function changeInEarlierBuild(o: Opened, change: () => Promise<unknown>) {
  const { database } = o;
  const added = (await schema(o)).filter(({ name }) =>
    /^period_record_(.*_visit_question|source_marked_)/u.test(String(name)),
  );
  expect(added.length).toBeGreaterThan(5);
  for (const { name } of added) await database.execute(`DROP TRIGGER ${name}`);
  await change();
  await database.execute(
    `DELETE FROM saved_period_record_marks
      WHERE report_kind = 'visit_question' OR report_kind GLOB 'deleted:*'`,
  );
}
// Not that of an Overview question, which shows no answer.
const readable = everyReader.filter(reader => !reader.includes('answer'));
const open = { period: readable, record: readable, answer: readable };
const closed = { period: [], record: [], answer: [] };

test.each([
  ['nothing', open],
  ['marked by the first step', closed],
  ['marked by the second step', closed],
  // Nothing tells any more that a record of the period is gone.
  [
    'deleted',
    { ...closed, period: readable.filter(one => !one.includes('memory')) },
  ],
] as const)(
  'questions saved before the update, deletion before it: %s',
  (how, expected) =>
    withQuestions(async o => {
      await start(o);
      const installed = await schema(o);
      await changeInEarlierBuild(o, () => recordChanges[how](o));
      await start(o);
      expect(await schema(o)).toEqual(installed);
      expect(await seen(o)).toEqual(expected);
    }),
);

test.each(['marked by the first step', 'deleted'] as const)(
  'questions saved before the update, deletion after it: %s',
  how =>
    withQuestions(async o => {
      await start(o);
      await changeInEarlierBuild(o, async () => {});
      await start(o);
      expect(await seen(o)).toEqual(open);
      await recordChanges[how](o);
      expect(await seen(o)).toEqual(closed);
    }),
);

const unlessRemembered = readable.filter(one => !one.includes('memory'));
/** An edited record closes the memories over it, by a rule of their own. */
test('an edited record and an added one leave the saved questions readable', () =>
  withQuestions(async o => {
    const record = (await o.repository.get('health_observation', 'inside'))!;
    const provenance = { ...record.provenance, sourceRecordIds: ['another'] };
    const added = { ...record, id: 'added', provenance };
    await o.repository.put('health_observation', added);
    expect(await seen(o)).toEqual(open);
    await o.repository.put('health_observation', {
      ...record,
      value: { ...record.value, amount: 99 } as never,
    });
    expect(await seen(o)).toMatchObject({
      ...{ period: unlessRemembered, record: unlessRemembered },
    });
  }));

/** What a selected record gives to a model as text. */
test.each([
  'an excerpt of a document',
  'the words of a recording',
  'a health record',
])('the text of %s is read until it is deleted or marked', async name => {
  const { store, cite, closing } = citedRecords[name]!;
  for (const [change] of Object.values(closing))
    await withSavedReports(
      async () => {},
      async o => {
        const data = createLocalEvidenceData(o.database);
        Object.assign(o.data, data);
        await store?.(o);
        const { evidenceId: id } = await cite(o);
        const text = async () =>
          (
            await data.loadCurrentChunks(
              (
                [
                  'evidence_span',
                  'transcript_segment',
                  'health_observation',
                ] as const
              ).map(kind => ({ kind, id })),
            )
          ).map(chunk => chunk.text);
        expect(await text()).toEqual([expect.stringMatching(/\S/u)]);
        await change(o);
        expect(await text()).toEqual([]);
      },
    );
});
