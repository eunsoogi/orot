import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  audioSource,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import {
  openMemory,
  recordingId,
  recordRemovals,
} from './memoryMadeFromRecord';

export const at = '2026-10-01T02:00:00.000Z';
/** What the person did with each memory. All three were the person's choice. */
export const reviewStates = [
  'human_reviewed',
  'user_confirmed',
  'user_stated',
] as const;

/** The record that a memory cites, and what takes it away from the memory. */
export const removals = [
  'recording',
  'document',
  'transcript revision',
] as const;
export type Removal = (typeof removals)[number];

const firstRevision = transcriptSegment(recordingId);
const citedBy = (removal: Removal) =>
  removal === 'transcript revision'
    ? { id: firstRevision.id, kind: 'transcript_segment' }
    : { id: recordingId, kind: 'source_record' };

/** A stored memory that cites `sources`. Its text has inner spaces, a line break
 * and trailing blanks, which a rewrite would normalize. */
export function memoryOver(
  id: string,
  sources: readonly { id: string; kind?: string }[],
  reviewState: string = 'human_reviewed',
) {
  return {
    id,
    text: `Synthetic  memory ${id}\nsecond line  `,
    vector: [1, 0],
    tags: ['reviewed_interaction'],
    entities: [],
    importance: 0.5,
    createdAt: Date.parse(at),
    reinforcements: 0,
    meta: {
      memoryKey: `key-${id}`,
      kind: 'reviewed_interaction',
      provenance: {
        sourceIds: sources.map(source => source.id),
        sourceReferences: sources.filter(source => source.kind),
        sourceDates: sources.map(source => ({ sourceId: source.id, date: at })),
        reviewState,
      },
    },
  };
}

export const insertMemory = (
  db: SqlDatabase,
  record: { readonly id: string },
) =>
  db.execute(
    'INSERT INTO agent_memory_records(id, record_json) VALUES (?, ?)',
    [record.id, JSON.stringify(record)],
  );

/** One memory of every review state over the source that `removal` takes. */
export async function saveMemoriesOver(db: SqlDatabase, removal: Removal) {
  const repository = createRecordRepository(db);
  const source = audioSource(recordingId);
  await repository.put(
    'source_record',
    removal === 'document'
      ? { ...source, sourceKind: 'medical_document' }
      : source,
  );
  if (removal === 'transcript revision')
    await repository.transcripts.append([firstRevision]);
  const records = reviewStates.map(state =>
    memoryOver(state, [citedBy(removal)], state),
  );
  for (const record of records) await insertMemory(db, record);
  return records;
}

/** Remove the source as the app does. The calling test must mock
 * `secureDatabase` and `localE5RagService`. */
export async function removeSource(db: SqlDatabase, removal: Removal) {
  const repository = createRecordRepository(db);
  if (removal === 'transcript revision') {
    // A correction keeps the old revision and stores a new one that replaces it.
    await repository.transcripts.correct(
      firstRevision.id,
      'Synthetic corrected line',
      '2026-10-01T03:00:00.000Z',
    );
    return;
  }
  const memory = await openMemory(db);
  await recordRemovals(db, repository, memory, '').removeRecording();
  await memory.close();
}

export const listedMemories = (db: SqlDatabase) =>
  readSavedLocalMemoryDatabase(db, () => true);

export const storedMemories = async (db: SqlDatabase) =>
  (
    await db.execute(
      'SELECT id, record_json FROM agent_memory_records ORDER BY id',
    )
  ).rows;
