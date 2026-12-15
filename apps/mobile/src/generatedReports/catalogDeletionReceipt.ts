import type { SqlExecutor } from '@orot/storage';
import { removedDerivedResults } from '../healthkit/removedDerivedResults';
import { invalidatedSince } from '../storage/invalidatedConversationArtifacts';
import type { SourceDeletionDetails } from '../storage/localDataClearEvents';
import { conversationArtifactDescendants } from '../storage/conversationParentMutationTriggers';

export async function beginCatalogDeletionReceipt(
  tx: SqlExecutor,
  capture?: (details: SourceDeletionDetails) => void,
  conversationArtifactId?: string,
) {
  if (!capture) return;
  const removed = removedDerivedResults(tx, 'exact');
  await removed.beforeWrite();
  const mark = await invalidatedSince(tx);
  const descendants = conversationArtifactId
    ? await catalogDescendants(tx, conversationArtifactId)
    : [];
  return async (
    visitQuestionIds?: ReadonlySet<string>,
  ): Promise<SourceDeletionDetails | undefined> => {
    await removed.collect();
    const artifactIds = removed.artifactIds();
    const summaryIds = removed.summaryIds();
    const invalidatedArtifactIds =
      typeof mark === 'number' ? await invalidatedSince(tx, mark) : undefined;
    if (!artifactIds || !summaryIds || !(invalidatedArtifactIds instanceof Set))
      return;
    if (conversationArtifactId && !artifactIds.has(conversationArtifactId))
      return;
    if (!descendants) return;
    const removedDescendants = await missingDescendants(tx, descendants);
    if (!removedDescendants) return;
    return {
      artifactIds,
      summaryIds,
      scopedDerivedDeletion: {
        visitQuestionIds,
        invalidatedArtifactIds: new Set([
          ...invalidatedArtifactIds,
          ...removedDescendants,
        ]),
      },
    };
  };
}

// An earlier trigger can delete indexed descendants before a later trigger
// sees them, so the journals can name only the parent. Check the same typed
// closure and actual row disappearance inside the owning write instead of
// treating every linked ID as withdrawn.
async function catalogDescendants(tx: SqlExecutor, root: string) {
  try {
    const { rows } = await tx.execute(
      `SELECT a.id FROM conversation_artifacts a
       WHERE a.id IN (${conversationArtifactDescendants.replaceAll('OLD.id', '?')})`,
      [root],
    );
    if (rows.some(row => typeof row.id !== 'string')) return;
    return rows.map(row => String(row.id));
  } catch {
    // Legacy storage cannot certify this scope.
    return;
  }
}

async function missingDescendants(
  tx: SqlExecutor,
  previous: readonly string[],
) {
  if (!previous.length) return [];
  try {
    const { rows } = await tx.execute(
      `SELECT value AS id FROM json_each(?) prior
       WHERE NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id=prior.value)`,
      [JSON.stringify(previous)],
    );
    if (rows.some(row => typeof row.id !== 'string')) return;
    return rows.map(row => String(row.id));
  } catch {
    return;
  }
}
