import { invalidatedSince } from '../../storage/invalidatedConversationArtifacts';
import type { SqlExecutor } from '@orot/storage';
import { removedDerivedResults } from '../../healthkit/removedDerivedResults';
import {
  notifyLocalSourceDeleted,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';
import {
  reviewedChoice,
  type CopyChoice,
} from '../../storage/visitQuestionCopies';
import { deleteOmittedPreparedQuestions } from './persistenceIdentity';

export async function beginVisitNotice(
  sql: SqlExecutor | undefined,
  input: Parameters<typeof deleteOmittedPreparedQuestions>[1],
  reviewed: Parameters<typeof deleteOmittedPreparedQuestions>[2],
) {
  const retained = new Set(reviewed.map(row => row.id));
  const visitQuestionIds = new Set(
    input.expectedSavedQuestions
      .map(row => row.id)
      .filter(id => !retained.has(id)),
  );
  const capture = visitQuestionIds.size
    ? removedDerivedResults(sql, 'exact')
    : undefined;
  await capture?.beforeWrite();
  const mark = capture ? await invalidatedSince(sql) : undefined;
  const choice = reviewedChoice(input.expectedSavedQuestions);
  const deleted = await deleteOmittedPreparedQuestions(sql, input, reviewed);
  // Hold skipped count until the outer save transaction actually commits.
  const pendingSkipped = deleted && choice ? choice.skipped : 0;
  if (choice) choice.skipped = 0;
  return {
    wrote(id: string) {
      if (deleted) visitQuestionIds.add(id);
    },
    async finish(): Promise<
      | {
          details?: SourceDeletionDetails;
          copyChoice?: CopyChoice;
          skipped?: number;
        }
      | undefined
    > {
      if (!deleted) return;
      await capture?.collect();
      const artifactIds = capture?.artifactIds();
      const summaryIds = capture?.summaryIds();
      const invalidated = mark && (await invalidatedSince(sql, mark));
      const committedCopy =
        choice && pendingSkipped
          ? { copyChoice: choice, skipped: pendingSkipped }
          : {};
      return artifactIds && summaryIds && invalidated
        ? {
            details: {
              scopedDerivedDeletion: {
                visitQuestionIds,
                invalidatedArtifactIds: invalidated,
              },
              artifactIds,
              summaryIds,
            },
            ...committedCopy,
          }
        : committedCopy;
    },
  };
}

export function notifyVisitNotice(
  committed:
    | {
        details?: SourceDeletionDetails;
        copyChoice?: CopyChoice;
        skipped?: number;
      }
    | undefined,
) {
  if (committed?.copyChoice && committed.skipped) {
    committed.copyChoice.skipped = committed.skipped;
  }
  if (committed)
    notifyLocalSourceDeleted('local', undefined, committed.details);
}
