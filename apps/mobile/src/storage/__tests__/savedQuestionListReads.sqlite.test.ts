import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { markDeleted } from '../../aiFeatures/integration/testSupport/deletionMarks';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  appointmentId,
  questionIds,
  recordId,
  upTo,
  withListedQuestions,
} from '../testSupport/listedQuestions';
import { recording } from '../testSupport/schemaReuseTrace';

jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const few = 5;
const many = 200;
const { signal } = new AbortController();

type ReaderName =
  'saved list for a model' | 'evidence inventory' | 'search candidates';

/** Measure one reader's first read and repeat read in original returned order. */
async function readOne(database: SqlDatabase, name: ReaderName) {
  const { facade, take } = recording(database);
  const counted = guardedNativeDatabase(facade);
  const records = createRecordRepository(counted);
  const data = createLocalEvidenceData(counted);
  const sourceReader = createLocalHealthEvidenceRepository(counted);
  const read = async () => {
    if (name === 'saved list for a model') {
      const state = await loadSavedVisitQuestionState({
        ...{ appointmentId, records, sourceReader },
        currentEvidenceOnly: true,
        registry: new LocalEvidenceReferenceRegistry(),
      });
      return state.status === 'ready'
        ? state.questions.map(({ identity }) => identity.id)
        : [];
    }
    if (name === 'evidence inventory') {
      return (await sourceReader.readInventory()).records.map(
        ({ record }) => record.id,
      );
    }
    return (await data.readCandidates('진료', signal)).candidates.map(
      ({ record }) => record.id,
    );
  };
  take();
  const firstIds = (await read()).filter(id => id.startsWith('listed-'));
  const firstCount = take().statements.length;
  const repeatIds = (await read()).filter(id => id.startsWith('listed-'));
  const repeatCount = take().statements.length;
  expect(repeatIds).toEqual(firstIds);
  return { firstCount, repeatCount, given: firstIds };
}

/** Read all three lists, keeping both first and repeat counts and original order. */
async function readLists(database: SqlDatabase) {
  const first: Record<ReaderName, number> = {
    'saved list for a model': 0,
    'evidence inventory': 0,
    'search candidates': 0,
  };
  const repeat: Record<ReaderName, number> = {
    'saved list for a model': 0,
    'evidence inventory': 0,
    'search candidates': 0,
  };
  const given: Record<ReaderName, string[]> = {
    'saved list for a model': [],
    'evidence inventory': [],
    'search candidates': [],
  };
  for (const name of [
    'saved list for a model',
    'evidence inventory',
    'search candidates',
  ] as const) {
    const result = await readOne(database, name);
    first[name] = result.firstCount;
    repeat[name] = result.repeatCount;
    given[name] = result.given;
  }
  return { first, repeat, given };
}

/** Inventory reads rows in pages of 100, so 200 questions take two more pages
 * than 5. When the 5-question list has no surviving generated parents and the
 * 200-question list introduces surviving conversation and summary parents, up
 * to four fixed per-kind parent-check statements also run once for the list. */
const morePages = 2;
const fixedNewParentChecks = 4;

/** Expected inventory order is lexical by ID (`ORDER BY id`). */
const lexicalIds = (indexes: readonly number[]) =>
  [...questionIds(indexes)].sort();

/** Expected model-list order: ascending `position` (`(index % 5) + 1`), then ID. */
const modelOrderIds = (indexes: readonly number[]) =>
  [...indexes]
    .sort(
      (a, b) => (a % 5) - (b % 5) || `listed-${a}`.localeCompare(`listed-${b}`),
    )
    .map(index => `listed-${index}`);

test(
  'a list of 200 saved questions needs as many statements as one of 5',
  () =>
    withListedQuestions(many, async (opened, add) => {
      await add(0, few);
      const short = await readLists(opened.database);
      await add(few, many);
      const long = await readLists(opened.database);

      for (const [count, { given }] of [
        [few, short],
        [many, long],
      ] as const) {
        expect(given['saved list for a model']).toEqual(
          modelOrderIds(upTo(count)),
        );
        expect(given['evidence inventory']).toEqual(lexicalIds(upTo(count)));
        expect(given['search candidates']).not.toEqual([]);
      }
      expect(long.first['saved list for a model']).toBe(
        short.first['saved list for a model'],
      );
      expect(long.repeat['saved list for a model']).toBe(
        short.repeat['saved list for a model'],
      );
      expect(
        long.first['evidence inventory'] - short.first['evidence inventory'],
      ).toBe(morePages);
      expect(
        long.repeat['evidence inventory'] - short.repeat['evidence inventory'],
      ).toBe(morePages);
    }),
  120_000,
);

test.each(['saved list for a model', 'evidence inventory'] as const)(
  'unsettled first read of %s batches distinct health periods without per-window growth',
  async reader => {
    const measure = async (count: number) => {
      let result!: Awaited<ReturnType<typeof readOne>>;
      await withListedQuestions(many, async (opened, add) => {
        await add(0, count);
        await opened.database.execute('DELETE FROM visit_period_policy');
        result = await readOne(opened.database, reader);
      });
      return result;
    };
    const short = await measure(few);
    const long = await measure(many);
    const expected = (count: number) =>
      reader === 'evidence inventory'
        ? lexicalIds(upTo(count))
        : modelOrderIds(upTo(count));
    expect(short.given).toEqual(expected(few));
    expect(long.given).toEqual(expected(many));
    const bound = reader === 'evidence inventory' ? morePages : 0;
    expect(long.firstCount - short.firstCount).toBe(bound);
    expect(long.repeatCount - short.repeatCount).toBe(bound);
  },
  180_000,
);

test(
  'mixed deletions on the exact 5/200 pair stay within the declared fixed bound',
  () =>
    withListedQuestions(many, async (opened, add) => {
      const { database, repository } = opened;
      // Delete the record behind the first answer (index 0) and mark the record
      // behind the first summary (index 1) before reading the 5-question list.
      const lost = [0, 1];
      await add(0, few);
      await repository.delete('health_observation', recordId(lost[0]!));
      await markDeleted(
        database,
        'agent_memory_removed_sources',
        recordId(lost[1]!),
        'health_observation',
      );
      const short = await readLists(database);
      await add(few, many);
      const long = await readLists(database);

      for (const [count, { given }] of [
        [few, short],
        [many, long],
      ] as const) {
        const kept = lexicalIds(
          upTo(count).filter(index => !lost.includes(index)),
        );
        // A model gets the list of a visit as a whole or not at all.
        expect(given['saved list for a model']).toEqual([]);
        expect(given['evidence inventory']).toEqual(kept);
        expect(given['search candidates']).not.toEqual([]);
        expect(kept).toEqual(
          expect.arrayContaining(given['search candidates']!),
        );
      }
      expect(long.first['saved list for a model']).toBe(
        short.first['saved list for a model'],
      );
      expect(long.repeat['saved list for a model']).toBe(
        short.repeat['saved list for a model'],
      );
      expect(
        long.first['evidence inventory'] - short.first['evidence inventory'],
      ).toBeLessThanOrEqual(morePages + fixedNewParentChecks);
      expect(
        long.repeat['evidence inventory'] - short.repeat['evidence inventory'],
      ).toBeLessThanOrEqual(morePages + fixedNewParentChecks);
    }),
  120_000,
);
