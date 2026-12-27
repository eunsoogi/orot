import type { SqlDatabase } from '@orot/storage';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import {
  insertMemory,
  memoryOver,
} from '../../storage/testSupport/memoriesOverSources';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { runMigrations } from '@orot/storage';
import { invalidateHistoricalMemoryFixture } from './historicalMemoryFixture';
import { openOwnedHistoricalMemoryFixture } from './ownedHistoricalMemoryFixture';

export interface UnavailableMemory {
  readonly id: string;
  readonly text: string;
  readonly db: SqlDatabase;
  readonly guarded: SqlDatabase;
  /** The device no longer holds the proof of the review. */
  readonly reviewAgain: boolean;
  close(): void;
}

/** Reviewed visit questions whose period cannot be proven any more. */
async function visitQuestions(boundary?: string): Promise<UnavailableMemory> {
  const file = await openOwnedHistoricalMemoryFixture();
  if (boundary) await invalidateHistoricalMemoryFixture(file, boundary);
  return {
    id: file.id,
    text: file.retained.text,
    db: file.db,
    guarded: file.guarded,
    reviewAgain: boundary !== undefined,
    close: file.close,
  };
}

const summaryId = 'health-summary';
const summarySource = {
  id: `generated-artifact:generated_summary:${summaryId}`,
};

async function memoryIn(
  source: { id: string; kind?: string },
  reviewAgain: boolean,
  change: (db: SqlDatabase) => Promise<unknown>,
): Promise<UnavailableMemory> {
  const { database: db, close } = openSqliteTestDatabase(':memory:');
  const guarded = guardedNativeDatabase(db);
  await runMigrations(guarded);
  await launch(guarded);
  const record = memoryOver('memory', [source]);
  await insertMemory(db, record);
  await change(db);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(guarded);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(database => database === guarded);
  return { id: record.id, text: record.text, db, guarded, reviewAgain, close };
}

/** Each way in which AI loses a memory whose text this device still stores. */
export const unavailableMemorySituations: Record<
  string,
  () => Promise<UnavailableMemory>
> = {
  'visit questions whose period cannot be proven': () => visitQuestions(),
  'visit questions with a deletion mark on their source': () =>
    visitQuestions('explicit source tombstone'),
  'visit questions whose review does not match': () =>
    visitQuestions('non-owner review'),
  'visit questions that are gone': () =>
    visitQuestions('orphan source identity'),
  'a memory of a deleted Health Record Summary': () =>
    memoryIn(summarySource, true, async () => {}),
  'a memory of an unverified Health Record Summary': () =>
    memoryIn(summarySource, true, db =>
      db.execute(
        "INSERT INTO summary_period_policy(summary_id, status) VALUES (?, 'quarantined')",
        [summaryId],
      ),
    ),
  'a memory of a removed recording': () =>
    memoryIn({ id: 'recording', kind: 'source_record' }, false, db =>
      db.execute(
        "INSERT INTO agent_memory_removed_sources VALUES ('recording')",
      ),
    ),
  'a memory of a deleted symptom': () =>
    memoryIn({ id: 'symptom', kind: 'symptom_entry' }, false, db =>
      db.execute("INSERT INTO legacy_symptom_deleted(id) VALUES ('symptom')"),
    ),
};
