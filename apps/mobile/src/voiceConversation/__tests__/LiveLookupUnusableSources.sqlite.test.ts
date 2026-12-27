import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import {
  createManualHistoryRepository,
  type RecordRepository,
} from '@orot/storage';
import { removeLegacySymptom } from '../../routes/legacySymptomDeletion';
import {
  answerCitingQuestion,
  citingQuestion,
  putDerivedFrom,
  removeCited,
  saveCitingQuestion,
  type Cited,
} from '../testSupport/citingQuestion';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { conversationLookup, everyLookup } from '../testSupport/recordLookups';

// Each case opens its own synthetic database and one call.
jest.setTimeout(60_000);

const { marker, answerMarker } = citingQuestion;
type CitedRow = Awaited<ReturnType<typeof saveCitingQuestion>>;

/** The deletion stops after it was committed and before the row is removed. */
const interruptDeletion = (records: RecordRepository, id: string) =>
  expect(
    removeLegacySymptom(
      records,
      { deleteSymptom: () => Promise.reject(new Error('interrupted')) },
      id,
    ),
  ).rejects.toThrow('interrupted');

async function citeInstead(records: RecordRepository, sourceId: string) {
  const question = (await records.get('visit_question', citingQuestion.id))!;
  await records.put('visit_question', {
    ...question,
    provenance: {
      ...question.provenance,
      sourceRecordIds: ['visit-9', sourceId],
    },
  });
}

const unusable: readonly {
  what: string;
  cited: Cited;
  change?: (records: RecordRepository, row: CitedRow) => Promise<unknown>;
}[] = [
  {
    what: 'a symptom whose deletion was interrupted',
    cited: 'a typed symptom',
    change: (records, { record }) => interruptDeletion(records, record.id),
  },
  {
    what: 'a deleted sample that a derived record still names',
    cited: 'a heart rate from Apple Health',
    async change(records, row) {
      await putDerivedFrom(records, row.record.provenance.sourceRecordIds[0]!);
      await removeCited(records, row);
    },
  },
  {
    what: 'a deleted measurement that a derived record still names',
    cited: 'a typed measurement',
    async change(records, row) {
      await putDerivedFrom(records, row.record.id);
      await removeCited(records, row);
    },
  },
  {
    what: 'the sample of a resting heart rate kept from AI',
    cited: 'a resting heart rate kept from AI',
  },
  {
    what: 'the row of a resting heart rate kept from AI',
    cited: 'a resting heart rate kept from AI',
    change: (records, { record }) => citeInstead(records, record.id),
  },
];

test.each(unusable)(
  'a question over $what is left out alone, with its answer',
  async ({ cited, change }) => {
    const store = await lookupCallStore();
    try {
      const row = await saveCitingQuestion(store.records, cited, 'visit-9');
      // An answer copies the sources that its question has at that time.
      if (cited === 'a resting heart rate kept from AI')
        await change?.(store.records, row);
      await answerCitingQuestion(store.database, 'visit-9');
      if (cited !== 'a resting heart rate kept from AI')
        await change?.(store.records, row);
      // Every lookup sends a result, and the result passes its last check.
      for (const { text, count } of await everyLookup(true)) {
        expect(text).not.toContain(marker);
        expect(text).not.toContain(answerMarker);
        expect(count).toBeGreaterThan(1);
      }
    } finally {
      store.close();
    }
  },
);

test('a symptom deletion between the lookup and its use refuses the result', async () => {
  const store = await lookupCallStore();
  try {
    const { record } = await saveCitingQuestion(
      store.records,
      'a typed symptom',
      'visit-9',
    );
    const lookup = await conversationLookup('in the cloud');
    const items = await lookup.read(marker);
    expect(items.some(({ content }) => content.includes(marker))).toBe(true);
    expect(await lookup.current(items)).toBe(true);
    await interruptDeletion(store.records, record.id);
    expect(await lookup.current(items)).toBe(false);
  } finally {
    store.close();
  }
});

test.each(['corrected', 'deleted'])(
  'a question over an entered history entry is returned until it is %s',
  async change => {
    const store = await lookupCallStore();
    try {
      await saveCitingQuestion(store.records, 'a typed measurement', 'visit-9');
      const history = createManualHistoryRepository(store.database);
      const entry = await history.create({
        kind: 'note',
        effectiveDate: { status: 'unknown' },
        title: 'Synthetic entry',
        details: 'Synthetic details',
      });
      await citeInstead(store.records, entry.id);
      const lookup = await conversationLookup('in the cloud');
      const items = await lookup.read(marker);
      expect(items.some(({ content }) => content.includes(marker))).toBe(true);
      expect(await lookup.current(items)).toBe(true);

      if (change === 'deleted')
        expect(await history.delete(entry.id)).toBe(true);
      else
        await history.correct(entry.id, {
          kind: 'note',
          effectiveDate: { status: 'unknown' },
          title: 'Corrected synthetic entry',
          details: 'Synthetic details',
          correctionNote: 'Synthetic correction',
        });
      expect(await lookup.current(items)).toBe(false);
      const after = await (
        await conversationLookup('in the cloud')
      ).read(marker);
      expect(after.some(({ content }) => content.includes(marker))).toBe(false);
      expect(after.length).toBeGreaterThan(1);
    } finally {
      store.close();
    }
  },
);
