import {
  questionCopies,
  type CopyChoice,
} from '../storage/visitQuestionCopies';
import { protectedDatabaseOwnerIdentity } from '../storage/protectedReadEpoch';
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
import {
  notifyLocalSourceDeleted,
  type SourceDeletionDetails,
} from '../storage/localDataClearEvents';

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
    let details: SourceDeletionDetails | undefined;
    const authority = {
      current: owner,
      confirmProtected: async () =>
        owner() && (!confirm || (await confirm())) && owner(),
    };
    const capture = (committed: SourceDeletionDetails) => {
      details = committed;
    };
    const run =
      row.origin === 'conversation'
        ? await prepareConversationCatalogRemoval(
            database,
            row,
            authority,
            capture,
          )
        : await prepareOtherCatalogRemoval(database, row, authority, capture);
    if (!run || !owner()) return;
    const notice =
      row.origin === 'visit'
        ? await questionCopies(database, { appointment: row.id })
        : undefined;
    if (!owner()) return;
    return Object.assign(
      async (choice?: CopyChoice) => {
        const deleted = await run(choice);
        // Observers may retire this prompt. Publish only after SQLite commits.
        if (deleted)
          notifyLocalSourceDeleted(
            'local',
            undefined,
            details && {
              ...details,
              databaseOwner: protectedDatabaseOwnerIdentity(database),
              catalogRemoval: true,
              removedCatalogArtifactId:
                row.origin === 'conversation' ? row.id : undefined,
            },
          );
        return deleted;
      },
      { notice },
    );
  };
}
