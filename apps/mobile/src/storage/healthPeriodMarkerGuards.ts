import type { SqlExecutor } from '@orot/storage';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';
import {
  healthPeriodTriggerNames,
  retireTriggerDefinitions,
} from './triggerDefinition';

/** Keep the deletion marker tables and remove the period marker triggers an
 * earlier build installed under `prefix`. Logical deletion of a row that only
 * falls inside a saved period no longer removes the saved result. */
export async function retireHealthPeriodMarkerGuards(
  tx: SqlExecutor,
  prefix: string,
) {
  for (const table of [
    'source_deletion_tombstones',
    'agent_memory_removed_sources',
  ])
    await tx.execute(
      `CREATE TABLE IF NOT EXISTS ${table} (source_id TEXT PRIMARY KEY NOT NULL)`,
    );
  await ensureTypedDeletionMarkers(tx);
  await retireTriggerDefinitions(
    tx,
    healthPeriodTriggerNames(`${prefix}_`, [
      '_source_deletion_tombstones',
      '_agent_memory_removed_sources',
    ]),
  );
}
