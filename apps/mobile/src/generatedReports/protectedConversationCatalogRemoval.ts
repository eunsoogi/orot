import type { SqlDatabase } from '@orot/storage';
import { prepareConversationCatalogRemoval } from './conversationCatalogExclusions';
import { prepareOtherCatalogRemoval } from './otherCatalogExclusions';
import type { GeneratedReportReader } from './types';
import { notifyLocalSourceDeleted } from '../storage/localDataClearEvents';

export function protectedConversationCatalogRemoval(
  database: SqlDatabase,
  isCurrentDatabase: (owner: SqlDatabase) => boolean,
): NonNullable<GeneratedReportReader['prepareCatalogRemoval']> {
  return async (row, signal, ownerCurrent) => {
    const owner = () =>
      !signal.aborted && ownerCurrent() && isCurrentDatabase(database);
    if (!owner()) return;
    // An explicit delete runs against the real store; no app-side witness.
    const prepare =
      row.origin === 'conversation'
        ? prepareConversationCatalogRemoval
        : prepareOtherCatalogRemoval;
    const run = await prepare(database, row, {
      current: owner,
      confirmProtected: async () => owner(),
    });
    if (!run || !owner()) return;
    return async () => {
      const deleted = await run();
      // Observers may retire this prompt. Publish only after SQLite commits.
      if (deleted) notifyLocalSourceDeleted();
      return deleted;
    };
  };
}
