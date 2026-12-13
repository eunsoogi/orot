import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { commitAutoSyncSelection } from '../autoSyncSelectionRevision';

/** Write a broken selection marker at the same boundary as a real selection update. */
export async function makeMarkerUnknown(
  database: SqlDatabase,
  repository: RecordRepository,
  selectionKey: string,
  marker: 'missing' | 'malformed',
) {
  await commitAutoSyncSelection(repository, () =>
    database.transaction(async tx => {
      if (marker === 'missing')
        await tx.execute(
          'DELETE FROM healthkit_sync_checkpoints WHERE checkpoint_key=?',
          [selectionKey],
        );
      else
        await tx.execute(
          "UPDATE healthkit_sync_checkpoints SET value='synthetic-unknown' WHERE checkpoint_key=?",
          [selectionKey],
        );
    }),
  );
}
