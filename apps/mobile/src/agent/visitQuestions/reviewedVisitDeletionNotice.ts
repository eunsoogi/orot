import { invalidatedSince } from '../../storage/invalidatedConversationArtifacts';
import type { SqlExecutor } from '@orot/storage';
import { removedDerivedResults } from '../../healthkit/removedDerivedResults';
import {
  notifyLocalSourceDeleted,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';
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
  const deleted = await deleteOmittedPreparedQuestions(sql, input, reviewed);
  return {
    wrote(id: string) {
      if (deleted) visitQuestionIds.add(id);
    },
    async finish(): Promise<{ details?: SourceDeletionDetails } | undefined> {
      if (!deleted) return;
      await capture?.collect();
      const artifactIds = capture?.artifactIds();
      const summaryIds = capture?.summaryIds();
      const invalidated =
        typeof mark === 'number'
          ? await invalidatedSince(sql, mark)
          : undefined;
      return artifactIds && summaryIds && invalidated instanceof Set
        ? {
            details: {
              scopedDerivedDeletion: {
                visitQuestionIds,
                invalidatedArtifactIds: invalidated,
              },
              artifactIds,
              summaryIds,
            },
          }
        : {};
    },
  };
}

export function notifyVisitNotice(
  committed: { details?: SourceDeletionDetails } | undefined,
) {
  if (committed)
    notifyLocalSourceDeleted('local', undefined, committed.details);
}
