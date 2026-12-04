import type { SqlDatabase } from '@orot/storage';
import { prepareConversationCatalogRemoval } from './conversationCatalogExclusions';
import { watchSavedReportNativeProtection } from './savedReportNativeProtection';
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
    const protection = watchSavedReportNativeProtection(signal, () => {});
    if (!protection) return;
    let keep = false;
    try {
      const prepare =
        row.origin === 'conversation'
          ? prepareConversationCatalogRemoval
          : prepareOtherCatalogRemoval;
      const run = await prepare(database, row, {
        current: () => owner() && protection.current(),
        confirmProtected: protection.confirm,
      });
      if (!run || !owner() || !protection.current()) return;
      keep = true;
      return async () => {
        try {
          const deleted = await run();
          // Observers may retire this prompt. Publish only after SQLite commits.
          if (deleted) notifyLocalSourceDeleted();
          return deleted;
        } finally {
          protection.dispose();
        }
      };
    } finally {
      if (!keep) protection.dispose();
    }
  };
}
