import { createRecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { proveScopedJournal } from '../scopedJournalMutationWitness';
import { proveScopedRecentCatalog } from '../scopedRecentCatalogMutationWitness';
import { proveScopedGenerationEvents } from '../scopedHealthGenerationWitness';
import type { ScopedMutationRule } from '../scopedRecordMutationWitness';
import { openFinalSaveSqlite } from './finalSaveSqlite';
import { inside, outside } from './scopedMutationWitnessFixture';

export const rules: ScopedMutationRule[] = [
  {
    table: 'health_observations',
    kind: 'relevant',
    parameters: [inside.id],
    matches: (row, bind) => `${row}.id=${bind(0)}`,
  },
  { table: 'health_context_generation', kind: 'health-generation' },
  { table: 'recent_catalog_revision_v1', kind: 'recent-catalog' },
  { table: 'conversation_journal_epoch', kind: 'journal-epoch' },
  {
    table: 'agent_memory_removed_sources',
    kind: 'relevant',
    parameters: [inside.id],
    matches: (row, bind) => `${row}.source_id=${bind(0)}`,
  },
  {
    table: 'source_deletion_tombstones',
    kind: 'relevant',
    parameters: [inside.id],
    matches: (row, bind) => `${row}.source_id=${bind(0)}`,
  },
  {
    table: 'typed_deletion_markers',
    kind: 'relevant',
    parameters: [inside.id],
    matches: (row, bind) => `${row}.source_id=${bind(0)}`,
  },
  { table: 'typed_deletion_write_context', kind: 'irrelevant' },
  {
    table: 'transcript_artifact_staleness',
    kind: 'relevant',
    parameters: [inside.id],
    matches: (row, bind) => `${row}.artifact_id=${bind(0)}`,
  },
];
export async function canonicalFixture() {
  const f = openFinalSaveSqlite(true);
  let current = true;
  let stop: (() => void) | undefined;
  const close = () => {
    current = false;
    stop?.();
    f.close();
  };
  try {
    await prepareBorrowedDatabase(f.database);
    const repository = createRecordRepository(f.database);
    await completeCanonicalLocalStorageSetup(
      f.database,
      repository,
      () => current,
      () => current,
      {
        canDrain: () => false,
        registerStop: callback => {
          stop = callback;
        },
      },
    );
    await repository.put('health_observation', inside);
    await repository.put('health_observation', outside);
    await f.database.transaction(async tx => {
      expect(await proveScopedGenerationEvents(tx)).toBeDefined();
      expect(await proveScopedRecentCatalog(tx)).toBeDefined();
      expect(await proveScopedJournal(tx)).toBeDefined();
    });
    return { ...f, close, repository };
  } catch (error) {
    close();
    throw error;
  }
}
