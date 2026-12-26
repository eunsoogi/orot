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
/** The three lists that a model, a tool or a search takes questions from, each
 * with the statements that it needed and the questions that it gave. */
async function readLists(database: SqlDatabase) {
  const { facade, take } = recording(database);
  const counted = guardedNativeDatabase(facade);
  const records = createRecordRepository(counted);
  const data = createLocalEvidenceData(counted);
  const sourceReader = createLocalHealthEvidenceRepository(counted);
  const lists = {
    async 'saved list for a model'() {
      const state = await loadSavedVisitQuestionState({
        ...{ appointmentId, records, data, sourceReader },
        currentEvidenceOnly: true,
        registry: new LocalEvidenceReferenceRegistry(),
      });
      return state.status === 'ready'
        ? state.questions.map(({ identity }) => identity.id)
        : [];
    },
    'evidence inventory': async () =>
      (await sourceReader.readInventory()).records.map(
        ({ record }) => record.id,
      ),
    'search candidates': async () =>
      (await data.readCandidates('진료', signal)).candidates.map(
        ({ record }) => record.id,
      ),
  };
  const counts: Record<string, number> = {};
  const given: Record<string, string[]> = {};
  for (const [name, read] of Object.entries(lists)) {
    // The first read of a connection also settles what later reads reuse.
    await read();
    take();
    const ids = await read();
    counts[name] = take().statements.length;
    given[name] = ids.filter(id => id.startsWith('listed-')).sort();
  }
  return { counts, given };
}

/** The inventory reads the rows of a table in pages of 100, also before a
 * question is checked. So 200 questions take two more pages than 5. */
const morePages = 2;
const expectSameCost = (
  short: Awaited<ReturnType<typeof readLists>>,
  long: Awaited<ReturnType<typeof readLists>>,
) => {
  const [list, inventory] = ['saved list for a model', 'evidence inventory'];
  expect(long.counts[list!]).toBe(short.counts[list!]);
  expect(long.counts[inventory!]! - short.counts[inventory!]!).toBe(morePages);
};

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
        const all = questionIds(upTo(count));
        expect(given['saved list for a model']).toEqual(all);
        expect(given['evidence inventory']).toEqual(all);
        expect(given['search candidates']).not.toEqual([]);
      }
      expectSameCost(short, long);
    }),
  120_000,
);

test(
  'questions over a deleted record leave the lists at the same cost',
  () =>
    withListedQuestions(many, async (opened, add) => {
      const { database, repository } = opened;
      // One answer lost its record, and the record of one summary is marked.
      const lost = [few, few + 1];
      await add(0, few + lost.length);
      await repository.delete('health_observation', recordId(lost[0]!));
      await markDeleted(
        database,
        'agent_memory_removed_sources',
        recordId(lost[1]!),
        'health_observation',
      );
      const short = await readLists(database);
      await add(few + lost.length, many);
      const long = await readLists(database);

      for (const [count, { given }] of [
        [few, short],
        [many, long],
      ] as const) {
        const kept = questionIds(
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
      expectSameCost(short, long);
    }),
  120_000,
);
