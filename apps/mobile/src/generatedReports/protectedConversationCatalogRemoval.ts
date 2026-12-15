import {
  isCatalogDeletionSelection,
  recentRemovalSelection,
  selectedRecentSummary,
} from './catalogRowOwner';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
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
    const fromRecent = recentRemovalSelection(row);
    const receipt = selectedRecentSummary(row);
    if (
      fromRecent &&
      ((row.origin !== 'summary' &&
        row.origin !== 'conversation' &&
        !(row.origin === 'visit' && fromRecent.visitStamp)) ||
        row.removalVersion !== fromRecent.version ||
        receipt?.database !== database ||
        !(await receipt.verify(owner)) ||
        !owner())
    )
      return;
    // Catalog details have no Recent receipt. Bind their prompt to one
    // native generation, including the check inside the write transaction.
    const confirm = fromRecent?.bindGesture
      ? fromRecent.bindGesture()
      : (fromRecent?.confirmNative ??
        (isCatalogDeletionSelection(row)
          ? bindLocalProtectedDataGeneration()
          : undefined));
    if (confirm === null) return;
    const prepare =
      row.origin === 'conversation'
        ? prepareConversationCatalogRemoval
        : prepareOtherCatalogRemoval;
    const run = await prepare(database, row, {
      current: owner,
      confirmProtected: async () =>
        owner() && (!confirm || (await confirm())) && owner(),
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
